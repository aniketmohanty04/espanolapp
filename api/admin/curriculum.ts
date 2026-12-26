import { uniqueIds, validQuestionList } from '../../src/utils/curriculumChecks.js';
import { readPages, readRows } from '../../server/rows.js';
// Serverless Function: /api/admin/curriculum
// Student GET uses verified session identity when available; Admin PUT/POST/DELETE protected by requireAdmin.
// Each instructor's custom curriculum is stored in its own dedicated row (curr_admin::<email>) to prevent cross-admin overwrites.

import { requireAdmin, applyAdminCors } from './requireAdmin.js';
import { extractPlayerSession } from '../player.js';

declare const process: any;

function getSupabaseEnv() {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return { url, serviceKey };
}

function makeAdminCurriculumRowId(adminEmail: string): string {
  return `curr_admin::${adminEmail.trim().toLowerCase()}`;
}

async function recordAuditLog(actorId: string, action: string, metadata: Record<string, any> = {}): Promise<void> {
  const { url, serviceKey } = getSupabaseEnv();
  if (!url || !serviceKey) return;
  try {
    await fetch(`${url}/rest/v1/audit_log`, {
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
        target_table: 'curriculum_content',
        timestamp: new Date().toISOString(),
        metadata
      })
    });
  } catch {
    // Non-blocking
  }
}

async function loadInstructorCurriculum(url: string, serviceKey: string, adminKey: string): Promise<{ cities: any[] | null; updatedAt: string | null }> {
  const rowId = makeAdminCurriculumRowId(adminKey);
  const dedicatedRes = await fetch(
    `${url}/rest/v1/curriculum_content?id=eq.${encodeURIComponent(rowId)}&select=data,updated_at`,
    { headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` } }
  );

  if (!dedicatedRes.ok) {
    throw new Error('Failed to load instructor curriculum from database.');
  }

  const rows = await readRows(dedicatedRes);
  if (rows.length && !Array.isArray(rows[0].data)) throw new Error('Invalid curriculum record');
  const row = Array.isArray(rows) && rows[0];
  if (row && Array.isArray(row.data) && row.data.length > 0) {
    return { cities: row.data, updatedAt: row.updated_at || null };
  }
  if (row && Array.isArray(row.data) && row.data.length === 0) {
    return { cities: null, updatedAt: row.updated_at || null };
  }

  // Fallback to legacy shared row only if no dedicated row exists yet
  const legacyRes = await fetch(
    `${url}/rest/v1/curriculum_content?id=eq.curriculum_by_admin&select=data,updated_at`,
    { headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` } }
  );
  if (!legacyRes.ok) {
    throw new Error('Failed to load legacy curriculum from database.');
  }
  const legacyRows: any = await readRows(legacyRes);
  const byAdmin = (Array.isArray(legacyRows) && legacyRows[0]?.data && typeof legacyRows[0].data === 'object') ? legacyRows[0].data : {};
  const adminCities = Array.isArray(byAdmin[adminKey]) && byAdmin[adminKey].length > 0 ? byAdmin[adminKey] : null;
  return { cities: adminCities, updatedAt: legacyRows[0]?.updated_at || null };
}

