'use client';

import {
  Fragment,
  useCallback,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react';

const phoneQuery = '(max-width: 760px)';
const phoneSnapshot = () => window.matchMedia(phoneQuery).matches;
const serverSnapshot = () => false;

/** Keep the DOM (and therefore Tab order) in the same order as each responsive layout. */
export function useCompactEditor() {
  const focused = useRef<HTMLElement | null>(null);
  const subscribe = useCallback((notify: () => void) => {
    const query = window.matchMedia(phoneQuery);
    function changed() {
      focused.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      notify();
    }
    query.addEventListener('change', changed);
    return () => query.removeEventListener('change', changed);
  }, []);
  const compact = useSyncExternalStore(subscribe, phoneSnapshot, serverSnapshot);
  useLayoutEffect(() => {
    if (focused.current?.isConnected) focused.current.focus({ preventScroll: true });
    focused.current = null;
  }, [compact]);
  return compact;
}

type HeaderParts = {
  heading: ReactNode;
  actions: ReactNode;
  history: ReactNode;
  variant: ReactNode;
  notes: ReactNode;
  songDetails: ReactNode;
  menu: ReactNode;
  details: ReactNode;
  settings: ReactNode;
};

export function EditorHeader({ compact, ...parts }: HeaderParts & { compact: boolean }) {
  const order: (keyof HeaderParts)[] = compact
    ? [
        'heading',
        'actions',
        'variant',
        'songDetails',
        'history',
        'menu',
        'details',
        'settings',
        'notes',
      ]
    : [
        'heading',
        'history',
        'actions',
        'variant',
        'notes',
        'songDetails',
        'menu',
        'details',
        'settings',
      ];
  return (
    <div className="editor-top no-print">
      {order.map((key) => (
        <Fragment key={key}>{parts[key]}</Fragment>
      ))}
    </div>
  );
}

type TempoParts = { bpm: ReactNode; unit: ReactNode; tap: ReactNode; meter: ReactNode };

export function EditorTempoFields({ compact, ...parts }: TempoParts & { compact: boolean }) {
  const order: (keyof TempoParts)[] = compact
    ? ['bpm', 'tap', 'unit', 'meter']
    : ['bpm', 'unit', 'tap', 'meter'];
  return (
    <div className="chart-tempo">
      {order.map((key) => (
        <Fragment key={key}>{parts[key]}</Fragment>
      ))}
    </div>
  );
}
