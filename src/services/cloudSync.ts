const channelName = 'aventura_curriculum_sync';
const tabId = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
let sequence = 0;
export type SyncSignalKind = 'curriculum' | 'assignments' | 'submissions' | 'roster' | 'subadmin';
export const getCurriculumSyncTabId = () => tabId;

// Only announce committed changes. Never send a roster, answers or a curriculum through events.
export function broadcastCurriculumSyncSignal(kind: SyncSignalKind = 'curriculum') {
  if (typeof window === 'undefined') return;
  const message = { kind, tabId, ts: Date.now(), sequence: ++sequence };
  try {
    const channel = new BroadcastChannel(channelName);
    try { channel.postMessage(message); } finally { channel.close(); }
  } catch { /* Storage also works in browsers without BroadcastChannel. */ }
  try { window.localStorage.setItem(channelName, JSON.stringify(message)); } catch { /* private browsing */ }
}

export function subscribeCloudSync(
  refresh: () => Promise<unknown> | void,
  kinds: readonly SyncSignalKind[],
  student?: string
) {
  let disposed = false;
  let running = false;
  let pending = false;
  let scheduled: ReturnType<typeof setTimeout> | undefined;
  const visible = () => !disposed && document.visibilityState !== 'hidden';
  const run = async () => {
    scheduled = undefined;
    if (!visible()) return;
    if (running) { pending = true; return; }
    running = true;
    try { await refresh(); }
    catch { /* Retain the last good snapshot and retry on the next event or poll. */ }
    finally {
      running = false;
      if (pending) { pending = false; schedule(); }
    }
  };
  function schedule() {
    if (visible() && scheduled === undefined) scheduled = setTimeout(run, 35);
  }
  const accept = (kind: SyncSignalKind) => { if (kinds.includes(kind)) schedule(); };
  let lastId = '';
  const signal = (message: { kind?: SyncSignalKind; tabId?: string; sequence?: number } | null) => {
    if (!message?.kind || message.tabId === tabId) return;
    if (message.tabId && typeof message.sequence === 'number') {
      const id = message.tabId + ':' + message.sequence;
      if (id === lastId) return;
      lastId = id;
    }
    accept(message.kind);
  };
  const storage = ({ key, newValue }: StorageEvent) => {
    if (key === channelName && newValue) {
      try { signal(JSON.parse(newValue)); } catch { /* ignore invalid events */ }
    } else if (key === 'aventura_custom_curriculum_v1') accept('curriculum');
    else if (key?.startsWith('aventura_admin_roster_v1_')) accept('roster');
    else if (key === 'aventura_assignments_v1' || key?.startsWith('aventura_assignments_v1::admin::') ||
      (student && key === 'aventura_assignments_v1::student::' + student)) accept('assignments');
    else if (key?.startsWith('aventura_assignment_submissions_v1_') &&
      (!student || key === 'aventura_assignment_submissions_v1_' + student)) accept('submissions');
  };
  const updated = (event: Event) => {
    const detail = (event as CustomEvent).detail;
    if (detail?.sync === false || detail?.tabId === tabId) return;
    if (student && detail?.scope === 'student' && detail.accountEmail !== student) return;
    accept('assignments');
  };
  let channel: BroadcastChannel | undefined;
  try {
    channel = new BroadcastChannel(channelName);
    channel.onmessage = event => signal(event.data);
  } catch { /* storage and polling remain active */ }
  const timer = window.setInterval(schedule, 30_000);
  window.addEventListener('storage', storage);
  window.addEventListener('aventura-assignments-updated', updated);
  window.addEventListener('focus', schedule);
  document.addEventListener('visibilitychange', schedule);
  return () => {
    disposed = true;
    channel?.close();
    clearTimeout(scheduled);
    window.clearInterval(timer);
    window.removeEventListener('storage', storage);
    window.removeEventListener('aventura-assignments-updated', updated);
    window.removeEventListener('focus', schedule);
    document.removeEventListener('visibilitychange', schedule);
  };
}
