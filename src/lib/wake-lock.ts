'use client';

import { useEffect, useState } from 'react';

type WakeLockSentinelLike = {
  released: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: 'release', listener: () => void) => void;
};

type NavigatorWithWakeLock = Navigator & {
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
};

/**
 * Keeps the screen awake via the Screen Wake Lock API while `active` is true.
 * Automatically re-acquires when returning to a visible tab and releases cleanly on unmount.
 */
export function useWakeLock(active: boolean): boolean {
  const [locked, setLocked] = useState(false);

  useEffect(() => {
    if (!active || typeof navigator === 'undefined') {
      return;
    }
    const api = (navigator as NavigatorWithWakeLock).wakeLock;
    if (!api?.request) return;

    let cancelled = false;
    let sentinel: WakeLockSentinelLike | null = null;

    async function acquire() {
      if (cancelled || document.visibilityState !== 'visible') return;
      try {
        sentinel = await api!.request('screen');
        if (cancelled) {
          void sentinel.release().catch(() => {});
          sentinel = null;
          return;
        }
        setLocked(true);
        sentinel.addEventListener?.('release', () => {
          if (!cancelled) setLocked(false);
        });
      } catch {
        if (!cancelled) setLocked(false);
      }
    }

    function onVisibility() {
      if (document.visibilityState === 'visible') void acquire();
    }

    void acquire();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      setLocked(false);
      if (sentinel && !sentinel.released) {
        void sentinel.release().catch(() => {});
      }
      sentinel = null;
    };
  }, [active]);

  return active && locked;
}
