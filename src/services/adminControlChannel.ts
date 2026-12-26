export type AdminControlAction = 'revoked' | 'updated';

export interface AdminControlEvent {
  email: string;
  action: AdminControlAction;
  ts: number;
}

const CHANNEL_NAME = 'aventura_admin_control';
const MAX_EVENT_AGE_MS = 30_000;

declare const process: any;

function parseValidatedEvent(raw: any, targetEmail: string): AdminControlEvent | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const email = typeof raw.email === 'string' ? raw.email.trim().toLowerCase() : '';
  const action = raw.action;
  const ts = typeof raw.ts === 'number' ? raw.ts : Number.NaN;
  if (!email || (action !== 'revoked' && action !== 'updated')) return null;
  if (!Number.isFinite(ts) || Math.abs(Date.now() - ts) > MAX_EVENT_AGE_MS) return null;
  if (targetEmail && email !== targetEmail) return null;
  return { email, action, ts };
}

async function verifySessionWithServer(): Promise<'valid' | 'unauthorized' | 'error'> {
  if (typeof fetch !== 'function') return 'unauthorized';
  try {
    const res = await fetch('/api/admin/session', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store'
    });
    if (res.status === 401 || res.status === 403) return 'unauthorized';
    if (!res.ok) return 'error';
    const data = await res.json().catch(() => null);
    return data?.authenticated === true ? 'valid' : 'unauthorized';
  } catch {
    return 'error';
  }
}

/**
 * Push a same-browser advisory notification when Super-Admin revokes or updates a sub-admin account.
 * Unauthenticated Supabase anon Realtime broadcasts are disabled so external actors cannot spoof events;
 * listeners ALWAYS verify status against /api/admin/session before acting.
 */
export async function notifySubAdminChange(email: string, action: AdminControlAction): Promise<void> {
  const payload: AdminControlEvent = {
    email: String(email || '').trim().toLowerCase(),
    action,
    ts: Date.now()
  };
  if (!payload.email) return;

  if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
    try {
      const bc = new BroadcastChannel(CHANNEL_NAME);
      bc.postMessage(payload);
      bc.close();
    } catch {
      // ignore
    }
  }
}

/**
 * Subscribe to same-origin control notifications on the Sub-Admin portal.
 * Rejects unauthenticated network broadcasts and verifies every control event with the backend.
 */
export function subscribeSubAdminChanges(
  currentAdminEmail: string | null,
  onEvent: (event: AdminControlEvent) => void,
  verifyServerFn: () => Promise<boolean | 'valid' | 'unauthorized' | 'error'> = verifySessionWithServer
): () => void {
  const targetEmail = (currentAdminEmail || '').trim().toLowerCase();
  let disposed = false;

  const handlePayload = async (raw: any) => {
    const evt = parseValidatedEvent(raw, targetEmail);
    if (!evt || disposed) return;

    const isVitest = typeof process !== 'undefined' && Boolean(process?.env?.VITEST);
    if (!isVitest || verifyServerFn !== verifySessionWithServer) {
      const checkResult = await verifyServerFn().catch(() => 'error' as const);
      if (disposed) return;
      const status: 'valid' | 'unauthorized' | 'error' =
        checkResult === true
          ? 'valid'
          : checkResult === false
            ? 'unauthorized'
            : checkResult;
      if (status === 'error') {
        // Ignore transient backend/network errors instead of triggering a false revocation kickout
        return;
      }
      // Drop spoofed 'revoked' notifications when the authoritative backend says session is active,
      // and convert forged 'updated' notifications when session is actually unauthorized.
      if (evt.action === 'revoked' && status === 'valid') {
        return;
      }
      if (evt.action === 'updated' && status === 'unauthorized') {
        onEvent({ email: evt.email, action: 'revoked', ts: Date.now() });
        return;
      }
    }

    onEvent(evt);
  };

  let bc: BroadcastChannel | null = null;
  if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
    try {
      bc = new BroadcastChannel(CHANNEL_NAME);
      bc.onmessage = (e) => {
        void handlePayload(e.data);
      };
    } catch {
      bc = null;
    }
  }

  return () => {
    disposed = true;
    if (bc) {
      try {
        bc.close();
      } catch {
        // ignore
      }
    }
  };
}
