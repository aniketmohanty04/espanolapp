import { loginAdminWithKeyServer, verifyAdminPortalServer, verifyAdminSessionServer } from './adminAuthService';

// One entry check per mount, including React's setup/cleanup/setup cycle.
// Capture and remove the key before the first await. Keep only the pending check.
export function createPortalEntryCheck() {
  let pending: Promise<{ session: boolean; unlocked: boolean }> | undefined;
  return () => {
    const url = new URL(window.location.href);
    if (pending && !url.searchParams.has('key')) return pending;
    const key = url.searchParams.get('key')?.trim();
    if (url.searchParams.has('key')) {
      url.searchParams.delete('key');
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    }
    const check = (async () => {
      if (await verifyAdminSessionServer()) return { session: true, unlocked: true };
      const unlocked = key
        ? (await loginAdminWithKeyServer(key)).portalUnlocked === true
        : await verifyAdminPortalServer();
      return { session: false, unlocked };
    })().catch(() => ({ session: false, unlocked: false }));
    pending = check;
    void check.then(() => { if (pending === check) pending = undefined; });
    return check;
  };
}
