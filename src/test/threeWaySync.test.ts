import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { broadcastCurriculumSyncSignal, getCurriculumSyncTabId, subscribeCloudSync } from '../services/cloudSync';
import { getAllRosters, mergeRosters } from '../../server/rosters';
import {
  getActiveCurriculum, loadAdminOwnCurriculum, loadCloudCurriculum, resetLocalCurriculumCache,
  resetCurriculumToDefaultCloud, saveCustomCurriculum, syncCurriculumToCloud
} from '../services/adminCurriculumService';
import {
  clearLocalAssignmentsCache, getLocalAssignments, getStudentSubmissions, loadStudentAssignmentsBundle,
  saveStudentSubmission, fetchRegisteredStudents
} from '../services/assignmentsService';
import { authDatabaseService } from '../services/authDatabaseService';
import player, { signPlayerSessionToken } from '../../api/player';
import curriculum from '../../api/admin/curriculum';
import assignments from '../../api/admin/assignments';
import superadmin from '../../api/admin/superadmin';
import { signAdminToken, signSuperAdminToken } from '../../api/admin/requireAdmin';

const teacher = 'teacher@example.test';
const student = 'member@example.test';
const other = 'other@example.test';
const legacy = [{ data: { [other]: [student], [teacher.toUpperCase()]: [student.toUpperCase(), student] } }];
const roster = [{ id: 'roster_admin::' + teacher, data: [] }];
const task = { id: 'task', title: 'Test', questions: [] };
const cities = [{ id: 'demo', name: 'Demo', levels: [] }];
const bundle = (id: string) => Response.json({ success: true, assignments: [{ ...task, id }], submissions: {} });
function deferred() {
  let finish!: (response: Response) => void;
  const promise = new Promise<Response>(resolve => { finish = resolve; });
  return { promise, finish };
}
function studentCookie() {
  return 'aventura_player_token=' + signPlayerSessionToken({
    kind: 'player-session', userId: 's', email: student, displayName: 'Member',
    issuedAt: Date.now(), expiresAt: Date.now() + 60000
  });
}
function response() {
  return { status: vi.fn().mockReturnThis(), setHeader: vi.fn(), json: vi.fn() };
}
beforeEach(() => {
  vi.stubEnv('SUPABASE_URL', 'https://db.example.test');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'fixture-service');
  vi.stubEnv('PLAYER_SESSION_SECRET', 'student-fixture-test-only');
  vi.stubEnv('SUPER_ADMIN_JWT_SECRET', 'master-fixture-test-only');
  vi.stubEnv('ADMIN_JWT_SECRET', 'admin-fixture-test-only');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  resetLocalCurriculumCache();
});

