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

function useCompactEditor() {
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

/** Caption above controls in the desktop editor, alongside/after them on phones. */
export function PreviewLayout({
  compact,
  state,
  controls,
  caption,
  children,
}: {
  compact: boolean;
  state: 'matched' | 'loading' | 'unavailable';
  controls: ReactNode;
  caption: ReactNode;
  children: ReactNode;
}) {
  const phone = useCompactEditor();
  const parts = { controls, caption };
  const order: (keyof typeof parts)[] =
    compact && !phone ? ['caption', 'controls'] : ['controls', 'caption'];
  return (
    <div
      className="song-preview no-print"
      aria-label="Song audio preview"
      data-preview-state={state}
    >
      {order.map((key) => (
        <Fragment key={key}>{parts[key]}</Fragment>
      ))}
      {children}
    </div>
  );
}
