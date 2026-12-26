// Serverless Function: /api/admin/assignments
// Student GET & POST require verified student credentials / HttpOnly session cookie + roster check + server grading.
// Individual student submissions & per-instructor assignments are stored in separate DB rows (no shared blob race/overwrites).
// Admin GET/POST/PUT routes remain protected by requireAdmin.

import { requireAdmin, applyAdminCors } from './requireAdmin.js';
import { extractPlayerSession, verifyPlayerCredentialsOnServer } from '../player.js';

declare const process: any;

function getSupabaseEnv() {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return { url, serviceKey };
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

const VALID_TYPES = new Set(['written', 'mcq', 'fill', 'surprise-test']);

function makeAdminAssignmentsRowId(adminEmail: string): string {
  return `asg_admin::${adminEmail.trim().toLowerCase()}`;
}

function makeSubmissionRowId(assignmentId: string, studentEmail: string): string {
  return `asg_sub::${assignmentId.trim()}::${studentEmail.trim().toLowerCase()}`;
}

function makeAdminRosterRowId(adminEmail: string): string {
  return `roster_admin::${adminEmail.trim().toLowerCase()}`;
}

async function getAllRosters(url: string, serviceKey: string): Promise<Record<string, string[]>> {
  const merged: Record<string, string[]> = {};
  const [legacyRes, isolatedRes] = await Promise.all([
    fetch(`${url}/rest/v1/curriculum_content?id=eq.admin_teachership_rosters&select=data`, {
      headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` }
    }),
    fetch(`${url}/rest/v1/curriculum_content?id=like.roster_admin::*&select=id,data`, {
      headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` }
    })
  ]);

  if (!legacyRes.ok || !isolatedRes.ok) {
    throw new Error('Failed to read teachership rosters from database.');
  }

  const legacyRows = await legacyRes.json().catch(() => null);
  if (Array.isArray(legacyRows) && legacyRows[0]?.data && typeof legacyRows[0].data === 'object') {
    for (const [k, v] of Object.entries(legacyRows[0].data)) {
      if (Array.isArray(v)) {
        merged[k.trim().toLowerCase()] = v.map(s => String(s || '').trim().toLowerCase()).filter(Boolean);
      }
    }
  }

  const isolatedRows = await isolatedRes.json().catch(() => null);
  if (Array.isArray(isolatedRows)) {
    for (const r of isolatedRows) {
      const adm = String(r?.id || '').replace(/^roster_admin::/, '').trim().toLowerCase();
      if (adm && Array.isArray(r?.data)) {
        merged[adm] = r.data.map((s: any) => String(s || '').trim().toLowerCase()).filter(Boolean);
      }
    }
  }
  return merged;
}

async function getAdminsForStudent(url: string, serviceKey: string, studentEmail: string): Promise<Set<string>> {
  const cleanEmail = studentEmail.trim().toLowerCase();
  if (!cleanEmail || cleanEmail === 'guest') return new Set();
  const rosters = await getAllRosters(url, serviceKey);
  const admins = new Set<string>();
  for (const [adminEmail, students] of Object.entries(rosters)) {
    if (Array.isArray(students) && students.some(s => String(s).trim().toLowerCase() === cleanEmail)) {
      admins.add(adminEmail.trim().toLowerCase());
    }
  }
  return admins;
}

/**
 * Load all published assignments across per-instructor rows (asg_admin::*)
 * plus legacy active_assignments fallback without duplicates.
 */
async function loadAllAssignmentsMerged(url: string, serviceKey: string): Promise<{ assignments: any[]; updatedAt: string | null }> {
  const [perAdminRes, legacyRes] = await Promise.all([
    fetch(`${url}/rest/v1/curriculum_content?id=like.asg_admin::*&select=id,data,updated_at`, {
      headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` }
    }),
    fetch(`${url}/rest/v1/curriculum_content?id=eq.active_assignments&select=data,updated_at`, {
      headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` }
    })
  ]);

  const byId = new Map<string, any>();
  let latestUpdatedAt: string | null = null;
  const adminsWithDedicatedRows = new Set<string>();

  if (!perAdminRes.ok || !legacyRes.ok) {
    throw new Error('Failed to load assignments from database.');
  }

  const perAdminRows = await perAdminRes.json().catch(() => null);
  if (Array.isArray(perAdminRows)) {
    for (const r of perAdminRows) {
      const owner = String(r?.id || '').replace(/^asg_admin::/, '').trim().toLowerCase();
      if (owner) adminsWithDedicatedRows.add(owner);
      if (r?.updated_at && (!latestUpdatedAt || r.updated_at > latestUpdatedAt)) {
        latestUpdatedAt = r.updated_at;
      }
      if (Array.isArray(r?.data)) {
        for (const item of r.data) {
          if (item?.id) {
            byId.set(item.id, { ...item, createdBy: owner || String(item.createdBy || '').trim().toLowerCase() });
          }
        }
      }
    }
  }

  const legacyRows = await legacyRes.json().catch(() => null);
  const row = Array.isArray(legacyRows) && legacyRows[0];
  if (row?.updated_at && (!latestUpdatedAt || row.updated_at > latestUpdatedAt)) {
    latestUpdatedAt = row.updated_at;
  }
  if (Array.isArray(row?.data)) {
    for (const item of row.data) {
      if (!item?.id) continue;
      const creator = String(item.createdBy || '').trim().toLowerCase();
      // Skip legacy entries if that admin already migrated to their dedicated per-admin row
      if (creator && adminsWithDedicatedRows.has(creator)) continue;
      if (!byId.has(item.id)) byId.set(item.id, item);
    }
  }

  return { assignments: Array.from(byId.values()), updatedAt: latestUpdatedAt };
}