export default async function handler(req: any, res: any) {
  try {
    applyAdminCors(req, res, 'GET, POST, PUT, DELETE, OPTIONS');

    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }

    const { url, serviceKey } = getSupabaseEnv();

    // 1. READ: Per-admin isolated curriculum
    if (req.method === 'GET') {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      const mode = String(req.query?.mode || '');

      if (mode !== 'admin' && (!url || !serviceKey)) {
        return res.status(200).json({ success: true, cities: null });
      }

      try {
        // Admin Portal reading its own curriculum
        if (mode === 'admin') {
          const admin = await requireAdmin(req, res);
          if (!admin) return;
          if (!url || !serviceKey) return res.status(503).json({ success: false, error: 'Curriculum service unavailable.' });
          const adminKey = String(admin.email || '').trim().toLowerCase();
          const result = await loadInstructorCurriculum(url, serviceKey, adminKey);
          return res.status(200).json({
            success: true,
            cities: result.cities,
            version: 1,
            updatedAt: result.updatedAt
          });
        }

        // Student read: require verified HttpOnly session (prevent unauthenticated roster/curriculum enumeration via ?studentEmail=)
        const session = extractPlayerSession(req);
        if (!session) {
          return res.status(200).json({ success: true, cities: null });
        }
        const queryEmail = String(req.query?.studentEmail || '').trim().toLowerCase();
        if (queryEmail && queryEmail !== 'guest' && queryEmail !== session.email) {
          return res.status(403).json({ success: false, error: 'Cannot access another student’s curriculum.' });
        }

        const [legacyRosterRes, isolatedRows] = await Promise.all([
          fetch(
            `${url}/rest/v1/curriculum_content?id=eq.admin_teachership_rosters&select=data`,
            { headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` } }
          ),
          readPages(`${url}/rest/v1/curriculum_content?id=like.roster_admin::*&select=id,data`, serviceKey)
        ]);

        if (!legacyRosterRes.ok) {
          return res.status(502).json({ success: false, error: 'Failed to load teachership rosters.' });
        }

        const rosterRows = await readRows(legacyRosterRes);
        const rosters: Record<string, any> = {};
        if (Array.isArray(rosterRows) && rosterRows[0]?.data && typeof rosterRows[0].data === 'object') {
          for (const [k, v] of Object.entries(rosterRows[0].data)) {
            if (Array.isArray(v)) rosters[k.trim().toLowerCase()] = v;
          }
        }
        if (Array.isArray(isolatedRows)) {
          for (const row of isolatedRows) {
            const adminKey = String(row?.id || '').replace(/^roster_admin::/, '').trim().toLowerCase();
            if (adminKey && Array.isArray(row?.data)) {
              rosters[adminKey] = row.data;
            }
          }
        }

        let matchedAdmin: string | null = null;
        for (const [adm, students] of Object.entries(rosters)) {
          if (Array.isArray(students) && students.some(s => String(s).trim().toLowerCase() === session.email)) {
            matchedAdmin = adm.trim().toLowerCase();
            break;
          }
        }

        if (!matchedAdmin) {
          return res.status(200).json({ success: true, cities: null });
        }

        const result = await loadInstructorCurriculum(url, serviceKey, matchedAdmin);
        return res.status(200).json({
          success: true,
          cities: result.cities,
          version: 1,
          updatedAt: result.updatedAt
        });
      } catch (err) {
        console.error('Curriculum GET error:', err);
        return res.status(502).json({ success: false, error: 'Failed to load curriculum.' });
      }
    }

    // 2. ADMIN WRITE / DELETE: Enforce server-side admin authentication & isolated per-instructor row
    if (req.method === 'PUT' || req.method === 'POST' || req.method === 'DELETE') {
      const admin = await requireAdmin(req, res);
      if (!admin) {
        return;
      }

      if (!url || !serviceKey) {
        return res.status(503).json({
          error: 'Service Unavailable',
          message: 'Cloud curriculum database service is currently unavailable.'
        });
      }

      const adminKey = String(admin.email || '').trim().toLowerCase();
      const rowId = makeAdminCurriculumRowId(adminKey);

      if (req.method === 'DELETE') {
        const delRes = await fetch(`${url}/rest/v1/curriculum_content`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'apikey': serviceKey,
            'Authorization': `Bearer ${serviceKey}`,
            'Prefer': 'resolution=merge-duplicates,return=minimal'
          },
          body: JSON.stringify({
            id: rowId,
            curriculum_version: 1,
            data: [],
            modified_by: adminKey,
            updated_at: new Date().toISOString()
          })
        });

        if (!delRes.ok) {
          console.error('Failed to reset instructor curriculum:', delRes.status);
          return res.status(502).json({
            error: 'Database Error',
            message: 'Failed to reset cloud curriculum.'
          });
        }

        // Also clean any stale entry for this instructor in legacy curriculum_by_admin
        try {
          const legacyRes = await fetch(
            `${url}/rest/v1/curriculum_content?id=eq.curriculum_by_admin&select=data`,
            { headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` } }
          );
          if (legacyRes.ok) {
            const rows = await readRows(legacyRes);
            const legacyMap =
              Array.isArray(rows) && rows[0]?.data && typeof rows[0].data === 'object' && !Array.isArray(rows[0].data)
                ? { ...rows[0].data }
                : null;
            if (legacyMap && adminKey in legacyMap) {
              delete legacyMap[adminKey];
              await fetch(`${url}/rest/v1/curriculum_content`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'apikey': serviceKey,
                  'Authorization': `Bearer ${serviceKey}`,
                  'Prefer': 'resolution=merge-duplicates,return=minimal'
                },
                body: JSON.stringify({
                  id: 'curriculum_by_admin',
                  curriculum_version: 1,
                  data: legacyMap,
                  modified_by: adminKey,
                  updated_at: new Date().toISOString()
                })
              });
            }
          }
        } catch {
          // non-blocking cleanup
        }

        await recordAuditLog(admin.userId, 'curriculum_reset', { email: adminKey });
        return res.status(200).json({ success: true, reset: true });
      }

      const ct = String(req.headers?.['content-type'] || '').toLowerCase();
      if (ct && !ct.startsWith('application/json')) {
        return res.status(415).json({ error: 'Unsupported Media Type. Expected application/json.' });
      }

      let body = req.body;
      if (typeof body === 'string') {
        try {
          body = JSON.parse(body, (key, value) =>
            key === '__proto__' || key === 'constructor' || key === 'prototype' ? undefined : value
          );
        } catch {
          return res.status(400).json({ error: 'Invalid JSON payload' });
        }
      }

      if (!body || typeof body !== 'object' || !Array.isArray(body.cities) || body.cities.length === 0 || body.cities.length > 30 || !uniqueIds(body.cities)) {
        return res.status(400).json({ error: 'Invalid curriculum payload: cities array required.' });
      }

      for (const city of body.cities) {
        if (
          !city ||
          typeof city !== 'object' ||
          typeof city.id !== 'string' ||
          !city.id.trim() ||
          typeof city.name !== 'string' ||
          !city.name.trim() ||
          !Array.isArray(city.levels) ||
          city.levels.length > 25 || !uniqueIds(city.levels)
        ) {
          return res.status(400).json({ error: 'Invalid city schema in curriculum payload.' });
        }
        for (const lvl of city.levels) {
          if (
            !lvl ||
            typeof lvl !== 'object' ||
            typeof lvl.id !== 'string' ||
            !lvl.id.trim() ||
            typeof lvl.title !== 'string' ||
            !validQuestionList(lvl.questions)
          ) {
            return res.status(400).json({ error: 'Invalid level schema in curriculum payload.' });
          }
        }
      }

      const updatedAt = new Date().toISOString();
      const upsertRes = await fetch(`${url}/rest/v1/curriculum_content`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': serviceKey,
          'Authorization': `Bearer ${serviceKey}`,
          'Prefer': 'resolution=merge-duplicates,return=minimal'
        },
        body: JSON.stringify({
          id: rowId,
          curriculum_version: 1,
          data: body.cities,
          modified_by: adminKey,
          updated_at: updatedAt
        })
      });

      if (!upsertRes.ok) {
        console.error('Failed to save cloud curriculum:', upsertRes.status);
        return res.status(502).json({
          error: 'Database Error',
          message: 'Failed to save cloud curriculum.'
        });
      }

      await recordAuditLog(admin.userId, 'curriculum_updated', {
        email: admin.email,
        cityCount: body.cities.length
      });

      return res.status(200).json({
        success: true,
        cityCount: body.cities.length,
        updatedAt
      });
    }

    res.setHeader('Allow', 'GET, POST, PUT, DELETE, OPTIONS');
    return res.status(405).json({ error: 'Method Not Allowed' });
  } catch (err) {
    console.error('Unhandled curriculum API error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
