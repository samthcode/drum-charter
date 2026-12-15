'use client';

import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';

const HOLD_MS = 450;
const HOLD_SLOP_PX = 10;

/**
 * Shared 450ms press-and-hold + context-menu trigger used by ListenCover and inline sheet music.
 * Swallows the release click and blocks iOS text selection after a hold fires so releasing the
 * finger never triggers the underlying click or dismisses an opened sheet.
 */
export function useHoldPress({
  enabled = true,
  onTrigger,
  onContextTrigger,
}: {
  enabled?: boolean;
  onTrigger: () => void;
  /** Optional alternate handler for right-click / context-menu (defaults to `onTrigger`). */
  onContextTrigger?: () => void;
}) {
  const hold = useRef<{ timer: number; x: number; y: number } | null>(null);
  const releaseGuard = useRef<(() => void) | null>(null);
  const [pressing, setPressing] = useState(false);

  function cancelHold() {
    if (hold.current) window.clearTimeout(hold.current.timer);
    hold.current = null;
    setPressing(false);
  }

  useEffect(
    () => () => {
      cancelHold();
      releaseGuard.current?.();
    },
    [],
  );

  function guardRelease() {
    releaseGuard.current?.();
    let timer = 0;
    const swallow = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      remove();
    };
    const noSelect = (event: Event) => event.preventDefault();
    const afterRelease = () => {
      window.getSelection()?.removeAllRanges();
      window.clearTimeout(timer);
      timer = window.setTimeout(remove, 400);
    };
    const cap = window.setTimeout(() => remove(), 5000);
    function remove() {
      window.clearTimeout(timer);
      window.clearTimeout(cap);
      window.removeEventListener('touchend', afterRelease, true);
      document.removeEventListener('selectstart', noSelect, true);
      window.removeEventListener('click', swallow, true);
      window.removeEventListener('pointerup', afterRelease, true);
      window.removeEventListener('pointercancel', afterRelease, true);
      if (releaseGuard.current === remove) releaseGuard.current = null;
    }
    document.addEventListener('selectstart', noSelect, true);
    window.addEventListener('click', swallow, true);
    window.addEventListener('pointerup', afterRelease, true);
    window.addEventListener('pointercancel', afterRelease, true);
    window.addEventListener('touchend', afterRelease, true);
    releaseGuard.current = remove;
  }

  return {
    pressing,
    handlers: {
      onPointerDown(event: ReactPointerEvent) {
        if (!enabled || !event.isPrimary) return;
        if (event.pointerType === 'mouse' && event.button !== 0) return;
        cancelHold();
        setPressing(true);
        hold.current = {
          timer: window.setTimeout(() => {
            cancelHold();
            guardRelease();
            onTrigger();
          }, HOLD_MS),
          x: event.clientX,
          y: event.clientY,
        };
      },
      onPointerMove(event: ReactPointerEvent) {
        const start = hold.current;
        if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > HOLD_SLOP_PX)
          cancelHold();
      },
      onPointerUp: cancelHold,
      onPointerCancel: cancelHold,
      onPointerLeave: cancelHold,
      onContextMenu(event: ReactMouseEvent) {
        if (!enabled && !onContextTrigger) return;
        event.preventDefault();
        cancelHold();
        (onContextTrigger ?? onTrigger)();
      },
    },
  };
}
