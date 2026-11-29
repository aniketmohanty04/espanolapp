import { supabaseService } from './supabaseClient';

export type AdminControlAction = 'revoked' | 'updated';

export interface AdminControlEvent {
  email: string;
  action: AdminControlAction;
  ts: number;
}

const CHANNEL_NAME = 'aventura_admin_control';
const EVENT_NAME = 'admin_access_changed';

/**
 * Push an instant notification to any active Sub-Admin portal when the Master Super-Admin
 * revokes or updates a sub-admin account (uses Supabase Realtime Broadcast + same-browser BroadcastChannel).
 */
export async function notifySubAdminChange(email: string, action: AdminControlAction): Promise<void> {
  const payload: AdminControlEvent = {
    email: String(email || '').trim().toLowerCase(),
    action,
    ts: Date.now()
  };
  if (!payload.email) return;

  // 1. Same-browser cross-tab instant notification
  if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
    try {
      const bc = new BroadcastChannel(CHANNEL_NAME);
      bc.postMessage(payload);
      bc.close();
    } catch {
      // ignore
    }
  }

  // 2. Cross-device instant notification via Supabase Realtime Broadcast (WebSocket)
  try {
    const client = supabaseService.getClient();
    if (!client) return;
    const channel = client.channel(CHANNEL_NAME);
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      const timeout = setTimeout(done, 1500);
      channel.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          clearTimeout(timeout);
          void channel
            .send({
              type: 'broadcast',
              event: EVENT_NAME,
              payload
            })
            .finally(() => {
              // Allow WebSocket frame to flush before tearing down sender channel
              setTimeout(() => {
                void client.removeChannel(channel);
                done();
              }, 250);
            });
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          clearTimeout(timeout);
          void client.removeChannel(channel);
          done();
        }
      });
    });
  } catch {
    // Non-blocking
  }
}

/**
 * Subscribe to instant Master Super-Admin control notifications on the Sub-Admin portal.
 */
export function subscribeSubAdminChanges(
  currentAdminEmail: string | null,
  onEvent: (event: AdminControlEvent) => void
): () => void {
  const targetEmail = (currentAdminEmail || '').trim().toLowerCase();
  const handlePayload = (raw: any) => {
    const payload = raw as AdminControlEvent | undefined;
    if (!payload || !payload.email) return;
    if (targetEmail && payload.email.trim().toLowerCase() !== targetEmail) return;
    onEvent(payload);
  };

  let bc: BroadcastChannel | null = null;
  if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
    try {
      bc = new BroadcastChannel(CHANNEL_NAME);
      bc.onmessage = (e) => handlePayload(e.data);
    } catch {
      bc = null;
    }
  }

  const client = supabaseService.getClient();
  const rtChannel = client
    ? client
        .channel(CHANNEL_NAME)
        .on('broadcast', { event: EVENT_NAME }, ({ payload }) => handlePayload(payload))
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'player_progress' },
          (change: any) => {
            const rowEmail = String(change?.old?.email || change?.new?.email || '').trim().toLowerCase();
            if (!rowEmail) return;
            if (change?.eventType === 'DELETE' || (change?.new?.role && change.new.role !== 'admin')) {
              handlePayload({ email: rowEmail, action: 'revoked', ts: Date.now() });
            }
          }
        )
        .subscribe()
    : null;

  return () => {
    if (bc) {
      try {
        bc.close();
      } catch {
        // ignore
      }
    }
    if (client && rtChannel) {
      void client.removeChannel(rtChannel);
    }
  };
}