describe('instructor isolation', () => {
  it.each(['absent', 'failed cleanup', 'complete'])('keeps assignment deletion scoped when %s', async mode => {
    const cookie = 'aventura_admin_token=' + signAdminToken({
      role: 'admin', userId: 'env-admin-01', email: teacher, sessionId: 'a',
      issuedAt: Date.now(), expiresAt: Date.now() + 60000
    });
    const writes: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (init?.method === 'DELETE') {
        writes.push(decodeURIComponent(url));
        return Response.json({}, { status: mode === 'failed cleanup' ? 502 : 200 });
      }
      if (init?.method === 'POST') {
        writes.push(JSON.parse(String(init.body)).id || 'audit');
        return Response.json({});
      }
      if (decodeURIComponent(url).includes('eq.asg_admin::')) {
        return Response.json([{ data: mode === 'absent' ? [] : [task] }]);
      }
      return Response.json([]);
    });
    const res = response();
    await assignments({ method: 'DELETE', headers: { cookie }, query: { id: task.id } }, res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json.mock.calls[0][0]).toMatchObject({ success: true, assignments: [] });
    if (mode === 'absent') {
      expect(writes).toEqual([]);
    } else {
      expect(writes).toContain('asg_admin::' + teacher);
      expect(writes.some(url => url.includes('asg_sub::task::*'))).toBe(true);
      expect(res.json.mock.calls[0][0].cleanupComplete).toBe(mode === 'complete');
    }
  });

  it('prefers an empty dedicated roster, ignores inactive legacy owners, and removes duplicates', () => {
    const active = new Set([teacher]);
    expect(mergeRosters(legacy, [], active)).toEqual({ [teacher]: [student] });
    expect(mergeRosters(legacy, roster, active)).toEqual({ [teacher]: [] });
    expect(mergeRosters(legacy, [], new Set())).toEqual({});
    expect(() => mergeRosters(legacy, [{ ...roster[0], data: null }], active)).toThrow();
  });

  it('never turns an unavailable directory into a successful empty roster', async () => {
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.includes('player_progress')) return Response.json({}, { status: 500 });
      return Response.json(url.includes('admin_teachership_rosters') ? legacy : []);
    });
    await expect(getAllRosters('https://db.example.test', 'test')).rejects.toThrow();
  });

  it('uses the same teacher for curriculum, assignments and master roster, then clears all three', async () => {
    let cleared = false;
    vi.stubGlobal('fetch', async (input: string) => {
      const url = decodeURIComponent(input);
      if (url.includes('role=eq.admin')) return Response.json([{ id: 't', email: teacher, role: 'admin' }]);
      if (url.includes('player_progress?select')) return Response.json([{ id: 's', email: student, role: 'user' }]);
      if (url.includes('admin_teachership_rosters')) return Response.json(legacy);
      if (url.includes('like.roster_admin')) return Response.json(cleared ? roster : []);
      if (url.includes('eq.curriculum_by_admin')) return Response.json([{ data: { [teacher.toUpperCase()]: cities } }]);
      if (url.includes('like.asg_admin')) return Response.json([{ id: 'asg_admin::' + teacher, data: [task] }]);
      return Response.json([]);
    });
    const cookie = studentCookie();
    const master = 'aventura_superadmin_token=' + signSuperAdminToken({
      sessionId: 'm', email: 'master', role: 'superadmin', issuedAt: Date.now(), expiresAt: Date.now() + 60000
    });
    for (cleared of [false, true]) {
      const lesson = response(), tasks = response(), dashboard = response();
      const req = { method: 'GET', headers: { cookie }, query: { studentEmail: student } };
      await curriculum(req, lesson);
      await assignments(req, tasks);
      await superadmin({ method: 'GET', headers: { cookie: master }, query: { action: 'dashboard' } }, dashboard);
      for (const res of [lesson, tasks, dashboard]) expect(res.status).toHaveBeenCalledWith(200);
      expect(lesson.json.mock.calls[0][0].cities).toEqual(cleared ? null : cities);
      expect(tasks.json.mock.calls[0][0].assignments).toHaveLength(cleared ? 0 : 1);
      expect(dashboard.json.mock.calls[0][0].admins[0].roster).toEqual(cleared ? [] : [student]);
      expect(dashboard.json.mock.calls[0][0].unrosteredStudents).toHaveLength(cleared ? 1 : 0);
    }
  });

  it('checks the account before writing game progress after a cookie switch', async () => {
    const db = vi.fn();
    vi.stubGlobal('fetch', db);
    const res = response();
    await player({ method: 'PUT', headers: { cookie: studentCookie() }, body: { progress: {}, expectedEmail: other } }, res);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(db).not.toHaveBeenCalled();
  });

  it('declines mismatched or incomplete remote game progress', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ authenticated: true, user: { email: other }, progress: {} }));
    expect(await authDatabaseService.readRemoteProgress(student)).toBeNull();
    expect(await authDatabaseService.readRemoteProgress(other)).toBeNull();
  });
});

