'use client';

import { useState, type CSSProperties, type ReactNode } from 'react';
import { Minus, Plus } from 'lucide-react';
import type { TimingSpan, TimingWindow } from '@/lib/bar-detection';
import { beatsPerBar } from '@/lib/count-in';
import { vocalEntryText, vocalOffset, withVocalOffset, type SectionTimingDraft } from '@/lib/sheet';
import { useTapTempo } from './tap-tempo';
import { TempoControls } from './tempo-controls';
import { numeric } from './ui';
import styles from './tempo-controls.module.css';

/** How far the vocal can sit from the downbeat, either way. */
const MAX_OFFSET_BEATS = 16;
const MIN_OFFSET_BEATS = -MAX_OFFSET_BEATS;

export type TimingLabel = { label: string; tone: string; bars: string };
export type TimingPreview = TimingWindow & { labels: Readonly<Record<string, TimingLabel>> };

const clamp = (beats: number) => Math.max(MIN_OFFSET_BEATS, Math.min(MAX_OFFSET_BEATS, beats));

export function formatClock(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${(seconds - minutes * 60).toFixed(1).padStart(4, '0')}`;
}

export function SectionTiming({
  initial,
  inherited,
  meter,
  preview,
  aside,
  onDone,
  formId,
}: {
  initial: SectionTimingDraft;
  inherited: number | null;
  meter: string;
  /** Where the section would sit with this timing, or null without a tempo or timed lyrics. */
  preview: (timing: SectionTimingDraft) => TimingPreview | null;
  /** Shown under the controls for the timing as it stands, such as estimates it would change. */
  aside?: (timing: SectionTimingDraft) => ReactNode;
  onDone: (timing: SectionTimingDraft) => void;
  formId: string;
}) {
  const [value, setValue] = useState(String(initial.bpm ?? ''));
  const [scope, setScope] = useState(initial.bpmScope ?? (initial.bpm ? 'following' : 'section'));
  const [offset, setOffset] = useState(vocalOffset(initial));
  const tap = useTapTempo((next) => setValue(String(next)));
  const bpm = numeric(value);
  const tempo = { bpm, bpmScope: bpm ? scope : undefined };
  const timing: SectionTimingDraft = { ...tempo, ...withVocalOffset(offset) };
  const shown = preview(timing);
  const auto = offset === undefined ? shown : preview({ ...tempo, ...withVocalOffset(undefined) });
  // Automatic timing places the downbeat itself: read back where it landed.
  const autoOffset = auto ? Math.round((auto.lyric.time - auto.current.start) / auto.beat) : 0;
  const effective = offset ?? autoOffset;
  const step = (beats: number) => setOffset(clamp(effective + beats));
  const entry = `Vocal ${vocalEntryText(effective, meter)}`;

  return (
    <form
      id={formId}
      className={styles.timing}
      onSubmit={(event) => {
        event.preventDefault();
        if (value.trim() && !bpm) {
          event.currentTarget.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus();
          return;
        }
        onDone(timing);
      }}
    >
      <div className={styles.line}>
        <span>Tempo · BPM</span>
        <button
          type="button"
          disabled={!value}
          onClick={() => {
            tap.reset();
            setValue('');
          }}
        >
          {inherited ? `Inherit · ${inherited}` : 'Clear tempo'}
        </button>
      </div>
      <TempoControls
        label="Section BPM"
        value={value}
        onChange={setValue}
        placeholder={inherited}
        tap={tap}
      />
      <div className={styles.scope} role="group" aria-label="Apply tempo to">
        <button
          type="button"
          aria-pressed={scope === 'section'}
          onClick={() => setScope('section')}
        >
          This section
        </button>
        <button
          type="button"
          aria-pressed={scope === 'following'}
          onClick={() => setScope('following')}
        >
          From here
        </button>
      </div>
      <div className={styles.vocal}>
        {shown && <TimingRuler preview={shown} meter={meter} entry={entry} onOffset={setOffset} />}
        <div className={styles.readout}>
          <button
            type="button"
            aria-label="Move the downbeat one beat earlier"
            disabled={effective >= MAX_OFFSET_BEATS}
            onClick={() => step(1)}
          >
            <Minus size={19} aria-hidden="true" />
          </button>
          <p aria-live="polite">
            <strong>{entry}</strong>
            {offset === undefined ? (
              <span>Auto</span>
            ) : (
              <span>
                Set by you ·{' '}
                <button type="button" onClick={() => setOffset(undefined)}>
                  Use auto
                </button>
              </span>
            )}
          </p>
          <button
            type="button"
            aria-label="Move the downbeat one beat later"
            disabled={effective <= MIN_OFFSET_BEATS}
            onClick={() => step(-1)}
          >
            <Plus size={19} aria-hidden="true" />
          </button>
        </div>
      </div>
      {aside?.(timing)}
    </form>
  );
}

type Domain = { lo: number; hi: number };

/** A few bars around the downbeat, drawn against the first lyric. Dragging the
 * downbeat snaps to beats; the vocal stays where the recording has it. */
function TimingRuler({
  preview,
  meter,
  entry,
  onOffset,
}: {
  preview: TimingPreview;
  meter: string;
  entry: string;
  onOffset: (beats: number) => void;
}) {
  const { lyric, beat, current, previous, next, labels } = preview;
  const perBar = beatsPerBar(meter);
  const bar = beat * perBar;
  const [held, setHeld] = useState<Domain | null>(null);
  const domain = held ?? {
    lo: Math.min(lyric.time - 2.5 * bar, current.start - bar),
    hi: Math.max(lyric.time + 2.5 * bar, current.start + 2 * bar),
  };
  const { lo, hi } = domain;
  const fraction = (time: number) => (time - lo) / (hi - lo);
  const at = (time: number) => `${fraction(time) * 100}%`;
  const tone = labels[current.id]?.tone;
  // The lyric's words run away from the nearer edge.
  const flip = fraction(lyric.time) > 0.6;
  const offsetAt = (time: number) => clamp(Math.round((lyric.time - time) / beat));
  const position = Math.round((current.start - lyric.time) / beat);

  const ticks: { time: number; beat: number }[] = [];
  for (let k = Math.ceil((lo - current.start) / beat); current.start + k * beat <= hi; k++)
    ticks.push({ time: current.start + k * beat, beat: k });
  const previousBars = previous && Number.parseInt(labels[previous.id]?.bars ?? '', 10);
  const barNumber = (k: number) => {
    const index = k / perBar;
    if (index >= 0) return String(index + 1);
    return previousBars ? String(previousBars + index + 1) : '';
  };
  const zone = (span: TimingSpan | undefined, from: number, to: number) => {
    const label = span && labels[span.id];
    const start = Math.max(lo, from),
      end = Math.min(hi, to);
    if (!label || end <= start) return null;
    return (
      <span
        className={styles.zone}
        style={
          {
            left: at(start),
            width: `${((end - start) / (hi - lo)) * 100}%`,
            '--zone-tone': label.tone,
          } as CSSProperties
        }
      >
        <span>{label.label}</span>
      </span>
    );
  };
  const near = Math.abs(current.start - lyric.time) < beat * 1.5;

  function drag(event: React.PointerEvent<HTMLElement>) {
    const rail = event.currentTarget.closest<HTMLElement>('[data-ruler]')!.getBoundingClientRect();
    const time = lo + ((event.clientX - rail.left) / rail.width) * (hi - lo);
    onOffset(offsetAt(Math.max(lo, Math.min(hi, time))));
  }

  return (
    <div className={styles.ruler}>
      <TimingOverview preview={preview} domain={domain} />
      <div className={styles.rail} data-ruler>
        {zone(previous, previous?.start ?? lo, current.start)}
        {zone(current, current.start, next && next.start < current.end ? next.start : current.end)}
        {next && zone(next, next.start, next.end)}
        {ticks.map(({ time, beat: k }) => (
          <span
            key={k}
            className={styles.tick}
            data-bar={k % perBar === 0 ? 'true' : undefined}
            style={{ left: at(time) }}
          >
            {k % perBar === 0 && <span>{barNumber(k)}</span>}
          </span>
        ))}
        <span
          className={styles.lyric}
          style={{ left: at(lyric.time), '--zone-tone': tone } as CSSProperties}
        />
        <span
          className={styles.lyricLabel}
          style={
            (flip
              ? { left: 0, right: `calc(${100 - fraction(lyric.time) * 100}% + 6px)` }
              : { left: `calc(${at(lyric.time)} + 6px)`, right: 0 }) as CSSProperties
          }
          data-flip={flip ? 'true' : undefined}
        >
          <span style={{ '--zone-tone': tone } as CSSProperties}>♪ {lyric.text}</span>
        </span>
        <span
          role="slider"
          tabIndex={0}
          className={styles.handle}
          style={{ left: at(current.start) }}
          aria-label={`${labels[current.id]?.label ?? 'Section'} downbeat`}
          aria-valuemin={MIN_OFFSET_BEATS}
          aria-valuemax={MAX_OFFSET_BEATS}
          aria-valuenow={position}
          aria-valuetext={entry}
          onKeyDown={(event) => {
            const delta = { ArrowLeft: 1, ArrowDown: 1, ArrowRight: -1, ArrowUp: -1 }[
              event.key as 'ArrowLeft'
            ];
            if (!delta) return;
            event.preventDefault();
            onOffset(clamp(-position + delta));
          }}
          onPointerDown={(event) => {
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            event.currentTarget.focus({ preventScroll: true });
            setHeld(domain);
          }}
          onPointerMove={(event) => {
            if (held) drag(event);
          }}
          onPointerUp={() => setHeld(null)}
          onPointerCancel={() => setHeld(null)}
        />
        {!near && (
          <span className={styles.time} style={{ left: at(current.start) }}>
            {formatClock(current.start)}
          </span>
        )}
        <span
          className={styles.time}
          data-lyric
          style={{ left: at(lyric.time), '--zone-tone': tone } as CSSProperties}
        >
          {formatClock(lyric.time)}
        </span>
      </div>
    </div>
  );
}

/** The previous, current and next section to scale, with the ruler's window marked. */
function TimingOverview({ preview, domain }: { preview: TimingPreview; domain: Domain }) {
  const { current, previous, next, labels } = preview;
  const spans = [previous, current, next].filter((span): span is TimingSpan => !!span);
  const from = Math.min(spans[0].start, domain.lo);
  const to = Math.max(spans.at(-1)!.end, domain.hi);
  const at = (time: number) => `${((time - from) / (to - from)) * 100}%`;
  return (
    <div className={styles.overview} aria-hidden="true">
      <div className={styles.overviewBar}>
        {spans.map((span) => (
          <span
            key={span.id}
            data-current={span === current ? 'true' : undefined}
            style={
              {
                left: at(span.start),
                width: `${((span.end - span.start) / (to - from)) * 100}%`,
                '--zone-tone': labels[span.id]?.tone,
              } as CSSProperties
            }
          />
        ))}
        <span
          className={styles.window}
          style={{
            left: at(Math.max(from, domain.lo)),
            width: `${((Math.min(to, domain.hi) - Math.max(from, domain.lo)) / (to - from)) * 100}%`,
          }}
        />
      </div>
      <div className={styles.overviewLabels}>
        {spans.map((span) => {
          const label = labels[span.id];
          return (
            <span key={span.id} data-current={span === current ? 'true' : undefined}>
              {label?.label}
              {label?.bars && ` · ${label.bars}`}
            </span>
          );
        })}
      </div>
    </div>
  );
}
