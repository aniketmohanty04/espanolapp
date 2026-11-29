import { useEffect, useRef } from 'react';

const ACTIVITY_EVENTS: (keyof WindowEventMap)[] = [
  'mousemove',
  'mousedown',
  'keydown',
  'scroll',
  'touchstart',
  'click'
];

/**
 * Expires an authenticated session after `timeoutMs` of user inactivity.
 * Uses wall-clock timestamps checked every 5s and on visibilitychange so
 * backgrounded/throttled tabs also expire reliably.
 */
export function useIdleSessionTimeout(
  enabled: boolean,
  timeoutMs: number,
  onExpire: () => void
): void {
  const lastActivityRef = useRef<number>(Date.now());
  const onExpireRef = useRef(onExpire);
  const expiredRef = useRef<boolean>(false);

  useEffect(() => {
    onExpireRef.current = onExpire;
  }, [onExpire]);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      expiredRef.current = false;
      return;
    }

    lastActivityRef.current = Date.now();
    expiredRef.current = false;

    const markActive = () => {
      lastActivityRef.current = Date.now();
    };

    const checkIdle = () => {
      if (expiredRef.current) return;
      if (Date.now() - lastActivityRef.current >= timeoutMs) {
        expiredRef.current = true;
        onExpireRef.current();
      }
    };

    for (const evt of ACTIVITY_EVENTS) {
      window.addEventListener(evt, markActive, { passive: true });
    }
    document.addEventListener('visibilitychange', checkIdle);

    const intervalId = window.setInterval(checkIdle, 5_000);

    return () => {
      window.clearInterval(intervalId);
      for (const evt of ACTIVITY_EVENTS) {
        window.removeEventListener(evt, markActive);
      }
      document.removeEventListener('visibilitychange', checkIdle);
    };
  }, [enabled, timeoutMs]);
}
