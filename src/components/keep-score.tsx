'use client';

import { useEffect, useRef } from 'react';
import type { DrumSheet } from '@/lib/drums';
import { onPageLeave } from '@/lib/page-leave';
import { dropScoreDraft, holdScoreDraft, keepScoreDraft } from '@/lib/score-drafts';

/**
 * While this is shown, a score not yet saved is left on the device whenever the app goes to the
 * background or its page goes, in case it never comes back. Taking this away, as saving and
 * discarding both do, lets the copy go.
 */
export function KeepScore({
  id,
  sheet,
  bar = 0,
  original,
}: {
  id: string;
  sheet: DrumSheet;
  bar?: number;
  /** The stored score being changed. Left out for a new one. */
  original?: DrumSheet;
}) {
  const latest = useRef({ sheet, bar, original });
  useEffect(() => {
    latest.current = { sheet, bar, original };
  });
  useEffect(() => {
    const release = holdScoreDraft(id);
    const stop = onPageLeave(() => keepScoreDraft({ id, ...latest.current }));
    return () => {
      stop();
      release();
      dropScoreDraft(id);
    };
  }, [id]);
  return null;
}
