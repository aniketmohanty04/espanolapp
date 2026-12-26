import { signPlayerSessionToken } from '../../api/player';
import vercelConfig from '../../vercel.json';
import { clearAdminRosterCache, clearLocalAssignmentsCache, fetchAdminOwnAssignments, fetchAdminRoster } from '../services/assignmentsService';
import { searchQuestions, emptyQuestionMessage, nextLevelNumber } from '../utils/curriculumChecks';
import { getFactoryDefaultCities, importCurriculumJson } from '../services/adminCurriculumService';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import superadmin from '../../api/admin/superadmin';
import assignments from '../../api/admin/assignments';
import curriculum from '../../api/admin/curriculum';
import { signAdminToken, signSuperAdminToken } from '../../api/admin/requireAdmin';
import { createPortalEntryCheck } from '../services/portalEntry';
import { checkAdminSessionServer, getActiveAdminSession, loginAdminServer, logoutAdmin } from '../services/adminAuthService';
import { subscribeSubAdminChanges } from '../services/adminControlChannel';
import { loadCloudCurriculum, resetLocalCurriculumCache, resetCurriculumToDefaultCloud, syncCurriculumToCloud } from '../services/adminCurriculumService';
import { saveAdminRoster, syncAssignmentsToCloud } from '../services/assignmentsService';
import { saDashboard, saLogin, saSession } from '../services/superAdminService';

const email = 'teacher@example.test';
const valid = { authenticated: true, role: 'admin', email, expiresAt: Date.now() + 600000 };
const json = (data: unknown, status = 200) => Response.json(data, { status });
function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { resolve, promise };
}

