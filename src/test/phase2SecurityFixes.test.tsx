// @ts-ignore Node built-in in Vitest test environment
import fs from 'node:fs';
// @ts-ignore Node built-in in Vitest test environment
import path from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { GameProvider, useGame } from '../context/GameContext';
import { AuthScreen } from '../components/AuthScreen';
import { AdminScreen } from '../components/AdminScreen';
import { LevelModal } from '../components/LevelModal';
import { getCityById, getQuestionById } from '../data/citiesData';
import { reconcileProgression } from '../data/citiesData';
import {
  areJsonValuesEqual,
  getActiveCurriculum,
  importCurriculumJson,
  saveCustomCurriculum,
  saveQuestion,
  validateQuestion,
  resetCurriculumToDefault,
  resetLocalCurriculumCache,
  isCustomCurriculumActive
} from '../services/adminCurriculumService';
import { formatVocabHintTranslation, getQuestionVocabHints } from '../utils/vocabHintHelper';
import playerHandler, { hashPasswordServer, verifyPasswordServer, signPlayerSessionToken } from '../../api/player';
import adminLoginHandler from '../../api/admin/login';
import adminSessionHandler from '../../api/admin/session';
import adminLogoutHandler from '../../api/admin/logout';
import superAdminHandler from '../../api/admin/superadmin';
import assignmentsHandler from '../../api/admin/assignments';
import curriculumHandler from '../../api/admin/curriculum';
import caminoChatHandler from '../../api/camino-chat';
import spanishTtsHandler from '../../api/spanish-tts';
import {
  requireAdmin,
  applyAdminCors,
  signAdminToken,
  signSuperAdminToken,
  signAdminPortalToken,
  ADMIN_PORTAL_COOKIE_NAME
} from '../../api/admin/requireAdmin';
import {
  checkAdminSessionServer,
  verifyAdminSessionServer,
  loginAdminWithKeyServer,
  loginAdminServer,
  getActiveAdminSession,
  isAdminAuthenticated,
  hasAdminPortalAccess,
  logoutAdmin
} from '../services/adminAuthService';
import { subscribeSubAdminChanges } from '../services/adminControlChannel';
import {
  clearLocalAssignmentsCache,
  fetchAdminOwnAssignments,
  fetchAdminRoster,
  fetchAdminSubmissions,
  getLocalAssignments,
  saveLocalAssignments
} from '../services/assignmentsService';
import { supabaseService } from '../services/supabaseClient';
import { authDatabaseService } from '../services/authDatabaseService';
import { handlePronunciationRequest } from '../../supabase/functions/assess-pronunciation/index';
import vercelJson from '../../vercel.json';

