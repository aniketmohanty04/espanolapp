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
import { applyAdminCors } from './requireAdmin.js';

declare const process: any;
declare const Buffer: any;

// ─── Super-Admin Token ────────────────────────────────────────────────────────

interface SuperAdminPayload {
  sessionId: string;
  email: string;
  role: 'superadmin';
  issuedAt: number;
  expiresAt: number;
}

const SA_SESSION_MS = 4 * 60 * 60 * 1000; // 4 hours
const COOKIE_NAME = 'aventura_superadmin_token';

function getSuperAdminJwtSecret(): string {
  const s =
    process.env?.SUPER_ADMIN_JWT_SECRET ||
    process.env?.ADMIN_JWT_SECRET;
  if (s && typeof s === 'string' && s.trim().length >= 16) return s.trim();
  throw new Error('SUPER_ADMIN_JWT_SECRET is not configured.');
}

function signSuperAdminToken(payload: SuperAdminPayload): string {
  const secret = getSuperAdminJwtSecret();
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

function verifySuperAdminToken(token: string): SuperAdminPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  try {
    const secret = getSuperAdminJwtSecret();
    const expected = crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
    const hdr = JSON.parse(Buffer.from(header, 'base64url').toString('utf8'));
    if (!hdr || hdr.alg !== 'HS256') return null;
    const pl: SuperAdminPayload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!pl || pl.role !== 'superadmin') return null;
    if (Date.now() > pl.expiresAt) return null;
    return pl;
  } catch {
    return null;
  }
}

function extractSuperAdminToken(req: any): string | null {
  const cookieHeader = req.headers?.cookie || req.headers?.Cookie;
  if (cookieHeader && typeof cookieHeader === 'string') {
    for (const c of cookieHeader.split(';').map((s: string) => s.trim())) {
      if (c.startsWith(`${COOKIE_NAME}=`)) {
        return decodeURIComponent(c.substring(COOKIE_NAME.length + 1));
      }
    }
  }
  const auth = req.headers?.authorization || req.headers?.Authorization;
  if (auth && typeof auth === 'string' && auth.startsWith('Bearer ')) return auth.substring(7).trim();
  return null;
}

function requireSuperAdmin(req: any, res: any): SuperAdminPayload | null {
  const token = extractSuperAdminToken(req);
  if (!token) {
    res.status(401).json({ error: 'Unauthorized', message: 'No super-admin session. Access denied.' });
    return null;
  }
  const pl = verifySuperAdminToken(token);
  if (!pl) {
    res.status(403).json({ error: 'Forbidden', message: 'Invalid or expired super-admin token.' });
    return null;
  }
  return pl;
}

// ─── Supabase helper ─────────────────────────────────────────────────────────