async function loadSingleAdminAssignments(url: string, serviceKey: string, adminKey: string): Promise<{ assignments: any[]; updatedAt: string | null }> {
  const rowId = makeAdminAssignmentsRowId(adminKey);
  const [dedicatedRes, legacyRes] = await Promise.all([
    fetch(`${url}/rest/v1/curriculum_content?id=eq.${encodeURIComponent(rowId)}&select=data,updated_at`, {
      headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` }
    }),
    fetch(`${url}/rest/v1/curriculum_content?id=eq.active_assignments&select=data,updated_at`, {
      headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` }
    })
  ]);

  if (!dedicatedRes.ok || !legacyRes.ok) {
    throw new Error('Failed to load instructor assignments from database.');
  }

  const dedicatedRows = await dedicatedRes.json().catch(() => null);
  const dedicatedRow = Array.isArray(dedicatedRows) && dedicatedRows[0];
  if (dedicatedRow && Array.isArray(dedicatedRow.data)) {
    return {
      assignments: dedicatedRow.data.map((a: any) => ({ ...a, createdBy: adminKey })),
      updatedAt: dedicatedRow.updated_at || null
    };
  }

  const legacyRows = await legacyRes.json().catch(() => null);
  const legacyRow = Array.isArray(legacyRows) && legacyRows[0];
  if (legacyRow && Array.isArray(legacyRow.data)) {
    const mine = legacyRow.data.filter(
      (a: any) => !a?.createdBy || String(a.createdBy).trim().toLowerCase() === adminKey
    );
    return { assignments: mine, updatedAt: legacyRow.updated_at || null };
  }

  return { assignments: [], updatedAt: null };
}

/**
 * Removes an instructor's deleted assignments from legacy shared `active_assignments`
 * and deletes orphaned submission rows (`asg_sub::<id>::*` and legacy `assignment_submissions`).
 */
async function cleanupRemovedAssignmentsAndSubmissions(
  url: string,
  serviceKey: string,
  adminKey: string,
  removedIds: string[]
): Promise<void> {
  const removedSet = new Set(removedIds.map(id => String(id || '').trim()).filter(Boolean));

  const tasks: Promise<any>[] = [];

  for (const id of removedSet) {
    tasks.push(
      fetch(
        `${url}/rest/v1/curriculum_content?id=like.${encodeURIComponent(`asg_sub::${id}::*`)}`,
        {
          method: 'DELETE',
          headers: {
            'apikey': serviceKey,
            'Authorization': `Bearer ${serviceKey}`,
            'Prefer': 'return=minimal'
          }
        }
      ).catch(() => {})
    );
  }

  // Strip deleted/stale items owned by this admin from legacy shared active_assignments
  tasks.push(
    (async () => {
      try {
        const legacyRes = await fetch(
          `${url}/rest/v1/curriculum_content?id=eq.active_assignments&select=data`,
          { headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` } }
        );
        if (!legacyRes.ok) return;
        const rows = await legacyRes.json().catch(() => []);
        const current = Array.isArray(rows) && Array.isArray(rows[0]?.data) ? rows[0].data : null;
        if (!current) return;
        const filtered = current.filter((a: any) => {
          const aid = String(a?.id || '').trim();
          const creator = String(a?.createdBy || '').trim().toLowerCase();
          if (removedSet.has(aid)) return false;
          if (creator === adminKey) return false;
          return true;
        });
        if (filtered.length !== current.length) {
          await fetch(`${url}/rest/v1/curriculum_content`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'apikey': serviceKey,
              'Authorization': `Bearer ${serviceKey}`,
              'Prefer': 'resolution=merge-duplicates,return=minimal'
            },
            body: JSON.stringify({
              id: 'active_assignments',
              curriculum_version: 1,
              data: filtered,
              modified_by: adminKey,
              updated_at: new Date().toISOString()
            })
          });
        }
      } catch {
        // non-blocking cleanup
      }
    })()
  );

  // Strip deleted assignment IDs from legacy assignment_submissions row
  if (removedSet.size > 0) {
    tasks.push(
      (async () => {
        try {
          const legacySubRes = await fetch(
            `${url}/rest/v1/curriculum_content?id=eq.assignment_submissions&select=data`,
            { headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` } }
          );
          if (!legacySubRes.ok) return;
          const rows = await legacySubRes.json().catch(() => []);
          const current =
            Array.isArray(rows) && rows[0]?.data && typeof rows[0].data === 'object' && !Array.isArray(rows[0].data)
              ? { ...rows[0].data }
              : null;
          if (!current) return;
          let changed = false;
          for (const id of removedSet) {
            if (id in current) {
              delete current[id];
              changed = true;
            }
          }
          if (changed) {
            await fetch(`${url}/rest/v1/curriculum_content`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'apikey': serviceKey,
                'Authorization': `Bearer ${serviceKey}`,
                'Prefer': 'resolution=merge-duplicates,return=minimal'
              },
              body: JSON.stringify({
                id: 'assignment_submissions',
                curriculum_version: 1,
                data: current,
                modified_by: adminKey,
                updated_at: new Date().toISOString()
              })
            });
          }
        } catch {
          // non-blocking cleanup
        }
      })()
    );
  }

  await Promise.all(tasks);
}

