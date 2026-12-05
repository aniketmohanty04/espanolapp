/**
 * Server-Side Admin Authorization Guard
 * 
 * Enforces strict role-based access control (RBAC) on the server:
 * 1. Inspects HttpOnly cookies or Authorization Bearer header.
 * 2. Cryptographically verifies the HMAC-SHA256 signature using SERVER_JWT_SECRET.
 * 3. Enforces expiration and role === 'admin'.
 * 4. Rejects non-admin or unauthenticated requests with HTTP 401 / 403.
 * 5. Frontend UI hiding is never relied upon for security.
 */

// @ts-ignore Node built-in module in Vercel serverless runtime
import crypto from 'node:crypto';

// Server-Side Admin Authorization Guard
declare const process: any;
declare const Buffer: any;

export interface AdminTokenPayload {
  sessionId: string;
  userId: string;
  email: string;
  role: 'admin';
  issuedAt: number;
  expiresAt: number;
}

export interface SuperAdminPayload {
  sessionId: string;
  email: string;
  role: 'superadmin';
  issuedAt: number;
  expiresAt: number;
}

export interface AdminPortalTokenPayload {
  sessionId: string;
  purpose: 'admin-portal-gate';
  issuedAt: number;
  expiresAt: number;
}

export const ADMIN_PORTAL_COOKIE_NAME = 'aventura_admin_portal_token';
export const SUPERADMIN_COOKIE_NAME = 'aventura_superadmin_token';

// Server-side secret key (never exposed to client browser)
// CRITICAL: ADMIN_JWT_SECRET MUST be set in Vercel environment variables.
// Without it, the server refuses to sign or verify admin tokens.
export function getJwtSecret(): string {
  const secret = typeof process !== 'undefined' ? process.env?.ADMIN_JWT_SECRET : undefined;
  if (secret && typeof secret === 'string' && secret.trim().length >= 16) {
    return secret.trim();
  }
  // FAIL CLOSED: refuse to operate without a proper secret
  throw new Error('ADMIN_JWT_SECRET environment variable is not set or too short. Admin authentication is disabled for security.');
}

export function getTrustedCorsOrigins(): Set<string> {
  const allowed = new Set<string>([
    'https://espanolapp.vercel.app',
    'http://localhost:5173',
    'http://localhost:5174',
    'http://127.0.0.1:5173',
    'http://127.0.0.1:5174',
    'http://localhost:3000',
    'http://127.0.0.1:3000'
  ]);
  if (typeof process !== 'undefined') {
    if (process.env?.VERCEL_URL) {
      allowed.add(`https://${String(process.env.VERCEL_URL).trim()}`);
    }
    if (process.env?.VERCEL_PROJECT_PRODUCTION_URL) {
      allowed.add(`https://${String(process.env.VERCEL_PROJECT_PRODUCTION_URL).trim()}`);
    }
    const extra = process.env?.ALLOWED_ORIGINS || '';
    for (const entry of String(extra).split(',')) {
      const trimmed = entry.trim();
      if (!trimmed) continue;
      try {
        const parsed = new URL(trimmed);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          allowed.add(parsed.origin);
        }
      } catch {
        // Ignore invalid origin entries
      }
    }
  }
  return allowed;
}