afterEach(() => {
  logoutAdmin();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('distinguishes a filter miss from an empty level and searches alternate answers', () => {
  const question = getFactoryDefaultCities()[0].levels[0].questions[0];
  const list = [{ ...question, correctAnswer: ['Hola', 'Buenos días'] }];
  expect(searchQuestions(list, '  BUENOS DÍAS ')).toEqual(list);
  expect(searchQuestions(list, 'Barajas123xyz')).toEqual([]);
  expect(emptyQuestionMessage(true)[0]).toContain('búsqueda');
  expect(emptyQuestionMessage(false)[0]).toContain('nivel');
});

it('avoids reusing an existing generated level ID after a deletion', () => {
  expect(nextLevelNumber('madrid', [{ id: 'madrid-lvl-1' }, { id: 'madrid-lvl-3' }])).toBe(4);
});

it('refuses broken questions and duplicate IDs before importing or publishing', () => {
  const city = getFactoryDefaultCities()[0];
  const level = city.levels[0];
  const q = level.questions[0];
  for (const questions of [[q, q], [null], [{ ...q, options: 'invalid' }]]) {
    const payload = [{ ...city, levels: [{ ...level, questions }] }];
    expect(importCurriculumJson(JSON.stringify(payload), { skipAutoSync: true }).success).toBe(false);
  }
  expect(importCurriculumJson(JSON.stringify([city, city]), { skipAutoSync: true }).success).toBe(false);
});

describe('portal lifecycle and client contracts', () => {
  const setItem = vi.fn();
  beforeEach(() => {
    setItem.mockClear();
    vi.stubGlobal('window', {
      location: new URL('https://example.test/'),
      localStorage: { setItem, removeItem: vi.fn() }, dispatchEvent: vi.fn(),
      setTimeout, clearTimeout
    });
  });

  it('strips the key immediately, shares pending checks and rechecks after navigation', async () => {
    const location = new URL('https://example.test/admin/login?key=example&lang=es#form');
    const replaceState = vi.fn((_state, _title, path) => { location.href = new URL(path, location).href; });
    vi.stubGlobal('window', { location, history: { replaceState } });
    const fetcher = vi.fn().mockResolvedValueOnce(json({}, 401))
      .mockResolvedValueOnce(json({ portalUnlocked: true }))
      .mockResolvedValueOnce(json({}, 401)).mockResolvedValueOnce(json({ portalUnlocked: false }));
    vi.stubGlobal('fetch', fetcher);
    const check = createPortalEntryCheck();
    const first = check();
    expect(location.href).toBe('https://example.test/admin/login?lang=es#form');
    expect(check()).toBe(first);
    expect(await first).toEqual({ session: false, unlocked: true });
    expect(await check()).toEqual({ session: false, unlocked: false });
    expect(fetcher).toHaveBeenCalledTimes(4);
  });

  it('does not restore a session after logout', async () => {
    const response = pending<Response>();
    vi.stubGlobal('fetch', () => response.promise);
    const result = checkAdminSessionServer();
    logoutAdmin();
    response.resolve(json(valid));
    expect(await result).not.toBe('valid');
    expect(getActiveAdminSession()).toBeNull();
  });

  it.each([{ ...valid, role: 'user' }, { ...valid, expiresAt: 1 }, { ...valid, email: '' }])(
    'rejects a malformed or expired teacher session %#', async body => {
      vi.stubGlobal('fetch', async () => json(body));
      expect(await checkAdminSessionServer()).not.toBe('valid');
    }
  );

  it('requires the correct teacher identity and preserves password whitespace', async () => {
    const user = { email, role: 'admin', id: 'teacher' };
    const body = { authenticated: true, success: true, user };
    const fetcher = vi.fn().mockResolvedValueOnce(json({ ...body, user: { ...user, email: 'other@example.test' } }))
      .mockResolvedValueOnce(json(body));
    vi.stubGlobal('fetch', fetcher);
    expect((await loginAdminServer(email, ' test ')).success).toBe(false);
    expect((await loginAdminServer(email, ' test ')).success).toBe(true);
    expect(JSON.parse(fetcher.mock.calls[1][1].body).password).toBe(' test ');
  });

  it('ignores a late cross-tab event once the listener unmounts', async () => {
    let emit!: (event: unknown) => void;
    vi.stubGlobal('BroadcastChannel', class {
      set onmessage(fn: typeof emit) { emit = fn; }
      close() {}
    });
    const result = pending<boolean>();
    const verify = vi.fn(() => result.promise);
    const callback = vi.fn();
    const unsubscribe = subscribeSubAdminChanges(email, callback, verify);
    emit({ data: { email, action: 'revoked', ts: Date.now() } });
    expect(verify).toHaveBeenCalledOnce();
    unsubscribe();
    result.resolve(false);
    await new Promise(done => setTimeout(done, 0));
    expect(callback).not.toHaveBeenCalled();
  });

  it('ignores a pending curriculum read after logout clears the cache', async () => {
    const response = pending<Response>();
    vi.stubGlobal('fetch', () => response.promise);
    const loading = loadCloudCurriculum(true, email);
    resetLocalCurriculumCache();
    response.resolve(json({ success: true, cities: [{ id: 'city', name: 'Old', levels: [] }] }));
    expect(await loading).toBe(false);
    expect(setItem).not.toHaveBeenCalled();
  });

  it('keeps cleared instructor caches empty when pending reads and saves finish', async () => {
    const ready = pending<boolean>();
    vi.stubGlobal('fetch', async () => {
      await ready.promise;
      return json({ success: true, assignments: [], students: [email] });
    });
    const tasks = [fetchAdminOwnAssignments(email), fetchAdminRoster(email), saveAdminRoster(email, [])];
    clearAdminRosterCache(email);
    clearLocalAssignmentsCache('admin', email);
    ready.resolve(true);
    for (const result of await Promise.all(tasks)) expect(result.success).toBe(false);
    expect(setItem).not.toHaveBeenCalled();
  });

  it('rejects unconfirmed writes and never caches an unconfirmed roster', async () => {
    vi.stubGlobal('fetch', async () => new Response('<html>fallback</html>'));
    for (const result of await Promise.all([
      syncCurriculumToCloud([]), resetCurriculumToDefaultCloud(), syncAssignmentsToCloud([]), saveAdminRoster(email, [])
    ])) expect(result.success).toBe(false);
    vi.stubGlobal('fetch', async () => json({ success: true }));
    expect((await saveAdminRoster(email, [])).success).toBe(false);
    expect(setItem).not.toHaveBeenCalled();
  });

  it('checks the Super Admin role, expiry and dashboard structure before rendering', async () => {
    vi.stubGlobal('fetch', async () => json({ ...valid, success: true }));
    expect(await saSession()).toBe('unauthorized');
    expect((await saLogin('test', 'test')).success).toBe(false);
    expect(await saDashboard()).toMatchObject({ ok: false, unauthorized: false });
    vi.stubGlobal('fetch', async () => json({ ...valid, role: 'superadmin', expiresAt: 1 }));
    expect(await saSession()).toBe('unauthorized');
    vi.stubGlobal('fetch', async () => json({ ...valid, role: 'superadmin' }));
    expect(await saSession()).toBe('valid');
  });
});

describe('admin API persistence', () => {
  beforeEach(() => {
    vi.stubEnv('SUPABASE_URL', 'https://db.example.test');
    vi.stubEnv('VITE_SUPABASE_URL', 'https://client.example.test');
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'fake-service-key');
    vi.stubEnv('ADMIN_JWT_SECRET', 'teacher-unit-tests-only');
    vi.stubEnv('SUPER_ADMIN_JWT_SECRET', 'operations-unit-tests-only');
  });

  async function request(action: string, body?: object) {
    const tokenData = { sessionId: 'test', email, issuedAt: Date.now(), expiresAt: valid.expiresAt };
    const teacher = action === 'admin' || action === 'admin_manage';
    const handler = action === 'admin' ? curriculum : action === 'admin_manage' ? assignments : superadmin;
    const cookie = teacher
      ? 'aventura_admin_token=' + signAdminToken({ ...tokenData, userId: 'env-admin-01', role: 'admin' })
      : 'aventura_superadmin_token=' + signSuperAdminToken({ ...tokenData, role: 'superadmin' });
    const res = {
      code: 0, data: {} as Record<string, unknown>, setHeader: vi.fn(),
      status(code: number) { this.code = code; return this; },
      json(value: Record<string, unknown>) { this.data = value; }
    };
    await handler({ method: body ? 'POST' : 'GET', query: teacher ? { mode: action } : { action },
      url: '/api/admin/superadmin?action=' + action, headers: { cookie, 'content-type': 'application/json' }, body }, res);
    return res;
  }

  it('routes a longer Super Admin slug to the app and still checks the configured path', async () => {
    const route = vercelConfig.rewrites.find(rule => rule.destination === '/');
    expect(route).toBeDefined();
    const matches = new RegExp('^' + route!.source + '$');
    const configured = '/superadminfixture';
    expect(matches.test(configured)).toBe(true);
    expect(matches.test(configured + '/')).toBe(true);
    for (const reserved of ['/superadmin', '/superadmin/', '/superadmin/child', '/admin/login',
      '/admin/dashboard', '/api/admin/superadmin', '/assets/main.js', '/map', '/guide']) {
      expect(matches.test(reserved), reserved).toBe(false);
    }

    vi.stubEnv('SUPER_ADMIN_PATH', configured);
    vi.stubGlobal('fetch', async () => json([{ allowed: true, remaining_calls: 29, reset_in_seconds: 900 }]));
    for (const path of [configured, configured + '/', '/superadminother']) {
      expect(matches.test(path)).toBe(true);
      const res = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() };
      await superadmin({ method: 'GET', headers: {}, query: { action: 'check-path', path } }, res);
      const authorized = path === configured || path === configured + '/';
      expect(res.status).toHaveBeenCalledWith(authorized ? 200 : 404);
      expect(res.json).toHaveBeenCalledWith({ authorized });
    }
  });

  it.each(['admin', 'admin_manage', 'dashboard'])('reports an invalid DB response on %s', async action => {
    vi.stubGlobal('fetch', async () => json({ error: 'unexpected' }));
    expect((await request(action)).code).toBe(502);
  });

  it('does not report default curriculum when server configuration is missing', async () => {
    vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', '');
    expect((await request('admin')).code).toBe(503);
  });

  it('loads every dashboard page and accepts the result in the frontend', async () => {
    vi.stubGlobal('fetch', async (url: string) => {
      if (!url.includes('player_progress?select=')) return json([]);
      const offset = Number(new URL(url).searchParams.get('offset'));
      return Response.json([{ email: offset + '@example.test', role: 'user' }], {
        headers: { 'Content-Range': offset + '-' + offset + '/2' }
      });
    });
    const res = await request('dashboard');
    expect(res.code).toBe(200);
    expect(res.data.totalPlayers).toBe(2);
    vi.stubGlobal('fetch', async () => json(res.data));
    expect((await saDashboard()).ok).toBe(true);
  });

  it('ignores misattributed submission rows and surfaces a failed submission read', async () => {
    vi.stubEnv('PLAYER_SESSION_SECRET', 'test-only-student-session-secret');
    const student = 'student@example.test';
    const cookie = 'aventura_player_token=' + signPlayerSessionToken({
      kind: 'player-session', email: student, displayName: 'Test', userId: 's1',
      issuedAt: Date.now(), expiresAt: valid.expiresAt
    });
    let failed = false;
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.includes('like.roster_admin')) return json([{ id: 'roster_admin::' + email, data: [student] }]);
      if (url.includes('like.asg_admin')) return json([{ id: 'asg_admin::' + email, data: [{ id: 'task' }] }]);
      if (url.includes('like.asg_sub')) return failed ? json({}, 503) :
        json([{ data: { assignmentId: 'task', studentEmail: 'other@example.test' } }]);
      return json([]);
    });
    const res = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn() };
    await assignments({ method: 'GET', headers: { cookie } }, res);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      assignments: [expect.objectContaining({ id: 'task' })], submissions: {}
    }));
    failed = true;
    await assignments({ method: 'GET', headers: { cookie } }, res);
    expect(res.status).toHaveBeenLastCalledWith(502);
  });

  it('does not run cleanup when the database reports zero instructor deletions', async () => {
    const db = vi.fn(async () => new Response(null, { status: 204, headers: { 'Content-Range': '*/0' } }));
    vi.stubGlobal('fetch', db);
    expect((await request('remove-admin', { email })).code).toBe(404);
    expect(db).toHaveBeenCalledOnce();
  });

  it('stops account creation if the lookup fails', async () => {
    const db = vi.fn(async () => json({}, 503));
    vi.stubGlobal('fetch', db);
    expect((await request('create-admin', { email, password: 'Example-1234' })).code).toBe(502);
    expect(db).toHaveBeenCalledOnce();
  });

  it('audits instructor creation without logging the password', async () => {
    const db = vi.fn(async (_url: string, _init?: RequestInit) => json([]));
    vi.stubGlobal('fetch', db);
    expect((await request('create-admin', { email, password: 'Example-1234' })).code).toBe(200);
    expect(db.mock.calls.every(([url]) => url.startsWith('https://db.example.test/'))).toBe(true);
    const audit = db.mock.calls.find(([url]) => url.endsWith('/audit_log'));
    expect(JSON.parse(String(audit?.[1]?.body))).toMatchObject({ action: 'admin_created', target_id: email });
    expect(audit?.[1]?.body).not.toContain('password');
  });

  it.each(['read', 'write'])('reports incomplete cleanup after removal on a failed %s', async failure => {
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const write = init?.method === 'DELETE';
      return json([], url.includes('curriculum_content') && write === (failure === 'write') ? 503 : 200);
    });
    const res = await request('remove-admin', { email });
    expect(res.code).toBe(502);
    expect(res.data).toMatchObject({ removed: true, success: false });
  });
});