async function getOtherAdminsStudentOwners(
  url: string,
  serviceKey: string,
  currentAdminEmail: string
): Promise<Map<string, { adminEmail: string; adminName: string }>> {
  const owners = new Map<string, { adminEmail: string; adminName: string }>();
  const currentKey = String(currentAdminEmail || '').trim().toLowerCase();
  const rosters = await getAllRosters(url, serviceKey);

  const adminNames = new Map<string, string>();
  try {
    const res = await fetch(
      `${url}/rest/v1/player_progress?role=eq.admin&select=email,display_name`,
      {
        headers: {
          'apikey': serviceKey,
          'Authorization': `Bearer ${serviceKey}`
        }
      }
    );
    if (res.ok) {
      const rows = await res.json();
      if (Array.isArray(rows)) {
        for (const r of rows) {
          if (r?.email) {
            const em = String(r.email).trim().toLowerCase();
            const nm = String(r.display_name || em.split('@')[0] || em).trim();
            adminNames.set(em, nm);
          }
        }
      }
    }
  } catch {
    // fallback to email prefix
  }

  for (const [adm, students] of Object.entries(rosters)) {
    const admKey = adm.trim().toLowerCase();
    if (!admKey || admKey === currentKey || !Array.isArray(students)) continue;
    // Ignore stale legacy roster entries for admins who have been removed (prevents concurrent cleanup race)
    if (adminNames.size > 0 && !adminNames.has(admKey)) continue;
    const admName = adminNames.get(admKey) || admKey.split('@')[0] || admKey;
    for (const s of students) {
      const stEmail = String(s || '').trim().toLowerCase();
      if (stEmail && !owners.has(stEmail)) {
        owners.set(stEmail, { adminEmail: admKey, adminName: admName });
      }
    }
  }
  return owners;
}

