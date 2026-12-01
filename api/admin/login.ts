// Serverless Function: /api/admin/login
// Dedicated server-side Admin Login endpoint with RBAC, rate-limiting, and HttpOnly session cookies.

// @ts-ignore Node built-in module in Vercel serverless runtime
import crypto from 'node:crypto';
import {
  signAdminToken,
  signAdminPortalToken,
  verifyAdminPortalToken,
  extractPortalTokenFromRequest,
  ADMIN_PORTAL_COOKIE_NAME,
  applyAdminCors,
  checkActionRateLimitDb,
  type AdminTokenPayload,
  type AdminPortalTokenPayload
} from './requireAdmin.js';

declare const process: any;
declare const Buffer: any;

const MAX_ATTEMPTS = 10;
const WINDOW_SECONDS = 15 * 60; // 15 minutes
const SESSION_LIFETIME_MS = 2 * 60 * 60 * 1000; // 2 hours
const PORTAL_GATE_LIFETIME_MS = 15 * 60 * 1000; // 15 minutes

function safeConstantTimeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function parseJsonRequestBody(req: any): Promise<any> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      return JSON.parse(req.body);
    }
    return req.body;
  }
  if (typeof req.on !== 'function') {
    return undefined;
  }
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk: any) => {
      raw += chunk;
      if (raw.length > 64 * 1024) {
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function getClientIpAddress(req: any): string {
  const rawIp =
    req.headers?.['x-vercel-forwarded-for'] ||
    req.headers?.['x-vercel-ip'] ||
    req.headers?.['x-real-ip'] ||
    req.socket?.remoteAddress ||
    req.headers?.['x-forwarded-for'] ||
    'unknown';
  return rawIp.toString().split(',')[0].trim();
}

async function clearAdminLoginRateLimit(
  supabaseUrl: string,
  serviceKey: string,
  key: string,
  apiName: string = 'admin_login_pair'
): Promise<void> {
  if (!supabaseUrl || !serviceKey) return;
  try {
    await fetch(
      `${supabaseUrl}/rest/v1/gemini_rate_limits?user_id=eq.${encodeURIComponent(key)}&api_name=eq.${encodeURIComponent(apiName)}`,
      {
        method: 'DELETE',
        headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` }
      }
    );
  } catch {
    // Non-blocking
  }
}

async function issueAdminPortalGateResponse(
  req: any,
  res: any,
  opts: { clientIp: string }
) {
  const portalSessionId = crypto.randomUUID();
  const now = Date.now();

  const portalPayload: AdminPortalTokenPayload = {
    sessionId: portalSessionId,
    purpose: 'admin-portal-gate',
    issuedAt: now,
    expiresAt: now + PORTAL_GATE_LIFETIME_MS
  };

  let signedPortalToken: string;
  try {
    signedPortalToken = signAdminPortalToken(portalPayload);
  } catch {
    return res.status(503).json({
      error: 'Service Unavailable',
      message: 'Server admin portal signing is not configured: ADMIN_JWT_SECRET is missing or too short (min 16 chars).'
    });
  }

  const isSecure =
    process.env.VERCEL === '1' ||
    process.env.NODE_ENV === 'production' ||
    req.headers?.['x-forwarded-proto'] === 'https';
  const cookieFlags = [
    `${ADMIN_PORTAL_COOKIE_NAME}=${encodeURIComponent(signedPortalToken)}`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/',
    `Max-Age=${Math.floor(PORTAL_GATE_LIFETIME_MS / 1000)}`
  ];
  if (isSecure) {
    cookieFlags.push('Secure');
  }

  res.setHeader('Set-Cookie', cookieFlags.join('; '));

  await recordAuditLog('admin-portal-gate', 'admin_portal_key_success', {
    portalSessionId,
    ip: opts.clientIp
  });

  return res.status(200).json({
    success: true,
    portalUnlocked: true,
    step: 'teacher-login',
    message: 'Portal access key verified. Please sign in with your teacher email and password.'
  });
}

async function issueAdminSessionResponse(
  req: any,
  res: any,
  opts: { userId: string; email: string; displayName?: string; portalSessionId?: string; clientIp: string; auditAction: string }
) {
  const sessionId = crypto.randomUUID();
  const now = Date.now();

  const tokenPayload: AdminTokenPayload = {
    sessionId,
    userId: opts.userId,
    email: opts.email,
    role: 'admin',
    issuedAt: now,
    expiresAt: now + SESSION_LIFETIME_MS
  };

  let signedToken: string;
  try {
    signedToken = signAdminToken(tokenPayload);
  } catch {
    return res.status(503).json({
      error: 'Service Unavailable',
      message: 'Server admin session signing is not configured: ADMIN_JWT_SECRET is missing or too short (min 16 chars).'
    });
  }

  const isSecure =
    process.env.VERCEL === '1' ||
    process.env.NODE_ENV === 'production' ||
    req.headers?.['x-forwarded-proto'] === 'https';
  const cookieFlags = [
    `aventura_admin_token=${encodeURIComponent(signedToken)}`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/',
    `Max-Age=${Math.floor(SESSION_LIFETIME_MS / 1000)}`
  ];
  if (isSecure) {
    cookieFlags.push('Secure');
  }

  res.setHeader('Set-Cookie', cookieFlags.join('; '));

  await recordAuditLog(opts.userId, opts.auditAction, {
    email: opts.email,
    role: 'admin',
    ...(opts.displayName ? { displayName: opts.displayName } : {}),
    ...(opts.portalSessionId ? { portalSessionId: opts.portalSessionId } : {}),
    sessionId,
    ip: opts.clientIp
  });

  return res.status(200).json({
    success: true,
    authenticated: true,
    redirect: '/admin/dashboard',
    user: {
      id: opts.userId,
      email: opts.email,
      ...(opts.displayName ? { displayName: opts.displayName } : {}),
      role: 'admin'
    }
  });
}

// Write to Supabase audit_log table if configured
async function recordAuditLog(actorId: string, action: string, metadata: Record<string, any> = {}): Promise<void> {
  const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (supabaseUrl && serviceKey) {
    try {
      await fetch(`${supabaseUrl}/rest/v1/audit_log`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': serviceKey,
          'Authorization': `Bearer ${serviceKey}`,
          'Prefer': 'return=minimal'
        },
        body: JSON.stringify({
          actor_id: actorId,
          action,
          target_table: 'auth',
          timestamp: new Date().toISOString(),
          metadata
        })
      });
    } catch {
      // Non-blocking fallback
    }
  }
}

export default async function handler(req: any, res: any) {
  try {
    applyAdminCors(req, res, 'POST, OPTIONS');

    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }

    // Enforce POST method
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).json({ error: 'Method Not Allowed' });
    }

    // Enforce JSON Content-Type to prevent CORS simple-request CSRF
    const contentType = String(req.headers?.['content-type'] || '').toLowerCase();
    if (!contentType.startsWith('application/json')) {
      return res.status(415).json({ error: 'Unsupported Media Type. Content-Type must be application/json.' });
    }

    // Never accept secret keys via URL query strings
    if (req.query?.key || (typeof req.url === 'string' && /[?&]key=/i.test(req.url))) {
      return res.status(400).json({
        error: 'Bad Request',
        message: 'Admin access key must be submitted in the HTTPS JSON request body, never in the URL query string.'
      });
    }

    // Parse Body
    let body: any;
    try {
      body = await parseJsonRequestBody(req);
    } catch {
      return res.status(400).json({ error: 'Invalid JSON payload' });
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'Invalid request body' });
    }

    const clientIp = getClientIpAddress(req);
    const supabaseUrl = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
    const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    const expectedAdminEmail = (process.env.ADMIN_EMAIL || 'admin@aventura.es').trim().toLowerCase();

    // LAYER 1: Shared Admin Portal Access Key Verification (never issues full admin session alone)
    if (typeof body.accessKey === 'string') {
      const accessKey = body.accessKey.trim();
      if (!accessKey || accessKey.length > 256 || accessKey.includes('\0')) {
        return res.status(400).json({ error: 'Invalid access key format' });
      }

      if (!supabaseUrl || !serviceKey) {
        return res.status(503).json({
          error: 'Service Unavailable',
          message: 'Database authentication service is not configured.'
        });
      }

      const keyIpLimit = await checkActionRateLimitDb({
        supabaseUrl,
        serviceKey,
        bucketKey: `ip:${clientIp}`,
        apiName: 'admin_key_ip',
        maxRequests: MAX_ATTEMPTS,
        windowSeconds: WINDOW_SECONDS
      });
      if (!keyIpLimit.ok) {
        return res.status(503).json({
          error: 'Service Unavailable',
          message: 'Rate limit verification is temporarily unavailable. Please try again shortly.'
        });
      }
      if (!keyIpLimit.allowed) {
        res.setHeader('Retry-After', keyIpLimit.resetInSeconds.toString());
        await recordAuditLog('admin-portal-gate', 'admin_portal_key_rate_limited', {
          ip: clientIp,
          resetSeconds: keyIpLimit.resetInSeconds
        });
        return res.status(429).json({
          error: 'Too Many Requests',
          message: `Too many login attempts. Please wait ${keyIpLimit.resetInSeconds} seconds before trying again.`
        });
      }

      const expectedAccessKey = (process.env.ADMIN_ACCESS_KEY || '').trim();
      if (!expectedAccessKey) {
        return res.status(503).json({
          error: 'Service Unavailable',
          message: 'Server admin access is not configured: ADMIN_ACCESS_KEY is missing in environment variables.'
        });
      }

      const providedDigest = crypto.createHash('sha256').update(accessKey).digest('hex');
      const expectedDigest = crypto.createHash('sha256').update(expectedAccessKey).digest('hex');
      if (!safeConstantTimeEqual(providedDigest, expectedDigest)) {
        await recordAuditLog('admin-portal-gate', 'admin_portal_key_rejected', { ip: clientIp });
        return res.status(401).json({
          error: 'Unauthorized',
          message: 'Invalid admin access key.'
        });
      }

      await clearAdminLoginRateLimit(supabaseUrl, serviceKey, `ip:${clientIp}`, 'admin_key_ip');
      return issueAdminPortalGateResponse(req, res, { clientIp });
    }

    // LAYER 2: Individual Teacher Email & Password Authentication (requires prior Layer 1 verification)
    if (typeof body.email !== 'string' || typeof body.password !== 'string') {
      return res.status(400).json({ error: 'Invalid credentials format' });
    }

    const portalToken = extractPortalTokenFromRequest(req);
    const verifiedPortal = portalToken ? verifyAdminPortalToken(portalToken) : null;
    if (!verifiedPortal) {
      await recordAuditLog(body.email.trim().toLowerCase() || 'unknown', 'admin_login_blocked_no_portal_key', {
        ip: clientIp
      });
      return res.status(403).json({
        error: 'Forbidden',
        code: 'PORTAL_KEY_REQUIRED',
        message: 'Shared admin portal verification is required before teacher sign-in.'
      });
    }

    const email = body.email.trim().toLowerCase();
    const password = body.password;

    // Input Validation
    if (!email || !password || email.length > 254 || password.length > 128 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Invalid credentials format' });
    }

    if (!supabaseUrl || !serviceKey) {
      return res.status(503).json({
        error: 'Service Unavailable',
        message: 'Database authentication service is not configured.'
      });
    }

    const [ipLimit, emailLimit] = await Promise.all([
      checkActionRateLimitDb({
        supabaseUrl,
        serviceKey,
        bucketKey: `ip:${clientIp}`,
        apiName: 'admin_login_ip',
        maxRequests: MAX_ATTEMPTS * 2,
        windowSeconds: WINDOW_SECONDS
      }),
      checkActionRateLimitDb({
        supabaseUrl,
        serviceKey,
        bucketKey: `ip_email:${clientIp}:${email}`,
        apiName: 'admin_login_pair',
        maxRequests: MAX_ATTEMPTS,
        windowSeconds: WINDOW_SECONDS
      })
    ]);

    if (!ipLimit.ok || !emailLimit.ok) {
      return res.status(503).json({
        error: 'Service Unavailable',
        message: 'Rate limit verification is temporarily unavailable. Please try again shortly.'
      });
    }

    if (!ipLimit.allowed || !emailLimit.allowed) {
      const reset = Math.max(ipLimit.resetInSeconds, emailLimit.resetInSeconds);
      res.setHeader('Retry-After', reset.toString());
      await recordAuditLog(email, 'admin_login_rate_limited', { ip: clientIp, resetSeconds: reset });
      return res.status(429).json({
        error: 'Too Many Requests',
        message: `Too many login attempts. Please wait ${reset} seconds before trying again.`
      });
    }

  // Fetch admin credentials strictly from Supabase (fail closed if DB lookup fails)
  let userRecord: { id: string; email: string; password_hash: string; role: string; display_name?: string } | null = null;

  try {
    const response = await fetch(
      `${supabaseUrl}/rest/v1/player_progress?email=eq.${encodeURIComponent(email)}&select=id,email,password_hash,role,display_name`,
      {
        headers: {
          'apikey': serviceKey,
          'Authorization': `Bearer ${serviceKey}`
        }
      }
    );
    if (!response.ok) {
      return res.status(503).json({
        error: 'Service Unavailable',
        message: 'Unable to verify administrator credentials against database.'
      });
    }
    const users = await response.json().catch(() => null);
    if (Array.isArray(users) && users.length > 0) {
      userRecord = users[0];
    }
  } catch {
    return res.status(503).json({
      error: 'Service Unavailable',
      message: 'Database error while verifying administrator credentials.'
    });
  }

  // Administrative secret strictly from server env
  const expectedAdminSecret = process.env.ADMIN_SECRET_KEY;

  let isAuthenticated = false;
  let authenticatedUserId = 'admin-root';
  let authenticatedRole = 'user';
  let authenticatedDisplayName: string | undefined;

function verifyStoredPassword(password: string, storedHash: string): boolean {
  if (!storedHash || typeof storedHash !== 'string') return false;
  if (storedHash.startsWith('scrypt$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 6) return false;
    const n = parseInt(parts[1], 10);
    const r = parseInt(parts[2], 10);
    const p = parseInt(parts[3], 10);
    const saltHex = parts[4];
    const expectedHex = parts[5];
    if (!Number.isFinite(n) || n < 4096 || n > 131072 || !Number.isFinite(r) || r < 1 || !Number.isFinite(p) || p < 1 || !saltHex || !expectedHex) {
      return false;
    }
    const keyLen = Buffer.from(expectedHex, 'hex').length;
    if (keyLen < 16 || keyLen > 128) return false;
    try {
      const derived = crypto.scryptSync(password.trim(), Buffer.from(saltHex, 'hex'), keyLen, { N: n, r, p }).toString('hex');
      return safeConstantTimeEqual(derived, expectedHex);
    } catch {
      return false;
    }
  }
  if (storedHash.startsWith('pbkdf2_sha256$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 4) return false;
    const iterations = parseInt(parts[1], 10);
    const saltHex = parts[2];
    const expectedHex = parts[3];
    if (!Number.isFinite(iterations) || iterations < 10000 || !saltHex || !expectedHex) return false;
    const derived = crypto.pbkdf2Sync(password, Buffer.from(saltHex, 'hex'), iterations, 32, 'sha256').toString('hex');
    return safeConstantTimeEqual(derived, expectedHex);
  }
  const encoder = new TextEncoder();
  const data = encoder.encode(password + '_salt_aventura_2026');
  const hash = crypto.createHash('sha256').update(data).digest('hex');
  return safeConstantTimeEqual(hash, storedHash);
}

  if (userRecord) {
    // If a DB record exists for this email, it MUST hold role === 'admin' (no fallthrough to env secret!)
    if (userRecord.role === 'admin' && verifyStoredPassword(password, userRecord.password_hash)) {
      isAuthenticated = true;
      authenticatedUserId = userRecord.id;
      authenticatedRole = 'admin';
      authenticatedDisplayName = userRecord.display_name || undefined;
    }
  } else if (email === expectedAdminEmail) {
    if (!expectedAdminSecret) {
      return res.status(503).json({
        error: 'Service Unavailable',
        message: 'Server admin login is not configured: ADMIN_SECRET_KEY is missing in environment variables.'
      });
    }
    // Environment configured administrative check (constant-time via SHA-256 digest)
    const providedDigest = crypto.createHash('sha256').update(password).digest('hex');
    const expectedDigest = crypto.createHash('sha256').update(expectedAdminSecret).digest('hex');
    if (safeConstantTimeEqual(providedDigest, expectedDigest)) {
      isAuthenticated = true;
      authenticatedUserId = 'env-admin-01';
      authenticatedRole = 'admin';
      authenticatedDisplayName = 'Primary Admin';
    }
  }

  // CRITICAL SECURITY REQUIREMENT:
  // Both authentication AND role == 'admin' must succeed.
  // If role != 'admin' (e.g. regular user logging in on /admin/login), REJECT with generic error.
  // Never reveal whether the account exists or whether only the role failed.
  if (!isAuthenticated || authenticatedRole !== 'admin') {
    await recordAuditLog(email, 'admin_login_rejected', {
      ip: clientIp,
      portalSessionId: verifiedPortal.sessionId,
      reason: !isAuthenticated ? 'bad_credentials' : 'insufficient_privileges'
    });

    return res.status(401).json({
      error: 'Unauthorized',
      message: 'Invalid credentials or insufficient privileges.'
    });
  }

  // SUCCESS: Reset rate limit for this IP+email and establish HttpOnly session cookie
  await clearAdminLoginRateLimit(supabaseUrl, serviceKey, `ip_email:${clientIp}:${email}`);

  return issueAdminSessionResponse(req, res, {
    userId: authenticatedUserId,
    email,
    displayName: authenticatedDisplayName,
    portalSessionId: verifiedPortal.sessionId,
    clientIp,
    auditAction: 'admin_login_success'
  });
  } catch {
    return res.status(500).json({ error: 'Internal server error' });
  }
}
