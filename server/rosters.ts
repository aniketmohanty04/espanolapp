import { readPages, readRows } from './rows.js';

declare const process: { env: { ADMIN_EMAIL?: string } };

const normalized = (value: string) => value.trim().toLowerCase();

function students(value: unknown): string[] {
  if (!Array.isArray(value) || value.some(email => typeof email !== 'string')) {
    throw new Error('Invalid roster members');
  }
  return [...new Set(value.map(normalized).filter(Boolean))];
}

export function mergeRosters(legacy: any[], dedicated: any[], active: Set<string>) {
  const merged: Record<string, string[]> = Object.create(null);
  const old = legacy[0]?.data;
  if (legacy.length && (!old || typeof old !== 'object' || Array.isArray(old))) {
    throw new Error('Invalid legacy roster');
  }
  // Dedicated rows, including an empty list, always supersede the corresponding legacy entry.
  for (const row of dedicated) {
    if (!row.id?.startsWith('roster_admin::')) throw new Error('Invalid roster key');
    const owner = normalized(row.id.slice('roster_admin::'.length));
    if (!owner) throw new Error('Missing roster owner');
    merged[owner] = students(row.data);
  }
  for (const [key, value] of Object.entries(old || {})) {
    const owner = normalized(key);
    if (active.has(owner) && !Object.hasOwn(merged, owner)) merged[owner] = students(value);
  }
  return merged;
}

export async function instructorDirectory(url: string, key: string) {
  const rows = await readPages(url + '/rest/v1/player_progress?role=eq.admin&select=email,display_name', key);
  const names = new Map<string, string>();
  for (const row of rows) {
    if (!row.email || typeof row.email !== 'string') throw new Error('Invalid instructor record');
    const email = normalized(row.email);
    names.set(email, row.display_name || email.split('@')[0]);
  }
  const primary = normalized(process.env.ADMIN_EMAIL || 'admin@aventura.es');
  if (!names.has(primary)) names.set(primary, primary.split('@')[0]);
  return names;
}

export async function getAllRosters(url: string, key: string, directory?: Map<string, string>) {
  const base = url + '/rest/v1/curriculum_content?id=';
  const [legacy, dedicated] = await Promise.all([
    fetch(base + 'eq.admin_teachership_rosters&select=data', {
      headers: { apikey: key, Authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(12000)
    }).then(readRows),
    readPages(base + 'like.roster_admin::*&select=id,data', key)
  ]);
  const active = directory ?? (legacy.length ? await instructorDirectory(url, key) : new Map<string, string>());
  return mergeRosters(legacy, dedicated, new Set(active.keys()));
}