describe('browser synchronization', () => {
  const storage = new Map<string, string>();
  let channel: { onmessage?: (event: { data: unknown }) => void };
  const post = vi.fn();
  beforeEach(() => {
    storage.clear();
    post.mockClear();
    vi.stubGlobal('window', Object.assign(new EventTarget(), {
      location: { pathname: '/' }, setInterval, clearInterval,
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => storage.set(key, value),
        removeItem: (key: string) => storage.delete(key)
      }
    }));
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'visible' }));
    vi.stubGlobal('BroadcastChannel', class {
      onmessage?: (event: { data: unknown }) => void;
      constructor() { channel = { onmessage: event => this.onmessage?.(event) }; }
      close() {}
      postMessage = post;
    });
  });

  it('coalesces channel, storage and DOM signals and skips self, hidden and disposed listeners', async () => {
    vi.useFakeTimers();
    window.setInterval = setInterval;
    window.clearInterval = clearInterval;
    const refresh = vi.fn();
    const stop = subscribeCloudSync(refresh, ['assignments', 'submissions', 'roster'], student);
    channel.onmessage?.({ data: { kind: 'assignments', tabId: getCurriculumSyncTabId() } });
    window.dispatchEvent(Object.assign(new Event('storage'), { key: 'aventura_assignments_v1::student::' + other }));
    await vi.advanceTimersByTimeAsync(50);
    expect(refresh).not.toHaveBeenCalled();
    channel.onmessage?.({ data: { kind: 'submissions', tabId: 'another' } });
    window.dispatchEvent(Object.assign(new Event('storage'), { key: 'aventura_admin_roster_v1_' + teacher }));
    window.dispatchEvent(new CustomEvent('aventura-assignments-updated', { detail: { sync: true } }));
    await vi.advanceTimersByTimeAsync(50);
    expect(refresh).toHaveBeenCalledTimes(1);
    Object.assign(document, { visibilityState: 'hidden' });
    await vi.advanceTimersByTimeAsync(30000);
    expect(refresh).toHaveBeenCalledTimes(1);
    Object.assign(document, { visibilityState: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(30000);
    expect(refresh).toHaveBeenCalledTimes(3);
    stop();
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(30000);
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it('keeps a pending refresh when another tab publishes during a slow request', async () => {
    vi.useFakeTimers();
    window.setInterval = setInterval;
    window.clearInterval = clearInterval;
    const slow = deferred();
    const refresh = vi.fn(() => slow.promise);
    const stop = subscribeCloudSync(refresh, ['submissions']);
    for (let i = 0; i < 3; i++) {
      channel.onmessage?.({ data: { kind: 'submissions', tabId: 'other' } });
      await vi.advanceTimersByTimeAsync(50);
    }
    expect(refresh).toHaveBeenCalledOnce();
    slow.finish(Response.json({}));
    await vi.advanceTimersByTimeAsync(50);
    expect(refresh).toHaveBeenCalledTimes(2);
    stop();
  });

  it('uses a content-free storage fallback for a committed change', () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    broadcastCurriculumSyncSignal('roster');
    expect(JSON.parse(storage.get('aventura_curriculum_sync')!)).toMatchObject({ kind: 'roster' });
    expect(storage.get('aventura_curriculum_sync')).not.toContain('@');
  });

  it('does not overwrite in-memory curriculum if an editor opened while fetching', async () => {
    const slow = deferred();
    vi.stubGlobal('fetch', () => slow.promise);
    let editable = true;
    const result = loadAdminOwnCurriculum(teacher, () => editable);
    editable = false;
    slow.finish(Response.json({ success: true, cities }));
    expect(await result).toBeNull();
    expect(getActiveCurriculum()[0].id).not.toBe('demo');
  });

  it('does not reset a new account after a previous teacher reset completes', async () => {
    const slow = deferred();
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(Response.json({ success: true, cities: null }))
      .mockReturnValueOnce(slow.promise)
      .mockResolvedValueOnce(Response.json({ success: true, cities })));
    await loadAdminOwnCurriculum(teacher);
    const reset = resetCurriculumToDefaultCloud();
    await loadAdminOwnCurriculum(other);
    slow.finish(Response.json({ success: true }));
    expect((await reset).success).toBe(true);
    expect(getActiveCurriculum()[0].name).toBe('Demo');
  });

  it('keeps a failed publish until explicitly saved and announces only confirmed changes', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ success: true, cities: null }));
    await loadAdminOwnCurriculum(teacher);
    saveCustomCurriculum(cities as any, teacher, { skipAutoSync: true });
    vi.stubGlobal('fetch', async () => Response.json({ success: false }, { status: 502 }));
    expect((await syncCurriculumToCloud(getActiveCurriculum())).success).toBe(false);
    expect((await resetCurriculumToDefaultCloud()).success).toBe(false);
    expect(post).not.toHaveBeenCalled();
    vi.stubGlobal('fetch', async () => Response.json({ success: true, cities: null }));
    expect(await loadAdminOwnCurriculum(teacher)).toBeNull();
    expect(getActiveCurriculum()[0].id).toBe('demo');
    expect((await syncCurriculumToCloud(getActiveCurriculum())).success).toBe(true);
    expect(post).toHaveBeenCalledOnce();
    expect((await loadAdminOwnCurriculum(teacher))?.[0].id).not.toBe('demo');
  });

  it('never reads another student’s cached curriculum during a failed account switch', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ success: true, cities }));
    expect(await loadCloudCurriculum(true, student)).toBe(true);
    vi.stubGlobal('fetch', async () => Response.json({}, { status: 502 }));
    expect(await loadCloudCurriculum(true, other)).toBe(false);
    expect(getActiveCurriculum()[0].id).not.toBe('demo');
  });

  it('prevents late reads from overwriting a newer student list or a submitted answer', async () => {
    const slow = deferred();
    vi.stubGlobal('fetch', vi.fn().mockReturnValueOnce(slow.promise).mockResolvedValueOnce(bundle('new')));
    const old = loadStudentAssignmentsBundle(student);
    await loadStudentAssignmentsBundle(student);
    saveStudentSubmission(student, { assignmentId: 'new', submittedAt: 'today', answers: { q: 'Hola' } });
    slow.finish(bundle('old'));
    expect((await old).stale).toBe(true);
    expect(getLocalAssignments('student', student)[0].id).toBe('new');
    expect(getStudentSubmissions(student).new.answers.q).toBe('Hola');
    clearLocalAssignmentsCache('student', student);
    expect(getStudentSubmissions(student)).toEqual({});
  });

  it('retains cached assignments on missing submission data and distinguishes a failed student directory', async () => {
    vi.stubGlobal('fetch', async () => bundle('existing'));
    await loadStudentAssignmentsBundle(student);
    vi.stubGlobal('fetch', async () => Response.json({ success: true, assignments: [] }));
    expect((await loadStudentAssignmentsBundle(student)).assignments[0].id).toBe('existing');
    expect(await fetchRegisteredStudents()).toBeNull();
  });
});
