import { useEffect, useRef } from 'react';

// Scope keyboard navigation to the displayed overlay and return focus on exit.
export function useDialogFocus(open: boolean) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = panel.current;
    if (!open || !root) return;
    const previous = document.activeElement;
    const close = root.querySelector<HTMLButtonElement>('[data-dismiss]');
    close?.focus({ preventScroll: true });
    const handleKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !root.contains(event.target as Node)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        close?.click();
      }
      if (event.key !== 'Tab') return;
      const controls = Array.from(root.querySelectorAll<HTMLElement>(
        'a[href],button:enabled,input:enabled,select:enabled,textarea:enabled,[tabindex="0"]'
      )).filter(el => el.tabIndex >= 0 && el.getClientRects().length);
      if (!controls.length) return;
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (document.activeElement === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    root.addEventListener('keydown', handleKey);
    return () => {
      root.removeEventListener('keydown', handleKey);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [open]);
  return panel;
}
