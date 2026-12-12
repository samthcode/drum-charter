'use client';

import { Suspense, useEffect, useState, type CSSProperties, type Ref } from 'react';
import {
  ChevronUp,
  ExternalLink,
  LoaderCircle,
  Pause,
  Play,
  SlidersHorizontal,
} from 'lucide-react';
import type { Song } from '@/lib/model';
import type { TempoSuggestion } from '@/lib/bar-detection';
import { safeExternalUrl } from '@/lib/library-store';
import { lazyView } from '@/lib/lazy-view';
import { useSongPreview, type SongPreviewController } from './audio';

const PreviewOptions = lazyView(() => import('./preview-options').then((m) => m.PreviewOptions));
import { usePreferences } from './preferences';
import { TempoTapButton, useTapTempo } from './tap-tempo';
import {
  Button,
  ErrorMessage,
  Field,
  MetronomeIcon,
  PillSheet,
  durationLabel,
  numeric,
} from './ui';
import { PillCell, PillIconCell } from './pill-dock';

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
  bpm,
  clicking,
  beat,
  onToggle,
}: {
  bpm: number | null;
  clicking: boolean;
  beat: number | null;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className="audio-click"
      disabled={!bpm}
      aria-pressed={clicking}
      aria-label={
        !bpm
          ? 'Click (needs a tempo)'
          : clicking
            ? `Stop click, ${bpm} BPM`
            : `Start click, ${bpm} BPM`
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
  onPreviewStart,
  onToggleClick,
  onStopClick,
}: {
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
  onPreviewStart: () => void;
  onToggleClick: () => void;
  onStopClick: () => void;
}) {
  const { prefs } = usePreferences();
  const preview = useSongPreview(song);
  const { stop } = preview;
  const tap = useTapTempo(onBpm);
  const [options, setOptions] = useState(false);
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

  function commit() {
    const next = numeric(draft);
    if (draft.trim() && next === null) {
      setDraft(saved);
      return;
    }
    if (next !== bpm) {
      tap.reset();
      onBpm(next);
    }
  }

  const unavailable = !preview.selected && !preview.finding;
  const scrubberFill =
    preview.duration > 0 ? `${Math.min(100, (preview.time / preview.duration) * 100)}%` : '0%';

  const ribbon = (
    <div className="pill-audio-ribbon audio-ribbon">
      <PreviewPlay preview={preview} onStart={onPreviewStart} />
      <button
        type="button"
        className="audio-details"
        aria-label={`Preview and tempo details: ${preview.finding ? 'Finding…' : unavailable ? 'No audio' : 'Preview'} ${!preview.selected ? 'Details' : preview.playing ? durationLabel(preview.time) : '30s'}`}
        aria-haspopup="dialog"
        onClick={onDetails}
      >
        <span>
          <span>{preview.finding ? 'Finding…' : unavailable ? 'No audio' : 'Preview'}</span>
          <small>
            {!preview.selected ? 'Details' : preview.playing ? durationLabel(preview.time) : '30s'}
          </small>
        </span>
        <ChevronUp size={12} aria-hidden="true" />
      </button>
      <ClickButton bpm={bpm} clicking={clicking} beat={clickBeat} onToggle={onToggleClick} />
      <TempoTapButton bpm={bpm} measurement={tap.measurement} onTap={tap.tap} />
      {!detailsOpen && (
        <output className="sr-only" aria-live="polite">
          {tap.measurement.bpm ? `${tap.measurement.bpm} BPM · tempo updated` : ''}
        </output>
      )}
    </div>
  );

  const detailsSheet = detailsOpen ? (
    <PillSheet
      title="Preview & tempo"
      subtitle={
        preview.selected
          ? `${preview.selected.artist} · 30-second preview`
          : preview.finding
            ? 'Finding a matching recording…'
            : song.provider === 'demo'
              ? 'Original demo · no commercial preview'
              : 'No matching preview available'
      }
      className="audio-drawer"
      onClose={onCloseDetails}
      initialFocus=".pill-sheet-dismiss"
      actions={
        <>
          <PillIconCell label="Change" divided onClick={() => setOptions(true)}>
            <SlidersHorizontal size={16} aria-hidden="true" />
          </PillIconCell>
          <PillCell
            kicker="Click"
            // The beat it counts shows here, so a Silent click is seen working under the sheet.
            value={clicking ? String(clickBeat ?? '·') : bpm ? `${bpm} BPM` : 'Unset'}
            icon={clicking ? <Pause size={13} aria-hidden="true" /> : <MetronomeIcon size={13} />}
            flex
            divided
            disabled={!bpm}
            aria-pressed={clicking}
            // While it runs, a steady name rather than the beat it counts.
            aria-label={clicking ? `Click — Stop click, ${bpm} BPM` : undefined}
            srHint={!bpm ? '— Set a tempo to use the click' : '— Start click'}
            onClick={onToggleClick}
          />
          <div className="pill-audio-sheet-tap">
            <TempoTapButton bpm={bpm} measurement={tap.measurement} onTap={tap.tap} />
          </div>
        </>
      }
    >
      <div className="audio-playback">
        <PreviewPlay preview={preview} onStart={onPreviewStart} />
        <label className="audio-scrubber" style={{ '--range-fill': scrubberFill } as CSSProperties}>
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
      {unavailable && song.provider !== 'demo' && (
        <Button kind="ghost" className="audio-retry" onClick={() => void preview.retry()}>
          Retry preview search
        </Button>
      )}
      <div className="audio-tempo-settings">
        <Field label="Tempo" hint="Leave empty to clear.">
          <input
            value={draft}
            inputMode="decimal"
            maxLength={6}
            placeholder="BPM"
            aria-invalid={!!draft.trim() && numeric(draft) === null}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
            }}
          />
        </Field>
      </div>
      {tempoSuggestion && tempoSuggestion.adjustment !== 'none' && (
        <div className="audio-tempo-suggestion" role="status">
          <span>
            Sections align cleaner at <strong>{tempoSuggestion.suggestedBpm} BPM</strong> (
            {tempoSuggestion.adjustment === 'double' ? 'double time' : 'half time'})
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
      <div className="audio-drawer-foot">
        <output aria-live="polite">
          {tap.measurement.bpm
            ? `${tap.measurement.bpm} BPM · tempo updated`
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
    </PillSheet>
  ) : null;

  return { ribbon, detailsSheet, playing: preview.playing, stop };
}
