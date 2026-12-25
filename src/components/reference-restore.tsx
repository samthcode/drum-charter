'use client';

import { useLayoutEffect, useRef } from 'react';
import { AudioWaveform, Plus, SquarePlay } from 'lucide-react';
import type { ReferenceMedia } from './use-reference-media';
import styles from './reference-media.module.css';

/** The header's way into Reference audio & video, or back to a recording that isn't on stage. */
export function ReferenceRestore({ media }: { media: ReferenceMedia }) {
  const button = useRef<HTMLButtonElement>(null);
  const { saved, takeFocus } = media;
  // The stage was hidden from the keyboard, which carries on from here.
  useLayoutEffect(() => {
    if (takeFocus('restore')) button.current?.focus({ preventScroll: true });
  }, [takeFocus]);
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
      data-empty={empty || undefined}
      aria-label={label}
      title={label}
      onClick={(event) => {
        if (empty) {
          media.openSheet();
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