declare const process: any;
declare const Buffer: any;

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
      if (data && typeof data === 'string') {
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

describe('Phase 2 Security Audit Regression Suite (Findings 1-11)', () => {
  const originalEnv = { ...process.env };
  const adminSecret = 'test-admin-jwt-secret-key-at-least-32-chars!!';
  const playerSecret = 'test-player-session-secret-at-least-32-chars!!';

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      ADMIN_JWT_SECRET: adminSecret,
      PLAYER_SESSION_SECRET: playerSecret,
      ADMIN_EMAIL: 'rootadmin@aventura.es',
      ADMIN_ACCESS_KEY: 'ServerOnlyAdminKey2026!',
      ADMIN_SECRET_KEY: 'RootAdminSecret2026!',
      SUPER_ADMIN_USERNAME: 'master_sa',
      SUPER_ADMIN_PASSWORD: 'MasterSuperSecretPassword!',
      SUPER_ADMIN_JWT_SECRET: adminSecret,
      SUPABASE_URL: 'https://mockdb.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'mock-service-role-secret'
    };
    logoutAdmin();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('1. Critical: Student password recovery UI hides self-reset and backend strictly enforces admin + student-only rules', async () => {
    const html = renderToString(
      <GameProvider>
        <AuthScreen mode="login" onSwitchMode={() => {}} />
      </GameProvider>
    );
    expect(html).toContain('Forgot password? Contact your administrator for assistance.');
    expect(html).not.toContain('Reset Password &amp; Restart');

    const studentHash = await hashPasswordServer('oldStudentPass123');
    const adminHash = await hashPasswordServer('oldAdminPass123');
    const dbRows: Record<string, any> = {
      'carlos@college.edu': {
        id: 'usr_carlos',
        email: 'carlos@college.edu',
        display_name: 'Carlos',
        password_hash: studentHash,
        role: 'user',
        progress: { stats: { xp: 880, coins: 600, level: 3 }, unlockedCityIds: ['madrid'] }
      },
      'teacher@college.edu': {
        id: 'adm_teacher',
        email: 'teacher@college.edu',
        display_name: 'Teacher',
        password_hash: adminHash,
        role: 'admin',
        progress: {}
      },
      'sa@college.edu': {
        id: 'usr_sa',
        email: 'sa@college.edu',
        display_name: 'SuperAdmin',
        password_hash: adminHash,
        role: 'superadmin',
        progress: {}
      }
    };

    const rateBuckets = new Map<string, number>();
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: any) => {
      const u = String(url);
      if (u.includes('/rest/v1/rpc/check_action_rate_limit')) {
        const body = JSON.parse(init.body);
        const key = `${body.p_api_name}::${body.p_bucket_key}`;
        const next = (rateBuckets.get(key) || 0) + 1;
        rateBuckets.set(key, next);
        return {
          ok: true,
          json: async () => [{
            allowed: next <= body.p_max_requests,
            current_count: next,
            remaining_calls: Math.max(0, body.p_max_requests - next),
            reset_in_seconds: body.p_window_seconds
          }]
        } as any;
      }
      if (u.includes('/rest/v1/gemini_rate_limits') && init?.method === 'DELETE') {
        return { ok: true } as any;
      }
      if (u.includes('/rest/v1/player_progress') && (!init?.method || init.method === 'GET')) {
        const match = decodeURIComponent(u).match(/email=eq\.([^&]+)/);
        const em = match?.[1] || '';
        return { ok: true, json: async () => (dbRows[em] ? [dbRows[em]] : []) } as any;
      }
      if (u.includes('/rest/v1/player_progress') && init?.method === 'PATCH') {
        const match = decodeURIComponent(u).match(/email=eq\.([^&]+)/);
        const em = match?.[1] || '';
        const patch = JSON.parse(init.body);
        if (dbRows[em]) {
          dbRows[em] = { ...dbRows[em], ...patch };
        }
        return { ok: true } as any;
      }
      return { ok: true, json: async () => [] } as any;
    }));

    // (a) Unauthenticated legacy reset_password rejected (403) and leaves hash unchanged
    const unauthSelfReset = createMockRes();
    await playerHandler({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: { action: 'reset_password', email: 'carlos@college.edu', newPassword: 'hackedPassword1' }
    }, unauthSelfReset);
    expect(unauthSelfReset.statusCode).toBe(403);
    expect(dbRows['carlos@college.edu'].password_hash).toBe(studentHash);

    // (b) Unauthenticated admin_reset_student_password rejected (401)
    const unauthAdminReset = createMockRes();
    await playerHandler({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: {
        action: 'admin_reset_student_password',
        studentEmail: 'carlos@college.edu',
        verifiedStudentName: 'Carlos',
        newPassword: 'newStudentPass123',
        identityVerified: true
      }
    }, unauthAdminReset);
    expect(unauthAdminReset.statusCode).toBe(401);

    // (c) Student cookie attempting admin_reset_student_password rejected (401)
    const studentCookie = `aventura_player_token=${encodeURIComponent(signPlayerSessionToken({
      kind: 'player-session',
      userId: 'usr_carlos',
      email: 'carlos@college.edu',
      displayName: 'Carlos',
      issuedAt: Date.now(),
      expiresAt: Date.now() + 60_000
    }))}`;
    const unauthorizedStudentCall = createMockRes();
    await playerHandler({
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: studentCookie },
      body: {
        action: 'admin_reset_student_password',
        studentEmail: 'carlos@college.edu',
        verifiedStudentName: 'Carlos',
        newPassword: 'newStudentPass123',
        identityVerified: true
      }
    }, unauthorizedStudentCall);
    expect(unauthorizedStudentCall.statusCode).toBe(401);

    // Prepare regular Teacher / Sub-Admin cookie and Master Admin (superadmin) cookie
    const adminToken = signAdminToken({
      sessionId: 'sess-adm-1',
      userId: 'adm_teacher',
      email: 'teacher@college.edu',
      role: 'admin',
      issuedAt: Date.now(),
      expiresAt: Date.now() + 60_000
    });
    const adminCookie = `aventura_admin_token=${encodeURIComponent(adminToken)}`;

    const superAdminToken = signSuperAdminToken({
      sessionId: 'sess-sa-1',
      email: 'root-master',
      role: 'superadmin',
      issuedAt: Date.now(),
      expiresAt: Date.now() + 60_000
    });
    const superAdminCookie = `aventura_superadmin_token=${encodeURIComponent(superAdminToken)}`;

    // (c2) Regular Teacher / Sub-Admin cookie attempting admin_reset_student_password MUST be rejected (403)
    const teacherResetAttempt = createMockRes();
    await playerHandler({
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: {
        action: 'admin_reset_student_password',
        studentEmail: 'carlos@college.edu',
        verifiedStudentName: 'Carlos',
        newPassword: 'teacherCannotReset123',
        identityVerified: true
      }
    }, teacherResetAttempt);
    expect(teacherResetAttempt.statusCode).toBe(403);
    expect(dbRows['carlos@college.edu'].password_hash).toBe(studentHash);

    // (d) Master Admin attempting to reset an admin/superadmin/root admin account is strictly blocked (403)
    for (const target of [
      { studentEmail: 'teacher@college.edu', verifiedStudentName: 'Teacher' },
      { studentEmail: 'sa@college.edu', verifiedStudentName: 'SuperAdmin' },
      { studentEmail: 'rootadmin@aventura.es', verifiedStudentName: 'Root' }
    ]) {
      const targetRes = createMockRes();
      await playerHandler({
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: superAdminCookie },
        body: {
          action: 'admin_reset_student_password',
          ...target,
          newPassword: 'compromisedPassword123',
          identityVerified: true
        }
      }, targetRes);
      expect(targetRes.statusCode).toBe(403);
    }
    expect(dbRows['teacher@college.edu'].password_hash).toBe(adminHash);
    expect(dbRows['sa@college.edu'].password_hash).toBe(adminHash);

    // (e) Mismatched student identity rejected (403)
    const wrongIdentityRes = createMockRes();
    await playerHandler({
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: superAdminCookie },
      body: {
        action: 'admin_reset_student_password',
        studentEmail: 'carlos@college.edu',
        verifiedStudentName: 'WrongName',
        newPassword: 'newStudentPass123',
        identityVerified: true
      }
    }, wrongIdentityRes);
    expect(wrongIdentityRes.statusCode).toBe(403);

    // (f) Master Admin via /api/player + verified student identity succeeds (200), uses scrypt, preserves XP, rotates password
    const okResetRes = createMockRes();
    await playerHandler({
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: superAdminCookie },
      body: {
        action: 'admin_reset_student_password',
        studentEmail: 'carlos@college.edu',
        verifiedStudentName: 'Carlos',
        newPassword: 'VerifiedNewPass2026!',
        identityVerified: true
      }
    }, okResetRes);
    expect(okResetRes.statusCode).toBe(200);
    expect(okResetRes.jsonBody.success).toBe(true);
    expect(dbRows['carlos@college.edu'].password_hash.startsWith('scrypt$')).toBe(true);
    expect(dbRows['carlos@college.edu'].progress.stats.xp).toBe(880);

    // (g) Master Admin via /api/admin/superadmin?action=reset-student-password also rotates password cleanly
    const saEndpointResetRes = createMockRes();
    await superAdminHandler({
      method: 'POST',
      url: '/api/admin/superadmin?action=reset-student-password',
      query: { action: 'reset-student-password' },
      headers: { 'content-type': 'application/json', cookie: superAdminCookie },
      body: {
        studentEmail: 'carlos@college.edu',
        verifiedStudentName: 'Carlos',
        newPassword: 'MasterResetSecondPass2026!',
        identityVerified: true
      }
    }, saEndpointResetRes);
    expect(saEndpointResetRes.statusCode).toBe(200);
    expect(saEndpointResetRes.jsonBody.success).toBe(true);

    const oldCheck = await verifyPasswordServer('oldStudentPass123', dbRows['carlos@college.edu'].password_hash);
    const prevCheck = await verifyPasswordServer('VerifiedNewPass2026!', dbRows['carlos@college.edu'].password_hash);
    const newCheck = await verifyPasswordServer('MasterResetSecondPass2026!', dbRows['carlos@college.edu'].password_hash);
    expect(oldCheck.valid).toBe(false);
    expect(prevCheck.valid).toBe(false);
    expect(newCheck.valid).toBe(true);
  });

  it('2. High: Rejects forged student XP, coins, unlocks, completed levels/bosses on register and PUT /api/player', async () => {
    const dbRows: Record<string, any> = {
      'aniket@college.edu': {
        id: 'usr_aniket',
        email: 'aniket@college.edu',
        display_name: 'Aniket',
        role: 'user',
        progress: {
          stats: { coins: 250, xp: 0, level: 1, streak: 1, lives: 3, maxLives: 3 },
          unlockedCityIds: ['madrid'],
          completedLevels: {},
          completedBosses: {},
          rewardedQuestionFirstTries: [],
          rewardedDialogueIds: [],
          rewardedCityCompletionIds: [],
          festivalVisitedStalls: [],
          completedStudyDays: []
        }
      }
    };

    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: any) => {
      const u = String(url);
      if (u.includes('/rest/v1/rpc/check_action_rate_limit')) {
        return {
          ok: true,
          json: async () => [{ allowed: true, current_count: 1, remaining_calls: 9, reset_in_seconds: 60 }]
        } as any;
      }
      if (u.includes('/rest/v1/player_progress') && (!init?.method || init.method === 'GET')) {
        const match = decodeURIComponent(u).match(/email=eq\.([^&]+)/);
        const em = match?.[1] || '';
        return { ok: true, json: async () => (dbRows[em] ? [dbRows[em]] : []) } as any;
      }
      if (u.includes('/rest/v1/player_progress') && init?.method === 'PATCH') {
        const patch = JSON.parse(init.body);
        const row = dbRows['aniket@college.edu'];
        expect(init.headers.Prefer).toBe('return=representation');
        if (u.includes('updated_at=is.null')) {
          // A different device wrote a review item after our SELECT.
          row.updated_at = '2026-10-06T01:00:00.000Z';
          row.progress.incorrectQuestions = { quiz: { questionId: 'quiz', mastered: false } };
          return { ok: true, json: async () => [] } as any;
        }
        expect(decodeURIComponent(u)).toContain('updated_at=eq.' + row.updated_at);
        row.progress = patch.progress;
        return { ok: true, json: async () => [{ id: row.id }] } as any;
      }
      return { ok: true, json: async () => [] } as any;
    }));

    // Registration rejects forged starter progress
    const forgedRegRes = createMockRes();
    await playerHandler({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: {
        action: 'register',
        email: 'cheater@college.edu',
        password: 'ValidPassword123',
        displayName: 'Cheater',
        progress: { stats: { coins: 99999, xp: 50000 }, unlockedCityIds: ['madrid', 'santiago'] }
      }
    }, forgedRegRes);
    expect(forgedRegRes.statusCode).toBe(400);

    const aniketCookie = `aventura_player_token=${encodeURIComponent(signPlayerSessionToken({
      kind: 'player-session',
      userId: 'usr_aniket',
      email: 'aniket@college.edu',
      displayName: 'Aniket',
      issuedAt: Date.now(),
      expiresAt: Date.now() + 60_000
    }))}`;

    // Forged payloads rejected (400)
    const forgedPayloads = [
      { stats: { coins: 50000, xp: 0, level: 1 } },
      { stats: { coins: 250, xp: 15000, level: 51 } },
      { stats: { coins: 250, xp: 0, level: 99 } },
      { stats: { coins: 250, xp: 0, level: 1 }, unlockedCityIds: ['madrid', 'toledo'] },
      {
        stats: { coins: 250, xp: 50, level: 1 },
        completedLevels: { 'santiago-1': { stars: 3, scorePercent: 100 } }
      },
      {
        stats: { coins: 250, xp: 200, level: 1 },
        completedBosses: { madrid: { scorePercent: 100, passed: true } }
      }
    ];

    for (const payload of forgedPayloads) {
      const res = createMockRes();
      await playerHandler({
        method: 'PUT',
        headers: { 'content-type': 'application/json', cookie: aniketCookie },
        body: { progress: payload }
      }, res);
      expect(res.statusCode).toBe(400);
    }

    // Valid incremental update succeeds and server recomputes level/unlocks
    const validPut = createMockRes();
    await playerHandler({
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: aniketCookie },
      body: {
        progress: {
          stats: { coins: 350, xp: 65, level: 1, streak: 1, lives: 3, maxLives: 3 },
          unlockedCityIds: ['madrid'],
          completedLevels: { 'madrid-1': { stars: 3, scorePercent: 100, firstTryPerfect: true } },
          rewardedQuestionFirstTries: ['m1-q1']
        }
      }
    }, validPut);
    expect(validPut.statusCode).toBe(200);
    expect(validPut.jsonBody.progress.incorrectQuestions.quiz).toMatchObject({ mastered: false });
    expect(validPut.jsonBody.progress.unlockedCityIds).toEqual(['madrid']);
    expect(validPut.jsonBody.progress.stats.level).toBe(1);
    expect(dbRows['aniket@college.edu'].progress.stats.coins).toBe(350);
  });

  it('3. High: Atomic DB login lockout stops concurrent brute-force requests without race condition', async () => {
    const hash = await hashPasswordServer('realPass123');
    const counters = new Map<string, number>();

    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: any) => {
      const u = String(url);
      if (u.includes('/rest/v1/rpc/check_action_rate_limit')) {
        const body = JSON.parse(init.body);
        const key = `${body.p_api_name}::${body.p_bucket_key}`;
        const cur = counters.get(key) || 0;
        const next = cur <= body.p_max_requests ? cur + 1 : cur;
        counters.set(key, next);
        return {
          ok: true,
          json: async () => [{
            allowed: next <= body.p_max_requests,
            current_count: Math.min(next, body.p_max_requests),
            remaining_calls: Math.max(0, body.p_max_requests - next),
            reset_in_seconds: body.p_window_seconds
          }]
        } as any;
      }
      if (u.includes('/rest/v1/player_progress')) {
        return {
          ok: true,
          json: async () => [{
            id: 'usr_1',
            email: 'victim@college.edu',
            display_name: 'Victim',
            password_hash: hash,
            role: 'user',
            progress: {}
          }]
        } as any;
      }
      return { ok: true, json: async () => [] } as any;
    }));

    // Fire 8 concurrent wrong-password attempts simultaneously -> strictly 5 rejected as 401, 3 locked out as 429
    const responses = await Promise.all(
      Array.from({ length: 8 }, () => {
        const r = createMockRes();
        return playerHandler({
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-real-ip': '203.0.113.5' },
          body: { action: 'login', email: 'victim@college.edu', password: 'wrong' }
        }, r).then(() => r);
      })
    );

    const statusCounts = responses.reduce<Record<number, number>>((acc, r) => {
      acc[r.statusCode] = (acc[r.statusCode] || 0) + 1;
      return acc;
    }, {});
    expect(statusCounts[401]).toBe(5);
    expect(statusCounts[429]).toBe(3);

    // Concurrent admin login lockout also triggers at >10 attempts via atomic RPC (requires valid Layer-1 portal cookie)
    const testPortalToken = signAdminPortalToken({
      sessionId: 'portal-rate-test',
      purpose: 'admin-portal-gate',
      issuedAt: Date.now(),
      expiresAt: Date.now() + 60_000
    });
    const portalCookieHeader = `${ADMIN_PORTAL_COOKIE_NAME}=${encodeURIComponent(testPortalToken)}`;
    const adminResponses = await Promise.all(
      Array.from({ length: 12 }, () => {
        const r = createMockRes();
        return adminLoginHandler({
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-real-ip': '203.0.113.9',
            cookie: portalCookieHeader
          },
          body: { email: 'rootadmin@aventura.es', password: 'wrongAdminPass' }
        }, r).then(() => r);
      })
    );
    expect(adminResponses.filter(r => r.statusCode === 429).length).toBe(2);

    // Fails closed (503) when DB rate limit RPC fails
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500 }) as any));
    const failClosedLogin = createMockRes();
    await playerHandler({
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: { action: 'login', email: 'victim@college.edu', password: 'realPass123' }
    }, failClosedLogin);
    expect(failClosedLogin.statusCode).toBe(503);
  });

  it('4. High: Admin login blocks non-admin fallthrough and requireAdmin fails closed when DB check fails', async () => {
    const hash = await hashPasswordServer('RootAdminSecret2026!');

    // DB record has role === 'user' matching expected root email -> MUST NOT fall through to ADMIN_SECRET_KEY!
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: any) => {
      const u = String(url);
      if (u.includes('/rest/v1/rpc/check_action_rate_limit')) {
        return { ok: true, json: async () => [{ allowed: true, current_count: 1, remaining_calls: 9, reset_in_seconds: 900 }] } as any;
      }
      if (u.includes('/rest/v1/player_progress')) {
        return {
          ok: true,
          json: async () => [{
            id: 'usr_demoted',
            email: 'rootadmin@aventura.es',
            password_hash: hash,
            role: 'user'
          }]
        } as any;
      }
      if (u.includes('/rest/v1/audit_log') && init?.method === 'POST') return { ok: true } as any;
      return { ok: true, json: async () => [] } as any;
    }));

    const fallthroughPortalToken = signAdminPortalToken({
      sessionId: 'portal-fallthrough',
      purpose: 'admin-portal-gate',
      issuedAt: Date.now(),
      expiresAt: Date.now() + 60_000
    });
    const fallthroughRes = createMockRes();
    await adminLoginHandler({
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: `${ADMIN_PORTAL_COOKIE_NAME}=${encodeURIComponent(fallthroughPortalToken)}`
      },
      body: { email: 'rootadmin@aventura.es', password: 'RootAdminSecret2026!' }
    }, fallthroughRes);
    expect(fallthroughRes.statusCode).toBe(401);

    // DB-backed admin token revoked in DB -> 403 + cookie cleared
    const subToken = signAdminToken({
      sessionId: 's-sub',
      userId: 'sub-adm-1',
      email: 'sub@college.edu',
      role: 'admin',
      issuedAt: Date.now(),
      expiresAt: Date.now() + 60_000
    });
    const revokedRes = createMockRes();
    const revokedResult = await requireAdmin(
      { headers: { cookie: `aventura_admin_token=${encodeURIComponent(subToken)}` } },
      revokedRes
    );
    expect(revokedResult).toBeNull();
    expect(revokedRes.statusCode).toBe(403);
    expect(String(revokedRes.headers['set-cookie'])).toContain('Max-Age=0');

    // DB unavailable -> fail closed (503), NOT allowed!
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('DB timeout');
    }));
    const dbDownRes = createMockRes();
    const dbDownResult = await requireAdmin(
      { headers: { cookie: `aventura_admin_token=${encodeURIComponent(subToken)}` } },
      dbDownRes
    );
    expect(dbDownResult).toBeNull();
    expect(dbDownRes.statusCode).toBe(503);

    // Browser verifyAdminSessionServer returns false (never falls back to sessionStorage) when offline
    const origWindow = (globalThis as any).window;
    const fakeStore = new Map<string, string>([
      ['aventura_admin_session_token_v1', JSON.stringify({ token: 'fake', email: 'x@y.es', expiresAt: Date.now() + 999999 })],
      ['aventura_admin_portal_access_v1', 'granted']
    ]);
    (globalThis as any).window = {
      location: { search: '?key=espanavit2029' },
      sessionStorage: {
        getItem: (k: string) => fakeStore.get(k) || null,
        setItem: (k: string, v: string) => fakeStore.set(k, v),
        removeItem: (k: string) => fakeStore.delete(k)
      }
    };
    try {
      expect(isAdminAuthenticated()).toBe(false);
      vi.stubEnv('VITE_ADMIN_ACCESS_KEY', 'legacyClientKeyIgnored');
      expect(hasAdminPortalAccess()).toBe(false);
      expect(await verifyAdminSessionServer()).toBe(false);
    } finally {
      (globalThis as any).window = origWindow;
      vi.unstubAllEnvs();
    }
  });

  it('5. High: Admin control channel rejects spoofed broadcasts and unverified revocations', async () => {
    const channels: any[] = [];
    const origBC = (globalThis as any).BroadcastChannel;
    const origWin = (globalThis as any).window;

    class MockBroadcastChannel {
      onmessage: ((e: any) => void) | null = null;
      constructor() {
        channels.push(this);
      }
      postMessage(data: any) {
        for (const ch of channels) {
          if (ch.onmessage) ch.onmessage({ data });
        }
      }
      close() {}
    }

    (globalThis as any).window = {};
    (globalThis as any).BroadcastChannel = MockBroadcastChannel;

    try {
      const received: any[] = [];
      let serverSessionStillValid = true;
      const unsub = subscribeSubAdminChanges(
        'sub@college.edu',
        (evt) => received.push(evt),
        async () => serverSessionStillValid
      );

      // 1. Spoofed revocation while server says session is still valid -> ignored
      channels[0].postMessage({ email: 'sub@college.edu', action: 'revoked', ts: Date.now() });
      await new Promise(r => setTimeout(r, 15));
      expect(received.length).toBe(0);

      // 2. Spoofed invalid action / wrong admin / stale timestamp -> ignored
      channels[0].postMessage({ email: 'sub@college.edu', action: 'promote_superadmin', ts: Date.now() });
      channels[0].postMessage({ email: 'other@college.edu', action: 'revoked', ts: Date.now() });
      channels[0].postMessage({ email: 'sub@college.edu', action: 'updated', ts: Date.now() - 120_000 });
      await new Promise(r => setTimeout(r, 15));
      expect(received.length).toBe(0);

      // 3. Real revocation verified by server -> delivered cleanly
      serverSessionStillValid = false;
      channels[0].postMessage({ email: 'sub@college.edu', action: 'revoked', ts: Date.now() });
      await new Promise(r => setTimeout(r, 15));
      expect(received.length).toBe(1);
      expect(received[0].action).toBe('revoked');
      unsub();
    } finally {
      (globalThis as any).BroadcastChannel = origBC;
      (globalThis as any).window = origWin;
    }
  });

  it('6. High/Medium: Pronunciation Edge Function & /api/spanish-tts enforce auth, DB rate limits, CORS allowlist, and safe errors', async () => {
    const edgeEnv = {
      get: (k: string) => ({
        PLAYER_SESSION_SECRET: playerSecret,
        ADMIN_JWT_SECRET: adminSecret,
        SUPABASE_URL: 'https://mockdb.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'mock-service',
        AZURE_SPEECH_KEY: 'mock-azure-key',
        AZURE_SPEECH_REGION: 'eastus'
      } as Record<string, string>)[k]
    };

    // Unauthenticated or spoofed Bearer rejected 401
    const spoofReq = new Request('https://mockdb.supabase.co/functions/v1/assess-pronunciation', {
      method: 'POST',
      headers: {
        authorization: 'Bearer spoofed-unverified-token-string-1234567890',
        origin: 'https://espanolapp.vercel.app'
      }
    });
    const spoofRes = await handlePronunciationRequest(spoofReq, edgeEnv);
    expect(spoofRes.status).toBe(401);
    expect(spoofRes.headers.get('access-control-allow-origin')).toBe('https://espanolapp.vercel.app');

    // Untrusted Origin preflight rejected 403 and no wildcard '*'
    const badCorsRes = await handlePronunciationRequest(
      new Request('https://mockdb.supabase.co/functions/v1/assess-pronunciation', {
        method: 'OPTIONS',
        headers: { origin: 'https://evil-site.example' }
      }),
      edgeEnv
    );
    expect(badCorsRes.status).toBe(403);
    expect(badCorsRes.headers.get('access-control-allow-origin')).toBeNull();

    // Valid signed session hits DB rate limit (15 allowed, 16th returns 429) and never uses Bearer hash
    let pronCalls = 0;
    const seenBuckets = new Set<string>();
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: any) => {
      const u = String(url);
      if (u.includes('/rest/v1/rpc/check_action_rate_limit')) {
        const b = JSON.parse(init.body);
        seenBuckets.add(b.p_bucket_key);
        if (b.p_api_name === 'pronunciation_user') pronCalls += 1;
        return {
          ok: true,
          json: async () => [{
            allowed: pronCalls <= 15,
            current_count: pronCalls,
            remaining_calls: Math.max(0, 15 - pronCalls),
            reset_in_seconds: 60
          }]
        } as any;
      }
      return { ok: false, status: 500 } as any;
    }));

    const signedCookie = `aventura_player_token=${encodeURIComponent(signPlayerSessionToken({
      kind: 'player-session',
      userId: 'u1',
      email: 'student@college.edu',
      displayName: 'Student',
      issuedAt: Date.now(),
      expiresAt: Date.now() + 60_000
    }))}`;

    for (let i = 1; i <= 15; i++) {
      const res = await handlePronunciationRequest(
        new Request('https://mockdb.supabase.co/functions/v1/assess-pronunciation', {
          method: 'POST',
          headers: { cookie: signedCookie, 'content-type': 'application/json' }
        }),
        edgeEnv
      );
      expect(res.status).toBe(400); // passed auth & rate limit, stopped cleanly at content-type validation
    }
    const limitedRes = await handlePronunciationRequest(
      new Request('https://mockdb.supabase.co/functions/v1/assess-pronunciation', {
        method: 'POST',
        headers: { cookie: signedCookie, 'content-type': 'application/json' }
      }),
      edgeEnv
    );
    expect(limitedRes.status).toBe(429);
    expect(seenBuckets.has('pron_user:student@college.edu')).toBe(true);

    // Fails closed (503) when DB RPC unavailable
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503 }) as any));
    const downEdgeRes = await handlePronunciationRequest(
      new Request('https://mockdb.supabase.co/functions/v1/assess-pronunciation', {
        method: 'POST',
        headers: { cookie: signedCookie, 'content-type': 'application/json' }
      }),
      edgeEnv
    );
    expect(downEdgeRes.status).toBe(503);

    // /api/spanish-tts enforces DB rate limiting & blocks excessive callers (429 / 503)
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true,
      json: async () => [{ allowed: false, current_count: 41, remaining_calls: 0, reset_in_seconds: 45 }]
    }) as any));
    const ttsLimited = createMockRes();
    await spanishTtsHandler({
      method: 'GET',
      url: '/api/spanish-tts?text=hola&lang=es-ES',
      headers: { origin: 'https://espanolapp.vercel.app' }
    }, ttsLimited);
    expect(ttsLimited.statusCode).toBe(429);
    expect(ttsLimited.headers['retry-after']).toBe('45');

    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500 }) as any));
    const ttsDown = createMockRes();
    await spanishTtsHandler({
      method: 'GET',
      url: '/api/spanish-tts?text=hola&lang=es-ES',
      headers: { origin: 'https://espanolapp.vercel.app' }
    }, ttsDown);
    expect(ttsDown.statusCode).toBe(503);
  });

  it('7. Medium: CORS allowlist rejects Host-header reflection across admin, chat, and TTS endpoints', async () => {
    const spoofedHeaders = {
      origin: 'https://attacker-spoof.com',
      host: 'attacker-spoof.com'
    };

    const adminRes = createMockRes();
    applyAdminCors({ headers: spoofedHeaders }, adminRes, 'GET, OPTIONS');
    expect(adminRes.headers['access-control-allow-origin']).toBeUndefined();

    const chatRes = createMockRes();
    await caminoChatHandler({ method: 'OPTIONS', headers: spoofedHeaders }, chatRes);
    expect(chatRes.headers['access-control-allow-origin']).toBeUndefined();

    const ttsRes = createMockRes();
    await spanishTtsHandler({ method: 'OPTIONS', headers: spoofedHeaders }, ttsRes);
    expect(ttsRes.headers['access-control-allow-origin']).toBeUndefined();

    const okAdminRes = createMockRes();
    applyAdminCors({ headers: { origin: 'https://espanolapp.vercel.app', host: 'evil.com' } }, okAdminRes, 'GET');
    expect(okAdminRes.headers['access-control-allow-origin']).toBe('https://espanolapp.vercel.app');
  });

  it('8. High/Medium: Superadmin aggregates/cleans isolated rows, sanitizes DB errors, and rosters avoid shared row race', async () => {
    const deletedFilters: string[] = [];
    const savedRows: Record<string, any> = {};

    // Superadmin login rate-limit check -> blocked on DB error (503) & 9th attempt (429)
    let saAttempts = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: any) => {
      const u = String(url);
      if (u.includes('/rest/v1/rpc/check_action_rate_limit')) {
        saAttempts += 1;
        return {
          ok: true,
          json: async () => [{ allowed: saAttempts <= 8, current_count: saAttempts, remaining_calls: 0, reset_in_seconds: 900 }]
        } as any;
      }
      return { ok: true, json: async () => [] } as any;
    }));
    for (let i = 0; i < 8; i++) {
      const r = createMockRes();
      await superAdminHandler({
        method: 'POST',
        url: '/api/admin/superadmin?action=login',
        query: { action: 'login' },
        headers: { 'content-type': 'application/json' },
        body: { username: 'wrong', password: 'wrong' }
      }, r);
      expect(r.statusCode).toBe(401);
    }
    const saBlocked = createMockRes();
    await superAdminHandler({
      method: 'POST',
      url: '/api/admin/superadmin?action=login',
      query: { action: 'login' },
      headers: { 'content-type': 'application/json' },
      body: { username: 'wrong', password: 'wrong' }
    }, saBlocked);
    expect(saBlocked.statusCode).toBe(429);

    // Mint valid superadmin token directly via login success mock
    saAttempts = 0;
    const saLoginOk = createMockRes();
    await superAdminHandler({
      method: 'POST',
      url: '/api/admin/superadmin?action=login',
      query: { action: 'login' },
      headers: { 'content-type': 'application/json' },
      body: { username: 'master_sa', password: 'MasterSuperSecretPassword!' }
    }, saLoginOk);
    expect(saLoginOk.statusCode).toBe(200);
    const saCookie = String(saLoginOk.headers['set-cookie']).split(';')[0];

    // Verify dashboard merges isolated rows & remove-admin cleans up isolated rows
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: any) => {
      const u = String(url);
      if (init?.method === 'DELETE') {
        deletedFilters.push(decodeURIComponent(u));
        return { ok: true } as any;
      }
      if (u.includes('id=like.roster_admin::*')) {
        return { ok: true, json: async () => [{ id: 'roster_admin::sub@edu.es', data: ['stu@edu.es'] }] } as any;
      }
      if (u.includes('id=like.asg_admin::*') || u.includes('asg_admin%3A%3Asub%40edu.es')) {
        return {
          ok: true,
          json: async () => [{ id: 'asg_admin::sub@edu.es', data: [{ id: 'asg-sub-1', title: 'T1', type: 'mcq', createdBy: 'sub@edu.es', questions: [] }] }]
        } as any;
      }
      if (u.includes('id=like.asg_sub::*')) {
        return {
          ok: true,
          json: async () => [{ id: 'asg_sub::asg-sub-1::stu@edu.es', data: { studentEmail: 'stu@edu.es', autoScore: 1 } }]
        } as any;
      }
      if (u.includes('id=like.curr_admin::*')) {
        return { ok: true, json: async () => [{ id: 'curr_admin::sub@edu.es', data: [{ id: 'madrid' }] }] } as any;
      }
      if (u.includes('player_progress?role=eq.admin')) {
        return { ok: true, json: async () => [{ id: 'a1', email: 'sub@edu.es', display_name: 'Sub', role: 'admin' }] } as any;
      }
      if (u.includes('player_progress?select=')) {
        return { ok: true, json: async () => [{ id: 'a1', email: 'sub@edu.es', role: 'admin' }, { id: 's1', email: 'stu@edu.es', role: 'user' }] } as any;
      }
      if (u.includes('curriculum_content') && init?.method === 'POST') {
        const parsed = JSON.parse(init.body);
        savedRows[parsed.id] = parsed;
        return { ok: true } as any;
      }
      if (u.includes('player_progress') && init?.method === 'POST') {
        return { ok: false, status: 500, text: async () => 'SENSITIVE SQL DETAIL constraint xyz' } as any;
      }
      return { ok: true, json: async () => [] } as any;
    }));

    const dashRes = createMockRes();
    await superAdminHandler({
      method: 'GET',
      url: '/api/admin/superadmin?action=dashboard',
      query: { action: 'dashboard' },
      headers: { cookie: saCookie }
    }, dashRes);
    expect(dashRes.statusCode).toBe(200);
    expect(dashRes.jsonBody.admins[0].roster).toEqual(['stu@edu.es']);
    expect(dashRes.jsonBody.admins[0].assignments.length).toBe(1);
    expect(dashRes.jsonBody.admins[0].assignments[0].submissionCount).toBe(1);
    expect(dashRes.jsonBody.admins[0].curriculumEditCount).toBe(1);

    // create-admin error does not expose raw DB SQL error text
    const createErrRes = createMockRes();
    await superAdminHandler({
      method: 'POST',
      url: '/api/admin/superadmin?action=create-admin',
      query: { action: 'create-admin' },
      headers: { cookie: saCookie, 'content-type': 'application/json' },
      body: { email: 'newsub@edu.es', password: 'Password123!' }
    }, createErrRes);
    expect(createErrRes.statusCode).toBe(500);
    expect(JSON.stringify(createErrRes.jsonBody)).not.toContain('SENSITIVE SQL');

    // remove-admin deletes isolated rows for sub@edu.es
    const removeRes = createMockRes();
    await superAdminHandler({
      method: 'POST',
      url: '/api/admin/superadmin?action=remove-admin',
      query: { action: 'remove-admin' },
      headers: { cookie: saCookie, 'content-type': 'application/json' },
      body: { email: 'sub@edu.es' }
    }, removeRes);
    expect(removeRes.statusCode).toBe(200);
    expect(deletedFilters.some(d => d.includes('roster_admin::sub@edu.es'))).toBe(true);
    expect(deletedFilters.some(d => d.includes('curr_admin::sub@edu.es'))).toBe(true);
    expect(deletedFilters.some(d => d.includes('asg_admin::sub@edu.es'))).toBe(true);
    expect(deletedFilters.some(d => d.includes('asg_sub::asg-sub-1::*'))).toBe(true);

    // Concurrent admin roster saves go to isolated per-admin rows, never shared admin_teachership_rosters
    const admAToken = signAdminToken({ sessionId: 'sA', userId: 'env-admin-01', email: 'a@edu.es', role: 'admin', issuedAt: Date.now(), expiresAt: Date.now() + 60_000 });
    const rosterRes = createMockRes();
    await assignmentsHandler({
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: `aventura_admin_token=${encodeURIComponent(admAToken)}` },
      body: { action: 'save_roster', students: ['stu@edu.es'] }
    }, rosterRes);
    expect(rosterRes.statusCode).toBe(200);
    expect(savedRows['roster_admin::a@edu.es']).toBeDefined();
    expect(savedRows['admin_teachership_rosters']).toBeUndefined();

    // Server-side SUPER_ADMIN_PATH check never leaks path in client JS and rejects probes
    process.env.SUPER_ADMIN_PATH = '/custom-master-console-99';
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).includes('/rest/v1/rpc/check_action_rate_limit')) {
        return { ok: true, json: async () => [{ allowed: true, current_count: 1, remaining_calls: 29, reset_in_seconds: 900 }] } as any;
      }
      return { ok: true, json: async () => [] } as any;
    }));
    const probeSuperAdminRes = createMockRes();
    await superAdminHandler({
      method: 'GET',
      url: '/api/admin/superadmin?action=check-path&path=/superadmin',
      query: { action: 'check-path', path: '/superadmin' },
      headers: { 'x-real-ip': '203.0.113.55' }
    }, probeSuperAdminRes);
    expect(probeSuperAdminRes.statusCode).toBe(404);
    expect(probeSuperAdminRes.jsonBody.authorized).toBe(false);

    const probeWrongPathRes = createMockRes();
    await superAdminHandler({
      method: 'GET',
      url: '/api/admin/superadmin?action=check-path&path=/wrong-admin-probe',
      query: { action: 'check-path', path: '/wrong-admin-probe' },
      headers: { 'x-real-ip': '203.0.113.55' }
    }, probeWrongPathRes);
    expect(probeWrongPathRes.statusCode).toBe(404);
    expect(probeWrongPathRes.jsonBody.authorized).toBe(false);

    // Fails closed (404) when SUPER_ADMIN_PATH is unset on server
    const prevSaPath = process.env.SUPER_ADMIN_PATH;
    delete process.env.SUPER_ADMIN_PATH;
    const unsetPathRes = createMockRes();
    await superAdminHandler({
      method: 'GET',
      url: '/api/admin/superadmin?action=check-path&path=/custom-master-console-99',
      query: { action: 'check-path', path: '/custom-master-console-99' },
      headers: { 'x-real-ip': '203.0.113.55' }
    }, unsetPathRes);
    expect(unsetPathRes.statusCode).toBe(404);
    expect(unsetPathRes.jsonBody.authorized).toBe(false);
    process.env.SUPER_ADMIN_PATH = prevSaPath;

    const validPathRes = createMockRes();
    await superAdminHandler({
      method: 'GET',
      url: '/api/admin/superadmin?action=check-path&path=/custom-master-console-99',
      query: { action: 'check-path', path: '/custom-master-console-99' },
      headers: { 'x-real-ip': '203.0.113.55' }
    }, validPathRes);
    expect(validPathRes.statusCode).toBe(200);
    expect(validPathRes.jsonBody.authorized).toBe(true);
  });

  it('9. Medium/Low: RLS-safe diagnostics avoid anon table queries, disconnect never stores local password hashes, and CSP removes script unsafe-inline', async () => {
    const fetchedUrls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      fetchedUrls.push(String(url));
      return {
        ok: true,
        json: async () => ({ success: true, tableReady: true, latencyMs: 12, message: 'OK' })
      } as any;
    }));

    const diag = await supabaseService.testConnection('https://dxamjklrbeulpgdkxsha.supabase.co', 'anon-public-key');
    expect(diag.success).toBe(true);
    expect(diag.tableReady).toBe(true);
    expect(fetchedUrls[0]).toBe('/api/player?health=1');
    expect(fetchedUrls.some(u => u.includes('/rest/v1/player_progress'))).toBe(false);

    // Health endpoint itself returns only status metadata (never rows or keys)
    const healthRes = createMockRes();
    await playerHandler({ method: 'GET', url: '/api/player?health=1', query: { health: '1' }, headers: {} }, healthRes);
    expect(healthRes.statusCode).toBe(200);
    expect(healthRes.jsonBody.tableReady).toBe(true);

    // Security headers & strict CSP checks
    const rootHeaders = vercelJson.headers[0].headers;
    const cspHeader = rootHeaders.find((h: any) => h.key === 'Content-Security-Policy');
    expect(cspHeader?.value).toContain("script-src 'self';");
    expect(cspHeader?.value).toContain("style-src 'self' https://fonts.googleapis.com;");
    expect(cspHeader?.value).toContain("object-src 'none';");
    expect(cspHeader?.value).not.toContain("'unsafe-inline'");
    expect(cspHeader?.value).not.toContain("'unsafe-eval'");
    expect(cspHeader?.value).not.toContain('img-src \'self\' data: blob: https:;');
    expect(rootHeaders.find((h: any) => h.key === 'X-XSS-Protection')).toBeUndefined();
    const hstsHeader = rootHeaders.find((h: any) => h.key === 'Strict-Transport-Security');
    expect(hstsHeader?.value).toBe('max-age=31536000');

    // Verify all HTML entry & public pages avoid inline <style> or style="" attributes under strict CSP
    const htmlPaths = [
      'index.html',
      '404.html',
      'learn/index.html',
      'map/index.html',
      'verbs/index.html',
      'vocabulary/index.html',
      'quiz/index.html',
      'settings/index.html',
      'admin/index.html',
      'admin/login/index.html',
      'admin/dashboard/index.html',
      'public/about/index.html',
      'public/faq/index.html',
      'public/guide/index.html',
      'public/syllabus/index.html'
    ];
    for (const rel of htmlPaths) {
      const html = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
      expect(html, `${rel} should load /static.css`).toContain('/static.css');
      expect(html, `${rel} must not contain inline <style>`).not.toMatch(/<style[\s>]/i);
      expect(html, `${rel} must not contain inline style=""`).not.toMatch(/\sstyle=/i);
    }

    // Logout clears any stale password hashes
    const mockLS = new Map<string, string>([['aventura_db_users_v1', '{}']]);
    const origLS = (globalThis as any).localStorage;
    (globalThis as any).localStorage = {
      getItem: (k: string) => mockLS.get(k) || null,
      setItem: (k: string, v: string) => mockLS.set(k, v),
      removeItem: (k: string) => mockLS.delete(k)
    };
    try {
      authDatabaseService.logout();
      expect(mockLS.has('aventura_db_users_v1')).toBe(false);
    } finally {
      (globalThis as any).localStorage = origLS;
    }
  });

  it('10. Two-Layer Admin Authentication: Silent URL ?key= cloaking, direct Teacher login UI, unauthorized API blocking, and teacher identity in audit logs', async () => {
    const html = renderToString(<AdminScreen initialScreen="admin-login" onBackToGame={() => {}} />);
    expect(html).toContain('Teacher Email');
    expect(html).toContain('Teacher Password');
    expect(html).toContain('Sign In as Teacher');
    expect(html).not.toContain('Admin Access Key');
    expect(html).not.toContain('Verify Portal Key');
    expect(html).not.toContain('ServerOnlyAdminKey2026!');

    // Reject URL query string ?key=...
    const queryKeyRes = createMockRes();
    await adminLoginHandler({
      method: 'POST',
      url: '/api/admin/login?key=ServerOnlyAdminKey2026!',
      query: { key: 'ServerOnlyAdminKey2026!' },
      headers: { 'content-type': 'application/json' },
      body: { accessKey: 'ServerOnlyAdminKey2026!' }
    }, queryKeyRes);
    expect(queryKeyRes.statusCode).toBe(400);

    const teacherHash = await hashPasswordServer('ProfGarciaPass2026!');
    const studentHash = await hashPasswordServer('StudentOnlyPass2026!');
    const auditLogs: Array<{ actor_id: string; action: string; target_table?: string; metadata?: any }> = [];
    let rateCounters: Record<string, number> = {};

    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: any) => {
      const u = String(url);
      if (u.includes('/rest/v1/rpc/check_action_rate_limit')) {
        const body = JSON.parse(String(init?.body || '{}'));
        const bucket = `${body.p_api_name}:${body.p_user_id}`;
        rateCounters[bucket] = (rateCounters[bucket] || 0) + 1;
        const maxReq = Number(body.p_max_requests ?? 10);
        return {
          ok: true,
          json: async () => [{
            allowed: rateCounters[bucket] <= maxReq,
            current_count: rateCounters[bucket],
            remaining_calls: Math.max(0, maxReq - rateCounters[bucket]),
            reset_in_seconds: 900
          }]
        } as any;
      }
      if (u.includes('/rest/v1/gemini_rate_limits') && init?.method === 'DELETE') {
        rateCounters = {};
        return { ok: true } as any;
      }
      if (u.includes('/rest/v1/audit_log') && init?.method === 'POST') {
        auditLogs.push(JSON.parse(String(init.body)));
        return { ok: true } as any;
      }
      if (u.includes('/rest/v1/player_progress') && (!init?.method || init.method === 'GET')) {
        if (u.includes('prof.garcia%40college.edu')) {
          return {
            ok: true,
            json: async () => [{
              id: 'teacher-garcia-01',
              email: 'prof.garcia@college.edu',
              display_name: 'Prof. Garcia',
              password_hash: teacherHash,
              role: 'admin'
            }]
          } as any;
        }
        if (u.includes('student.only%40college.edu')) {
          return {
            ok: true,
            json: async () => [{
              id: 'student-01',
              email: 'student.only@college.edu',
              display_name: 'Student One',
              password_hash: studentHash,
              role: 'user'
            }]
          } as any;
        }
        if (u.includes('target.student%40college.edu')) {
          return {
            ok: true,
            json: async () => [{
              id: 'stu-target-1',
              email: 'target.student@college.edu',
              display_name: 'Target Student',
              role: 'user'
            }]
          } as any;
        }
        return { ok: true, json: async () => [] } as any;
      }
      if (u.includes('/rest/v1/player_progress') && init?.method === 'PATCH') {
        return { ok: true } as any;
      }
      if (u.includes('/rest/v1/curriculum_content') && init?.method === 'POST') {
        return { ok: true } as any;
      }
      if (u.includes('/rest/v1/curriculum_content')) {
        return { ok: true, json: async () => [] } as any;
      }
      return { ok: true, json: async () => [] } as any;
    }));

    // Wrong portal key returns 401 without setting cookie, and 11th attempt triggers 429 lockout
    for (let i = 1; i <= 10; i++) {
      const wrongRes = createMockRes();
      await adminLoginHandler({
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.77' },
        body: { accessKey: `wrong-key-${i}` }
      }, wrongRes);
      expect(wrongRes.statusCode).toBe(401);
      expect(wrongRes.headers['set-cookie']).toBeUndefined();
    }
    const lockedRes = createMockRes();
    await adminLoginHandler({
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.77' },
      body: { accessKey: 'ServerOnlyAdminKey2026!' }
    }, lockedRes);
    expect(lockedRes.statusCode).toBe(429);

    // Fails closed (503) when ADMIN_ACCESS_KEY is unset on server
    rateCounters = {};
    delete process.env.ADMIN_ACCESS_KEY;
    const unconfiguredRes = createMockRes();
    await adminLoginHandler({
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.88' },
      body: { accessKey: 'ServerOnlyAdminKey2026!' }
    }, unconfiguredRes);
    expect(unconfiguredRes.statusCode).toBe(503);

    // Layer 2 CANNOT bypass Layer 1 even with valid teacher credentials
    process.env.ADMIN_ACCESS_KEY = 'ServerOnlyAdminKey2026!';
    const bypassAttemptRes = createMockRes();
    await adminLoginHandler({
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.88' },
      body: { email: 'prof.garcia@college.edu', password: 'ProfGarciaPass2026!' }
    }, bypassAttemptRes);
    expect(bypassAttemptRes.statusCode).toBe(403);
    expect(bypassAttemptRes.jsonBody.code).toBe('PORTAL_KEY_REQUIRED');

    // Valid Layer 1 portal key sets ONLY aventura_admin_portal_token (NEVER aventura_admin_token)
    const layer1Res = createMockRes();
    await adminLoginHandler({
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.88' },
      body: { accessKey: 'ServerOnlyAdminKey2026!' }
    }, layer1Res);
    expect(layer1Res.statusCode).toBe(200);
    expect(layer1Res.jsonBody.success).toBe(true);
    expect(layer1Res.jsonBody.portalUnlocked).toBe(true);
    expect(layer1Res.jsonBody.step).toBe('teacher-login');
    const layer1SetCookie = String(layer1Res.headers['set-cookie']);
    expect(layer1SetCookie).toContain(`${ADMIN_PORTAL_COOKIE_NAME}=`);
    expect(layer1SetCookie).toContain('HttpOnly');
    expect(layer1SetCookie).not.toContain('aventura_admin_token=');

    const portalCookie = layer1SetCookie.split(';')[0];
    const portalRawToken = decodeURIComponent(portalCookie.split('=')[1]);

    // Portal gate check (?check=portal) reflects Layer 1 status without granting session
    const portalCheckRes = createMockRes();
    await adminSessionHandler({
      method: 'GET',
      url: '/api/admin/session?check=portal',
      query: { check: 'portal' },
      headers: { cookie: portalCookie }
    }, portalCheckRes);
    expect(portalCheckRes.statusCode).toBe(200);
    expect(portalCheckRes.jsonBody.portalUnlocked).toBe(true);

    // Layer 1 cookie alone MUST NOT authorize protected admin endpoints (all return 401/403)
    const sessionOnlyLayer1 = createMockRes();
    await adminSessionHandler({ method: 'GET', headers: { cookie: portalCookie } }, sessionOnlyLayer1);
    expect(sessionOnlyLayer1.statusCode).toBe(401);

    const bearerPortalAttempt = createMockRes();
    await adminSessionHandler({ method: 'GET', headers: { authorization: `Bearer ${portalRawToken}` } }, bearerPortalAttempt);
    expect(bearerPortalAttempt.statusCode).toBe(403);

    const assignmentsOnlyLayer1 = createMockRes();
    await assignmentsHandler({ method: 'GET', query: { mode: 'roster' }, headers: { cookie: portalCookie } }, assignmentsOnlyLayer1);
    expect(assignmentsOnlyLayer1.statusCode).toBe(401);

    const curriculumOnlyLayer1 = createMockRes();
    await curriculumHandler({ method: 'GET', query: { mode: 'admin' }, headers: { cookie: portalCookie } }, curriculumOnlyLayer1);
    expect(curriculumOnlyLayer1.statusCode).toBe(401);

    const curriculumWriteLayer1 = createMockRes();
    await curriculumHandler({
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: portalCookie },
      body: {
        cities: [
          {
            id: 'madrid',
            name: 'Madrid',
            levels: [{ id: 'm1', title: 'Saludos', questions: [{ id: 'q1', prompt: 'Hola' }] }]
          }
        ]
      }
    }, curriculumWriteLayer1);
    expect(curriculumWriteLayer1.statusCode).toBe(401);

    const resetOnlyLayer1 = createMockRes();
    await playerHandler({
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: portalCookie },
      body: { action: 'admin_reset_student_password', studentEmail: 'target.student@college.edu' }
    }, resetOnlyLayer1);
    expect(resetOnlyLayer1.statusCode).toBe(401);

    // Layer 2 rejects wrong teacher password or non-admin student account even with valid Layer 1 cookie
    const wrongTeacherPassRes = createMockRes();
    await adminLoginHandler({
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.88', cookie: portalCookie },
      body: { email: 'prof.garcia@college.edu', password: 'WrongPassword99!' }
    }, wrongTeacherPassRes);
    expect(wrongTeacherPassRes.statusCode).toBe(401);

    const studentRoleRes = createMockRes();
    await adminLoginHandler({
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.88', cookie: portalCookie },
      body: { email: 'student.only@college.edu', password: 'StudentOnlyPass2026!' }
    }, studentRoleRes);
    expect(studentRoleRes.statusCode).toBe(401);

    // Valid Layer 1 + Valid Layer 2 for Prof. Garcia establishes session tied to teacher-garcia-01
    const layer2Res = createMockRes();
    await adminLoginHandler({
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '198.51.100.88', cookie: portalCookie },
      body: { email: 'prof.garcia@college.edu', password: 'ProfGarciaPass2026!' }
    }, layer2Res);
    expect(layer2Res.statusCode).toBe(200);
    expect(layer2Res.jsonBody.authenticated).toBe(true);
    expect(layer2Res.jsonBody.user).toMatchObject({
      id: 'teacher-garcia-01',
      email: 'prof.garcia@college.edu',
      role: 'admin'
    });
    const adminCookie = String(layer2Res.headers['set-cookie']).split(';')[0];
    expect(adminCookie).toContain('aventura_admin_token=');

    // Verify /api/admin/session reflects Prof. Garcia's exact ID and email
    const authedSessionRes = createMockRes();
    await adminSessionHandler({
      method: 'GET',
      headers: { cookie: `${portalCookie}; ${adminCookie}` }
    }, authedSessionRes);
    expect(authedSessionRes.statusCode).toBe(200);
    expect(authedSessionRes.jsonBody.userId).toBe('teacher-garcia-01');
    expect(authedSessionRes.jsonBody.email).toBe('prof.garcia@college.edu');

    // Admin actions (curriculum update + student password reset + logout) attribute exact teacher in audit_log
    const currSaveRes = createMockRes();
    await curriculumHandler({
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: {
        cities: [
          {
            id: 'madrid',
            name: 'Madrid',
            country: 'Spain',
            levels: [{ id: 'm1', title: 'Saludos', questions: [{ id: 'q1', prompt: 'Hola' }] }]
          }
        ]
      }
    }, currSaveRes);
    expect(currSaveRes.statusCode).toBe(200);

    // Teacher attempting student password reset is blocked (403); Master Admin succeeds (200) and logs audit
    const resetByTeacherRes = createMockRes();
    await playerHandler({
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: adminCookie },
      body: {
        action: 'admin_reset_student_password',
        studentEmail: 'target.student@college.edu',
        verifiedStudentName: 'Target Student',
        identityVerified: true,
        newPassword: 'TempResetPassword2026!'
      }
    }, resetByTeacherRes);
    expect(resetByTeacherRes.statusCode).toBe(403);

    const masterResetCookie = `aventura_superadmin_token=${encodeURIComponent(
      signSuperAdminToken({
        sessionId: 'sess-master-audit',
        email: 'master-admin',
        role: 'superadmin',
        issuedAt: Date.now(),
        expiresAt: Date.now() + 60_000
      })
    )}`;
    const resetByMasterRes = createMockRes();
    await playerHandler({
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: masterResetCookie },
      body: {
        action: 'admin_reset_student_password',
        studentEmail: 'target.student@college.edu',
        verifiedStudentName: 'Target Student',
        identityVerified: true,
        newPassword: 'TempResetPassword2026!'
      }
    }, resetByMasterRes);
    expect(resetByMasterRes.statusCode).toBe(200);

    const logoutRes = createMockRes();
    await adminLogoutHandler({
      method: 'POST',
      headers: { cookie: `${portalCookie}; ${adminCookie}` }
    }, logoutRes);
    expect(logoutRes.statusCode).toBe(200);
    expect(JSON.stringify(logoutRes.headers['set-cookie'])).toContain('aventura_admin_token=');
    expect(JSON.stringify(logoutRes.headers['set-cookie'])).toContain(`${ADMIN_PORTAL_COOKIE_NAME}=`);

    // Assert audit logs recorded teacher actions and Master Admin password reset identity
    expect(auditLogs.some(l => l.action === 'admin_portal_key_success')).toBe(true);
    const loginAudit = auditLogs.find(l => l.action === 'admin_login_success');
    expect(loginAudit?.actor_id).toBe('teacher-garcia-01');
    expect(loginAudit?.metadata?.email).toBe('prof.garcia@college.edu');
    const currAudit = auditLogs.find(l => l.action === 'curriculum_updated');
    expect(currAudit?.actor_id).toBe('teacher-garcia-01');
    expect(currAudit?.metadata?.email).toBe('prof.garcia@college.edu');
    const resetAudit = auditLogs.find(l => l.action === 'master_admin_reset_student_password');
    expect(resetAudit?.actor_id).toBe('superadmin:master-admin');
    expect(resetAudit?.metadata?.masterAdminEmail).toBe('master-admin');
    expect(resetAudit?.metadata?.studentEmail).toBe('target.student@college.edu');
    const logoutAudit = auditLogs.find(l => l.action === 'admin_logout');
    expect(logoutAudit?.actor_id).toBe('teacher-garcia-01');

    // Client login helpers enforce Layer 1 -> Layer 2 sequence cleanly over JSON POST
    const postedCalls: Array<{ url: string; body: any }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: any) => {
      const parsed = JSON.parse(String(init?.body || '{}'));
      postedCalls.push({ url: String(url), body: parsed });
      if (typeof parsed.accessKey === 'string') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ success: true, portalUnlocked: true, step: 'teacher-login' })
        } as any;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          authenticated: true,
          user: { id: 'teacher-garcia-01', email: 'prof.garcia@college.edu', role: 'admin' }
        })
      } as any;
    }));
    logoutAdmin();
    const clientPortalRes = await loginAdminWithKeyServer('ServerOnlyAdminKey2026!');
    expect(clientPortalRes.success).toBe(true);
    expect(clientPortalRes.portalUnlocked).toBe(true);
    // Layer 1 alone NEVER marks admin session authenticated
    expect(isAdminAuthenticated()).toBe(false);
    expect(hasAdminPortalAccess()).toBe(false);

    const clientTeacherRes = await loginAdminServer('prof.garcia@college.edu', 'ProfGarciaPass2026!');
    expect(clientTeacherRes.success).toBe(true);
    expect(isAdminAuthenticated()).toBe(true);
    expect(getActiveAdminSession()?.email).toBe('prof.garcia@college.edu');
    expect(postedCalls[0]).toEqual({ url: '/api/admin/login', body: { accessKey: 'ServerOnlyAdminKey2026!' } });
    expect(postedCalls[1]).toEqual({
      url: '/api/admin/login',
      body: { email: 'prof.garcia@college.edu', password: 'ProfGarciaPass2026!' }
    });
  });

  it('11. Sub-admin student login hydration, isolated roster curriculum lookup, and reconcileProgression safety', async () => {
    // 1. reconcileProgression handles empty {} progress safely without undefined crashes
    const hydratedClient = reconcileProgression({} as any);
    expect(hydratedClient.stats.lastActiveDate).toBeTruthy();
    expect(Object.values(hydratedClient.incorrectQuestions)).toEqual([]);
    expect(hydratedClient.unlockedCityIds).toContain('madrid');

    // 2. Logging in on /api/player with a sub-admin whose DB progress was {} returns hydrated starter progress (no blank screen)
    const pbkdfHash = await hashPasswordServer('ShaliniPass2026!');
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: any) => {
      const u = String(url);
      if (u.includes('/rest/v1/rpc/check_action_rate_limit')) {
        return { ok: true, json: async () => [{ allowed: true, current_count: 1, remaining_calls: 9, reset_in_seconds: 900 }] } as any;
      }
      if (u.includes('/rest/v1/player_progress') && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          json: async () => [{
            id: 'sa-shalini-1',
            email: 'shalini.supriya@vit.ac.in',
            display_name: 'Shalini Supriya',
            password_hash: pbkdfHash,
            role: 'admin',
            progress: {}
          }]
        } as any;
      }
      return { ok: true, json: async () => [] } as any;
    }));

    const loginRes = createMockRes();
    await playerHandler({
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '203.0.113.42' },
      body: { action: 'login', email: 'shalini.supriya@vit.ac.in', password: 'ShaliniPass2026!' }
    }, loginRes);
    expect(loginRes.statusCode).toBe(200);
    expect(loginRes.jsonBody.progress.stats.coins).toBe(250);
    expect(loginRes.jsonBody.progress.incorrectQuestions).toEqual({});
    expect(loginRes.jsonBody.progress.completedLevels).toEqual({});
    expect(loginRes.jsonBody.progress.unlockedCityIds).toContain('madrid');

    // 3. Student rostered via isolated roster_admin::shalini.supriya@vit.ac.in receives her curr_admin:: curriculum
    const studentToken = signPlayerSessionToken({
      kind: 'player-session',
      userId: 'stu-vit-1',
      email: 'student.vit@vit.ac.in',
      displayName: 'VIT Student',
      issuedAt: Date.now(),
      expiresAt: Date.now() + 60_000
    });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes('id=eq.admin_teachership_rosters')) {
        return { ok: true, json: async () => [] } as any;
      }
      if (u.includes('id=like.roster_admin::*')) {
        return {
          ok: true,
          json: async () => [{
            id: 'roster_admin::shalini.supriya@vit.ac.in',
            data: ['student.vit@vit.ac.in']
          }]
        } as any;
      }
      if (u.includes('curr_admin%3A%3Ashalini.supriya%40vit.ac.in')) {
        return {
          ok: true,
          json: async () => [{
            data: [{ id: 'madrid', name: 'Madrid Custom', levels: [] }],
            updated_at: '2026-12-01T18:00:00Z'
          }]
        } as any;
      }
      return { ok: true, json: async () => [] } as any;
    }));

    const stuCurrRes = createMockRes();
    await curriculumHandler({
      method: 'GET',
      url: '/api/admin/curriculum?studentEmail=student.vit@vit.ac.in',
      query: { studentEmail: 'student.vit@vit.ac.in' },
      headers: { cookie: `aventura_player_token=${encodeURIComponent(studentToken)}` }
    }, stuCurrRes);
    expect(stuCurrRes.statusCode).toBe(200);
    expect(stuCurrRes.jsonBody.cities?.[0]?.name).toBe('Madrid Custom');

    // 4. Key-order-independent comparison treats PostgreSQL jsonb-reordered factory questions as unmodified
    const factoryQ = { id: 'm1-q1', type: 'multiple-choice', prompt: 'Hola', options: ['a', 'b'], correctAnswer: 'a' };
    const pgJsonbReorderedQ = { type: 'multiple-choice', options: ['a', 'b'], prompt: 'Hola', id: 'm1-q1', correctAnswer: 'a', englishPrompt: undefined };
    expect(areJsonValuesEqual(pgJsonbReorderedQ, factoryQ)).toBe(true);
    expect(areJsonValuesEqual({ ...pgJsonbReorderedQ, prompt: 'Adios' }, factoryQ)).toBe(false);
  });

  it('12. Assignment Deletion Sync: DELETE/PUT /api/admin/assignments cleans legacy active_assignments, orphaned submissions, Master Operations, and student views', async () => {
    const adminToken = signAdminToken({
      sessionId: 's-sync',
      userId: 'teacher-shalini-1',
      email: 'shalini.supriya@vit.ac.in',
      role: 'admin',
      issuedAt: Date.now(),
      expiresAt: Date.now() + 60_000
    });
    const saToken = signAdminToken({
      sessionId: 'sa-1',
      userId: 'sa-1',
      email: 'master_sa',
      role: 'superadmin' as any,
      issuedAt: Date.now(),
      expiresAt: Date.now() + 60_000
    });
    const saCookie = `aventura_superadmin_token=${encodeURIComponent(saToken)}`;

    const studentToken = signPlayerSessionToken({
      kind: 'player-session',
      userId: 'stu-1',
      email: 'student.vit@vit.ac.in',
      displayName: 'VIT Student',
      issuedAt: Date.now(),
      expiresAt: Date.now() + 60_000
    });

    const dbStore: Record<string, any> = {
      'roster_admin::shalini.supriya@vit.ac.in': ['student.vit@vit.ac.in'],
      'asg_admin::shalini.supriya@vit.ac.in': [
        {
          id: 'asg-del-1',
          title: 'Deleted Quiz',
          type: 'mcq',
          startDate: '2026-01-01T00:00:00.000Z',
          deadline: '2027-01-01T00:00:00.000Z',
          questions: [{ id: 'q1', prompt: 'Hola', type: 'mcq', options: ['a', 'b'], correctAnswer: 'a' }],
          createdBy: 'shalini.supriya@vit.ac.in'
        }
      ],
      active_assignments: [
        {
          id: 'asg-del-1',
          title: 'Deleted Quiz',
          type: 'mcq',
          startDate: '2026-01-01T00:00:00.000Z',
          deadline: '2027-01-01T00:00:00.000Z',
          questions: [{ id: 'q1', prompt: 'Hola', type: 'mcq', options: ['a', 'b'], correctAnswer: 'a' }],
          createdBy: 'shalini.supriya@vit.ac.in'
        }
      ],
      'asg_sub::asg-del-1::student.vit@vit.ac.in': {
        assignmentId: 'asg-del-1',
        studentEmail: 'student.vit@vit.ac.in',
        answers: { q1: 'a' },
        questionResults: { q1: { answer: 'a', isCorrect: true, expectedAnswer: 'a' } }
      },
      assignment_submissions: {
        'asg-del-1': {
          'student.vit@vit.ac.in': { assignmentId: 'asg-del-1', answers: { q1: 'a' } }
        }
      }
    };

    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: any) => {
      const u = String(url);
      if (u.includes('/rest/v1/player_progress') && u.includes('role=eq.admin')) {
        if (u.includes('select=role')) {
          return { ok: true, json: async () => [{ role: 'admin' }] } as any;
        }
        return {
          ok: true,
          json: async () => [{ id: 'teacher-shalini-1', email: 'shalini.supriya@vit.ac.in', display_name: 'Shalini Supriya', role: 'admin' }]
        } as any;
      }
      if (u.includes('/rest/v1/player_progress') && u.includes('select=role')) {
        return { ok: true, json: async () => [{ role: 'admin' }] } as any;
      }
      if (u.includes('/rest/v1/player_progress')) {
        return {
          ok: true,
          json: async () => [
            { id: 'teacher-shalini-1', email: 'shalini.supriya@vit.ac.in', display_name: 'Shalini Supriya', role: 'admin' },
            { id: 'stu-1', email: 'student.vit@vit.ac.in', display_name: 'VIT Student', role: 'user' }
          ]
        } as any;
      }
      if (u.includes('/rest/v1/audit_log')) {
        return { ok: true } as any;
      }
      if (u.includes('/rest/v1/curriculum_content')) {
        if (init?.method === 'POST') {
          const payload = JSON.parse(String(init.body));
          dbStore[payload.id] = payload.data;
          return { ok: true } as any;
        }
        if (init?.method === 'DELETE') {
          if (u.includes('asg_sub%3A%3Aasg-del-1%3A%3A*')) {
            for (const k of Object.keys(dbStore)) {
              if (k.startsWith('asg_sub::asg-del-1::')) delete dbStore[k];
            }
          }
          return { ok: true } as any;
        }
        if (u.includes('id=like.asg_admin::*') || u.includes('id=like.asg_admin%3A%3A*')) {
          return {
            ok: true,
            json: async () => Object.entries(dbStore)
              .filter(([k]) => k.startsWith('asg_admin::'))
              .map(([id, data]) => ({ id, data, updated_at: '2026-12-01T18:00:00Z' }))
          } as any;
        }
        if (u.includes('id=like.roster_admin::*') || u.includes('id=like.roster_admin%3A%3A*')) {
          return {
            ok: true,
            json: async () => Object.entries(dbStore)
              .filter(([k]) => k.startsWith('roster_admin::'))
              .map(([id, data]) => ({ id, data }))
          } as any;
        }
        if (u.includes('id=like.asg_sub::*') || u.includes('id=like.asg_sub%3A%3A*')) {
          return {
            ok: true,
            json: async () => Object.entries(dbStore)
              .filter(([k]) => k.startsWith('asg_sub::'))
              .map(([id, data]) => ({ id, data }))
          } as any;
        }
        if (u.includes('id=like.curr_admin::*') || u.includes('id=like.curr_admin%3A%3A*')) {
          return { ok: true, json: async () => [] } as any;
        }
        const eqMatch = u.match(/id=eq\.([^&]+)/);
        if (eqMatch) {
          const key = decodeURIComponent(eqMatch[1]);
          return {
            ok: true,
            json: async () => (key in dbStore ? [{ id: key, data: dbStore[key], updated_at: '2026-12-01T18:00:00Z' }] : [])
          } as any;
        }
      }
      return { ok: true, json: async () => [] } as any;
    }));

    // Admin deletes the assignment via DELETE /api/admin/assignments?id=asg-del-1
    const delRes = createMockRes();
    await assignmentsHandler({
      method: 'DELETE',
      url: '/api/admin/assignments?id=asg-del-1',
      query: { id: 'asg-del-1' },
      headers: { cookie: `aventura_admin_token=${encodeURIComponent(adminToken)}` }
    }, delRes);
    expect(delRes.statusCode).toBe(200);
    expect(delRes.jsonBody.assignments).toEqual([]);
    expect(dbStore['asg_admin::shalini.supriya@vit.ac.in']).toEqual([]);
    expect(dbStore['active_assignments']).toEqual([]);
    expect(dbStore['asg_sub::asg-del-1::student.vit@vit.ac.in']).toBeUndefined();
    expect(dbStore['assignment_submissions']['asg-del-1']).toBeUndefined();

    // SuperAdmin dashboard reflects 0 assignments and 0 submissions immediately
    const saDashRes = createMockRes();
    await superAdminHandler({
      method: 'GET',
      url: '/api/admin/superadmin?action=dashboard',
      query: { action: 'dashboard' },
      headers: { cookie: saCookie }
    }, saDashRes);
    expect(saDashRes.statusCode).toBe(200);
    expect(saDashRes.jsonBody.admins[0].assignments).toEqual([]);
    expect(saDashRes.jsonBody.admins[0].submissions).toEqual({});

    // Student GET /api/admin/assignments reflects 0 assignments and 0 submissions
    const stuAsgRes = createMockRes();
    await assignmentsHandler({
      method: 'GET',
      url: '/api/admin/assignments?studentEmail=student.vit@vit.ac.in',
      query: { studentEmail: 'student.vit@vit.ac.in' },
      headers: { cookie: `aventura_player_token=${encodeURIComponent(studentToken)}` }
    }, stuAsgRes);
    expect(stuAsgRes.statusCode).toBe(200);
    expect(stuAsgRes.jsonBody.assignments).toEqual([]);
    expect(stuAsgRes.jsonBody.submissions).toEqual({});
  });

  it('13. Edited/created teacher questions drop stale dialogue/factory keywords and show explicit teacher state', () => {
    try {
      const madrid = getCityById('madrid')!;
      const origQ3 = getQuestionById('m1-q3')!;
      expect(origQ3.type).toBe('dialogue');
      expect(origQ3.dialogue?.prompt).toContain('Bienvenido');

      // 1. Admin edits m1-q3 from dialogue -> multiple-choice without assigning custom keywords
      const res1 = saveQuestion('madrid', 'madrid-1', {
        ...origQ3,
        type: 'multiple-choice',
        prompt: 'How to say "I\'m good what about you" en espanol?',
        options: ['Estoy bien. ¿Y tú?', 'Soy bien. ¿Y tú?', 'Muy bien. ¿Y tú?', 'None of the above'],
        correctAnswer: 'Estoy bien. ¿Y tú?',
        explanation: 'Estoy bien uses ESTAR.'
      }, { skipAutoSync: true });
      expect(res1.valid).toBe(true);

      const updatedQ3 = getQuestionById('m1-q3')!;
      // Stale dialogue object must be stripped and stale Bienvenido/Cómo/hoy hints must not appear
      expect(updatedQ3.dialogue).toBeUndefined();
      expect(updatedQ3.vocabHintsSource).toBe('teacher');
      expect(getQuestionVocabHints(updatedQ3)).toEqual([]);

      // 2. Admin creates a brand new teacher question without assigning keywords -> returns []
      const res2 = saveQuestion('madrid', 'madrid-1', {
        id: 'madrid-teacher-custom-q1',
        type: 'multiple-choice',
        prompt: '¿Qué significa "Buenas tardes"?',
        options: ['Good afternoon', 'Good night', 'Goodbye'],
        correctAnswer: 'Good afternoon',
        explanation: 'Se usa por la tarde.',
        hints: [],
        syllabusRef: 'M1-SALUDOS',
        difficulty: 'easy'
      }, { skipAutoSync: true });
      expect(res2.valid).toBe(true);
      const customQNoKw = getQuestionById('madrid-teacher-custom-q1')!;
      expect(customQNoKw.vocabHintsSource).toBe('teacher');
      expect(getQuestionVocabHints(customQNoKw)).toEqual([]);

      // 3. LevelModal renders explicit "No keyword provided by teacher (No coins deducted)" button without 500 coin charge
      const madridLevel1 = getCityById('madrid')!.levels[0];
      const levelHtml = renderToString(
        <GameProvider>
          <LevelModal
            level={{ ...madridLevel1, questions: [updatedQ3] }}
            cityId={madrid.id}
            onClose={() => {}}
            onCompleteLevel={() => {}}
          />
        </GameProvider>
      );
      expect(levelHtml).not.toContain('Pista de vocabulario • 500');
      expect(levelHtml).not.toContain('500 🪙');
      expect(levelHtml).toContain('No keyword provided by teacher (No coins deducted)');
      expect(levelHtml).toContain('How to say &quot;I&#x27;m good what about you&quot; en espanol?');
      expect(levelHtml).not.toContain('¡Hola! Bienvenido a Madrid. ¿Cómo estás hoy?');

      // 4. Teacher explicitly assigning custom keywords returns ONLY those keywords cleanly
      const res3 = saveQuestion('madrid', 'madrid-1', {
        ...updatedQ3,
        vocabHintsSource: 'teacher',
        vocabularyHints: [
          { word: 'bien', translation: 'well' },
          { word: '¿Y tú?', translation: 'and you?' }
        ]
      }, { skipAutoSync: true });
      expect(res3.valid).toBe(true);
      expect(getQuestionVocabHints(getQuestionById('m1-q3')!)).toEqual([
        { word: 'bien', translation: 'well' },
        { word: '¿Y tú?', translation: 'and you?' }
      ]);

      // 5. Editing m1-q1 (which had factory vocabularyHints) clears stale factory keywords too
      const origQ1 = getQuestionById('m1-q1')!;
      expect(origQ1.vocabularyHints?.length).toBeGreaterThan(0);
      saveQuestion('madrid', 'madrid-1', {
        ...origQ1,
        prompt: '¿Cuál es el color del cielo?',
        options: ['Azul', 'Rojo'],
        correctAnswer: 'Azul',
        explanation: 'El cielo es azul.'
      }, { skipAutoSync: true });
      expect(getQuestionVocabHints(getQuestionById('m1-q1')!)).toEqual([]);

      // 6. resetLocalCurriculumCache clears custom curriculum cleanly for cross-user safety
      expect(isCustomCurriculumActive()).toBe(true);
      resetLocalCurriculumCache();
      expect(isCustomCurriculumActive()).toBe(false);
      expect(getQuestionById('m1-q3')!.type).toBe('dialogue');
      expect(getQuestionVocabHints(getQuestionById('m1-q3')!).length).toBeGreaterThanOrEqual(2);
    } finally {
      resetCurriculumToDefault({ skipAutoSync: true });
    }
  });

  it('14. Preserves teacher keywords across prompt edits, renders exact question verbatim, and blocks 500 coin deduction when no keywords exist', async () => {
    try {
      const madrid = getCityById('madrid')!;
      const madridLevel1 = madrid.levels[0];

      // A. Teacher creates/edits keywords including optional blank meaning and verbatim slash punctuation
      const qWithTeacherKeywords = {
        ...madridLevel1.questions[0],
        prompt: 'How do you politely ask "And you?" in Spanish?',
        options: ['¿Y tú?', '¿Dónde está?', 'Hasta luego'],
        correctAnswer: '¿Y tú?',
        explanation: 'Use ¿Y tú? for informal "And you?".',
        vocabHintsSource: 'teacher' as const,
        vocabularyHints: [
          { word: 'espanol', translation: '' },
          { word: 'cortés', translation: 'polite / courteous' }
        ]
      };
      expect(saveQuestion('madrid', 'madrid-1', qWithTeacherKeywords, { skipAutoSync: true }).valid).toBe(true);

      // Re-saving after tweaking prompt while keeping the same teacher keywords must NOT wipe them
      const savedFirst = getQuestionById(qWithTeacherKeywords.id)!;
      expect(getQuestionVocabHints(savedFirst)).toEqual([
        { word: 'espanol', translation: '' },
        { word: 'cortés', translation: 'polite / courteous' }
      ]);

      expect(
        saveQuestion(
          'madrid',
          'madrid-1',
          { ...savedFirst, prompt: 'Exact question text edited twice without changing keywords' },
          { skipAutoSync: true }
        ).valid
      ).toBe(true);

      const savedSecond = getQuestionById(qWithTeacherKeywords.id)!;
      expect(savedSecond.prompt).toBe('Exact question text edited twice without changing keywords');
      const secondHints = getQuestionVocabHints(savedSecond);
      expect(secondHints).toEqual([
        { word: 'espanol', translation: '' },
        { word: 'cortés', translation: 'polite / courteous' }
      ]);
      // Teacher translations are never stripped on '/' when formatted for display
      expect(formatVocabHintTranslation(savedSecond, secondHints[1])).toBe('polite / courteous');

      // B. Legacy snapshot normalization strips leftover dialogue on multiple-choice questions
      const snapshotWithStaleDialogue = JSON.parse(JSON.stringify(getActiveCurriculum()));
      const madridSnap = snapshotWithStaleDialogue.find((c: any) => c.id === 'madrid');
      madridSnap.levels[0].questions[2] = {
        ...madridSnap.levels[0].questions[2],
        type: 'multiple-choice',
        prompt: 'Teacher exact multiple-choice question?',
        options: ['Sí', 'No'],
        correctAnswer: 'Sí',
        dialogue: { prompt: '¡Hola! Bienvenido a Madrid. ¿Cómo estás hoy?', choices: [] },
        vocabHintsSource: 'teacher',
        vocabularyHints: []
      };
      saveCustomCurriculum(snapshotWithStaleDialogue, 'teacher@vit.ac.in', { skipAutoSync: true });
      const normalizedQ3 = getQuestionById('m1-q3')!;
      expect(normalizedQ3.dialogue).toBeUndefined();
      expect(normalizedQ3.prompt).toBe('Teacher exact multiple-choice question?');

      // C. LevelModal shows "No keyword provided by teacher (No coins deducted)" and never "500"
      const levelHtml = renderToString(
        <GameProvider>
          <LevelModal
            level={{ ...getCityById('madrid')!.levels[0], questions: [normalizedQ3] }}
            cityId="madrid"
            onClose={() => {}}
            onCompleteLevel={() => {}}
          />
        </GameProvider>
      );
      expect(levelHtml).toContain('Teacher exact multiple-choice question?');
      expect(levelHtml).not.toContain('Bienvenido a Madrid');
      expect(levelHtml).toContain('No keyword provided by teacher (No coins deducted)');
      expect(levelHtml).not.toContain('500 🪙');

      // D. Fill-blank without 6 underscores does NOT append "la derecha."
      const customFillHtml = renderToString(
        <GameProvider>
          <LevelModal
            level={{
              ...madridLevel1,
              questions: [
                {
                  id: 'fill-custom-1',
                  type: 'fill-blank',
                  prompt: 'Yo ___ estudiante de español.',
                  correctAnswer: 'soy',
                  explanation: 'Usamos soy para profesión.',
                  hints: [],
                  vocabHintsSource: 'teacher',
                  vocabularyHints: [],
                  syllabusRef: 'M1',
                  difficulty: 'easy'
                }
              ]
            }}
            cityId="madrid"
            onClose={() => {}}
            onCompleteLevel={() => {}}
          />
        </GameProvider>
      );
      expect(customFillHtml).toContain('Yo ');
      expect(customFillHtml).toContain(' estudiante de español.');
      expect(customFillHtml).not.toContain('la derecha.');

      // E. validateQuestion accepts 'dialogue' type edited by teacher
      expect(
        validateQuestion({
          id: 'dlg-edit-1',
          type: 'dialogue',
          prompt: '¿Qué prefieres tomar?',
          correctAnswer: 'Un café, por favor.',
          explanation: 'Cortesía básica.'
        }).valid
      ).toBe(true);

      // F. GameContext purchaseVocabHint refuses to deduct 500 coins for 0-keyword teacher question
      let purchaseOutcome: any = null;
      const Probe = () => {
        const { purchaseVocabHint } = useGame();
        purchaseOutcome = purchaseVocabHint('m1-q3');
        return <span>ok</span>;
      };
      renderToString(
        <GameProvider>
          <Probe />
        </GameProvider>
      );
      expect(purchaseOutcome).toEqual({
        success: false,
        reason: 'No keyword provided by teacher — no coins deducted.'
      });
    } finally {
      resetCurriculumToDefault({ skipAutoSync: true });
    }
  });

  it('15. 3-way Admin/Master-Admin/Student sync hardening: scoped caches, staff roster filter, legacy cleanup, case normalization, and fail-closed 502s', async () => {
    const storeMap = new Map<string, string>();
    const mockLocalStorage = {
      get length() {
        return storeMap.size;
      },
      key: (idx: number) => Array.from(storeMap.keys())[idx] ?? null,
      getItem: (k: string) => storeMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storeMap.set(k, String(v));
      },
      removeItem: (k: string) => {
        storeMap.delete(k);
      },
      clear: () => storeMap.clear()
    };
    const origWindow = (globalThis as any).window;
    vi.stubGlobal('window', {
      localStorage: mockLocalStorage,
      dispatchEvent: () => true
    });
    try {
      // A. Role & account-scoped assignment caches never bleed across roles or instructors
    const asgAdminA = [{ id: 'a-1', title: 'Admin A', description: '', type: 'written' as const, startDate: '2026-01-01T00:00:00Z', deadline: '2027-01-01T00:00:00Z', questions: [{ id: 'q1', prompt: 'Q1', type: 'written' as const }], createdAt: '2026-01-01T00:00:00Z' }];
    const asgAdminB = [{ ...asgAdminA[0], id: 'b-1', title: 'Admin B' }];
    const asgStudent = [{ ...asgAdminA[0], id: 's-1', title: 'Student S' }];
    saveLocalAssignments(asgAdminA, 'admin', 'a@edu.es');
    saveLocalAssignments(asgAdminB, 'admin', 'b@edu.es');
    saveLocalAssignments(asgStudent, 'student', 's@edu.es');
    expect(getLocalAssignments('admin', 'a@edu.es').map(a => a.id)).toEqual(['a-1']);
    expect(getLocalAssignments('admin', 'b@edu.es').map(a => a.id)).toEqual(['b-1']);
    expect(getLocalAssignments('student', 's@edu.es').map(a => a.id)).toEqual(['s-1']);
    clearLocalAssignmentsCache('student', 's@edu.es');
    expect(getLocalAssignments('student', 's@edu.es')).toEqual([]);
    expect(getLocalAssignments('admin', 'a@edu.es').map(a => a.id)).toEqual(['a-1']);
    clearLocalAssignmentsCache('admin', 'a@edu.es');
    expect(getLocalAssignments('admin', 'a@edu.es')).toEqual([]);
    expect(getLocalAssignments('admin', 'b@edu.es').map(a => a.id)).toEqual(['b-1']);
    clearLocalAssignmentsCache();
    expect(getLocalAssignments('admin', 'b@edu.es')).toEqual([]);

    // B. Factory default roundtrip matches via areJsonValuesEqual (0 false positives)
    const activeCopy = JSON.parse(JSON.stringify(getActiveCurriculum()));
    expect(areJsonValuesEqual(activeCopy, getActiveCurriculum())).toBe(true);

    // C. Assignments API: staff exclusion, legacy roster cleanup, mixed-case submission normalization, fail-closed 502
    const adminToken = signAdminToken({
      sessionId: 's-15',
      userId: 'teacher-15',
      email: 'teacher15@edu.es',
      role: 'admin',
      issuedAt: Date.now(),
      expiresAt: Date.now() + 60_000
    });
    const saToken = signSuperAdminToken({
      sessionId: 'sa-15',
      email: 'master_sa',
      role: 'superadmin',
      issuedAt: Date.now(),
      expiresAt: Date.now() + 60_000
    });
    const stuToken = signPlayerSessionToken({
      kind: 'player-session',
      userId: 'stu-15',
      email: 'stu15@edu.es',
      displayName: 'Stu 15',
      issuedAt: Date.now(),
      expiresAt: Date.now() + 60_000
    });

    const dbStore: Record<string, any> = {
      admin_teachership_rosters: {
        'Teacher15@edu.es': ['old.stu@edu.es']
      },
      'asg_admin::teacher15@edu.es': [
        {
          id: 'asg-15',
          title: 'Mixed Case Test',
          type: 'mcq',
          startDate: '2026-01-01T00:00:00.000Z',
          deadline: '2027-01-01T00:00:00.000Z',
          questions: [{ id: 'q1', prompt: 'Hola', type: 'mcq', options: ['a', 'b'], correctAnswer: 'a' }],
          createdBy: 'teacher15@edu.es'
        }
      ],
      assignment_submissions: {
        'asg-15': {
          'STU15@EDU.ES': {
            assignmentId: 'asg-15',
            studentEmail: 'STU15@EDU.ES',
            answers: { q1: 'a' },
            questionResults: { q1: { answer: 'a', isCorrect: true, expectedAnswer: 'a' } }
          }
        }
      }
    };

    const installDbFetch = (failIdMatch?: string) => {
      vi.stubGlobal('fetch', vi.fn(async (url: string, init?: any) => {
        const u = String(url);
        if (failIdMatch && u.includes(failIdMatch)) {
          return { ok: false, status: 500, json: async () => ({ error: 'boom' }) } as any;
        }
        if (u.includes('/rest/v1/player_progress') && u.includes('select=role')) {
          return { ok: true, json: async () => [{ role: 'admin' }] } as any;
        }
        if (u.includes('/rest/v1/player_progress') && u.includes('role=eq.admin')) {
          return { ok: true, json: async () => [{ id: 'teacher-15', email: 'teacher15@edu.es', display_name: 'Teacher 15', role: 'admin' }] } as any;
        }
        if (u.includes('/rest/v1/player_progress')) {
          return {
            ok: true,
            json: async () => [
              { id: 'teacher-15', email: 'teacher15@edu.es', display_name: 'Teacher 15', role: 'admin' },
              { id: 'sa-15', email: 'master@edu.es', display_name: 'Master', role: 'superadmin' },
              { id: 'stu-15', email: 'STU15@EDU.ES', display_name: 'Stu 15', role: 'user' }
            ]
          } as any;
        }
        if (u.includes('/rest/v1/audit_log')) return { ok: true } as any;
        if (u.includes('/rest/v1/curriculum_content')) {
          if (init?.method === 'POST') {
            const payload = JSON.parse(String(init.body));
            dbStore[payload.id] = payload.data;
            return { ok: true } as any;
          }
          if (u.includes('id=like.asg_admin::*') || u.includes('id=like.asg_admin%3A%3A*')) {
            return {
              ok: true,
              json: async () => Object.entries(dbStore)
                .filter(([k]) => k.startsWith('asg_admin::'))
                .map(([id, data]) => ({ id, data, updated_at: '2026-12-01T18:00:00Z' }))
            } as any;
          }
          if (u.includes('id=like.roster_admin::*') || u.includes('id=like.roster_admin%3A%3A*')) {
            return {
              ok: true,
              json: async () => Object.entries(dbStore)
                .filter(([k]) => k.startsWith('roster_admin::'))
                .map(([id, data]) => ({ id, data }))
            } as any;
          }
          if (u.includes('id=like.asg_sub::*') || u.includes('id=like.asg_sub%3A%3A*')) {
            return {
              ok: true,
              json: async () => Object.entries(dbStore)
                .filter(([k]) => k.startsWith('asg_sub::'))
                .map(([id, data]) => ({ id, data }))
            } as any;
          }
          if (u.includes('id=like.curr_admin::*') || u.includes('id=like.curr_admin%3A%3A*')) {
            return { ok: true, json: async () => [] } as any;
          }
          const eqMatch = u.match(/id=eq\.([^&]+)/);
          if (eqMatch) {
            const key = decodeURIComponent(eqMatch[1]);
            return {
              ok: true,
              json: async () => (key in dbStore ? [{ id: key, data: dbStore[key], updated_at: '2026-12-01T18:00:00Z' }] : [])
            } as any;
          }
        }
        return { ok: true, json: async () => [] } as any;
      }));
    };

    installDbFetch();

    // registered_students excludes admin and superadmin rows
    const regRes = createMockRes();
    await assignmentsHandler({
      method: 'GET',
      url: '/api/admin/assignments?mode=registered_students',
      query: { mode: 'registered_students' },
      headers: { cookie: `aventura_admin_token=${encodeURIComponent(adminToken)}` }
    }, regRes);
    expect(regRes.statusCode).toBe(200);
    expect(regRes.jsonBody.students.map((s: any) => s.email)).toEqual(['stu15@edu.es']);

    // save_roster rejects admin accounts
    const staffRosterRes = createMockRes();
    await assignmentsHandler({
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: `aventura_admin_token=${encodeURIComponent(adminToken)}` },
      body: { action: 'save_roster', students: ['teacher15@edu.es'] }
    }, staffRosterRes);
    expect(staffRosterRes.statusCode).toBe(400);

    // save_roster writes isolated row and removes legacy admin_teachership_rosters entry
    const saveRosterRes = createMockRes();
    await assignmentsHandler({
      method: 'PUT',
      headers: { 'content-type': 'application/json', cookie: `aventura_admin_token=${encodeURIComponent(adminToken)}` },
      body: { action: 'save_roster', students: ['STU15@EDU.ES'] }
    }, saveRosterRes);
    expect(saveRosterRes.statusCode).toBe(200);
    expect(dbStore['roster_admin::teacher15@edu.es']).toEqual(['stu15@edu.es']);
    expect(dbStore['admin_teachership_rosters']['Teacher15@edu.es']).toBeUndefined();

    // admin_submissions lowercases legacy mixed-case submission keys
    const admSubRes = createMockRes();
    await assignmentsHandler({
      method: 'GET',
      url: '/api/admin/assignments?mode=admin_submissions',
      query: { mode: 'admin_submissions' },
      headers: { cookie: `aventura_admin_token=${encodeURIComponent(adminToken)}` }
    }, admSubRes);
    expect(admSubRes.statusCode).toBe(200);
    expect(Object.keys(admSubRes.jsonBody.submissions['asg-15'])).toEqual(['stu15@edu.es']);

    // Student GET finds legacy mixed-case submission key
    const stuGetRes = createMockRes();
    await assignmentsHandler({
      method: 'GET',
      url: '/api/admin/assignments?studentEmail=stu15@edu.es',
      query: { studentEmail: 'stu15@edu.es' },
      headers: { cookie: `aventura_player_token=${encodeURIComponent(stuToken)}` }
    }, stuGetRes);
    expect(stuGetRes.statusCode).toBe(200);
    expect(stuGetRes.jsonBody.assignments.length).toBe(1);
    expect(stuGetRes.jsonBody.submissions['asg-15']).toBeDefined();

    // SuperAdmin dashboard lowercases legacy submission keys and unrosteredEmails
    const saDashOk = createMockRes();
    await superAdminHandler({
      method: 'GET',
      url: '/api/admin/superadmin?action=dashboard',
      query: { action: 'dashboard' },
      headers: { cookie: `aventura_superadmin_token=${encodeURIComponent(saToken)}` }
    }, saDashOk);
    expect(saDashOk.statusCode).toBe(200);
    expect(Object.keys(saDashOk.jsonBody.admins[0].submissions['asg-15'])).toEqual(['stu15@edu.es']);

    // Fail closed with 502 on Supabase read errors across curriculum, assignments, and superadmin
    installDbFetch('curr_admin');
    const currFailRes = createMockRes();
    await curriculumHandler({
      method: 'GET',
      url: '/api/admin/curriculum?mode=admin',
      query: { mode: 'admin' },
      headers: { cookie: `aventura_admin_token=${encodeURIComponent(adminToken)}` }
    }, currFailRes);
    expect(currFailRes.statusCode).toBe(502);

    installDbFetch('roster_admin');
    const rosterFailRes = createMockRes();
    await assignmentsHandler({
      method: 'GET',
      url: '/api/admin/assignments?mode=roster',
      query: { mode: 'roster' },
      headers: { cookie: `aventura_admin_token=${encodeURIComponent(adminToken)}` }
    }, rosterFailRes);
    expect(rosterFailRes.statusCode).toBe(502);

    installDbFetch('asg_admin');
    const saFailRes = createMockRes();
    await superAdminHandler({
      method: 'GET',
      url: '/api/admin/superadmin?action=dashboard',
      query: { action: 'dashboard' },
      headers: { cookie: `aventura_superadmin_token=${encodeURIComponent(saToken)}` }
    }, saFailRes);
    expect(saFailRes.statusCode).toBe(502);

    // Client fetch wrappers report success: false on 502 instead of silently returning empty {}
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 502, json: async () => ({}) }) as any));
    expect((await fetchAdminSubmissions()).success).toBe(false);
    expect((await fetchAdminRoster('teacher15@edu.es')).success).toBe(false);
    expect((await fetchAdminOwnAssignments('teacher15@edu.es')).success).toBe(false);
    expect(await checkAdminSessionServer()).toBe('error');
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) }) as any));
    expect(await checkAdminSessionServer()).toBe('unauthorized');
    } finally {
      vi.stubGlobal('window', origWindow);
    }
  });

  it('16. Button & sync audit regressions: error status ignored, MCQ validation, full JSON import validation & skipAutoSync', async () => {
    // A. subscribeSubAdminChanges ignores transient backend 'error' instead of firing false 'revoked'
    const events: string[] = [];
    const origBC = (globalThis as any).BroadcastChannel;
    const listeners: Array<(e: { data: any }) => void> = [];
    class FakeBC {
      onmessage: ((e: { data: any }) => void) | null = null;
      constructor(_name: string) {
        listeners.push((evt) => this.onmessage?.(evt));
      }
      postMessage(data: any) {
        listeners.forEach((fn) => fn({ data }));
      }
      close() {}
    }
    vi.stubGlobal('BroadcastChannel', FakeBC);
    const origWindow = (globalThis as any).window;
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => null,
        setItem: () => {},
        removeItem: () => {}
      },
      dispatchEvent: () => true
    });
    const fetchSpy = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({}) }) as any);
    vi.stubGlobal('fetch', fetchSpy);

    try {
      const unsub = subscribeSubAdminChanges(
        'teacher@edu.es',
        (evt) => events.push(evt.action),
        async () => 'error'
      );
      const bc = new FakeBC('aventura_admin_control');
      bc.postMessage({ email: 'teacher@edu.es', action: 'updated', ts: Date.now() });
      bc.postMessage({ email: 'teacher@edu.es', action: 'revoked', ts: Date.now() });
      await new Promise((r) => setTimeout(r, 20));
      unsub();
      bc.close();
      expect(events).toEqual([]);

      // B. validateQuestion rejects MCQ whose correctAnswer is not in options
      const badMcq = validateQuestion({
        id: 'mcq-bad-1',
        type: 'multiple-choice',
        prompt: '¿Cómo estás?',
        options: ['Bien', 'Mal'],
        correctAnswer: 'Excelente',
        explanation: 'Prueba',
        syllabusRef: 'M1',
        difficulty: 'easy'
      });
      expect(badMcq.valid).toBe(false);

      const goodMcq = validateQuestion({
        id: 'mcq-good-1',
        type: 'multiple-choice',
        prompt: '¿Cómo estás?',
        options: ['Bien', 'Mal'],
        correctAnswer: 'Bien',
        explanation: 'Prueba',
        syllabusRef: 'M1',
        difficulty: 'easy'
      });
      expect(goodMcq.valid).toBe(true);

      // C. importCurriculumJson validates every city and honors { skipAutoSync: true }
      const badSecondCity = importCurriculumJson(
        JSON.stringify({
          cities: [
            { id: 'c1', name: 'Madrid', levels: [{ id: 'l1', title: 'L1', questions: [] }] },
            { id: '', name: 'Broken', levels: [] }
          ]
        }),
        { skipAutoSync: true }
      );
      expect(badSecondCity.success).toBe(false);

      const badLevel = importCurriculumJson(
        JSON.stringify({
          cities: [
            { id: 'c1', name: 'Madrid', levels: [{ id: 'l1', title: 'L1', questions: 'not-array' }] }
          ]
        }),
        { skipAutoSync: true }
      );
      expect(badLevel.success).toBe(false);

      const validCities = JSON.parse(JSON.stringify(getActiveCurriculum()));
      fetchSpy.mockClear();
      const okImport = importCurriculumJson(JSON.stringify({ cities: validCities }), { skipAutoSync: true });
      expect(okImport.success).toBe(true);
      expect(fetchSpy).not.toHaveBeenCalled();

      // D. getOtherAdminsStudentOwners ignores legacy roster entries for deleted/inactive admins
      const adminToken = signAdminToken({
        sessionId: 'adm-16',
        userId: 'adm-16',
        email: 'active-teacher@edu.es',
        role: 'admin',
        issuedAt: Date.now(),
        expiresAt: Date.now() + 60_000
      });
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        const u = String(url);
        if (u.includes('/rest/v1/player_progress') && u.includes('select=role')) {
          return {
            ok: true,
            json: async () => [{ role: 'admin' }]
          } as any;
        }
        if (u.includes('/rest/v1/player_progress') && u.includes('role=eq.admin')) {
          return {
            ok: true,
            json: async () => [{ id: 'a1', email: 'active-teacher@edu.es', display_name: 'Active Teacher', role: 'admin' }]
          } as any;
        }
        if (u.includes('/rest/v1/player_progress')) {
          return {
            ok: true,
            json: async () => [
              { id: 'a1', email: 'active-teacher@edu.es', display_name: 'Active Teacher', role: 'admin' },
              { id: 's1', email: 'free-stu@edu.es', display_name: 'Free Student', role: 'user' }
            ]
          } as any;
        }
        if (u.includes('/rest/v1/curriculum_content')) {
          if (u.includes('id=like.roster_admin')) {
            return { ok: true, json: async () => [] } as any;
          }
          if (u.includes('id=eq.admin_teachership_rosters')) {
            return {
              ok: true,
              json: async () => [
                {
                  id: 'admin_teachership_rosters',
                  data: { 'removed-admin@edu.es': ['free-stu@edu.es'] }
                }
              ]
            } as any;
          }
        }
        return { ok: true, json: async () => [] } as any;
      }));

      const regRes = createMockRes();
      await assignmentsHandler(
        {
          method: 'GET',
          url: '/api/admin/assignments?mode=registered_students',
          query: { mode: 'registered_students' },
          headers: { cookie: `aventura_admin_token=${encodeURIComponent(adminToken)}` }
        },
        regRes
      );
      expect(regRes.statusCode).toBe(200);
      expect(regRes.jsonBody.students[0].email).toBe('free-stu@edu.es');
      expect(regRes.jsonBody.students[0].assignedToAdminEmail).toBeFalsy();
    } finally {
      resetLocalCurriculumCache();
      vi.stubGlobal('BroadcastChannel', origBC);
      vi.stubGlobal('window', origWindow);
    }
  });
});
