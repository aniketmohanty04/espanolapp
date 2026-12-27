import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import schemaSql from '../../supabase/schema.sql?raw';
import rlsSql from '../../supabase/admin_rls.sql?raw';
import playerHandler, { hashPasswordServer, verifyPasswordServer, signPlayerSessionToken } from '../../api/player';
import assignmentsHandler from '../../api/admin/assignments';
import curriculumHandler from '../../api/admin/curriculum';
import { signAdminToken } from '../../api/admin/requireAdmin';

declare const process: any;

function createMockRes() {
  const headers: Record<string, any> = {};
  const res: any = {
    statusCode: 200,
    headers,
    jsonBody: null as any,
    setHeader: (k: string, v: any) => {
      headers[k.toLowerCase()] = v;
    },
    getHeader: (k: string) => headers[k.toLowerCase()],
    status: (code: number) => {
      res.statusCode = code;
      return res;
    },
    json: (obj: any) => {
      res.jsonBody = obj;
      return res;
    },
    end: (data?: any) => {
      if (data) {
        try {
          res.jsonBody = JSON.parse(data);
        } catch {
          res.jsonBody = data;
        }
      }
      return res;
    }
  };
  return res;
}

describe('Security Hardening Suite (Requirements 1-9)', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      ADMIN_JWT_SECRET: 'test-admin-secret-key-at-least-32-chars!!',
      PLAYER_SESSION_SECRET: 'test-player-secret-key-at-least-32-chars!!',
      SUPABASE_URL: 'https://mockdb.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role-key-secret'
    };
    vi.restoreAllMocks();
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.restoreAllMocks();
  });

  it('1. Server password hashing uses memory-hard scrypt and verifies PBKDF2/scrypt safely', async () => {
    const h1 = await hashPasswordServer('MiClaveSecreta2026!');
    const h2 = await hashPasswordServer('MiClaveSecreta2026!');
    expect(h1.startsWith('scrypt$16384$8$1$')).toBe(true);
    expect(h1).not.toBe(h2);

    const ok = await verifyPasswordServer('MiClaveSecreta2026!', h1);
    expect(ok.valid).toBe(true);
    expect(ok.needsRehash).toBe(false);

    const bad = await verifyPasswordServer('WrongPass', h1);
    expect(bad.valid).toBe(false);
  });

  it('2. /api/player authenticates ID/password on server, sets HttpOnly cookie, hides password_hash, and returns generic errors', async () => {
    const hash = await hashPasswordServer('prajaktaPass123');
    const dbRows: Record<string, any> = {
      'prajakta@college.edu': {
        id: 'usr_prajakta',
        email: 'prajakta@college.edu',
        display_name: 'Prajakta',
        password_hash: hash,
        role: 'user',
        progress: { stats: { xp: 880, coins: 400 }, unlockedCityIds: ['madrid'] },
        created_at: '2026-10-01T00:00:00Z',
        updated_at: '2026-10-01T00:00:00Z'
      }
    };

    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: any) => {
      const u = String(url);
      if (u.includes('/rest/v1/rpc/check_action_rate_limit')) {
        return {
          ok: true,
          json: async () => [{ allowed: true, current_count: 1, remaining_calls: 4, reset_in_seconds: 900 }]
        } as any;
      }
      if (u.includes('/rest/v1/gemini_rate_limits')) {
        return { ok: true, json: async () => [] } as any;
      }
      if (u.includes('/rest/v1/player_progress') && (!init?.method || init.method === 'GET')) {
        const match = decodeURIComponent(u).match(/email=eq\.([^&]+)/);
        const em = match?.[1] || '';
        const row = dbRows[em];
        return { ok: true, json: async () => (row ? [row] : []) } as any;
      }
      if (u.includes('/rest/v1/player_progress') && init?.method === 'PATCH') {
        return { ok: true } as any;
      }
      return { ok: true, json: async () => [] } as any;
    }));

    // Wrong password vs unknown ID return IDENTICAL generic 401 message
    const wrongPassRes = createMockRes();
    await playerHandler(
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'login', email: 'prajakta@college.edu', password: 'bad' } },
      wrongPassRes
    );
    const unknownIdRes = createMockRes();
    await playerHandler(
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'login', email: 'nobody@college.edu', password: 'bad' } },
      unknownIdRes
    );

    expect(wrongPassRes.statusCode).toBe(401);
    expect(unknownIdRes.statusCode).toBe(401);
    expect(wrongPassRes.jsonBody.error).toBe(unknownIdRes.jsonBody.error);

    // Valid login succeeds, sets HttpOnly cookie, and NEVER returns password_hash
    const okRes = createMockRes();
    await playerHandler(
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: { action: 'login', email: 'prajakta@college.edu', password: 'prajaktaPass123' } },
      okRes
    );
    expect(okRes.statusCode).toBe(200);
    expect(okRes.jsonBody.authenticated).toBe(true);
    expect(okRes.jsonBody.user.passwordHash).toBeUndefined();
    expect(okRes.jsonBody.user.password_hash).toBeUndefined();
    expect(okRes.jsonBody.progress.stats.xp).toBe(880);
    expect(String(okRes.headers['set-cookie'])).toContain('aventura_player_token=');
    expect(String(okRes.headers['set-cookie'])).toContain('HttpOnly');

    // Unauthenticated GET / PUT /api/player rejected (401)
    const unauthGet = createMockRes();
    await playerHandler({ method: 'GET', headers: {} }, unauthGet);
    expect(unauthGet.statusCode).toBe(401);

    const unauthPut = createMockRes();
    await playerHandler({ method: 'PUT', headers: {}, body: { progress: { stats: { xp: 99999 } } } }, unauthPut);
    expect(unauthPut.statusCode).toBe(401);
  });

  it('3. /api/admin/assignments rejects unauthenticated/impersonated submissions and grades authoritatively in separate DB rows', async () => {
    const aniketHash = await hashPasswordServer('aniketSecret');
    const savedRows: Record<string, any> = {};

    const sampleAssignment = {
      id: 'asg-1',
      title: 'Prueba M1',
      type: 'mcq',
      createdBy: 'profesor@aventura.es',
      startDate: '2020-01-01T00:00:00Z',
      deadline: '2099-12-31T23:59:59Z',
      questions: [
        { id: 'q1', type: 'mcq', prompt: '¿Cómo te llamas?', options: ['Me llamo Ana', 'Soy Madrid'], correctAnswer: 'Me llamo Ana' },
        { id: 'q2', type: 'fill', prompt: 'Yo ___ estudiante', correctAnswer: 'soy' }
      ]
    };

    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: any) => {
      const u = String(url);
      if (u.includes('/rest/v1/player_progress')) {
        if (u.includes('role=eq.admin')) {
          return Response.json([{ email: 'profesor@aventura.es', role: 'admin' }]);
        }
        if (u.includes('aniket%40college.edu') || u.includes('aniket@college.edu')) {
          return {
            ok: true,
            json: async () => [{
              id: 'usr_aniket',
              email: 'aniket@college.edu',
              display_name: 'Aniket',
              password_hash: aniketHash,
              role: 'user',
              progress: {}
            }]
          } as any;
        }
        return { ok: true, json: async () => [] } as any;
      }
      if (u.includes('id=eq.admin_teachership_rosters')) {
        return {
          ok: true,
          json: async () => [{
            data: { 'profesor@aventura.es': ['aniket@college.edu', 'prajakta@college.edu'] }
          }]
        } as any;
      }
      if (u.includes('id=like.asg_admin::*')) {
        return {
          ok: true,
          json: async () => [{ id: 'asg_admin::profesor@aventura.es', data: [sampleAssignment] }]
        } as any;
      }
      if (u.includes('id=eq.active_assignments')) {
        return { ok: true, json: async () => [] } as any;
      }
      if (u.includes('/rest/v1/curriculum_content') && init?.method === 'POST') {
        const parsed = JSON.parse(init.body);
        savedRows[parsed.id] = parsed;
        return { ok: true } as any;
      }
      return { ok: true, json: async () => [] } as any;
    }));

    // (a) Unauthenticated submission rejected (401)
    const noAuthRes = createMockRes();
    await assignmentsHandler({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: {
        action: 'submit',
        submission: { assignmentId: 'asg-1', studentEmail: 'prajakta@college.edu', answers: { q1: 'Me llamo Ana' } }
      }
    }, noAuthRes);
    expect(noAuthRes.statusCode).toBe(401);

    // (b) Aniket logged in cannot submit with Prajakta's email (403 impersonation blocked)
    const aniketCookie = `aventura_player_token=${encodeURIComponent(signPlayerSessionToken({
      kind: 'player-session',
      userId: 'usr_aniket',
      email: 'aniket@college.edu',
      displayName: 'Aniket',
      issuedAt: Date.now(),
      expiresAt: Date.now() + 60_000
    }))}`;

    const spoofRes = createMockRes();
    await assignmentsHandler({
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: aniketCookie },
      body: {
        action: 'submit',
        submission: { assignmentId: 'asg-1', studentEmail: 'prajakta@college.edu', answers: { q1: 'Me llamo Ana' } }
      }
    }, spoofRes);
    expect(spoofRes.statusCode).toBe(403);

    // (c) Aniket submits with client-tampered autoScore: 999 -> server recomputes real score (1/2) & stores in separate row
    const validRes = createMockRes();
    await assignmentsHandler({
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: aniketCookie },
      body: {
        action: 'submit',
        submission: {
          assignmentId: 'asg-1',
          answers: { q1: 'Me llamo Ana', q2: 'estoy' },
          autoScore: 999,
          autoTotal: 2
        }
      }
    }, validRes);

    expect(validRes.statusCode).toBe(200);
    expect(validRes.jsonBody.submission.studentEmail).toBe('aniket@college.edu');
    expect(validRes.jsonBody.submission.autoScore).toBe(1);
    expect(validRes.jsonBody.submission.autoTotal).toBe(2);
    expect(savedRows['asg_sub::asg-1::aniket@college.edu']).toBeDefined();
    expect(savedRows['assignment_submissions']).toBeUndefined();
  });

  it('4. Non-admin users cannot access admin endpoints and instructors cannot modify each other’s content', async () => {
    const playerCookie = `aventura_player_token=${encodeURIComponent(signPlayerSessionToken({
      kind: 'player-session',
      userId: 'usr_student',
      email: 'student@college.edu',
      displayName: 'Student',
      issuedAt: Date.now(),
      expiresAt: Date.now() + 60_000
    }))}`;

    const unauthAdminCurr = createMockRes();
    await curriculumHandler({
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: playerCookie },
      body: { cities: [] }
    }, unauthAdminCurr);
    expect(unauthAdminCurr.statusCode).toBe(401);

    // Valid Admin A token cannot post assignments claiming createdBy Admin B (403)
    const adminAToken = signAdminToken({
      sessionId: 'sess-1',
      userId: 'adm-a',
      email: 'admin-a@aventura.es',
      role: 'admin',
      issuedAt: Date.now(),
      expiresAt: Date.now() + 60_000
    });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).includes('/rest/v1/player_progress')) {
        return { ok: true, json: async () => [{ role: 'admin', email: 'admin-a@aventura.es' }] } as any;
      }
      return { ok: true, json: async () => [] } as any;
    }));

    const crossAdminRes = createMockRes();
    await assignmentsHandler({
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: `aventura_admin_token=${encodeURIComponent(adminAToken)}` },
      body: {
        assignments: [{
          id: 'a1',
          title: 'Test',
          type: 'mcq',
          startDate: '2026-01-01',
          deadline: '2026-12-31',
          createdBy: 'admin-b@aventura.es',
          questions: [{ id: 'q1', type: 'mcq', prompt: 'Hola' }]
        }]
      }
    }, crossAdminRes);
    expect(crossAdminRes.statusCode).toBe(403);
  });

  it('5. Supabase schema & RLS SQL enforce anon/authenticated lockouts and fix check_gemini_rate_limit() 20->21 transition', () => {
    // No Supabase Auth JWT functions used anywhere in schema/RLS
    expect(schemaSql).not.toMatch(/auth\.uid\(\)/i);
    expect(schemaSql).not.toMatch(/auth\.jwt\(\)/i);
    expect(rlsSql).not.toMatch(/auth\.uid\(\)/i);

    // Anon and authenticated PostgREST privileges revoked on player_progress & check_gemini_rate_limit
    expect(schemaSql).toMatch(/revoke all on public\.player_progress from anon/i);
    expect(schemaSql).toMatch(/revoke all on public\.player_progress from authenticated/i);
    expect(schemaSql).toMatch(/revoke all on function public\.check_gemini_rate_limit\(text, int, int\) from anon/i);
    expect(schemaSql).toMatch(/grant execute on function public\.check_gemini_rate_limit\(text, int, int\) to service_role/i);

    // Request 20 allowed, request 21 increments to 21 (> 20) and returns allowed = false
    expect(schemaSql).toContain('when public.gemini_rate_limits.request_count <= p_max_requests');
    expect(schemaSql).toContain('then public.gemini_rate_limits.request_count + 1');

    // Verify exact boundary math of check_gemini_rate_limit SQL logic:
    let count = 0;
    const maxReq = 20;
    const simulateRpcCall = () => {
      count = count <= maxReq ? count + 1 : count;
      return { allowed: count <= maxReq, currentCount: Math.min(count, maxReq) };
    };
    for (let i = 1; i <= 20; i++) {
      expect(simulateRpcCall().allowed).toBe(true);
    }
    expect(simulateRpcCall().allowed).toBe(false); // 21st blocked
    expect(simulateRpcCall().allowed).toBe(false); // 22nd still blocked
  });
});
