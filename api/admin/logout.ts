// Serverless Function: /api/admin/logout
// Clears the admin session and portal-gate HttpOnly cookies and records logout in audit_log.

import {
  requireAdmin,
  applyAdminCors,
  extractPortalTokenFromRequest,
  verifyAdminPortalToken,
  ADMIN_PORTAL_COOKIE_NAME
} from './requireAdmin.js';

declare const process: any;

async function recordAuditLog(actorId: string, action: string, metadata: Record<string, any> = {}): Promise<void> {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (supabaseUrl && serviceKey) {
    try {
      await fetch(`${supabaseUrl}/rest/v1/audit_log`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': serviceKey,
          'Authorization': `Bearer ${serviceKey}`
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
      // non-blocking
    }
  }
}

function buildExpiredCookie(name: string, isSecure: boolean): string {
  const cookieFlags = [
    `${name}=`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/',
    'Max-Age=0'
  ];
  if (isSecure) {
    cookieFlags.push('Secure');
  }
  return cookieFlags.join('; ');
}

export default async function handler(req: any, res: any) {
  try {
    applyAdminCors(req, res, 'POST, OPTIONS');

    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      return res.status(405).json({ error: 'Method Not Allowed' });
    }

    const isSecure =
      process.env.VERCEL === '1' ||
      process.env.NODE_ENV === 'production' ||
      req.headers?.['x-forwarded-proto'] === 'https';

    const isPortalLockOnly =
      req.query?.scope === 'portal' ||
      (typeof req.url === 'string' && /[?&]scope=portal(?:&|$)/i.test(req.url));

    if (isPortalLockOnly) {
      const portalToken = extractPortalTokenFromRequest(req);
      const portalPayload = portalToken ? verifyAdminPortalToken(portalToken) : null;
      if (portalPayload) {
        await recordAuditLog('admin-portal-gate', 'admin_portal_locked', {
          portalSessionId: portalPayload.sessionId
        });
      }
      res.setHeader('Set-Cookie', buildExpiredCookie(ADMIN_PORTAL_COOKIE_NAME, isSecure));
      return res.status(200).json({
        success: true,
        portalUnlocked: false,
        redirect: '/admin/login'
      });
    }

    const admin = await requireAdmin(req, res);
    if (!admin) {
      return;
    }

    await recordAuditLog(admin.userId, 'admin_logout', { email: admin.email });

    const isTeacherOnlyScope =
      req.query?.scope === 'teacher' ||
      (typeof req.url === 'string' && /[?&]scope=teacher(?:&|$)/i.test(req.url));

    res.setHeader(
      'Set-Cookie',
      isTeacherOnlyScope
        ? buildExpiredCookie('aventura_admin_token', isSecure)
        : [
            buildExpiredCookie('aventura_admin_token', isSecure),
            buildExpiredCookie(ADMIN_PORTAL_COOKIE_NAME, isSecure)
          ]
    );

    return res.status(200).json({
      success: true,
      redirect: '/admin/login'
    });
  } catch {
    return res.status(500).json({ error: 'Internal server error' });
  }
}
