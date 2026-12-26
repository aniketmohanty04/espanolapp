// A failed or malformed read must never be treated like a successful empty result.
export async function readRows(response: Response): Promise<any[]> {
  if (!response.ok) throw new Error('Database read failed');
  const rows: unknown = await response.json().catch(() => null);
  if (!Array.isArray(rows) || rows.some(row => !row || typeof row !== 'object' || Array.isArray(row))) {
    throw new Error('Unexpected database response');
  }
  return rows;
}

// PostgREST can cap pages below the requested limit. Advance by rows received.
export async function readPages(url: string, key: string): Promise<any[]> {
  const result: any[] = [];
  const signal = AbortSignal.timeout(12000);
  for (;;) {
    const response = await fetch(url + '&order=id.asc&offset=' + result.length + '&limit=1000', {
      signal,
      headers: { apikey: key, Authorization: 'Bearer ' + key, Prefer: 'count=exact' }
    });
    const rows = await readRows(response);
    const range = response.headers?.get?.('content-range');
    const total = range?.split('/')[1];
    if (rows.length && range && !range.startsWith(result.length + '-')) throw new Error('Incorrect page offset');
    result.push(...rows);
    if (!total || total === '*' || result.length === Number(total)) return result;
    if (!rows.length || !Number.isSafeInteger(Number(total)) || result.length > Number(total)) {
      throw new Error('Incomplete database page');
    }
  }
}