export function resolveAllowedCorsOrigin(origin: unknown): string | null {
  if (!origin || typeof origin !== 'string') return null;
  try {
    const parsed = new URL(origin.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const exactOrigin = parsed.origin;
    const allowed = getTrustedCorsOrigins();
    return allowed.has(exactOrigin) ? exactOrigin : null;
  } catch {
    return null;
  }
}

/**
 * Strict exact-origin allowlist check for backend endpoints (never derived from incoming Host header).
 */
export function applyAdminCors(req: any, res: any, methods: string): void {
  const origin = req?.headers?.origin || '';
  res.setHeader('Vary', 'Origin');
  const exactOrigin = resolveAllowedCorsOrigin(origin);
  if (exactOrigin) {
    res.setHeader('Access-Control-Allow-Origin', exactOrigin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', methods);
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
}

/**
 * Atomic PostgreSQL rate limiter via check_action_rate_limit RPC (fails closed on DB unavailability).
 */
export async function checkActionRateLimitDb(params: {
  supabaseUrl: string;
  serviceKey: string;
  bucketKey: string;
  apiName: string;
  maxRequests: number;
  windowSeconds: number;
}): Promise<{ ok: boolean; allowed: boolean; currentCount: number; remaining: number; resetInSeconds: number }> {
  const { supabaseUrl, serviceKey, bucketKey, apiName, maxRequests, windowSeconds } = params;
  if (!supabaseUrl || !serviceKey) {
    return {
      ok: false,
      allowed: false,
      currentCount: maxRequests,
      remaining: 0,
      resetInSeconds: windowSeconds
    };
  }

  try {
    const rpcRes = await fetch(`${supabaseUrl}/rest/v1/rpc/check_action_rate_limit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': serviceKey,
        'Authorization': `Bearer ${serviceKey}`
      },
      body: JSON.stringify({
        p_bucket_key: bucketKey,
        p_api_name: apiName,
        p_max_requests: maxRequests,
        p_window_seconds: windowSeconds
      })
    });

    if (!rpcRes.ok) {
      return {
        ok: false,
        allowed: false,
        currentCount: maxRequests,
        remaining: 0,
        resetInSeconds: windowSeconds
      };
    }

    const data = await rpcRes.json().catch(() => null);
    const row = Array.isArray(data) ? data[0] : data;
    if (!row || typeof row.allowed !== 'boolean') {
      return {
        ok: false,
        allowed: false,
        currentCount: maxRequests,
        remaining: 0,
        resetInSeconds: windowSeconds
      };
    }

    return {
      ok: true,
      allowed: row.allowed,
      currentCount: Number(row.current_count ?? 0),
      remaining: Number(row.remaining_calls ?? 0),
      resetInSeconds: Math.max(1, Number(row.reset_in_seconds ?? windowSeconds))
    };
  } catch {
    return {
      ok: false,
      allowed: false,
      currentCount: maxRequests,
      remaining: 0,
      resetInSeconds: windowSeconds
    };
  }
}

/**
 * Creates a signed JWT-like token using HMAC-SHA256.
 */
export function signAdminToken(payload: AdminTokenPayload): string {
  const secret = getJwtSecret();
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', secret)
    .update(`${header}.${body}`)
    .digest('base64url');

  return `${header}.${body}.${signature}`;
}

/**
 * Verifies a signed admin token. Returns the decoded payload or null if invalid or expired.
 */
export function verifyAdminToken(token: string): AdminTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [header, body, signature] = parts;
  const secret = getJwtSecret();

  const expectedSignature = crypto
    .createHmac('sha256', secret)
    .update(`${header}.${body}`)
    .digest('base64url');

  // Constant-time comparison to prevent timing attacks
  const sigBuffer = Buffer.from(signature);
  const expBuffer = Buffer.from(expectedSignature);
  if (sigBuffer.length !== expBuffer.length || !crypto.timingSafeEqual(sigBuffer, expBuffer)) {
    return null;
  }

  try {
    const decodedHeader = JSON.parse(Buffer.from(header, 'base64url').toString('utf8'));
    if (!decodedHeader || decodedHeader.alg !== 'HS256' || decodedHeader.typ !== 'JWT') {
      return null;
    }
    const payload: AdminTokenPayload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload || payload.role !== 'admin' || (payload as any).purpose === 'admin-portal-gate') return null;
    if (typeof payload.expiresAt !== 'number' || !Number.isFinite(payload.expiresAt)) return null;
    if (Date.now() > payload.expiresAt) return null;
    return payload;
  } catch {
    return null;
  }
}

/**
 * Signs a Layer-1 shared admin portal verification token (never authorizes teacher/admin APIs).
 */
export function signAdminPortalToken(payload: AdminPortalTokenPayload): string {
  const secret = getJwtSecret();
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'APG' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', secret)
    .update(`apg.${header}.${body}`)
    .digest('base64url');

  return `${header}.${body}.${signature}`;
}

/**
 * Verifies a Layer-1 admin portal token. Strictly rejects Layer-2 tokens or expired tokens.
 */
export function verifyAdminPortalToken(token: string): AdminPortalTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [header, body, signature] = parts;
  let secret: string;
  try {
    secret = getJwtSecret();
  } catch {
    return null;
  }

  const expectedSignature = crypto
    .createHmac('sha256', secret)
    .update(`apg.${header}.${body}`)
    .digest('base64url');

  const sigBuffer = Buffer.from(signature);
  const expBuffer = Buffer.from(expectedSignature);
  if (sigBuffer.length !== expBuffer.length || !crypto.timingSafeEqual(sigBuffer, expBuffer)) {
    return null;
  }

  try {
    const decodedHeader = JSON.parse(Buffer.from(header, 'base64url').toString('utf8'));
    if (!decodedHeader || decodedHeader.alg !== 'HS256' || decodedHeader.typ !== 'APG') {
      return null;
    }
    const payload: AdminPortalTokenPayload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload || payload.purpose !== 'admin-portal-gate') return null;
    if (typeof payload.expiresAt !== 'number' || !Number.isFinite(payload.expiresAt)) return null;
    if (Date.now() > payload.expiresAt) return null;
    return payload;
  } catch {
    return null;
  }
}

/**
 * Extracts the Layer-1 portal verification cookie from the incoming request.
 */
export function extractPortalTokenFromRequest(req: any): string | null {
  const cookieHeader = req.headers?.cookie || req.headers?.Cookie;
  if (cookieHeader && typeof cookieHeader === 'string') {
    const cookies = cookieHeader.split(';').map((c: string) => c.trim());
    for (const c of cookies) {
      if (c.startsWith(`${ADMIN_PORTAL_COOKIE_NAME}=`)) {
        return decodeURIComponent(c.substring(`${ADMIN_PORTAL_COOKIE_NAME}=`.length));
      }
    }
  }
  return null;
}

/**
 * Extracts the admin token from either the HttpOnly cookie or Authorization header.
 */
export function extractTokenFromRequest(req: any): string | null {
  // 1. Try Cookie header (HttpOnly cookie)
  const cookieHeader = req.headers?.cookie || req.headers?.Cookie;
  if (cookieHeader && typeof cookieHeader === 'string') {
    const cookies = cookieHeader.split(';').map((c: string) => c.trim());
    for (const c of cookies) {
      if (c.startsWith('aventura_admin_token=')) {
        return decodeURIComponent(c.substring('aventura_admin_token='.length));
      }
    }
  }

  // 2. Try Authorization: Bearer <token>
  const authHeader = req.headers?.authorization || req.headers?.Authorization;
  if (authHeader && typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.substring(7).trim();
  }

  return null;
}

/**
 * REUSABLE SERVER GUARD: requireAdmin()
 * 
 * Use inside any /api/admin/* endpoint to enforce that the caller has role == 'admin'.
 * Returns the verified AdminTokenPayload, or sends an HTTP 401/403 response and returns null.
 */
export async function requireAdmin(
  req: any,
  res?: any
): Promise<AdminTokenPayload | null> {
  const token = extractTokenFromRequest(req);
  if (!token) {
    if (res) {
      res.status(401).json({
        error: 'Unauthorized',
        message: 'No admin session token provided. Access denied.'
      });
    }
    return null;
  }

  const payload = verifyAdminToken(token);
  if (!payload || payload.role !== 'admin') {
    if (res) {
      res.status(403).json({
        error: 'Forbidden',
        message: 'Insufficient privileges. Admin role required.'
      });
    }
    return null;
  }

  // Real-time revocation & role verification against Supabase (FAIL CLOSED if DB check fails)
  if (payload.userId !== 'env-admin-01' && payload.email) {
    const supabaseUrl = (process.env?.SUPABASE_URL || process.env?.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
    const serviceKey = (process.env?.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    if (!supabaseUrl || !serviceKey) {
      if (res) {
        res.status(503).json({
          error: 'Service Unavailable',
          message: 'Unable to verify admin privileges because the authorization database is not configured.'
        });
      }
      return null;
    }

    try {
      const dbRes = await fetch(
        `${supabaseUrl}/rest/v1/player_progress?email=eq.${encodeURIComponent(payload.email.trim().toLowerCase())}&select=role`,
        {
          headers: {
            apikey: serviceKey,
            Authorization: `Bearer ${serviceKey}`
          }
        }
      );
      if (!dbRes.ok) {
        if (res) {
          res.status(503).json({
            error: 'Service Unavailable',
            message: 'Unable to verify admin privileges right now. Please try again.'
          });
        }
        return null;
      }
      const rows = await dbRes.json().catch(() => null);
      const currentRole = Array.isArray(rows) && rows.length > 0 ? rows[0]?.role : null;
      if (currentRole !== 'admin') {
        if (res) {
          const isSecure =
            process.env?.VERCEL === '1' ||
            process.env?.NODE_ENV === 'production' ||
            req.headers?.['x-forwarded-proto'] === 'https';
          const clearFlags = [
            'aventura_admin_token=',
            'HttpOnly',
            'SameSite=Strict',
            'Path=/',
            'Max-Age=0'
          ];
          if (isSecure) clearFlags.push('Secure');
          res.setHeader('Set-Cookie', clearFlags.join('; '));
          res.status(403).json({
            error: 'Forbidden',
            message: 'Admin privileges have been revoked.'
          });
        }
        return null;
      }
    } catch {
      if (res) {
        res.status(503).json({
          error: 'Service Unavailable',
          message: 'Database connection error while verifying admin privileges.'
        });
      }
      return null;
    }
  }

  return payload;
}

export function getSuperAdminJwtSecret(): string {
  const s =
    (typeof process !== 'undefined' && (process.env?.SUPER_ADMIN_JWT_SECRET || process.env?.ADMIN_JWT_SECRET)) ||
    '';
  if (s && typeof s === 'string' && s.trim().length >= 16) {
    return s.trim();
  }
  throw new Error('SUPER_ADMIN_JWT_SECRET is not configured.');
}

export function signSuperAdminToken(payload: SuperAdminPayload): string {
  const secret = getSuperAdminJwtSecret();
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}

export function verifySuperAdminToken(token: string): SuperAdminPayload | null {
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
    if (typeof pl.expiresAt !== 'number' || !Number.isFinite(pl.expiresAt) || Date.now() > pl.expiresAt) return null;
    return pl;
  } catch {
    return null;
  }
}

export function extractSuperAdminToken(req: any): string | null {
  const cookieHeader = req?.headers?.cookie || req?.headers?.Cookie;
  if (cookieHeader && typeof cookieHeader === 'string') {
    for (const c of cookieHeader.split(';').map((s: string) => s.trim())) {
      if (c.startsWith(`${SUPERADMIN_COOKIE_NAME}=`)) {
        return decodeURIComponent(c.substring(SUPERADMIN_COOKIE_NAME.length + 1));
      }
    }
  }
  const auth = req?.headers?.authorization || req?.headers?.Authorization;
  if (auth && typeof auth === 'string' && auth.startsWith('Bearer ')) return auth.substring(7).trim();
  return null;
}

/**
 * Strict Master Admin (superadmin) server guard. Rejects unauthenticated callers and regular teacher admins.
 */
export function requireSuperAdmin(req: any, res?: any): SuperAdminPayload | null {
  const token = extractSuperAdminToken(req);
  if (!token) {
    if (res) {
      // If a regular teacher admin token was supplied without a master admin session, explicitly return 403
      const cookieHeader = String(req?.headers?.cookie || req?.headers?.Cookie || '');
      const hasTeacherCookie = cookieHeader.split(';').some((c: string) => c.trim().startsWith('aventura_admin_token='));
      if (hasTeacherCookie) {
        res.status(403).json({
          error: 'Forbidden',
          message: 'Only Master Admin can perform this action. Teacher accounts are not permitted.'
        });
      } else {
        res.status(401).json({ error: 'Unauthorized', message: 'No super-admin session. Access denied.' });
      }
    }
    return null;
  }
  const pl = verifySuperAdminToken(token);
  if (!pl) {
    if (res) {
      res.status(403).json({ error: 'Forbidden', message: 'Invalid or expired super-admin token.' });
    }
    return null;
  }
  return pl;
}
