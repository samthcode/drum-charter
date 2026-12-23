'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { Minus, Plus } from 'lucide-react';
import type { TimingSpan, TimingWindow } from '@/lib/bar-detection';
import { beatsPerBar } from '@/lib/count-in';
import {
  vocalEntryLabel,
  vocalOffset,
  withVocalOffset,
  type SectionTimingDraft,
} from '@/lib/sheet';
import { pluralize } from '@/lib/format';
import { meterRelation, stateTempo } from '@/lib/section-meter';
import { nextTempo, tempoUnitText, type Tempo } from '@/lib/tempo-unit';
import {
  MeterPicker,
  RelationChoice,
  changesTiming,
  saysSomething,
  ScopeChoice,
  SectionChanges,
} from './section-meter';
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
/** Narrowest gap, in pixels, that keeps two time labels apart. */
const TIME_LABEL_PX = 44;
/** Narrowest zone, in pixels, that still has room for its name. */
const ZONE_LABEL_PX = 52;
/** Keep "the 1" together when the readout wraps. */
const keepOne = (text: string) => text.replace(/ the 1$/, ' the\u00a01');

/** Where a control sits in its sheet and on screen. */
const readAnchor = (line: HTMLElement) => ({
  offset: line.offsetTop,
  top: line.getBoundingClientRect().top,
});

