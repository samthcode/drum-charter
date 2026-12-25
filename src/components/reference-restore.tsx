'use client';

import { useLayoutEffect, useRef } from 'react';
import { AudioWaveform, Plus, SquarePlay } from 'lucide-react';
import type { ReferenceMedia } from './use-reference-media';
import styles from './reference-media.module.css';

/** The header's way into Reference audio & video, or back to a recording that isn't on stage. */
export function ReferenceRestore({ media }: { media: ReferenceMedia }) {
  const button = useRef<HTMLButtonElement>(null);
  const { saved, ready, sheetOpen, takeFocus } = media;
  const pending = saved === null && !ready;
  // Returned from the stage or header-opened sheet by keyboard: carry focus on here.
  useLayoutEffect(() => {
    if (!pending && !sheetOpen && takeFocus('restore'))
      button.current?.focus({ preventScroll: true });
  }, [pending, sheetOpen, takeFocus]);
  if (pending) return <span className={styles.restoreSlot} aria-hidden="true" />;
  const empty = saved === null;
  const isAudio = saved === 'audio';
  const label = empty
    ? 'Add reference audio or video'
    : isAudio
      ? 'Show reference audio'
      : 'Show YouTube video';
  const Icon = isAudio ? AudioWaveform : SquarePlay;
  return (
    <button
      ref={button}
      type="button"
      className={styles.restore}
      data-reference-restore
      data-empty={empty || undefined}
      aria-label={label}
      aria-haspopup={empty ? 'dialog' : undefined}
      title={label}
      onClick={(event) => {
        if (empty) {
          media.openSheetFromHeader();
          return;
        }
        if (document.activeElement === event.currentTarget) media.sendFocus('stage');
        media.show(saved);
      }}
    >
      <Icon size={empty ? 16 : 18} aria-hidden="true" />
      {empty && (
        <span className={styles.badge} aria-hidden="true">
          <Plus size={8} strokeWidth={3} />
        </span>
      )}
    </button>
  );
}
