// Serverless Function: /api/admin/session
// Verifies active admin session using the server-side requireAdmin guard,
// and exposes a non-privileged portal gate check (?check=portal) for the Layer-1 login step.

import {
  requireAdmin,
  applyAdminCors,
  extractPortalTokenFromRequest,
  verifyAdminPortalToken
} from './requireAdmin.js';

export default async function handler(req: any, res: any) {
  try {
    applyAdminCors(req, res, 'GET, OPTIONS');

    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }

    if (req.method !== 'GET') {
      res.setHeader('Allow', 'GET');
      return res.status(405).json({ error: 'Method Not Allowed' });
    }

    const isPortalCheck =
      req.query?.check === 'portal' ||
      (typeof req.url === 'string' && /[?&]check=portal(?:&|$)/i.test(req.url));

    if (isPortalCheck) {
      const portalToken = extractPortalTokenFromRequest(req);
      const portalPayload = portalToken ? verifyAdminPortalToken(portalToken) : null;
      return res.status(200).json({
        portalUnlocked: Boolean(portalPayload)
      });
    }

    // Enforce server-side Layer-2 authorization guard
    const admin = await requireAdmin(req, res);
    if (!admin) {
      // requireAdmin automatically sent 401/403
      return;
    }

    // Return non-sensitive session confirmation
    return res.status(200).json({
      authenticated: true,
      userId: admin.userId,
      role: admin.role,
      email: admin.email,
      expiresAt: admin.expiresAt
    });
  } catch {
    return res.status(500).json({ error: 'Internal server error' });
  }
}
