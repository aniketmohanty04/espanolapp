import { mergeRosters } from '../../server/rosters.js';
/**
 * Secret Super-Admin API Endpoint
 * Route: /api/admin/superadmin
 *
 * This endpoint powers the hidden master super-admin dashboard.
 * It is NOT linked from anywhere in the normal app UI.
 * Access is ONLY via direct URL: /superadmin
 *
 * Super-admin credentials are NEVER stored in Supabase or any client-side code.
 * They live exclusively in Vercel environment variables:
 *   SUPER_ADMIN_EMAIL    (default: admin@aventura.es)
 *   SUPER_ADMIN_PASSWORD (the plaintext secret; compared via constant-time SHA-256)
 *   SUPER_ADMIN_JWT_SECRET (separate signing secret for super-admin tokens)
 *
 * Cookie name: aventura_superadmin_token (separate from regular admin token)
 */

// @ts-ignore Node built-in
import crypto from 'node:crypto';
import { readPages, readRows } from '../../server/rows.js';
import {
  applyAdminCors,
  checkActionRateLimitDb,
  type SuperAdminPayload,
  SUPERADMIN_COOKIE_NAME as COOKIE_NAME,
  signSuperAdminToken,
  requireSuperAdmin
} from './requireAdmin.js';
import { buildCanonicalStarterProgress, executeStudentPasswordReset, getSupabaseServerEnv } from '../player.js';

declare const process: any;
declare const Buffer: any;

const SA_SESSION_MS = 4 * 60 * 60 * 1000; // 4 hours

// ─── Supabase helper ─────────────────────────────────────────────────────────

async function supabaseGet(path: string): Promise<any[] | null> {
  const { url, serviceKey: key } = getSupabaseServerEnv();
  if (!url || !key) return null;
  const many = path.includes('id=like.') || (path.startsWith('player_progress?') && !path.includes('email=eq.'));
  try {
    const endpoint = url + '/rest/v1/' + path;
    if (many) return await readPages(endpoint, key);
    return await readRows(await fetch(endpoint, {
      signal: AbortSignal.timeout(12000),
      headers: { apikey: key, Authorization: 'Bearer ' + key }
    }));
  } catch {
    return null;
  }
}

