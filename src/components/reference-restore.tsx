'use client';

import { useLayoutEffect, useRef } from 'react';
import { AudioWaveform, SquarePlay } from 'lucide-react';
import type { ReferenceMedia } from './use-reference-media';
import styles from './reference-media.module.css';

/** The header's way back to a recording that isn't on the stage. */
export function ReferenceRestore({ media }: { media: ReferenceMedia }) {
  const button = useRef<HTMLButtonElement>(null);
  const { saved, takeFocus } = media;
  // The stage was hidden from the keyboard, which carries on from here.
  useLayoutEffect(() => {
    if (takeFocus('restore')) button.current?.focus({ preventScroll: true });
  }, [takeFocus]);
  const isAudio = saved === 'audio';
  const label = isAudio ? 'Show reference audio' : 'Show YouTube video';
  const Icon = isAudio ? AudioWaveform : SquarePlay;
  return (
    <button
      ref={button}
      type="button"
      className={styles.restore}
      aria-label={label}
      title={label}
      onClick={(event) => {
        if (document.activeElement === event.currentTarget) media.sendFocus('stage');
        media.show(saved!);
      }}
    >
      <Icon size={18} aria-hidden="true" />
    </button>
  );
}
