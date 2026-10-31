'use client';

import { Fragment, type ReactNode } from 'react';
import { useCompactEditor } from './editor-header';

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