export function formatClock(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${(seconds - minutes * 60).toFixed(1).padStart(4, '0')}`;
}

export function SectionTiming({
  initial,
  before,
  bars,
  barsAt,
  preview,
  aside,
  onDone,
  formId,
}: {
  initial: SectionTimingDraft;
  /** The tempo and metre in force just before this section. */
  before: Tempo;
  /** This section's bar count, where a change can fall. */
  bars: number | null;
  /** Its automatic count with this timing, for ½× and 2×. */
  barsAt?: (timing: SectionTimingDraft) => number | undefined;
  /** Where the section would sit with this timing, or null without a tempo or timed lyrics. */
  preview: (timing: SectionTimingDraft) => TimingPreview | null;
  /** Shown above the controls, such as estimates this timing would change. Like `onDone`, it is
   * given nothing until something here changes: looking at the page must not alter a count. */
  aside?: (timing?: SectionTimingDraft) => ReactNode;
  onDone: (timing?: SectionTimingDraft) => void;
  formId: string;
}) {
  const [value, setValue] = useState(String(initial.bpm ?? ''));
  const [scope, setScope] = useState(initial.bpmScope ?? (initial.bpm ? 'following' : 'section'));
  const [meter, setMeter] = useState(initial.meter);
  const [meterScope, setMeterScope] = useState<'section' | 'following'>(
    initial.meter && !initial.meterScope ? 'following' : 'section',
  );
  // A typed BPM stores its own unit, so the choice is kept here for when it is cleared.
  const [relation, setRelation] = useState(() =>
    initial.bpm ? undefined : meterRelation(before, initial.meter, initial.tempoUnit),
  );
  const [changes, setChanges] = useState(initial.changes);
  // Changes saved before there was a choice carry on, so they are shown doing so.
  const [changeScope, setChangeScope] = useState<'section' | 'following'>(
    initial.changeScope ?? (initial.changes.some(changesTiming) ? 'following' : 'section'),
  );
  const [offset, setOffset] = useState(vocalOffset(initial));
  // While the vocal entry is held, the estimates listed below wait for the release, so
  // the sheet never changes height under the finger.
  const [held, setHeld] = useState<{ changed?: SectionTimingDraft } | null>(null);
  const tap = useTapTempo((next) => setValue(String(next)));
  const bpm = numeric(value);
  const { inherited } = stateTempo(before, { meter, bpm, relation });
  const start = { ...inherited, bpm: bpm ?? inherited.bpm };
  const statedTempo = (value: number | null) => ({
    bpm: value,
    bpmScope: value ? scope : undefined,
    meter,
    meterScope: meter && meterScope === 'section' ? ('section' as const) : undefined,
    tempoUnit:
      // Timing from before units were stored keeps what it counted until its tempo or metre changes.
      value === initial.bpm && meter === initial.meter && relation === undefined
        ? initial.tempoUnit
        : stateTempo(before, { meter, bpm: value, relation }).tempoUnit,
    changes: changes.filter(saysSomething),
    changeScope:
      changeScope === 'section' && changes.some(changesTiming) ? ('section' as const) : undefined,
  });
  const tempo = statedTempo(bpm);
  const timing: SectionTimingDraft = { ...tempo, ...withVocalOffset(offset) };
  const [opened] = useState(() => JSON.stringify(timing));
  const changed = JSON.stringify(timing) === opened ? undefined : timing;
  const shown = preview(timing);
  const auto = offset === undefined ? shown : preview({ ...tempo, ...withVocalOffset(undefined) });
  // Automatic timing places the downbeat itself: read back where it landed.
  const autoOffset = auto ? Math.round((auto.lyric.time - auto.current.start) / auto.beat) : 0;
  const effective = offset ?? autoOffset;
  const step = (beats: number) => setOffset(clamp(effective + beats));
  const counting = tempoUnitText(start.meter, start.unit, true);
  const entry = keepOne(vocalEntryLabel(effective, start.meter, start.unit));

  // A short screen's sheet scrolls instead of growing, so a list appearing above would
  // push the controls down. Scroll by however far they moved, so they stay put.
  const firstControl = useRef<HTMLDivElement>(null);
  const anchor = useRef<{ offset: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const line = firstControl.current;
    const body = line?.closest<HTMLElement>('.pill-sheet-body');
    if (!line || !body) return;
    const before = anchor.current;
    const now = readAnchor(line);
    if (before && before.offset !== now.offset && body.scrollHeight > body.clientHeight) {
      body.scrollTop += now.top - before.top;
      anchor.current = readAnchor(line);
    } else anchor.current = now;
  });
  // Record where the controls sit just before anything can move them.
  const trackAnchor = () => {
    if (firstControl.current) anchor.current = readAnchor(firstControl.current);
  };
  useEffect(() => {
    const body = firstControl.current?.closest<HTMLElement>('.pill-sheet-body');
    const track = () => {
      if (firstControl.current) anchor.current = readAnchor(firstControl.current);
    };
    body?.addEventListener('scroll', track, { passive: true });
    window.addEventListener('resize', track);
    window.visualViewport?.addEventListener('resize', track);
    return () => {
      body?.removeEventListener('scroll', track);
      window.removeEventListener('resize', track);
      window.visualViewport?.removeEventListener('resize', track);
    };
  }, []);

  return (
    <form
      id={formId}
      className={styles.timing}
      onPointerDownCapture={trackAnchor}
      onKeyDownCapture={trackAnchor}
      onSubmit={(event) => {
        event.preventDefault();
        if (value.trim() && !bpm) {
          event.currentTarget.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus();
          return;
        }
        onDone(changed);
      }}
    >
      {/* The sheet grows upwards from the bar, so the list goes first: when it appears,
          the steppers and ruler below it stay under the finger. */}
      {aside?.(held ? held.changed : changed)}
      <div ref={firstControl} className={styles.line}>
        <span>Tempo · {counting}</span>
        <button
          type="button"
          disabled={!value}
          onClick={() => {
            tap.reset();
            setValue('');
          }}
        >
          {inherited.bpm ? `Inherit · ${inherited.bpm}` : 'Clear tempo'}
        </button>
      </div>
      <TempoControls
        label="Section BPM"
        value={value}
        onChange={setValue}
        placeholder={inherited.bpm || null}
        tap={tap}
        barsAt={
          barsAt &&
          ((value) => {
            const count = barsAt({ ...statedTempo(value), ...withVocalOffset(offset) });
            return count ? pluralize(count, 'bar') : null;
          })
        }
        counting={counting === 'BPM' ? undefined : counting}
      />
      <ScopeChoice label="Apply tempo to" value={scope} onChange={setScope} />
      <div className={styles.block}>
        <div className={styles.line}>
          <span>Time signature</span>
          <button type="button" disabled={!meter} onClick={() => setMeter('')}>
            {`Inherit · ${before.meter}`}
          </button>
        </div>
        <MeterPicker
          value={meter}
          inherited={before.meter}
          onChange={(next) => setMeter(next === before.meter ? '' : next)}
        />
        {meter && !bpm && (
          <RelationChoice before={before} meter={meter} value={relation} onChange={setRelation} />
        )}
        {meter && (
          <ScopeChoice
            label="Apply time signature to"
            value={meterScope}
            onChange={setMeterScope}
          />
        )}
      </div>
      <SectionChanges
        changes={changes}
        // As stored, not as shown: a change takes its unit from the number it follows.
        start={nextTempo(before, tempo)}
        bars={bars}
        onChange={setChanges}
      />
      {changes.some(changesTiming) && (
        <ScopeChoice label="Apply these changes to" value={changeScope} onChange={setChangeScope} />
      )}
      <div className={styles.vocal}>
        {shown && (
          <TimingRuler
            preview={shown}
            meter={start.meter}
            entry={entry}
            value={effective}
            onOffset={setOffset}
            onHold={(down) => setHeld(down ? { changed } : null)}
          />
        )}
        <div className={styles.readout}>
          <button
            type="button"
            aria-label="Move the vocal one beat earlier"
            disabled={effective <= MIN_OFFSET_BEATS}
            onClick={() => step(-1)}
          >
            <Minus size={19} aria-hidden="true" />
          </button>
          <p aria-live="polite">
            <strong>{entry}</strong>
            {offset === undefined ? (
              <span>Auto</span>
            ) : (
              <span>
                Set by you ·
                <button type="button" onClick={() => setOffset(undefined)}>
                  Use auto
                </button>
              </span>
            )}
          </p>
          <button
            type="button"
            aria-label="Move the vocal one beat later"
            disabled={effective >= MAX_OFFSET_BEATS}
            onClick={() => step(1)}
          >
            <Plus size={19} aria-hidden="true" />
          </button>
        </div>
      </div>
    </form>
  );
}

type Domain = { lo: number; hi: number };

/** A few bars around the section's downbeat, with its first lyric on them. The
 * downbeat holds still and the lyric moves: dragging it snaps to beats, before the 1
 * for a pickup or after it for a late entry. Times are the recording's. */
function TimingRuler({
  preview,
  meter,
  entry,
  value,
  onOffset,
  onHold,
}: {
  preview: TimingPreview;
  meter: string;
  entry: string;
  /** The offset the readout states, which the keys step from. */
  value: number;
  /** Beats from the downbeat to the vocal, or undefined for automatic. */
  onOffset: (beats: number | undefined) => void;
  onHold: (held: boolean) => void;
}) {
  const { lyric, beat, current, previous, next, labels } = preview;
  const perBar = beatsPerBar(meter);
  const bar = beat * perBar;
  const [held, setHeld] = useState<Domain | null>(null);
  const [width, setWidth] = useState(0);
  const measure = useCallback((rail: HTMLDivElement | null) => {
    if (!rail) return;
    setWidth(rail.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setWidth(rail.clientWidth));
    observer.observe(rail);
    return () => observer.disconnect();
  }, []);
  const hold = (next: Domain | null) => {
    setHeld(next);
    onHold(!!next);
  };
  const holdRef = useRef(onHold);
  useEffect(() => {
    holdRef.current = onHold;
  });
  // A ruler that goes away mid-drag must not leave the list waiting for a release.
  useEffect(() => () => holdRef.current(false), []);
  // Drawn so the downbeat stays put: `place` maps a recording time onto the ruler.
  const downbeat = lyric.time;
  const place = (time: number) => time - current.start + downbeat;
  const sung = place(lyric.time);
  const domain = held ?? {
    lo: Math.min(downbeat - 2.5 * bar, sung - bar),
    hi: Math.max(downbeat + 2.5 * bar, sung + bar),
  };
  const { lo, hi } = domain;
  const fraction = (time: number) => (time - lo) / (hi - lo);
  const at = (time: number) => `${fraction(time) * 100}%`;
  const tone = labels[current.id]?.tone;
  // The lyric's words run away from the nearer edge.
  const flip = fraction(sung) > 0.6;

  const ticks: { time: number; beat: number }[] = [];
  for (let k = Math.ceil((lo - downbeat) / beat); downbeat + k * beat <= hi; k++)
    ticks.push({ time: downbeat + k * beat, beat: k });
  const previousBars = previous && Number.parseInt(labels[previous.id]?.bars ?? '', 10);
  const barNumber = (k: number) => {
    const index = k / perBar;
    if (index >= 0) return String(index + 1);
    return previousBars ? String(previousBars + index + 1) : '';
  };
  const zone = (span: TimingSpan | undefined, from: number, to: number) => {
    const label = span && labels[span.id];
    const start = Math.max(lo, place(from)),
      end = Math.min(hi, place(to));
    if (!label || end <= start) return null;
    const roomy = ((end - start) / (hi - lo)) * width >= ZONE_LABEL_PX;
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
        {roomy && <span>{label.label}</span>}
      </span>
    );
  };
  // Two time labels closer than a label's width would run together: keep the lyric's.
  const near = Math.abs(fraction(downbeat) - fraction(sung)) * width < TIME_LABEL_PX;

  function drag(event: React.PointerEvent<HTMLElement>) {
    const rail = event.currentTarget.closest<HTMLElement>('[data-ruler]')!.getBoundingClientRect();
    const time = lo + ((event.clientX - rail.left) / rail.width) * (hi - lo);
    onOffset(clamp(Math.round((Math.max(lo, Math.min(hi, time)) - downbeat) / beat)));
  }
  // The overview shows the recording, so it takes the window in recording time.
  const shift = current.start - downbeat;

  return (
    <div className={styles.ruler}>
      <TimingOverview preview={preview} domain={{ lo: lo + shift, hi: hi + shift }} />
      {/* Everything on the rail glides together when the window changes, except under the finger. */}
      <div className={styles.rail} data-ruler data-held={held ? 'true' : undefined} ref={measure}>
        {zone(previous, previous?.start ?? lo + shift, current.start)}
        {zone(current, current.start, next && next.start < current.end ? next.start : current.end)}
        {next && zone(next, next.start, next.end)}
        {ticks.map(({ time, beat: k }) => (
          <span
            key={k}
            className={styles.tick}
            data-bar={k % perBar === 0 ? 'true' : undefined}
            style={{ left: at(time) }}
          >
            {k % perBar === 0 && fraction(time) < 0.96 && <span>{barNumber(k)}</span>}
          </span>
        ))}
        <span className={styles.downbeat} style={{ left: at(downbeat) }} />
        <span
          className={styles.lyricLabel}
          style={
            (flip
              ? { left: 0, right: `calc(${100 - fraction(sung) * 100}% + 6px)` }
              : { left: `calc(${at(sung)} + 6px)`, right: 0 }) as CSSProperties
          }
          data-flip={flip ? 'true' : undefined}
        >
          <span style={{ '--zone-tone': tone } as CSSProperties}>♪ {lyric.text}</span>
        </span>
        <span
          role="slider"
          tabIndex={0}
          className={styles.handle}
          style={{ left: at(sung), '--zone-tone': tone } as CSSProperties}
          aria-label={`${labels[current.id]?.label ?? 'Section'} vocal entry`}
          aria-valuemin={MIN_OFFSET_BEATS}
          aria-valuemax={MAX_OFFSET_BEATS}
          aria-valuenow={value}
          aria-valuetext={entry}
          onKeyDown={(event) => {
            if (event.key === 'Home') {
              event.preventDefault();
              onOffset(undefined);
              return;
            }
            const delta = {
              ArrowLeft: -1,
              ArrowDown: -1,
              ArrowRight: 1,
              ArrowUp: 1,
              PageDown: -perBar,
              PageUp: perBar,
            }[event.key as 'ArrowLeft'];
            if (!delta) return;
            event.preventDefault();
            onOffset(clamp(value + delta));
          }}
          onPointerDown={(event) => {
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            event.currentTarget.focus({ preventScroll: true });
            hold(domain);
          }}
          onPointerMove={(event) => {
            if (held) drag(event);
          }}
          onPointerUp={() => hold(null)}
          onPointerCancel={() => hold(null)}
        />
        {!near && (
          <span className={styles.time} style={{ left: at(downbeat) }}>
            {formatClock(current.start)}
          </span>
        )}
        <span
          className={styles.time}
          data-lyric
          style={{ left: at(sung), '--zone-tone': tone } as CSSProperties}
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
              <span>{label?.label}</span>
              {label?.bars && <span> · {label.bars}</span>}
            </span>
          );
        })}
      </div>
    </div>
  );
}
