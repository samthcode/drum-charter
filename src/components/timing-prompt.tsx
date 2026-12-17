'use client';

import { useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { Chart } from '@/lib/model-core';
import { sheetLabel } from '@/lib/sheet';
import type { TimingReview } from '@/lib/timing-review';
import { usePreferences } from './preferences';
import { PillSheet } from './ui';
import { PillHeroButton } from './pill-dock';
import type { useTimingReview } from './use-timing-review';
import timingStyles from './tempo-controls.module.css';

export type TimingController = ReturnType<typeof useTimingReview>;

export function TimingSummary({ chart, review }: { chart: Chart; review: TimingReview }) {
  const { prefs } = usePreferences();
  const { bpm } = chart.content;
  return (
    <>
      <div className={timingStyles.line}>
        Song tempo{' '}
        <strong>
          {bpm !== review.bpm && bpm ? `${bpm} → ` : ''}
          {review.bpm} BPM
        </strong>
      </div>
      {review.sections.map((row) => {
        const section = chart.content.sections.find((s) => s.id === row.id)!;
        return (
          <div key={row.id} className={timingStyles.line}>
            {sheetLabel(section, chart.content.sections, prefs.sectionNumbering) || 'Section'}
            <strong>
              {row.uncertain ? '~' : ''}
              {row.bpm} BPM
            </strong>
          </div>
        );
      })}
      <p className="audio-drawer-foot">
        Estimated from AcousticBrainz beats. Existing section tempos and manual counts stay
        unchanged. A ~ marks a less certain tempo.
      </p>
    </>
  );
}

/** Chart and Cut expose the pending proposal without opening audio or starting playback. */
export function TimingPrompt({
  chart,
  timing,
  onApply,
}: {
  chart: Chart;
  timing: TimingController;
  onApply: (review: TimingReview) => void;
}) {
  const [openKey, setOpenKey] = useState<string>();
  const { review, dismiss } = timing;
  if (!review) return null;
  const { bpm } = chart.content;
  return (
    <>
      <button
        type="button"
        className={timingStyles.link}
        aria-haspopup="dialog"
        onClick={() => setOpenKey(review.key)}
      >
        Review timing
        <span>
          {bpm !== review.bpm
            ? `${bpm ? bpm + ' → ' : ''}${review.bpm} BPM`
            : `${review.sections.length} tempo change${review.sections.length === 1 ? '' : 's'}`}
          <ChevronRight size={15} aria-hidden="true" />
        </span>
      </button>
      {openKey === review.key && (
        <PillSheet
          title="Review timing"
          initialFocus=".pill-sheet-dismiss"
          onClose={() => setOpenKey(undefined)}
          actions={
            <>
              <button
                type="button"
                className="pill-sheet-back-btn"
                onClick={() => {
                  setOpenKey(undefined);
                  dismiss();
                }}
              >
                Keep current
              </button>
              <PillHeroButton
                onClick={() => {
                  setOpenKey(undefined);
                  onApply(review);
                }}
              >
                Apply
              </PillHeroButton>
            </>
          }
        >
          <div className={timingStyles.timing}>
            <TimingSummary chart={chart} review={review} />
          </div>
        </PillSheet>
      )}
    </>
  );
}
