'use client';

import { useEffect, useRef, useState, type CSSProperties, type Ref } from 'react';
import {
  AudioLines,
  ChevronUp,
  ExternalLink,
  LoaderCircle,
  Pause,
  Play,
  Timer,
  X,
} from 'lucide-react';
import type { Song } from '@/lib/model';
import { safeExternalUrl } from '@/lib/storage';
import { PreviewOptions, useSongPreview, type SongPreviewController } from './audio';
import { usePreferences } from './preferences';
import { TempoTapButton, useTapTempo } from './tap-tempo';
import { Button, Drawer, ErrorMessage, Field, durationLabel, numeric } from './ui';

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

export function SheetAudio({
  song,
  bpm,
  expanded,
  hidden,
  detailsOpen,
  countPlaying,
  onExpand,
  onCollapse,
  onDetails,
  onCloseDetails,
  onBpm,
  onPreviewStart,
  onCount,
  onStopCount,
}: {
  song: Song;
  bpm: number | null;
  expanded: boolean;
  hidden: boolean;
  detailsOpen: boolean;
  countPlaying: boolean;
  onExpand: () => void;
  onCollapse: () => void;
  onDetails: () => void;
  onCloseDetails: () => void;
  onBpm: (value: number | null, remember?: boolean) => void;
  onPreviewStart: () => void;
  onCount: () => void;
  onStopCount: () => void;
}) {
  const { prefs } = usePreferences();
  const preview = useSongPreview(song);
  const { stop } = preview;
  const tap = useTapTempo(onBpm);
  const toggle = useRef<HTMLButtonElement>(null);
  const play = useRef<HTMLButtonElement>(null);
  const details = useRef<HTMLButtonElement>(null);
  const [options, setOptions] = useState(false);
  const saved = bpm == null ? '' : String(bpm);
  const [draft, setDraft] = useState(saved);
  const [seen, setSeen] = useState(saved);
  if (seen !== saved) {
    setSeen(saved);
    setDraft(saved);
  }
  // Leaving the controls for focus/search must not leave hidden audio running.
  useEffect(() => {
    if (hidden) stop();
  }, [hidden, stop]);
  useEffect(() => () => stop(), [stop]);
  function collapse() {
    if (prefs.stopAudioOnCollapse) {
      stop();
      onStopCount();
    }
    tap.reset();
    onCollapse();
    requestAnimationFrame(() => toggle.current?.focus({ preventScroll: true }));
  }
  function open() {
    onExpand();
    requestAnimationFrame(() =>
      (play.current?.disabled ? details.current : play.current)?.focus({ preventScroll: true }),
    );
  }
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
  return (
    <>
      <div
        className="dock-audio dock-expander"
        data-expanded={expanded}
        data-hidden={hidden}
        inert={hidden}
        aria-hidden={hidden}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && expanded && !document.querySelector('dialog[open]')) {
            event.stopPropagation();
            collapse();
          }
        }}
      >
        <button
          ref={toggle}
          type="button"
          className="dock-audio-toggle"
          aria-label="Show preview and tap tempo"
          aria-expanded={expanded}
          inert={expanded}
          aria-hidden={expanded}
          onClick={open}
        >
          <AudioLines size={18} aria-hidden="true" />
        </button>
        <div className="audio-ribbon" inert={!expanded} aria-hidden={!expanded}>
          <PreviewPlay ref={play} preview={preview} onStart={onPreviewStart} />
          <button
            ref={details}
            type="button"
            className="audio-details"
            aria-label={`Preview and tempo details: ${preview.finding ? 'Finding…' : unavailable ? 'No audio' : 'Preview'} ${!preview.selected ? 'Details' : preview.playing ? durationLabel(preview.time) : '30s'}`}
            aria-haspopup="dialog"
            onClick={onDetails}
          >
            <span>
              <span>{preview.finding ? 'Finding…' : unavailable ? 'No audio' : 'Preview'}</span>
              <small>
                {!preview.selected
                  ? 'Details'
                  : preview.playing
                    ? durationLabel(preview.time)
                    : '30s'}
              </small>
            </span>
            <ChevronUp size={12} aria-hidden="true" />
          </button>
          <TempoTapButton bpm={bpm} measurement={tap.measurement} onTap={tap.tap} />
          {!detailsOpen && (
            <output className="sr-only" aria-live="polite">
              {tap.measurement.bpm ? `${tap.measurement.bpm} BPM · tempo updated` : ''}
            </output>
          )}
          <button
            type="button"
            className="dock-close audio-close"
            aria-label="Close preview and tap tempo"
            onClick={collapse}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
      {detailsOpen && (
        <Drawer
          title="Preview & tempo"
          className="audio-drawer"
          onClose={onCloseDetails}
          initialFocus="[aria-label='Close dialog']"
        >
          <div className="audio-recording">
            <div>
              <strong>{preview.selected?.title ?? song.title}</strong>
              <p>
                {preview.selected
                  ? `${preview.selected.artist} · 30-second preview`
                  : preview.finding
                    ? 'Finding a matching recording…'
                    : song.provider === 'demo'
                      ? 'Original demo · no commercial preview'
                      : 'No matching preview available'}
              </p>
            </div>
            <Button kind="ghost" className="audio-change" onClick={() => setOptions(true)}>
              Change
            </Button>
          </div>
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
          {unavailable && song.provider !== 'demo' && (
            <Button kind="ghost" onClick={() => void preview.retry()}>
              Retry preview search
            </Button>
          )}
          <div className="audio-tempo">
            <div className="audio-tap-group">
              <TempoTapButton bpm={bpm} measurement={tap.measurement} onTap={tap.tap} large />
            </div>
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
              <Button
                className="audio-count"
                disabled={!bpm}
                aria-pressed={countPlaying}
                aria-label={
                  !bpm
                    ? 'Set a tempo to use count-in'
                    : countPlaying
                      ? `Stop count-in, ${bpm} BPM`
                      : `Play count-in, ${bpm} BPM`
                }
                onClick={onCount}
              >
                {countPlaying ? (
                  <Pause size={15} aria-hidden="true" />
                ) : (
                  <Timer size={15} aria-hidden="true" />
                )}{' '}
                {countPlaying ? 'Stop count-in' : 'Count in'}
              </Button>
            </div>
          </div>
          <div className="audio-drawer-foot">
            <output aria-live="polite">
              {tap.measurement.bpm
                ? `${tap.measurement.bpm} BPM · tempo updated`
                : `Tap ${prefs.tapCount === 3 ? 'three' : prefs.tapCount === 8 ? 'eight' : 'four'} steady beats to set the tempo.`}
            </output>
            {preview.selected && (
              <a href={safeExternalUrl(preview.selected.link)} target="_blank" rel="noreferrer">
                Deezer preview <ExternalLink size={11} aria-hidden="true" />
              </a>
            )}
          </div>
          {options && (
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
          )}
        </Drawer>
      )}
    </>
  );
}