async function auditInstructor(actor: string, action: string, target: string) {
  const { url, serviceKey } = getSupabaseServerEnv();
  try {
    const response = await fetch(`${url}/rest/v1/audit_log`, {
      method: 'POST',
      signal: AbortSignal.timeout(4000),
      headers: { 'Content-Type': 'application/json', apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
      body: JSON.stringify({ actor_id: `superadmin:${actor}`, action, target_table: 'player_progress', target_id: target })
    });
    if (response.ok) return;
  } catch {
    // The account operation has already completed. Do not make it look retriable.
  }
  console.warn('[superadmin] Account audit write failed', action);
}

function hashSubAdminPassword(password: string): string {
  const saltHex = crypto.randomBytes(16).toString('hex');
  const iterations = 100000;
  const derivedHex = crypto
    .pbkdf2Sync(password, Buffer.from(saltHex, 'hex'), iterations, 32, 'sha256')
    .toString('hex');
  return `pbkdf2_sha256$${iterations}$${saltHex}$${derivedHex}`;
}

// ─── Rate limiting (DB-backed atomic RPC, fail-closed) ───────────────────────

const RL_MAX = 8;
const RL_WIN_SEC = 15 * 60;

async function clearSuperAdminRL(supabaseUrl: string, serviceKey: string, key: string): Promise<void> {
  if (!supabaseUrl || !serviceKey) return;
  try {
    await fetch(
      `${supabaseUrl}/rest/v1/gemini_rate_limits?user_id=eq.${encodeURIComponent(key)}&api_name=eq.superadmin_login`,
      {
        method: 'DELETE',
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` }
      }
    );
  } catch {
    // Non-blocking
  }
}

// ─── Main Handler ─────────────────────────────────────────────────────────────

export default async function handler(req: any, res: any) {
  try {
    applyAdminCors(req, res, 'GET, POST, OPTIONS');
    res.setHeader('Cache-Control', 'no-store');

    if (req.method === 'OPTIONS') return res.status(204).end();

    const url: string = req.url || '';
    const action: string = String(req.query?.action || '').toLowerCase();

    // ── GET /api/admin/superadmin?action=check-path&path=... ─────────────────
    // Verifies whether a path matches the server-side SUPER_ADMIN_PATH without
    // exposing the secret path in client JS bundles, HTML files, or robots.txt.
    if (req.method === 'GET' && action === 'check-path') {
      const rawCandidate = typeof req.query?.path === 'string'
        ? req.query.path
        : (() => {
            try {
              return new URL(url, 'http://localhost').searchParams.get('path') || '';
            } catch {
              return '';
            }
          })();
      const normalizedCandidate = '/' + String(rawCandidate || '').trim().replace(/^\/+|\/+$/g, '');
      if (!rawCandidate || normalizedCandidate === '/' || normalizedCandidate === '/superadmin' || normalizedCandidate.length > 128) {
        return res.status(404).json({ authorized: false });
      }

      const rawIp =
        req.headers?.['x-vercel-forwarded-for'] ||
        req.headers?.['x-real-ip'] ||
        req.headers?.['x-forwarded-for'] ||
        req.socket?.remoteAddress ||
        'unknown';
      const clientIp = rawIp.toString().split(',')[0].trim();

      const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
      const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
      const pathRl = await checkActionRateLimitDb({
        supabaseUrl,
        serviceKey,
        bucketKey: `sa_path:${clientIp}`,
        apiName: 'superadmin_path_check',
        maxRequests: 30,
        windowSeconds: RL_WIN_SEC
      });
      if (!pathRl.ok) {
        return res.status(503).json({ authorized: false });
      }
      if (!pathRl.allowed) {
        res.setHeader('Retry-After', String(pathRl.resetInSeconds));
        return res.status(429).json({ authorized: false });
      }

      const configuredPathRaw = (process.env.SUPER_ADMIN_PATH || '').trim();
      if (!configuredPathRaw) {
        return res.status(404).json({ authorized: false });
      }
      const expectedPath = '/' + configuredPathRaw.replace(/^\/+|\/+$/g, '');
      if (expectedPath === '/' || expectedPath === '/superadmin') {
        return res.status(404).json({ authorized: false });
      }

      const candDigest = crypto.createHash('sha256').update(normalizedCandidate).digest('hex');
      const expDigest = crypto.createHash('sha256').update(expectedPath).digest('hex');
      const candBuf = Buffer.from(candDigest);
      const expBuf = Buffer.from(expDigest);
      const matches = candBuf.length === expBuf.length && crypto.timingSafeEqual(candBuf, expBuf);

      if (!matches) {
        return res.status(404).json({ authorized: false });
      }
      return res.status(200).json({ authorized: true });
    }

    // ── POST /api/admin/superadmin?action=login ──────────────────────────────
    if (req.method === 'POST' && (action === 'login' || url.includes('/login'))) {
      const ct = String(req.headers?.['content-type'] || '').toLowerCase();
      if (!ct.startsWith('application/json'))
        return res.status(415).json({ error: 'Content-Type must be application/json' });

      let body = req.body;
      if (typeof body === 'string') { try { body = JSON.parse(body); } catch { return res.status(400).json({ error: 'Invalid JSON' }); } }
      if (!body || typeof body !== 'object' || typeof body.username !== 'string' || typeof body.password !== 'string')
        return res.status(400).json({ error: 'Invalid credentials format' });

      const username = body.username.trim();
      const password = body.password;
      if (!username || !password || username.length > 128 || password.length > 256)
        return res.status(400).json({ error: 'Invalid credentials format' });

      const rawIp =
        req.headers?.['x-vercel-forwarded-for'] ||
        req.headers?.['x-real-ip'] ||
        req.headers?.['x-forwarded-for'] ||
        req.socket?.remoteAddress ||
        'unknown';
      const clientIp = rawIp.toString().split(',')[0].trim();

      const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
      const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
      const saRl = await checkActionRateLimitDb({
        supabaseUrl,
        serviceKey,
        bucketKey: `sa_ip:${clientIp}`,
        apiName: 'superadmin_login',
        maxRequests: RL_MAX,
        windowSeconds: RL_WIN_SEC
      });
      if (!saRl.ok) {
        return res.status(503).json({
          error: 'Service Unavailable',
          message: 'Rate limit verification unavailable. Ensure database configuration is active.'
        });
      }
      if (!saRl.allowed) {
        res.setHeader('Retry-After', String(saRl.resetInSeconds));
        return res.status(429).json({
          error: 'Too Many Requests',
          message: `Too many super-admin login attempts. Wait ${Math.ceil(saRl.resetInSeconds / 60)} minutes.`
        });
      }

      // Credential check — env vars ONLY, never Supabase, no hardcoded fallbacks
      const expectedUsername = process.env.SUPER_ADMIN_USERNAME?.trim();
      const expectedPassword = process.env.SUPER_ADMIN_PASSWORD?.trim();

      if (!expectedUsername || !expectedPassword) {
        return res.status(503).json({ error: 'Service Unavailable', message: 'Master-Admin authentication is not configured on this server.' });
      }

      // Constant-time compare via SHA-256 digests
      const digestProvided = crypto.createHash('sha256').update(password).digest('hex');
      const digestExpected = crypto.createHash('sha256').update(expectedPassword).digest('hex');

      const bufA = Buffer.from(digestProvided);
      const bufB = Buffer.from(digestExpected);
      // Case-sensitive username comparison via constant-time hash
      const unBufA = Buffer.from(crypto.createHash('sha256').update(username).digest('hex'));
      const unBufB = Buffer.from(crypto.createHash('sha256').update(expectedUsername).digest('hex'));
      const userMatch = unBufA.length === unBufB.length && crypto.timingSafeEqual(unBufA, unBufB);
      const passMatch = bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);

      if (!userMatch || !passMatch) {
        return res.status(401).json({ error: 'Unauthorized', message: 'Invalid super-admin credentials.' });
      }

      await clearSuperAdminRL(supabaseUrl, serviceKey, `sa_ip:${clientIp}`);

      const now = Date.now();
      const payload: SuperAdminPayload = {
        sessionId: crypto.randomUUID(),
        email: expectedUsername, // store username in email field for token identity
        role: 'superadmin',
        issuedAt: now,
        expiresAt: now + SA_SESSION_MS
      };

      let token: string;
      try { token = signSuperAdminToken(payload); }
      catch { return res.status(503).json({ error: 'Service Unavailable', message: 'Super-admin token signing is not configured on this server.' }); }

      const isSecure = process.env.VERCEL === '1' || process.env.NODE_ENV === 'production' || req.headers?.['x-forwarded-proto'] === 'https';
      const cookieParts = [
        `${COOKIE_NAME}=${encodeURIComponent(token)}`,
        'HttpOnly',
        'SameSite=Strict',
        'Path=/',
        `Max-Age=${Math.floor(SA_SESSION_MS / 1000)}`
      ];
      if (isSecure) cookieParts.push('Secure');
      res.setHeader('Set-Cookie', cookieParts.join('; '));

      return res.status(200).json({ success: true, role: 'superadmin', username });
    }

    // ── POST /api/admin/superadmin?action=logout ─────────────────────────────
    if (req.method === 'POST' && (action === 'logout' || url.includes('/logout'))) {
      const isSecure = process.env.VERCEL === '1' || process.env.NODE_ENV === 'production' || req.headers?.['x-forwarded-proto'] === 'https';
      const expireParts = [
        `${COOKIE_NAME}=`,
        'HttpOnly',
        'SameSite=Strict',
        'Path=/',
        'Max-Age=0'
      ];
      if (isSecure) expireParts.push('Secure');
      res.setHeader('Set-Cookie', expireParts.join('; '));
      return res.status(200).json({ success: true });
    }

    // ── GET /api/admin/superadmin?action=session ─────────────────────────────
    if (req.method === 'GET' && (action === 'session' || url.includes('/session'))) {
      const pl = requireSuperAdmin(req, res);
      if (!pl) return;
      return res.status(200).json({ authenticated: true, email: pl.email, role: pl.role, expiresAt: pl.expiresAt });
    }

    // ── GET /api/admin/superadmin?action=dashboard ───────────────────────────
    if (req.method === 'GET' && (action === 'dashboard' || url.includes('/dashboard'))) {
      const pl = requireSuperAdmin(req, res);
      if (!pl) return;

      // Fetch legacy and isolated per-admin rows from Supabase curriculum_content in parallel
      const [
        rostersRow,
        isolatedRostersRows,
        assignmentsRow,
        isolatedAsgRows,
        submissionsRow,
        isolatedSubRows,
        curriculumRow,
        isolatedCurrRows,
        allPlayersRow
      ] = await Promise.all([
        supabaseGet('curriculum_content?id=eq.admin_teachership_rosters&select=data'),
        supabaseGet('curriculum_content?id=like.roster_admin::*&select=id,data'),
        supabaseGet('curriculum_content?id=eq.active_assignments&select=data'),
        supabaseGet('curriculum_content?id=like.asg_admin::*&select=id,data'),
        supabaseGet('curriculum_content?id=eq.assignment_submissions&select=data'),
        supabaseGet('curriculum_content?id=like.asg_sub::*&select=id,data'),
        supabaseGet('curriculum_content?id=eq.curriculum_by_admin&select=data'),
        supabaseGet('curriculum_content?id=like.curr_admin::*&select=id,data'),
        supabaseGet('player_progress?select=id,email,display_name,role,created_at')
      ]);

      const allAdminsRow = Array.isArray(allPlayersRow)
        ? allPlayersRow.filter((p: any) => p?.role === 'admin')
        : null;

      if (
        allAdminsRow === null ||
        allPlayersRow === null ||
        rostersRow === null ||
        isolatedRostersRows === null ||
        assignmentsRow === null ||
        isolatedAsgRows === null ||
        submissionsRow === null ||
        isolatedSubRows === null ||
        curriculumRow === null ||
        isolatedCurrRows === null
      ) {
        return res.status(502).json({
          error: 'Database Error',
          message: 'Unable to load complete operations data from the database.'
        });
      }

      const activeOwners = new Set(allAdminsRow.map(row => String(row.email || '').trim().toLowerCase()));
      activeOwners.add((process.env.ADMIN_EMAIL || 'admin@aventura.es').trim().toLowerCase());
      let rosters: Record<string, string[]>;
      try {
        rosters = mergeRosters(rostersRow, isolatedRostersRows, activeOwners);
      } catch {
        return res.status(502).json({ success: false, message: 'Incomplete roster data.' });
      }

      if (isolatedAsgRows.some(row => !Array.isArray(row.data)) ||
          isolatedCurrRows.some(row => !Array.isArray(row.data)) ||
          (assignmentsRow.length && !Array.isArray(assignmentsRow[0].data))) {
        return res.status(502).json({ success: false, message: 'Incomplete instructor data.' });
      }
      const assignmentMap = new Map<string, any>();
      const adminsWithDedicatedAsgRows = new Set<string>();
      if (Array.isArray(isolatedAsgRows)) {
        for (const r of isolatedAsgRows) {
          const owner = String(r?.id || '').replace(/^asg_admin::/, '').trim().toLowerCase();
          if (owner) adminsWithDedicatedAsgRows.add(owner);
          const items = Array.isArray(r?.data) ? r.data : [];
          for (const a of items) {
            if (a?.id) {
              assignmentMap.set(a.id, {
                ...a,
                createdBy: owner || String(a?.createdBy || '').trim().toLowerCase()
              });
            }
          }
        }
      }
      const legacyAssignments: any[] =
        Array.isArray(assignmentsRow) && Array.isArray(assignmentsRow[0]?.data) ? assignmentsRow[0].data : [];
      for (const a of legacyAssignments) {
        if (!a?.id) continue;
        const creator = String(a?.createdBy || '').trim().toLowerCase();
        if (creator && adminsWithDedicatedAsgRows.has(creator)) continue;
        if (!assignmentMap.has(a.id)) assignmentMap.set(a.id, a);
      }
      const allAssignments: any[] = Array.from(assignmentMap.values());
      const activeAssignmentIds = new Set(allAssignments.map((a: any) => String(a?.id || '')).filter(Boolean));

      const allSubmissions: Record<string, Record<string, any>> = {};
      if (Array.isArray(submissionsRow) && submissionsRow[0]?.data && typeof submissionsRow[0].data === 'object') {
        for (const [asgId, subsByStudent] of Object.entries(submissionsRow[0].data)) {
          if (!activeAssignmentIds.has(asgId) || !subsByStudent || typeof subsByStudent !== 'object') continue;
          const normalizedMap: Record<string, any> = {};
          for (const [stKey, stVal] of Object.entries(subsByStudent as Record<string, any>)) {
            const cleanSt = String(stKey || '').trim().toLowerCase();
            if (cleanSt && stVal && typeof stVal === 'object') {
              normalizedMap[cleanSt] = stVal;
            }
          }
          allSubmissions[asgId] = normalizedMap;
        }
      }
      if (Array.isArray(isolatedSubRows)) {
        for (const r of isolatedSubRows) {
          const parts = String(r?.id || '').split('::');
          if (parts.length >= 3 && r?.data && typeof r.data === 'object') {
            const asgId = parts[1];
            if (!activeAssignmentIds.has(asgId)) continue;
            const studentEmail = parts.slice(2).join('::').trim().toLowerCase();
            if ((r.data.assignmentId && r.data.assignmentId !== asgId) ||
                (r.data.studentEmail && String(r.data.studentEmail).trim().toLowerCase() !== studentEmail)) continue;
            if (!allSubmissions[asgId]) allSubmissions[asgId] = {};
            allSubmissions[asgId][studentEmail] = r.data;
          }
        }
      }

      const curriculumByAdmin: Record<string, any[]> = {};
      const adminsWithDedicatedCurrRows = new Set<string>();
      if (Array.isArray(isolatedCurrRows)) {
        for (const r of isolatedCurrRows) {
          const emailKey = String(r?.id || '').replace(/^curr_admin::/, '').trim().toLowerCase();
          if (emailKey) adminsWithDedicatedCurrRows.add(emailKey);
          if (emailKey && Array.isArray(r?.data)) {
            curriculumByAdmin[emailKey] = r.data;
          }
        }
      }
      if (Array.isArray(curriculumRow) && curriculumRow[0]?.data && typeof curriculumRow[0].data === 'object') {
        for (const [k, v] of Object.entries(curriculumRow[0].data)) {
          const emailKey = k.trim().toLowerCase();
          if (!emailKey || adminsWithDedicatedCurrRows.has(emailKey)) continue;
          if (Array.isArray(v)) {
            curriculumByAdmin[emailKey] = v;
          }
        }
      }

      const admins: any[] = Array.isArray(allAdminsRow) ? allAdminsRow : [];
      const allPlayers: any[] = Array.isArray(allPlayersRow) ? allPlayersRow : [];

      // Build per-admin summary
      const adminSummaries = admins.map((admin: any) => {
        const adminEmail: string = String(admin.email || '').trim().toLowerCase();
        const roster: string[] = Array.isArray(rosters[adminEmail]) ? rosters[adminEmail] : [];
        const myAssignments: any[] = allAssignments.filter(
          (a: any) => String(a?.createdBy || '').trim().toLowerCase() === adminEmail
        );
        const mySubmissions: Record<string, any> = {};
        for (const a of myAssignments) {
          mySubmissions[a.id] = allSubmissions[a.id] || {};
        }
        const myCurriculumEdits = Array.isArray(curriculumByAdmin[adminEmail]) ? curriculumByAdmin[adminEmail] : [];

        return {
          email: adminEmail,
          displayName: admin.display_name || adminEmail,
          createdAt: admin.created_at,
          rosterCount: roster.length,
          roster,
          assignments: myAssignments.map((a: any) => ({
            id: a.id,
            title: a.title,
            type: a.type,
            startDate: a.startDate,
            deadline: a.deadline,
            questionCount: Array.isArray(a.questions) ? a.questions.length : 0,
            submissionCount: Object.keys(allSubmissions[a.id] || {}).length
          })),
          submissions: mySubmissions,
          curriculumEditCount: myCurriculumEdits.length
        };
      });

      // Players not in any roster
      const allRosteredEmails = new Set(Object.values(rosters).flat().map((s: any) => String(s || '').trim().toLowerCase()));
      const studentPlayers = allPlayers.filter(
        (p: any) => p.role !== 'admin' && p.role !== 'superadmin' && p.email
      );
      const unrosteredStudents = studentPlayers
        .filter((p: any) => !allRosteredEmails.has(String(p?.email || '').trim().toLowerCase()))
        .map((p: any) => ({
          email: String(p.email).trim().toLowerCase(),
          displayName: p.display_name || String(p.email).split('@')[0],
          createdAt: p.created_at
        }));
      const allStudents = studentPlayers.map((p: any) => ({
        email: String(p.email).trim().toLowerCase(),
        displayName: p.display_name || String(p.email).split('@')[0],
        createdAt: p.created_at
      }));

      return res.status(200).json({
        generatedAt: new Date().toISOString(),
        totalAdmins: admins.length,
        totalPlayers: studentPlayers.length,
        unrosteredStudents,
        allStudents,
        admins: adminSummaries,
        // The dashboard already has each teacher's roster, assignment summaries and submissions.
        raw: req.query?.view === 'summary' ? { curriculumByAdmin } : {
          rosters,
          allAssignments,
          allSubmissions,
          curriculumByAdmin
        }
      });
    }

    // ── POST /api/admin/superadmin?action=create-admin ───────────────────────
    if (req.method === 'POST' && action === 'create-admin') {
      const pl = requireSuperAdmin(req, res);
      if (!pl) return;

      const ct = String(req.headers?.['content-type'] || '').toLowerCase();
      if (!ct.startsWith('application/json')) {
        return res.status(415).json({ error: 'Content-Type must be application/json' });
      }

      let body = req.body;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch { return res.status(400).json({ error: 'Invalid JSON' }); }
      }
      if (!body || typeof body !== 'object') {
        return res.status(400).json({ error: 'Invalid request body' });
      }

      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      const displayNameRaw = typeof body.displayName === 'string' ? body.displayName.trim() : '';

      if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: 'Bad Request', message: 'Please enter a valid email ID for the sub-admin.' });
      }
      if (!password || password.length < 8 || password.length > 128) {
        return res.status(400).json({ error: 'Bad Request', message: 'Password must be between 8 and 128 characters.' });
      }

      const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
      const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!supabaseUrl || !serviceKey) {
        return res.status(503).json({ error: 'Service Unavailable', message: 'Database service unavailable.' });
      }

      const displayName = (displayNameRaw || email.split('@')[0]).slice(0, 80);
      const passwordHash = hashSubAdminPassword(password);
      const nowIso = new Date().toISOString();

      const existingRows = await supabaseGet(
        `player_progress?email=eq.${encodeURIComponent(email)}&select=id,email,role`
      );
      if (!existingRows || existingRows.length > 1 || (existingRows.length && !existingRows[0].id)) {
        return res.status(502).json({ error: 'Database Error', message: 'Unable to check the existing account.' });
      }
      const exists = existingRows.length > 0;

      if (exists) {
        const patchRes = await fetch(
          `${supabaseUrl}/rest/v1/player_progress?email=eq.${encodeURIComponent(email)}`,
          {
            method: 'PATCH',
            headers: {
              'Content-Type': 'application/json',
              apikey: serviceKey,
              Authorization: `Bearer ${serviceKey}`,
              Prefer: 'return=minimal'
            },
            body: JSON.stringify({
              role: 'admin',
              password_hash: passwordHash,
              display_name: displayName,
              updated_at: nowIso
            })
          }
        );
        if (!patchRes.ok) {
          return res.status(500).json({ error: 'Database Error', message: 'Failed to update sub-admin account.' });
        }
      } else {
        const newSubAdminId = crypto.randomUUID();
        const insertRes = await fetch(`${supabaseUrl}/rest/v1/player_progress`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            Prefer: 'return=minimal'
          },
          body: JSON.stringify({
            id: newSubAdminId,
            email,
            display_name: displayName,
            password_hash: passwordHash,
            role: 'admin',
            progress: buildCanonicalStarterProgress(newSubAdminId, email, displayName),
            updated_at: nowIso
          })
        });
        if (!insertRes.ok) {
          console.error('[superadmin] failed to create sub-admin account', insertRes.status);
          return res.status(500).json({
            error: 'Database Error',
            message: 'Failed to create sub-admin account.'
          });
        }
      }

      await auditInstructor(pl.email, exists ? 'admin_updated' : 'admin_created', email);
      return res.status(200).json({
        success: true,
        updated: exists,
        admin: { email, displayName }
      });
    }

    // ── POST /api/admin/superadmin?action=remove-admin ───────────────────────
    if (req.method === 'POST' && action === 'remove-admin') {
      const pl = requireSuperAdmin(req, res);
      if (!pl) return;

      let body = req.body;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch { return res.status(400).json({ error: 'Invalid JSON' }); }
      }
      const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: 'Bad Request', message: 'Invalid email address.' });
      }

      const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
      const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!supabaseUrl || !serviceKey) {
        return res.status(503).json({ error: 'Service Unavailable', message: 'Database service unavailable.' });
      }

      const deleteRes = await fetch(
        `${supabaseUrl}/rest/v1/player_progress?email=eq.${encodeURIComponent(email)}&role=eq.admin`,
        {
          method: 'DELETE',
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            Prefer: 'return=minimal,count=exact'
          }
        }
      );

      if (!deleteRes.ok) {
        return res.status(500).json({ error: 'Database Error', message: 'Failed to remove sub-admin from the system.' });
      }

      if (deleteRes.headers?.get?.('content-range')?.endsWith('/0')) {
        return res.status(404).json({ success: false, message: 'The instructor account was not found.' });
      }

      // Clean up BOTH legacy shared rows and isolated per-admin rows (roster_admin::*, curr_admin::*, asg_admin::*, asg_sub::*)
      try {
        const [rostersRow, currRow, asgRow, isolatedAsgRow] = await Promise.all([
          supabaseGet('curriculum_content?id=eq.admin_teachership_rosters&select=data'),
          supabaseGet('curriculum_content?id=eq.curriculum_by_admin&select=data'),
          supabaseGet('curriculum_content?id=eq.active_assignments&select=data'),
          supabaseGet(`curriculum_content?id=eq.${encodeURIComponent(`asg_admin::${email}`)}&select=data`)
        ]);

        if (!rostersRow || !currRow || !asgRow || !isolatedAsgRow) throw new Error('Cleanup read failed');
        const nowIso = new Date().toISOString();
        const saveContent = (id: string, dataVal: any) =>
          fetch(`${supabaseUrl}/rest/v1/curriculum_content`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              apikey: serviceKey,
              Authorization: `Bearer ${serviceKey}`,
              Prefer: 'resolution=merge-duplicates,return=minimal'
            },
            body: JSON.stringify({
              id,
              curriculum_version: 1,
              data: dataVal,
              modified_by: 'superadmin',
              updated_at: nowIso
            })
          });

        const deleteContentRow = (filterQuery: string) =>
          fetch(`${supabaseUrl}/rest/v1/curriculum_content?${filterQuery}`, {
            method: 'DELETE',
            headers: {
              apikey: serviceKey,
              Authorization: `Bearer ${serviceKey}`,
              Prefer: 'return=minimal'
            }
          });

        const updates: Promise<any>[] = [
          deleteContentRow(`id=eq.${encodeURIComponent(`roster_admin::${email}`)}`),
          deleteContentRow(`id=eq.${encodeURIComponent(`curr_admin::${email}`)}`),
          deleteContentRow(`id=eq.${encodeURIComponent(`asg_admin::${email}`)}`)
        ];

        // Delete submissions tied exclusively to this admin's assignments
        const isolatedOwnedIds: string[] =
          Array.isArray(isolatedAsgRow) && Array.isArray(isolatedAsgRow[0]?.data)
            ? isolatedAsgRow[0].data.map((a: any) => String(a?.id || '')).filter(Boolean)
            : [];
        const legacyOwnedIds: string[] =
          Array.isArray(asgRow) && Array.isArray(asgRow[0]?.data)
            ? asgRow[0].data
                .filter((a: any) => String(a?.createdBy || '').trim().toLowerCase() === email)
                .map((a: any) => String(a?.id || ''))
                .filter(Boolean)
            : [];
        const ownedAssignmentIds = Array.from(new Set([...isolatedOwnedIds, ...legacyOwnedIds]));
        for (const asgId of ownedAssignmentIds) {
          updates.push(deleteContentRow(`id=like.${encodeURIComponent(`asg_sub::${asgId}::*`)}`));
        }

        if (Array.isArray(rostersRow) && rostersRow[0]?.data && typeof rostersRow[0].data === 'object') {
          const rosters = { ...rostersRow[0].data };
          if (email in rosters) {
            delete rosters[email];
            updates.push(saveContent('admin_teachership_rosters', rosters));
          }
        }

        if (Array.isArray(currRow) && currRow[0]?.data && typeof currRow[0].data === 'object') {
          const curr = { ...currRow[0].data };
          if (email in curr) {
            delete curr[email];
            updates.push(saveContent('curriculum_by_admin', curr));
          }
        }

        if (Array.isArray(asgRow) && Array.isArray(asgRow[0]?.data)) {
          const filtered = asgRow[0].data.filter(
            (a: any) => String(a?.createdBy || '').trim().toLowerCase() !== email
          );
          if (filtered.length !== asgRow[0].data.length) {
            updates.push(saveContent('active_assignments', filtered));
          }
        }

        const results = await Promise.allSettled(updates);
        if (results.some(result => result.status === 'rejected' || !result.value.ok)) throw new Error('Cleanup write failed');
      } catch {
        await auditInstructor(pl.email, 'admin_removal_cleanup_failed', email);
        return res.status(502).json({
          success: false, removed: true,
          message: 'Admin removal completed, but related data cleanup could not be confirmed.'
        });
      }

      await auditInstructor(pl.email, 'admin_removed', email);
      return res.status(200).json({ success: true });
    }

    // ── POST /api/admin/superadmin?action=reset-student-password ────────────
    if (req.method === 'POST' && action === 'reset-student-password') {
      const pl = requireSuperAdmin(req, res);
      if (!pl) return;

      const ct = String(req.headers?.['content-type'] || '').toLowerCase();
      if (!ct.startsWith('application/json')) {
        return res.status(415).json({ success: false, error: 'Content-Type must be application/json' });
      }

      let body = req.body;
      if (typeof body === 'string') {
        try { body = JSON.parse(body); } catch { return res.status(400).json({ success: false, error: 'Invalid JSON' }); }
      }
      if (!body || typeof body !== 'object') {
        return res.status(400).json({ success: false, error: 'Invalid request body' });
      }

      const { url: supabaseUrl, serviceKey } = getSupabaseServerEnv();
      return await executeStudentPasswordReset({
        url: supabaseUrl,
        serviceKey,
        actorId: `superadmin:${pl.email}`,
        actorEmail: pl.email,
        body,
        res
      });
    }

    return res.status(404).json({ error: 'Not Found' });
  } catch (err: any) {
    console.error('Super-admin handler error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