async function supabaseGet(path: string): Promise<any> {
  const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  const res = await fetch(`${url}/rest/v1/${path}`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` }
  });
  if (!res.ok) return null;
  return res.json();
}

function hashSubAdminPassword(password: string): string {
  const saltHex = crypto.randomBytes(16).toString('hex');
  const iterations = 100000;
  const derivedHex = crypto
    .pbkdf2Sync(password, Buffer.from(saltHex, 'hex'), iterations, 32, 'sha256')
    .toString('hex');
  return `pbkdf2_sha256$${iterations}$${saltHex}$${derivedHex}`;
}

// ─── Rate limiting ────────────────────────────────────────────────────────────

interface RLRecord { attempts: number; firstAt: number; }
const rlMap = new Map<string, RLRecord>();
const RL_MAX = 8;
const RL_WIN = 15 * 60 * 1000;

function checkRL(key: string): boolean {
  const now = Date.now();
  const rec = rlMap.get(key);
  if (!rec || now - rec.firstAt > RL_WIN) { rlMap.set(key, { attempts: 1, firstAt: now }); return true; }
  rec.attempts += 1;
  return rec.attempts <= RL_MAX;
}
function clearRL(key: string) { rlMap.delete(key); }

// ─── Main Handler ─────────────────────────────────────────────────────────────

export default async function handler(req: any, res: any) {
  try {
    applyAdminCors(req, res, 'GET, POST, OPTIONS');
    res.setHeader('Cache-Control', 'no-store');

    if (req.method === 'OPTIONS') return res.status(204).end();

    const url: string = req.url || '';
    const action: string = String(req.query?.action || '').toLowerCase();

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

      if (!checkRL(`sa_ip:${clientIp}`)) {
        res.setHeader('Retry-After', '900');
        return res.status(429).json({ error: 'Too Many Requests', message: 'Too many super-admin login attempts. Wait 15 minutes.' });
      }

      // Credential check — env vars ONLY, never Supabase, no hardcoded fallbacks
      const expectedUsername = process.env.SUPER_ADMIN_USERNAME?.trim();
      const expectedPassword = process.env.SUPER_ADMIN_PASSWORD?.trim();

      if (!expectedUsername || !expectedPassword) {
        return res.status(503).json({ error: 'Service Unavailable', message: 'Super-admin is not configured on this server. Set SUPER_ADMIN_USERNAME and SUPER_ADMIN_PASSWORD in environment variables.' });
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

      clearRL(`sa_ip:${clientIp}`);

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
      catch (e: any) { return res.status(503).json({ error: 'Service Unavailable', message: e.message }); }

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

      // Fetch all data from Supabase curriculum_content (column is `data`) in parallel
      const [
        rostersRow,
        assignmentsRow,
        submissionsRow,
        curriculumRow,
        allAdminsRow,
        allPlayersRow
      ] = await Promise.all([
        supabaseGet('curriculum_content?id=eq.admin_teachership_rosters&select=data'),
        supabaseGet('curriculum_content?id=eq.active_assignments&select=data'),
        supabaseGet('curriculum_content?id=eq.assignment_submissions&select=data'),
        supabaseGet('curriculum_content?id=eq.curriculum_by_admin&select=data'),
        supabaseGet('player_progress?role=eq.admin&select=id,email,display_name,role,created_at'),
        supabaseGet('player_progress?select=id,email,display_name,role,created_at&limit=1000')
      ]);

      const rosters: Record<string, string[]> =
        Array.isArray(rostersRow) && rostersRow[0]?.data ? rostersRow[0].data : {};
      const allAssignments: any[] =
        Array.isArray(assignmentsRow) && assignmentsRow[0]?.data ? assignmentsRow[0].data : [];
      const allSubmissions: Record<string, Record<string, any>> =
        Array.isArray(submissionsRow) && submissionsRow[0]?.data ? submissionsRow[0].data : {};
      const curriculumByAdmin: Record<string, any[]> =
        Array.isArray(curriculumRow) && curriculumRow[0]?.data ? curriculumRow[0].data : {};
      const admins: any[] = Array.isArray(allAdminsRow) ? allAdminsRow : [];
      const allPlayers: any[] = Array.isArray(allPlayersRow) ? allPlayersRow : [];

      // Build per-admin summary
      const adminSummaries = admins.map((admin: any) => {
        const adminEmail: string = admin.email || '';
        const roster: string[] = rosters[adminEmail] || [];
        const myAssignments: any[] = allAssignments.filter(
          (a: any) => a.createdBy === adminEmail
        );
        const mySubmissions: Record<string, any> = {};
        for (const a of myAssignments) {
          mySubmissions[a.id] = allSubmissions[a.id] || {};
        }
        const myCurriculumEdits = curriculumByAdmin[adminEmail] || [];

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
      const allRosteredEmails = new Set(Object.values(rosters).flat());
      const unrosteredStudents = allPlayers
        .filter((p: any) => p.role !== 'admin' && !allRosteredEmails.has(p.email))
        .map((p: any) => ({ email: p.email, displayName: p.display_name, createdAt: p.created_at }));

      return res.status(200).json({
        generatedAt: new Date().toISOString(),
        totalAdmins: admins.length,
        totalPlayers: allPlayers.filter((p: any) => p.role !== 'admin').length,
        unrosteredStudents,
        admins: adminSummaries,
        // Raw data for drilldown (super-admin only)
        raw: {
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

      const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
      const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!supabaseUrl || !serviceKey) {
        return res.status(503).json({ error: 'Service Unavailable', message: 'Supabase service key not configured.' });
      }

      const displayName = (displayNameRaw || email.split('@')[0]).slice(0, 80);
      const passwordHash = hashSubAdminPassword(password);
      const nowIso = new Date().toISOString();

      const existingRows = await supabaseGet(
        `player_progress?email=eq.${encodeURIComponent(email)}&select=id,email,role`
      );
      const exists = Array.isArray(existingRows) && existingRows.length > 0;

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
        const insertRes = await fetch(`${supabaseUrl}/rest/v1/player_progress`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            Prefer: 'return=minimal'
          },
          body: JSON.stringify({
            id: crypto.randomUUID(),
            email,
            display_name: displayName,
            password_hash: passwordHash,
            role: 'admin',
            progress: {},
            updated_at: nowIso
          })
        });
        if (!insertRes.ok) {
          const errText = await insertRes.text().catch(() => '');
          return res.status(500).json({
            error: 'Database Error',
            message: `Failed to create sub-admin account.${errText ? ` (${errText.slice(0, 140)})` : ''}`
          });
        }
      }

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

      const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
      const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!supabaseUrl || !serviceKey) {
        return res.status(503).json({ error: 'Service Unavailable', message: 'Supabase service key not configured.' });
      }

      const deleteRes = await fetch(
        `${supabaseUrl}/rest/v1/player_progress?email=eq.${encodeURIComponent(email)}&role=eq.admin`,
        {
          method: 'DELETE',
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`,
            Prefer: 'return=minimal'
          }
        }
      );

      if (!deleteRes.ok) {
        return res.status(500).json({ error: 'Database Error', message: 'Failed to remove sub-admin from the system.' });
      }

      // Clean up this sub-admin's roster, curriculum overrides, and assignments
      try {
        const [rostersRow, currRow, asgRow] = await Promise.all([
          supabaseGet('curriculum_content?id=eq.admin_teachership_rosters&select=data'),
          supabaseGet('curriculum_content?id=eq.curriculum_by_admin&select=data'),
          supabaseGet('curriculum_content?id=eq.active_assignments&select=data')
        ]);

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

        const updates: Promise<any>[] = [];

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

        if (updates.length > 0) await Promise.all(updates);
      } catch {
        // Non-blocking cleanup
      }

      return res.status(200).json({ success: true });
    }

    return res.status(404).json({ error: 'Not Found' });
  } catch (err: any) {
    console.error('Super-admin handler error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
