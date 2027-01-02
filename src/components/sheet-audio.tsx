'use client';

import { Suspense, useEffect, useRef, useState, type CSSProperties, type Ref } from 'react';
import {
  Check,
  ChevronUp,
  ChevronRight,
  ExternalLink,
  LoaderCircle,
  Pause,
  Play,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { Chart, Song } from '@/lib/model';
import type { TempoSuggestion } from '@/lib/bar-detection';
import { safeExternalUrl } from '@/lib/library-store';
import { lookedUpBpm, setSongBpm, songTempo, type TempoReading } from '@/lib/song-tempo';
import { tempoText, tempoUnitText } from '@/lib/tempo-unit';
import { lazyView } from '@/lib/lazy-view';
import { useSongPreview, type SongPreviewController } from './audio';

const PreviewOptions = lazyView(() => import('./preview-options').then((m) => m.PreviewOptions));
import { TimingSummary } from './timing-prompt';
import type { TimingReview } from '@/lib/timing-review';
import type { TimingController } from './timing-prompt';
import { TempoControls } from './tempo-controls';
import { barsAfter, TempoReadings } from './tempo-readings';
import timingStyles from './tempo-controls.module.css';
import { usePreferences } from './preferences';
import { TempoTapButton, useTapTempo } from './tap-tempo';
import {
  Button,
  ErrorMessage,
  MetronomeIcon,
  PillSheet,
  type PillSheetHandle,
  durationLabel,
  numeric,
} from './ui';
import {
  PillActionGroup,
  PillCell,
  PillIconCell,
  PillHeroButton,
  SUCCESS_CLOSE_MS,
} from './pill-dock';

function PreviewPlay({
  preview,
  onStart,
  ref,
}: {
  preview: SongPreviewController;
  onStart: () => void;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={ref}
      type="button"
      className="audio-play"
      disabled={!preview.selected || preview.loading}
      aria-pressed={preview.playing}
      aria-label={
        preview.loading
          ? 'Loading song preview'
          : preview.playing
            ? 'Pause song preview'
            : `Play 30-second preview${preview.selected ? ` of ${preview.selected.title}` : ''}`
      }
      onClick={() => {
        if (!preview.playing) onStart();
        preview.toggle();
      }}
    >
      {preview.loading ? (
        <LoaderCircle size={17} className="spin" aria-hidden="true" />
      ) : preview.playing ? (
        <Pause size={17} aria-hidden="true" />
      ) : (
        <Play size={17} aria-hidden="true" />
      )}
    </button>
  );
}

/** The click on its own, in the Audio ribbon: it runs until pressed again. */
function ClickButton({
  tempo,
  clicking,
  beat,
  onToggle,
}: {
  /** The tempo as read, or empty without one. */
  tempo: string;
  clicking: boolean;
  beat: number | null;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className="audio-click"
      disabled={!tempo}
      aria-pressed={clicking}
      aria-label={
        !tempo
          ? 'Click (needs a tempo)'
          : clicking
            ? `Stop click, ${tempo}`
            : `Start click, ${tempo}`
      }
      onClick={onToggle}
    >
      <small>Click</small>
      {/* The beat it counts, so a Silent click is seen working. */}
      <strong aria-hidden="true">{clicking ? (beat ?? '·') : <MetronomeIcon size={15} />}</strong>
    </button>
  );
}

/**
 * Shared audio preview + tap-BPM controller for PillDock's inline Audio panel
 * and the upward-morphing Preview & tempo PillSheet.
 */
export function useSheetAudio({
  chart,
  timing,
  onApplyReview,
  song,
  bpm,
  tempoSuggestion,
  active,
  detailsOpen,
  clicking,
  clickBeat = null,
  onDetails,
  onCloseDetails,
  onBpm,
  onReading,
  onPreviewStart,
  onOpenReference,
  onToggleClick,
  onStopClick,
}: {
  chart: Chart;
  timing: TimingController;
  onApplyReview: (review: TimingReview) => boolean | void;
  song: Song;
  bpm: number | null;
  tempoSuggestion?: TempoSuggestion | null;
  active: boolean;
  detailsOpen: boolean;
  clicking: boolean;
  /** The number the running click last counted, shown on its cell. */
  clickBeat?: number | null;
  onDetails: () => void;
  onCloseDetails: () => void;
  onBpm: (value: number | null, remember?: boolean) => void;
  /** Count the tempo in another beat, or read its number as another speed. */
  onReading: (reading: TempoReading) => void;
  onPreviewStart: () => void;
  /** Swap this sheet for the song's own audio file or video. */
  onOpenReference: () => void;
  onToggleClick: () => void;
  onStopClick: () => void;
}) {
  const { prefs } = usePreferences();
  const { review, dismiss, checking, lookup } = timing;
  const [reviewKey, setReviewKey] = useState<string>();
  const [appliedSnapshot, setAppliedSnapshot] = useState<{
    review: TimingReview;
    chart: Chart;
  } | null>(null);
  const [wasOpen, setWasOpen] = useState(detailsOpen);
  if (wasOpen !== detailsOpen) {
    setWasOpen(detailsOpen);
    if (!detailsOpen) {
      setAppliedSnapshot(null);
      setReviewKey(undefined);
    }
  }
  const activeReview =
    appliedSnapshot?.review ?? (review && review.key === reviewKey ? review : null);
  const activeChart = appliedSnapshot?.chart ?? chart;
  const reviewing = Boolean(activeReview);
  const detailsRef = useRef<PillSheetHandle>(null);
  const reviewLink = useRef<HTMLButtonElement>(null);
  const reviewBody = useRef<HTMLDivElement>(null);
  function backToPreview() {
    setReviewKey(undefined);
    requestAnimationFrame(() => reviewLink.current?.focus({ preventScroll: true }));
  }
  const preview = useSongPreview(song);
  const { stop } = preview;
  const tap = useTapTempo(onBpm);
  const [options, setOptions] = useState(false);
  const say = (value: number) => tempoText({ ...songTempo(chart.content), bpm: value });
  const saved = bpm == null ? '' : String(bpm);
  const [draft, setDraft] = useState(saved);
  const [seen, setSeen] = useState(saved);
  if (seen !== saved) {
    setSeen(saved);
    setDraft(saved);
  }

  // Leaving the audio panel/drawer stops hidden preview audio and the click when configured.
  const keepRunning = active || detailsOpen;
  useEffect(() => {
    if (!keepRunning) {
      if (prefs.stopAudioOnCollapse) {
        stop();
        onStopClick();
      }
      tap.reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keepRunning, stop, prefs.stopAudioOnCollapse]);
  useEffect(() => () => stop(), [stop]);

  function commit(value: string) {
    timing.setEditingTempo(false);
    const next = numeric(value);
    if (value.trim() && next === null) {
      setDraft(saved);
      return;
    }
    if (next !== bpm || (timing.editingTempo && chart.initialTimingPending)) {
      tap.reset();
      onBpm(next);
    }
  }

  const barsAt = (value: number) =>
    barsAfter(chart, song.duration, ({ content }) => setSongBpm(content, value));
  const tapped = tempoUnitText(chart.content.meter, chart.content.tempoUnit, true);
  // The lookup's other pulse, in the beat this chart counts.
  const alternative = lookup.bpmAlt ? Math.round(lookedUpBpm(chart.content, lookup.bpmAlt)) : null;
  const unavailable = !preview.selected && !preview.finding;
  const showRetry = unavailable || (preview.finding && preview.lookup.retrying);
  const clickTempo = timing.editingTempo ? numeric(draft) : bpm;
  const scrubberFill =
    preview.duration > 0 ? `${Math.min(100, (preview.time / preview.duration) * 100)}%` : '0%';

  const previewLabel = preview.finding ? 'Finding…' : unavailable ? 'No audio' : 'Preview';
  const previewDetail = review
    ? 'Timing'
    : !preview.selected
      ? 'Details'
      : preview.playing
        ? durationLabel(preview.time)
        : '30s';
  const ribbon = (
    <div className="pill-audio-ribbon audio-ribbon">
      <PreviewPlay preview={preview} onStart={onPreviewStart} />
      <button
        type="button"
        className="audio-details"
        aria-label={`Preview and tempo details: ${previewLabel} ${previewDetail}`}
        aria-haspopup="dialog"
        onClick={onDetails}
      >
        <span>
          <span>{previewLabel}</span> <small>{previewDetail}</small>
        </span>
        <ChevronUp size={12} aria-hidden="true" />
      </button>
      <ClickButton
        tempo={bpm ? say(bpm) : ''}
        clicking={clicking}
        beat={clickBeat}
        onToggle={onToggleClick}
      />
      <TempoTapButton bpm={bpm} measurement={tap.measurement} onTap={tap.tap} />
      {!detailsOpen && (
        <output className="sr-only" aria-live="polite">
          {tap.measurement.bpm ? `${say(tap.measurement.bpm)} · tempo updated` : ''}
        </output>
      )}
    </div>
  );

  const detailsSheet = detailsOpen ? (
    <PillSheet
      title={reviewing ? 'Review timing' : 'Preview & tempo'}
      sheetRef={detailsRef}
      pageKey={reviewing ? 'review' : 'preview'}
      morphKey={reviewing ? 'review' : checking ? 'checking' : review ? 'available' : 'preview'}
      onBeforeDismiss={() => {
        if (!reviewing) return true;
        backToPreview();
        return false;
      }}
      subtitle={
        reviewing
          ? song.title
          : preview.selected
            ? `${preview.selected.artist} · 30-second preview`
            : preview.finding
              ? 'Finding a matching recording…'
              : song.provider === 'demo'
                ? 'Original demo · no commercial preview'
                : 'No matching preview available'
      }
      className="audio-drawer"
      onClose={() => {
        setAppliedSnapshot(null);
        setReviewKey(undefined);
        timing.setEditingTempo(false);
        onCloseDetails();
      }}
      initialFocus=".pill-sheet-dismiss"
      actions={
        reviewing && activeReview ? (
          <PillActionGroup>
            <PillHeroButton
              kind="secondary"
              icon={<X size={14} />}
              onClick={() => {
                dismiss();
                backToPreview();
              }}
            >
              Keep current
            </PillHeroButton>
            <PillHeroButton
              icon={<Check size={15} />}
              succeeded={Boolean(appliedSnapshot)}
              successLabel="Applied"
              onClick={() => {
                if (appliedSnapshot) return;
                const applied = onApplyReview(activeReview);
                if (applied === false) {
                  setReviewKey(undefined);
                  detailsRef.current?.close();
                  return;
                }
                setAppliedSnapshot({ review: activeReview, chart });
                detailsRef.current?.close({
                  flashDelayMs: SUCCESS_CLOSE_MS,
                  onAfterClose: () => {
                    setReviewKey(undefined);
                    setAppliedSnapshot(null);
                  },
                });
              }}
            >
              Apply
            </PillHeroButton>
          </PillActionGroup>
        ) : (
          <>
            <PillIconCell label="Change" divided onClick={() => setOptions(true)}>
              <SlidersHorizontal size={16} aria-hidden="true" />
            </PillIconCell>
            <PillCell
              kicker="Click"
              // The beat it counts shows here, so a Silent click is seen working under the sheet.
              value={clicking ? String(clickBeat ?? '·') : clickTempo ? say(clickTempo) : 'Unset'}
              icon={clicking ? <Pause size={13} aria-hidden="true" /> : <MetronomeIcon size={13} />}
              flex
              divided
              disabled={!clicking && !clickTempo}
              aria-pressed={clicking}
              // While it runs, a steady name rather than the beat it counts.
              aria-label={clicking ? `Click — Stop click, ${say(bpm ?? 0)}` : undefined}
              srHint={!clickTempo ? '— Set a tempo to use the click' : '— Start click'}
              onClick={() => {
                // A touch keeps the field focused, so blur may not have committed it yet.
                if (timing.editingTempo) commit(draft);
                onToggleClick();
              }}
            />
          </>
        )
      }
    >
      {reviewing && activeReview ? (
        <div ref={reviewBody} tabIndex={-1} className={timingStyles.timing}>
          <TimingSummary chart={activeChart} review={activeReview} />
        </div>
      ) : (
        <>
          <div className="audio-playback">
            <PreviewPlay preview={preview} onStart={onPreviewStart} />
            <label
              className="audio-scrubber"
              style={{ '--range-fill': scrubberFill } as CSSProperties}
            >
              <span className="sr-only">Preview playback position</span>
              <input
                type="range"
                min={0}
                max={preview.duration}
                step={0.1}
                value={preview.time}
                disabled={!preview.active || preview.loading}
                aria-valuetext={`${durationLabel(preview.time)} of ${durationLabel(preview.duration)}`}
                onChange={(event) => preview.seek(Number(event.target.value))}
              />
            </label>
            <span className="audio-clock">
              {durationLabel(preview.time)} / {durationLabel(preview.duration)}
            </span>
          </div>
          <ErrorMessage>{preview.error}</ErrorMessage>
          {showRetry && song.provider !== 'demo' && (
            <Button
              kind="ghost"
              className="audio-retry"
              disabled={preview.finding}
              onClick={() => void preview.retry()}
            >
              Retry preview search
            </Button>
          )}
          <div className={timingStyles.line}>
            <span>
              Song tempo · {tempoUnitText(chart.content.meter, chart.content.tempoUnit, true)}
            </span>
            <button
              type="button"
              disabled={!draft}
              onClick={() => {
                tap.reset();
                setDraft('');
                commit('');
              }}
            >
              Clear
            </button>
          </div>
          <TempoControls
            value={draft}
            onChange={(value) => {
              timing.setEditingTempo(true);
              setDraft(value);
            }}
            tap={tap}
            onCommit={commit}
            barsAt={barsAt}
            counting={tapped === 'BPM' ? undefined : tapped}
          />
          <TempoReadings
            chart={chart}
            duration={song.duration}
            onReading={(reading) => {
              tap.reset();
              onReading(reading);
            }}
          />
          {review ? (
            <button
              type="button"
              ref={reviewLink}
              className={timingStyles.link}
              onClick={() => {
                setReviewKey(review.key);
                requestAnimationFrame(() => reviewBody.current?.focus({ preventScroll: true }));
              }}
            >
              Review timing
              <span>
                {review.bpm !== bpm ? say(review.bpm) : 'Tempo changes'}{' '}
                <ChevronRight size={15} aria-hidden="true" />
              </span>
            </button>
          ) : checking ? (
            <span role="status" className="audio-drawer-foot">
              Estimating tempo…
            </span>
          ) : null}
          {!review &&
            chart.content.bpmAuto &&
            lookup.bpmConfidence != null &&
            lookup.bpmConfidence < 1.5 && (
              <p className="audio-drawer-foot">
                Weak beat detected. Check the tempo by tapping along.
              </p>
            )}
          {!review &&
            chart.content.bpmAuto &&
            alternative &&
            Math.abs(alternative - (bpm ?? 0)) > 3 && (
              <div className="audio-tempo-suggestion">
                <span>Alternative pulse · FreqBlog</span>
                <Button
                  kind="ghost"
                  onClick={() => {
                    tap.reset();
                    onBpm(alternative);
                  }}
                >
                  Use {say(alternative)}
                </Button>
              </div>
            )}
          {!review &&
            tempoSuggestion &&
            tempoSuggestion.adjustment !== 'none' &&
            (!chart.content.bpmAuto || alternative !== tempoSuggestion.suggestedBpm) && (
              <div className="audio-tempo-suggestion" role="status">
                <span>
                  Sections align cleaner at <strong>{say(tempoSuggestion.suggestedBpm)}</strong> (
                  {
                    { double: 'double time', half: 'half time', third: 'the quavers were counted' }[
                      tempoSuggestion.adjustment
                    ]
                  }
                  )
                </span>
                <Button
                  kind="ghost"
                  onClick={() => {
                    tap.reset();
                    onBpm(tempoSuggestion.suggestedBpm);
                  }}
                >
                  Use {tempoSuggestion.suggestedBpm}
                </Button>
              </div>
            )}
          <button
            type="button"
            className={timingStyles.link}
            onClick={() => {
              onCloseDetails();
              onOpenReference();
            }}
          >
            Reference audio & video
            <span>
              {song.youtubeId ? 'YouTube linked' : 'Play along above the chart'}{' '}
              <ChevronRight size={15} aria-hidden="true" />
            </span>
          </button>
          <div className="audio-drawer-foot">
            <output aria-live="polite">
              {tap.measurement.bpm
                ? `${say(tap.measurement.bpm)} · tempo updated`
                : `Tap ${prefs.tapCount === 4 ? 'four' : prefs.tapCount} steady beats to set the tempo.`}
            </output>
            {song.bpmSource === 'freqblog' && (
              <span className="audio-credit">Audio analysis by FreqBlog</span>
            )}
            {preview.selected && (
              <a href={safeExternalUrl(preview.selected.link)} target="_blank" rel="noreferrer">
                Deezer preview <ExternalLink size={11} aria-hidden="true" />
              </a>
            )}
          </div>
          {options && (
            <Suspense fallback={null}>
              <PreviewOptions
                song={song}
                selected={preview.selected}
                seed={preview.lookup.status === 'ready' ? preview.lookup.matches : null}
                onChoose={(match) => {
                  preview.choose(match);
                  setOptions(false);
                }}
                onClose={() => setOptions(false)}
              />
            </Suspense>
          )}
        </>
      )}
    </PillSheet>
  ) : null;

  return { ribbon, detailsSheet, hasReview: Boolean(review), playing: preview.playing, stop };
}
