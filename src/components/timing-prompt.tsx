'use client';

import { useRef, useState } from 'react';
import { Check, ChevronRight, LoaderCircle, X } from 'lucide-react';
import type { Chart } from '@/lib/model-core';
import { sectionStart } from '@/lib/section-tempo';
import { sheetLabel } from '@/lib/sheet';
import { songTempo } from '@/lib/song-tempo';
import { tempoText } from '@/lib/tempo-unit';
import type { TimingReview } from '@/lib/timing-review';
import { usePreferences } from './preferences';
import { PillSheet, type PillSheetHandle } from './ui';
import { PillActionGroup, PillHeroButton, SUCCESS_CLOSE_MS, useSuccessFlash } from './pill-dock';
import type { useTimingReview } from './use-timing-review';
import timingStyles from './tempo-controls.module.css';

export type TimingController = ReturnType<typeof useTimingReview>;

export function TempoLoading() {
  return (
    <span className={timingStyles.loading}>
      <LoaderCircle className="spin" size={13} aria-hidden="true" />
    </span>
  );
}

export function TimingSummary({ chart, review }: { chart: Chart; review: TimingReview }) {
  const { prefs } = usePreferences();
  const { content } = chart;
  const song = songTempo({ ...content, bpm: review.bpm });
  return (
    <>
      <div className={timingStyles.line}>
        Song tempo{' '}
        <strong>
          {content.bpm !== review.bpm && content.bpm ? `${content.bpm} → ` : ''}
          {tempoText(song)}
        </strong>
      </div>
      {review.sections.map((row) => {
        const section = chart.content.sections.find((s) => s.id === row.id)!;
        return (
          <div key={row.id} className={timingStyles.line}>
            {sheetLabel(section, chart.content.sections, prefs.sectionNumbering) || 'Section'}
            <strong>
              {row.uncertain ? '~' : ''}
              {tempoText({ ...sectionStart(content.sections, row.id, song), bpm: row.bpm })}
            </strong>
          </div>
        );
      })}
      <p className="audio-drawer-foot">
        {review.recording
          ? 'Estimated from AcousticBrainz beats.'
          : 'Estimated from song metadata.'}{' '}
        Existing section tempos and manual counts stay unchanged.
        {review.sections.some((row) => row.uncertain) && ' A ~ marks a less certain tempo.'}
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
  onApply: (review: TimingReview) => boolean | void;
}) {
  const sheet = useRef<PillSheetHandle>(null);
  const [openKey, setOpenKey] = useState<string>();
  const [appliedSnapshot, setAppliedSnapshot] = useState<{
    review: TimingReview;
    chart: Chart;
  } | null>(null);
  const applyFlash = useSuccessFlash(0);
  const { review, dismiss } = timing;
  const { bpm } = chart.content;
  const label =
    review &&
    (bpm !== review.bpm
      ? `${bpm ? bpm + ' → ' : ''}${tempoText(songTempo({ ...chart.content, bpm: review.bpm }))}`
      : `${review.sections.length} tempo change${review.sections.length === 1 ? '' : 's'}`);
  // Keep only the text for the closing transition. Actions always use the live review.
  const [lastLabel, setLastLabel] = useState(label);
  if (label && label !== lastLabel) setLastLabel(label);
  if (openKey && !appliedSnapshot && openKey !== review?.key) setOpenKey(undefined);
  const activeReview =
    appliedSnapshot?.review ?? (review && openKey === review.key ? review : null);
  const activeChart = appliedSnapshot?.chart ?? chart;
  if (!lastLabel && !activeReview) return null;
  return (
    <>
      <div className={timingStyles.prompt} inert={!review} aria-hidden={!review}>
        <div>
          <button
            type="button"
            className={timingStyles.link}
            aria-haspopup="dialog"
            onClick={() => review && setOpenKey(review.key)}
          >
            Review timing
            <span>
              {lastLabel}
              <ChevronRight size={15} aria-hidden="true" />
            </span>
          </button>
        </div>
      </div>
      {activeReview && (
        <PillSheet
          sheetRef={sheet}
          title="Review timing"
          initialFocus=".pill-sheet-dismiss"
          onClose={() => {
            applyFlash.reset();
            setAppliedSnapshot(null);
            setOpenKey(undefined);
          }}
          actions={
            <PillActionGroup>
              <PillHeroButton
                kind="secondary"
                icon={<X size={14} />}
                onClick={() => sheet.current?.close({ onAfterClose: dismiss })}
              >
                Keep current
              </PillHeroButton>
              <PillHeroButton
                icon={<Check size={15} />}
                succeeded={applyFlash.succeeded}
                successLabel="Applied"
                onClick={() => {
                  if (applyFlash.succeeded) return;
                  const applied = onApply(activeReview);
                  if (applied === false) {
                    sheet.current?.close();
                    return;
                  }
                  setAppliedSnapshot({ review: activeReview, chart });
                  applyFlash.trigger();
                  sheet.current?.close({
                    flashDelayMs: SUCCESS_CLOSE_MS,
                  });
                }}
              >
                Apply
              </PillHeroButton>
            </PillActionGroup>
          }
        >
          <div className={timingStyles.timing}>
            <TimingSummary chart={activeChart} review={activeReview} />
          </div>
        </PillSheet>
      )}
    </>
  );
}
