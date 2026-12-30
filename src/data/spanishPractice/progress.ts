// Self-study attempts are independent of game level and boss records.
export const roundSize = 10;
export type Attempt = { count: number; choice?: number; right: boolean };
export type Attempts = Record<string, Attempt>;

export function progressKey(owner: string, cityId?: string) {
  return owner && owner !== 'guest'
    ? 'aventura_paper_mcq_v1::' + encodeURIComponent(owner) + '::' + (cityId || 'practice')
    : '';
}

export function readAttempts(key: string): Attempts {
  if (!key) return {};
  try {
    const raw = JSON.parse(localStorage.getItem(key) || '{}');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    return Object.fromEntries(Object.entries(raw as Attempts).filter(([id, a]) =>
      /^[a-f0-9]{12}$/.test(id) && a && Number.isSafeInteger(a.count) && a.count > 0 &&
      typeof a.right === 'boolean' && (a.choice === undefined ||
        (Number.isInteger(a.choice) && a.choice >= 0 && a.choice < 4))));
  } catch { return {}; }
}

export function recordChoice(previous: Attempts, ids: string[], choice?: number, correct?: number): Attempts {
  const next = { ...previous };
  for (const id of ids) {
    if (choice === undefined) {
      // A retry reopens the question without erasing the attempt count.
      if (previous[id]) next[id] = { count: previous[id].count, right: false };
    } else if (previous[id]?.choice === undefined) {
      next[id] = { count: (previous[id]?.count ?? 0) + 1, choice, right: choice === correct };
    }
  }
  return next;
}