async function cleanupLegacyRosterEntry(
  url: string,
  serviceKey: string,
  adminKey: string
): Promise<void> {
  try {
    const legacyRes = await fetch(
      `${url}/rest/v1/curriculum_content?id=eq.admin_teachership_rosters&select=data`,
      { headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` } }
    );
    if (!legacyRes.ok) return;
    const rows = await legacyRes.json().catch(() => []);
    const current =
      Array.isArray(rows) && rows[0]?.data && typeof rows[0].data === 'object' && !Array.isArray(rows[0].data)
        ? { ...rows[0].data }
        : null;
    if (!current) return;
    let changed = false;
    for (const k of Object.keys(current)) {
      if (k.trim().toLowerCase() === adminKey) {
        delete current[k];
        changed = true;
      }
    }
    if (changed) {
      await fetch(`${url}/rest/v1/curriculum_content`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': serviceKey,
          'Authorization': `Bearer ${serviceKey}`,
          'Prefer': 'resolution=merge-duplicates,return=minimal'
        },
        body: JSON.stringify({
          id: 'admin_teachership_rosters',
          curriculum_version: 1,
          data: current,
          modified_by: adminKey,
          updated_at: new Date().toISOString()
        })
      });
    }
  } catch {
    // non-blocking cleanup
  }
}

async function classifyRosterEmails(
  url: string,
  serviceKey: string,
  emails: string[]
): Promise<{ unregistered: string[]; staffEmails: string[] }> {
  if (emails.length === 0) return { unregistered: [], staffEmails: [] };
  const response = await fetch(
    `${url}/rest/v1/player_progress?select=email,role`,
    {
      headers: {
        'apikey': serviceKey,
        'Authorization': `Bearer ${serviceKey}`
      }
    }
  );
  if (!response.ok) {
    throw new Error('Failed to verify student accounts.');
  }
  const rows = await response.json();
  const roleByEmail = new Map<string, string>();
  if (Array.isArray(rows)) {
    for (const r of rows) {
      const em = String(r?.email || '').trim().toLowerCase();
      if (em) roleByEmail.set(em, String(r?.role || 'user').trim().toLowerCase());
    }
  }
  const unregistered: string[] = [];
  const staffEmails: string[] = [];
  for (const raw of emails) {
    const em = raw.trim().toLowerCase();
    const role = roleByEmail.get(em);
    if (!role) {
      unregistered.push(em);
    } else if (role === 'admin' || role === 'superadmin') {
      staffEmails.push(em);
    }
  }
  return { unregistered, staffEmails };
}

export default async function handler(req: any, res: any) {
  try {
    applyAdminCors(req, res, 'GET, POST, PUT, DELETE, OPTIONS');

    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }

    const { url, serviceKey } = getSupabaseEnv();

    // 1. READ
    if (req.method === 'GET') {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      const mode = String(req.query?.mode || '');

      // Admin-only: fetch this admin's own assignments from their isolated DB row
      if (mode === 'admin_manage') {
        const admin = await requireAdmin(req, res);
        if (!admin) return;
        const adminKey = String(admin.email || '').trim().toLowerCase();
        if (!url || !serviceKey) {
          return res.status(503).json({ success: false, error: 'Database configuration missing on server.' });
        }
        try {
          const mine = await loadSingleAdminAssignments(url, serviceKey, adminKey);
          return res.status(200).json({ success: true, assignments: mine.assignments, updatedAt: mine.updatedAt });
        } catch (err) {
          console.error('Failed to load admin assignments:', err);
          return res.status(502).json({ success: false, error: 'Failed to load assignments.' });
        }
      }

      // Admin-only: fetch student submissions (reads per-submission rows + legacy fallback)
      if (mode === 'admin_submissions') {
        const admin = await requireAdmin(req, res);
        if (!admin) return;
        const adminKey = String(admin.email || '').trim().toLowerCase();
        if (!url || !serviceKey) {
          return res.status(503).json({ success: false, error: 'Database configuration missing on server.' });
        }
        try {
          const [mineAsgs, rowSubsRes, legacySubsRes] = await Promise.all([
            loadSingleAdminAssignments(url, serviceKey, adminKey),
            fetch(`${url}/rest/v1/curriculum_content?id=like.asg_sub::*&select=id,data`, {
              headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` }
            }),
            fetch(`${url}/rest/v1/curriculum_content?id=eq.assignment_submissions&select=data`, {
              headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` }
            })
          ]);

          if (!rowSubsRes.ok || !legacySubsRes.ok) {
            return res.status(502).json({ success: false, error: 'Failed to load student submissions.' });
          }

          const myAsgIds = new Set(mineAsgs.assignments.map((a: any) => a.id));
          const filteredSubs: Record<string, Record<string, any>> = {};

          // 1. Legacy shared object (older submissions before row migration, lowercased keys)
          const legacyRows = await legacySubsRes.json().catch(() => []);
          const legacyAll = (Array.isArray(legacyRows) && legacyRows[0]?.data && typeof legacyRows[0].data === 'object') ? legacyRows[0].data : {};
          for (const [asgId, subsByStudent] of Object.entries(legacyAll)) {
            if (myAsgIds.has(asgId) && subsByStudent && typeof subsByStudent === 'object') {
              const normalizedMap: Record<string, any> = {};
              for (const [stKey, sVal] of Object.entries(subsByStudent as Record<string, any>)) {
                const cleanSt = String(stKey || '').trim().toLowerCase();
                if (cleanSt && sVal && typeof sVal === 'object') {
                  normalizedMap[cleanSt] = sVal;
                }
              }
              filteredSubs[asgId] = normalizedMap;
            }
          }

          // 2. Individual submission rows (authoritative, race-free)
          const subRows = await rowSubsRes.json().catch(() => []);
          if (Array.isArray(subRows)) {
            for (const row of subRows) {
              const sData = row?.data;
              if (!sData || typeof sData !== 'object') continue;
              const asgId = String(sData.assignmentId || '');
              const stEmail = String(sData.studentEmail || '').trim().toLowerCase();
              if (!asgId || !stEmail || !myAsgIds.has(asgId)) continue;
              if (!filteredSubs[asgId]) filteredSubs[asgId] = {};
              filteredSubs[asgId][stEmail] = sData;
            }
          }

          return res.status(200).json({ success: true, submissions: filteredSubs });
        } catch (err) {
          console.error('Failed to load admin submissions:', err);
          return res.status(502).json({ success: false, error: 'Failed to load student submissions.' });
        }
      }

      // Admin-only: fetch registered students
      if (mode === 'registered_students') {
        const admin = await requireAdmin(req, res);
        if (!admin) return;
        if (!url || !serviceKey) {
          return res.status(503).json({ success: false, error: 'Database configuration missing on server.' });
        }
        try {
          const qRaw = String(req.query?.q || '').trim().toLowerCase().replace(/[^a-z0-9@._\- ]/g, '');
          const studentRoleFilter = 'or(role.is.null,and(role.neq.admin,role.neq.superadmin))';
          const endpoint = qRaw
            ? `${url}/rest/v1/player_progress?select=email,display_name,role&and=(${studentRoleFilter},or(email.ilike.${encodeURIComponent(qRaw)}*,display_name.ilike.${encodeURIComponent(qRaw)}*))&order=email.asc&limit=20`
            : `${url}/rest/v1/player_progress?select=email,display_name,role&or=(role.is.null,and(role.neq.admin,role.neq.superadmin))&order=email.asc&limit=500`;
          const adminKey = String(admin.email || '').trim().toLowerCase();
          const [response, otherOwners] = await Promise.all([
            fetch(endpoint, {
              headers: {
                'apikey': serviceKey,
                'Authorization': `Bearer ${serviceKey}`
              }
            }),
            getOtherAdminsStudentOwners(url, serviceKey, adminKey)
          ]);
          if (!response.ok) return res.status(502).json({ success: false, error: 'Failed to query students.' });
          const rows = await response.json();
          const students = Array.isArray(rows)
            ? rows
                .filter((r: any) => {
                  if (!r?.email) return false;
                  const role = String(r?.role || 'user').trim().toLowerCase();
                  return role !== 'admin' && role !== 'superadmin';
                })
                .map((r: any) => {
                  const em = String(r.email).trim().toLowerCase();
                  const owner = otherOwners.get(em);
                  return {
                    email: em,
                    displayName: String(r.display_name || em.split('@')[0] || 'Student').trim(),
                    ...(owner
                      ? {
                          assignedToAdminEmail: owner.adminEmail,
                          assignedToAdminName: owner.adminName
                        }
                      : {})
                  };
                })
            : [];
          return res.status(200).json({ success: true, students });
        } catch (err) {
          console.error('Failed to load registered students:', err);
          return res.status(502).json({ success: false, error: 'Failed to load students.' });
        }
      }

      // Admin-only: fetch this admin's own teachership student roster
      if (mode === 'roster') {
        const admin = await requireAdmin(req, res);
        if (!admin) return;
        if (!url || !serviceKey) {
          return res.status(503).json({ success: false, error: 'Database configuration missing on server.' });
        }
        try {
          const rosters = await getAllRosters(url, serviceKey);
          const adminKey = String(admin.email || '').trim().toLowerCase();
          const students = Array.isArray(rosters[adminKey]) ? rosters[adminKey] : [];
          return res.status(200).json({ success: true, students });
        } catch (err) {
          console.error('Failed to load admin roster:', err);
          return res.status(502).json({ success: false, error: 'Failed to load teachership roster.' });
        }
      }

      // Student read: require verified player session cookie (cannot spoof ?studentEmail= to enumerate another student's assignments)
      const session = extractPlayerSession(req);
      if (!session) {
        return res.status(200).json({ success: true, assignments: [] });
      }
      const requestedEmail = String(req.query?.studentEmail || '').trim().toLowerCase();
      if (requestedEmail && requestedEmail !== 'guest' && requestedEmail !== session.email) {
        return res.status(403).json({ success: false, error: 'Cannot view another student’s assignments.' });
      }
      if (!url || !serviceKey) {
        return res.status(200).json({ success: true, assignments: [] });
      }

      try {
        const [allowedAdmins, merged] = await Promise.all([
          getAdminsForStudent(url, serviceKey, session.email),
          loadAllAssignmentsMerged(url, serviceKey)
        ]);
        if (allowedAdmins.size === 0) {
          return res.status(200).json({ success: true, assignments: [], submissions: {} });
        }

        const visibleAssignments = merged.assignments.filter((a: any) => {
          const creator = String(a?.createdBy || '').trim().toLowerCase();
          return creator && allowedAdmins.has(creator);
        });
        const visibleIds = new Set(visibleAssignments.map((a: any) => String(a?.id || '')));

        // Also return this student's own cloud submissions for visible assignments
        const studentSubmissions: Record<string, any> = {};
        try {
          const [rowSubsRes, legacySubsRes] = await Promise.all([
            fetch(
              `${url}/rest/v1/curriculum_content?id=like.${encodeURIComponent(`asg_sub::*::${session.email}`)}&select=id,data`,
              { headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` } }
            ),
            fetch(
              `${url}/rest/v1/curriculum_content?id=eq.assignment_submissions&select=data`,
              { headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` } }
            )
          ]);

          const legacyRows = legacySubsRes.ok ? await legacySubsRes.json().catch(() => []) : [];
          const legacyAll =
            Array.isArray(legacyRows) && legacyRows[0]?.data && typeof legacyRows[0].data === 'object'
              ? legacyRows[0].data
              : {};
          for (const [asgId, subsByStudent] of Object.entries(legacyAll)) {
            if (!visibleIds.has(asgId) || !subsByStudent || typeof subsByStudent !== 'object') continue;
            for (const [stKey, stSub] of Object.entries(subsByStudent as Record<string, any>)) {
              if (String(stKey || '').trim().toLowerCase() === session.email && stSub && typeof stSub === 'object') {
                studentSubmissions[asgId] = stSub;
                break;
              }
            }
          }

          const subRows = rowSubsRes.ok ? await rowSubsRes.json().catch(() => []) : [];
          if (Array.isArray(subRows)) {
            for (const r of subRows) {
              const sData = r?.data;
              const asgId = String(sData?.assignmentId || '');
              if (asgId && visibleIds.has(asgId) && sData && typeof sData === 'object') {
                studentSubmissions[asgId] = sData;
              }
            }
          }
        } catch {
          // fallback cleanly
        }

        return res.status(200).json({
          success: true,
          assignments: visibleAssignments,
          submissions: studentSubmissions,
          updatedAt: merged.updatedAt
        });
      } catch (err) {
        console.error('Failed to load student assignments:', err);
        return res.status(502).json({ success: false, error: 'Failed to load assignments.' });
      }
    }

    // 2. WRITE / DELETE: Student submission OR Admin write/delete
    if (req.method === 'PUT' || req.method === 'POST' || req.method === 'DELETE') {
      if (req.method === 'DELETE') {
        const admin = await requireAdmin(req, res);
        if (!admin) return;
        if (!url || !serviceKey) {
          return res.status(503).json({
            error: 'Service Unavailable',
            message: 'Cloud assignments database service is currently unavailable.'
          });
        }
        const targetId = String(req.query?.id || '').trim().slice(0, 80);
        if (!targetId) {
          return res.status(400).json({ error: 'Assignment ID is required.' });
        }
        const adminKey = String(admin.email || '').trim().toLowerCase();
        const currentMine = await loadSingleAdminAssignments(url, serviceKey, adminKey);
        const remaining = currentMine.assignments.filter((a: any) => String(a?.id || '') !== targetId);
        const rowId = makeAdminAssignmentsRowId(adminKey);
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
            data: remaining.map((a: any) => ({ ...a, createdBy: adminKey })),
            modified_by: adminKey,
            updated_at: updatedAt
          })
        });
        if (!upsertRes.ok) {
          return res.status(502).json({ error: 'Database Error', message: 'Failed to delete assignment from cloud database.' });
        }

        await cleanupRemovedAssignmentsAndSubmissions(url, serviceKey, adminKey, [targetId]);
        await recordAuditLog(admin.userId, 'assignment_deleted', {
          email: admin.email,
          deletedId: targetId,
          remainingCount: remaining.length
        });

        return res.status(200).json({
          success: true,
          assignments: remaining,
          updatedAt
        });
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

      // 2a. STUDENT SUBMISSION (requires verified student session cookie OR explicit studentCredentials verified on server)
      if (req.method === 'POST' && body && typeof body === 'object' && body.action === 'submit') {
        const sub = body.submission;
        if (
          !sub ||
          typeof sub !== 'object' ||
          typeof sub.assignmentId !== 'string' ||
          !sub.assignmentId.trim() ||
          !sub.answers ||
          typeof sub.answers !== 'object' ||
          Array.isArray(sub.answers)
        ) {
          return res.status(400).json({ error: 'Invalid submission payload.' });
        }

        if (!url || !serviceKey) {
          return res.status(503).json({ error: 'Submissions database is unavailable.' });
        }

        // Verify student identity strictly via server HttpOnly session cookie or explicit server-verified credentials
        let verifiedEmail = '';
        let verifiedDisplayName = '';

        const session = extractPlayerSession(req);
        if (session) {
          verifiedEmail = session.email;
          verifiedDisplayName = session.displayName;
        } else if (body.studentCredentials && typeof body.studentCredentials === 'object') {
          const credEmail = String(body.studentCredentials.email || body.studentCredentials.studentId || '').trim();
          const credPass = String(body.studentCredentials.password || '');
          const check = await verifyPlayerCredentialsOnServer(url, serviceKey, credEmail, credPass);
          if (check.valid && check.user) {
            verifiedEmail = check.user.email;
            verifiedDisplayName = check.user.displayName;
          }
        }

        if (!verifiedEmail) {
          return res.status(401).json({ error: 'Authenticated student login required to submit assignments.' });
        }

        // Reject attempts to impersonate another student in request body
        if (sub.studentEmail && String(sub.studentEmail).trim().toLowerCase() !== verifiedEmail) {
          return res.status(403).json({ error: 'Cannot submit an assignment using another student’s ID or email.' });
        }

        const assignmentId = String(sub.assignmentId).trim().slice(0, 80);

        // Fetch authoritative assignment definition + verify student enrollment in creator's roster
        const [mergedAsgs, allowedAdmins] = await Promise.all([
          loadAllAssignmentsMerged(url, serviceKey),
          getAdminsForStudent(url, serviceKey, verifiedEmail)
        ]);

        const targetAsg = mergedAsgs.assignments.find((a: any) => a?.id === assignmentId);
        if (!targetAsg) {
          return res.status(404).json({ error: 'Assignment not found.' });
        }

        const creatorEmail = String(targetAsg.createdBy || '').trim().toLowerCase();
        if (!creatorEmail || !allowedAdmins.has(creatorEmail)) {
          return res.status(403).json({ error: 'You are not enrolled in this instructor’s roster.' });
        }

        // Enforce assignment submission window if defined
        const nowMs = Date.now();
        if (targetAsg.startDate) {
          const startMs = new Date(targetAsg.startDate).getTime();
          if (Number.isFinite(startMs) && nowMs < startMs) {
            return res.status(403).json({ error: 'This assignment is not open yet.' });
          }
        }
        if (targetAsg.deadline) {
          const deadlineMs = new Date(targetAsg.deadline).getTime();
          if (Number.isFinite(deadlineMs) && nowMs > deadlineMs) {
            return res.status(403).json({ error: 'The deadline for this assignment has passed.' });
          }
        }

        // Fetch authoritative student display_name from player_progress
        try {
          const nameRes = await fetch(
            `${url}/rest/v1/player_progress?email=eq.${encodeURIComponent(verifiedEmail)}&select=display_name`,
            { headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` } }
          );
          if (nameRes.ok) {
            const rows = await nameRes.json().catch(() => []);
            if (Array.isArray(rows) && rows[0]?.display_name) {
              verifiedDisplayName = String(rows[0].display_name).trim();
            }
          }
        } catch {
          // Keep session displayName fallback
        }

        // Server-side validation & authoritative grading (NEVER trust client-supplied scores or questionResults)
        const targetQuestions = Array.isArray(targetAsg.questions) ? targetAsg.questions : [];
        const sanitizedAnswers: Record<string, string> = {};
        const computedResults: Record<string, { answer: string; isCorrect: boolean | null; expectedAnswer?: string }> = {};
        let autoScore = 0;
        let autoTotal = 0;

        for (const q of targetQuestions) {
          if (!q || typeof q.id !== 'string') continue;
          const rawAns = sub.answers[q.id];
          const cleanAns = typeof rawAns === 'string' ? rawAns.slice(0, 2000) : '';
          sanitizedAnswers[q.id] = cleanAns;

          if ((q.type === 'mcq' || q.type === 'fill') && typeof q.correctAnswer === 'string' && q.correctAnswer.trim()) {
            autoTotal += 1;
            const givenNorm = cleanAns.trim().toLowerCase();
            const expectedNorm = q.correctAnswer.trim().toLowerCase();
            const isCorrect = Boolean(givenNorm && givenNorm === expectedNorm);
            if (isCorrect) autoScore += 1;
            computedResults[q.id] = {
              answer: cleanAns,
              isCorrect,
              expectedAnswer: q.correctAnswer
            };
          } else {
            computedResults[q.id] = {
              answer: cleanAns,
              isCorrect: null
            };
          }
        }

        const authoritativeSubmission = {
          assignmentId,
          studentEmail: verifiedEmail,
          studentName: (verifiedDisplayName || verifiedEmail).slice(0, 120),
          submittedAt: new Date().toISOString(),
          answers: sanitizedAnswers,
          questionResults: computedResults,
          autoScore: autoTotal > 0 ? autoScore : undefined,
          autoTotal: autoTotal > 0 ? autoTotal : undefined
        };

        // Store in a dedicated row for THIS student + THIS assignment (no shared-JSON overwrites)
        const subRowId = makeSubmissionRowId(assignmentId, verifiedEmail);
        const upsertSub = await fetch(`${url}/rest/v1/curriculum_content`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'apikey': serviceKey,
            'Authorization': `Bearer ${serviceKey}`,
            'Prefer': 'resolution=merge-duplicates,return=minimal'
          },
          body: JSON.stringify({
            id: subRowId,
            curriculum_version: 1,
            data: authoritativeSubmission,
            modified_by: verifiedEmail,
            updated_at: authoritativeSubmission.submittedAt
          })
        });

        if (!upsertSub.ok) {
          console.error('Failed to store assignment submission:', upsertSub.status);
          return res.status(502).json({ error: 'Failed to store submission in cloud.' });
        }
        return res.status(200).json({ success: true, submission: authoritativeSubmission });
      }

      // 2b. ADMIN WRITE: Enforce server-side admin authentication
      const admin = await requireAdmin(req, res);
      if (!admin) {
        return;
      }

      if (!url || !serviceKey) {
        return res.status(503).json({
          error: 'Service Unavailable',
          message: 'Cloud assignments database service is currently unavailable.'
        });
      }

      // Admin saving their own teachership student email roster
      if (body && typeof body === 'object' && body.action === 'save_roster') {
        if (!Array.isArray(body.students) || body.students.length > 500) {
          return res.status(400).json({ error: 'Invalid students array.' });
        }
        const cleanedStudents = Array.from(
          new Set(
            body.students
              .map((s: any) => String(s || '').trim().toLowerCase())
              .filter((s: string) => s.includes('@') && s.length <= 160)
          )
        ) as string[];

        let unregistered: string[] = [];
        let staffEmails: string[] = [];
        try {
          const classified = await classifyRosterEmails(url, serviceKey, cleanedStudents);
          unregistered = classified.unregistered;
          staffEmails = classified.staffEmails;
        } catch (err) {
          console.error('Failed to validate roster accounts:', err);
          return res.status(502).json({ error: 'Database Error', message: 'Failed to verify student accounts.' });
        }
        if (unregistered.length > 0) {
          return res.status(400).json({
            error: 'Unregistered Student(s)',
            unregistered,
            message: `Students must register in the portal first before being added to your roster: ${unregistered.join(', ')}`
          });
        }
        if (staffEmails.length > 0) {
          return res.status(400).json({
            error: 'Invalid Student Account(s)',
            message: `Instructor/admin accounts cannot be added to a student roster: ${staffEmails.join(', ')}`
          });
        }

        const adminKey = String(admin.email || '').trim().toLowerCase();
        const otherOwners = await getOtherAdminsStudentOwners(url, serviceKey, adminKey);

        const allowedStudents: string[] = [];
        const alreadyAssigned: { email: string; adminEmail: string; adminName: string }[] = [];
        for (const st of cleanedStudents) {
          const owner = otherOwners.get(st);
          if (owner) {
            alreadyAssigned.push({ email: st, adminEmail: owner.adminEmail, adminName: owner.adminName });
          } else {
            allowedStudents.push(st);
          }
        }

        // Write strictly to THIS instructor's isolated roster row (prevents cross-admin overwrite races)
        const rosterRowId = makeAdminRosterRowId(adminKey);
        const upsertRoster = await fetch(`${url}/rest/v1/curriculum_content`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'apikey': serviceKey,
            'Authorization': `Bearer ${serviceKey}`,
            'Prefer': 'resolution=merge-duplicates,return=minimal'
          },
          body: JSON.stringify({
            id: rosterRowId,
            curriculum_version: 1,
            data: allowedStudents,
            modified_by: adminKey,
            updated_at: new Date().toISOString()
          })
        });

        if (!upsertRoster.ok) {
          console.error('Failed to save roster:', upsertRoster.status);
          return res.status(502).json({ error: 'Failed to save teachership roster.' });
        }
        await cleanupLegacyRosterEntry(url, serviceKey, adminKey);
        await recordAuditLog(admin.userId, 'update_teachership_roster', {
          email: adminKey,
          count: allowedStudents.length
        });
        return res.status(200).json({ success: true, students: allowedStudents, alreadyAssigned });
      }

      if (!body || typeof body !== 'object' || !Array.isArray(body.assignments) || body.assignments.length > 200) {
        return res.status(400).json({ error: 'Invalid payload: assignments array required.' });
      }

      const adminKey = String(admin.email || '').trim().toLowerCase();

      for (const item of body.assignments) {
        if (
          !item ||
          typeof item !== 'object' ||
          typeof item.id !== 'string' ||
          !item.id.trim() ||
          typeof item.title !== 'string' ||
          !item.title.trim() ||
          !VALID_TYPES.has(item.type) ||
          typeof item.startDate !== 'string' ||
          typeof item.deadline !== 'string' ||
          !Array.isArray(item.questions) ||
          item.questions.length === 0 ||
          item.questions.length > 100
        ) {
          return res.status(400).json({ error: 'Invalid assignment schema in payload.' });
        }
        // Reject explicit tampering with another instructor's assignment ownership
        if (item.createdBy && String(item.createdBy).trim().toLowerCase() !== adminKey) {
          return res.status(403).json({ error: 'Cannot modify another instructor’s assignments.' });
        }
      }

      const taggedMine = body.assignments.map((item: any) => ({
        ...item,
        id: item.id.trim().slice(0, 80),
        title: item.title.trim().slice(0, 200),
        createdBy: adminKey
      }));
      const newIds = new Set(taggedMine.map((a: any) => a.id));

      // Identify removed assignments before overwriting isolated row so submissions & legacy copies get cleaned
      const previousMine = await loadSingleAdminAssignments(url, serviceKey, adminKey);
      const removedIds = previousMine.assignments
        .map((a: any) => String(a?.id || '').trim())
        .filter((id: string) => id && !newIds.has(id));

      // Save ONLY to THIS instructor's isolated row (asg_admin::<adminKey>), preventing cross-instructor overwrites
      const rowId = makeAdminAssignmentsRowId(adminKey);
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
          data: taggedMine,
          modified_by: adminKey,
          updated_at: updatedAt
        })
      });

      if (!upsertRes.ok) {
        console.error('Failed to save instructor assignments:', upsertRes.status);
        return res.status(502).json({
          error: 'Database Error',
          message: 'Failed to save assignments in cloud database.'
        });
      }

      await cleanupRemovedAssignmentsAndSubmissions(url, serviceKey, adminKey, removedIds);

      await recordAuditLog(admin.userId, 'assignments_updated', {
        email: admin.email,
        count: body.assignments.length,
        removedCount: removedIds.length
      });

      return res.status(200).json({
        success: true,
        count: body.assignments.length,
        updatedAt
      });
    }

    res.setHeader('Allow', 'GET, POST, PUT, DELETE, OPTIONS');
    return res.status(405).json({ error: 'Method Not Allowed' });
  } catch (err) {
    console.error('Unhandled assignments API error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}
