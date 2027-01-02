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
import { AudioLines, Crosshair, Minus, Plus } from 'lucide-react';
import type { TimingSpan, TimingWindow } from '@/lib/bar-detection';
import { beatsPerBar } from '@/lib/count-in';
import {
  sectionTimingDraft,
  vocalEntryLabel,
  vocalOffset,
  withVocalOffset,
  type SectionTimingDraft,
} from '@/lib/sheet';
import { pluralize } from '@/lib/format';
import { parseSyncTime, preciseTime } from '@/lib/reference-media/sync';
import { changesTiming } from '@/lib/section-tempo';
import { meterRelation, stateTempo } from '@/lib/section-meter';
import { nextTempo, tempoText, tempoUnitText, type Tempo } from '@/lib/tempo-unit';
import { MeterPicker, RelationChoice, ScopeChoice, SectionChanges } from './section-meter';
import { useTapTempo } from './tap-tempo';
import { TempoControls } from './tempo-controls';
import { Switch, numeric } from './ui';
import styles from './tempo-controls.module.css';

/** How far the vocal can sit from the downbeat, either way. */
const MAX_OFFSET_BEATS = 16;
const MIN_OFFSET_BEATS = -MAX_OFFSET_BEATS;

export type TimingLabel = { label: string; tone: string; bars: string };
export type TimingPreview = TimingWindow & { labels: Readonly<Record<string, TimingLabel>> };

export type FermataInfo = {
  prevEnd: number;
  prevLabel: string | null;
  prevTone?: string;
  nextLabel: string | null;
  nextTone?: string;
  nextOneBarSeconds: number | null;
  nextCueBeats?: number | null;
  nextBpmLabel: Tempo | null;
};

export type MediaTimePick = {
  source: 'audio' | 'youtube';
  offset: number;
  currentTime: () => number | null;
  onPick: (opts: { label: string; initialTime: number; timing: SectionTimingDraft }) => void;
};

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
  const minutes = Math.floor(Math.max(0, seconds) / 60);
  return `${minutes}:${(Math.max(0, seconds) - minutes * 60).toFixed(1).padStart(4, '0')}`;
}

/** Parse either a clock timestamp (`1:50.2`) or a relative hold duration (`+8s`, `+7.5`). */
export function parseFermataTime(
  input: string,
  prevEndDisplay: number,
): { kind: 'empty' } | { kind: 'invalid' } | { kind: 'ok'; displayTime: number } {
  const trimmed = input.trim();
  if (!trimmed) return { kind: 'empty' };
  if (trimmed.startsWith('+')) {
    const raw = trimmed.slice(1).replace(/s$/i, '').trim();
    const secs = Number(raw);
    if (raw && Number.isFinite(secs) && secs > 0 && secs <= 86_400) {
      return { kind: 'ok', displayTime: Math.round((prevEndDisplay + secs) * 1000) / 1000 };
    }
    return { kind: 'invalid' };
  }
  const parsed = parseSyncTime(trimmed);
  if (parsed === null || parsed < 0 || parsed > 86_400) return { kind: 'invalid' };
  return { kind: 'ok', displayTime: parsed };
}

/** The section and its bar inspector share one timing draft. Only incomplete input stays local. */
export function SectionTempo({
  initial,
  before,
  bars,
  barsAt,
  onChange,
}: {
  initial: SectionTimingDraft;
  before: Tempo;
  bars: number | null;
  barsAt?: (timing: SectionTimingDraft) => number | undefined;
  onChange: (fields: Partial<SectionTimingDraft>) => void;
}) {
  const { bpm, meter, changes, tempoUnit } = initial;
  const [input, setInput] = useState(String(bpm ?? ''));
  const [seen, setSeen] = useState(bpm);
  if (seen !== bpm) {
    setSeen(bpm);
    setInput(String(bpm ?? ''));
  }
  const [relation, setRelation] = useState(() =>
    bpm ? undefined : meterRelation(before, meter, tempoUnit),
  );
  const { inherited } = stateTempo(before, { meter, bpm, relation });
  const counting = tempoUnitText(inherited.meter, inherited.unit, true);
  const stated = (value: number | null) => ({
    bpm: value,
    bpmScope: value ? (bpm ? initial.bpmScope : ('section' as const)) : undefined,
    tempoUnit:
      value === bpm ? tempoUnit : stateTempo(before, { meter, bpm: value, relation }).tempoUnit,
  });
  function edit(value: string) {
    setInput(value);
    const next = numeric(value);
    if (!next && value.trim()) return;
    setSeen(next);
    onChange(stated(next));
  }
  const tap = useTapTempo((next) => edit(String(next)));
  function changeMeter(next: string, choice = relation) {
    onChange({
      meter: next,
      meterScope: next ? (meter ? initial.meterScope : 'section') : undefined,
      tempoUnit: stateTempo(before, { meter: next, bpm, relation: choice }).tempoUnit,
    });
  }
  const timed = changes.some(changesTiming);
  return (
    <div className={styles.inline}>
      {(!bars || changes.some((c) => c.bar > bars)) && (
        <SectionChanges
          changes={changes}
          start={nextTempo(before, initial)}
          bars={bars}
          onChange={(next) =>
            onChange({
              changes: next,
              changeScope: next.some(changesTiming)
                ? timed
                  ? initial.changeScope
                  : 'section'
                : undefined,
            })
          }
        />
      )}
      {timed && (
        <div className={styles.block}>
          <span>Bar changes</span>
          <ScopeChoice
            label="Apply these changes to"
            value={initial.changeScope ?? 'following'}
            onChange={(scope) => onChange({ changeScope: scope === 'section' ? scope : undefined })}
          />
        </div>
      )}
      <div className={styles.block}>
        <div className={styles.line}>
          <span>Section BPM{counting !== 'BPM' && ' · ' + counting}</span>
          <button
            type="button"
            disabled={!input}
            onClick={() => {
              tap.reset();
              edit('');
            }}
          >
            {inherited.bpm ? `Inherit · ${inherited.bpm}` : 'Clear tempo'}
          </button>
        </div>
        <TempoControls
          label="Section BPM"
          value={input}
          onChange={edit}
          placeholder={inherited.bpm || null}
          tap={tap}
          barsAt={
            barsAt &&
            ((val) => {
              const count = barsAt({ ...sectionTimingDraft(initial), ...stated(val) });
              return count ? pluralize(count, 'bar') : null;
            })
          }
        />
        {bpm !== null && (
          <ScopeChoice
            label="Apply tempo to"
            value={initial.bpmScope ?? 'following'}
            onChange={(scope) => onChange({ bpmScope: scope })}
          />
        )}
      </div>
      <div className={styles.block}>
        <div className={styles.line}>
          <span>Section time signature</span>
          <button type="button" disabled={!meter} onClick={() => changeMeter('')}>
            {`Inherit · ${before.meter}`}
          </button>
        </div>
        <MeterPicker
          value={meter}
          inherited={before.meter}
          onChange={(next) => changeMeter(next === before.meter ? '' : next)}
        />
        {meter && !bpm && (
          <RelationChoice
            before={before}
            meter={meter}
            value={relation}
            onChange={(next) => {
              setRelation(next);
              changeMeter(meter, next);
            }}
          />
        )}
        {meter && (
          <ScopeChoice
            label="Apply time signature to"
            value={initial.meterScope ?? 'following'}
            onChange={(scope) => onChange({ meterScope: scope === 'section' ? scope : undefined })}
          />
        )}
      </div>
    </div>
  );
}

export function SectionTiming({
  initial,
  before,
  preview,
  aside,
  fermataInfo,
  mediaPick,
  onDone,
  formId,
}: {
  initial: SectionTimingDraft;
  /** The tempo and metre in force just before this section. */
  before: Tempo;
  /** Where the section would sit with this timing, or null without a tempo or timed lyrics. */
  preview: (timing: SectionTimingDraft) => TimingPreview | null;
  /** Shown above the controls, such as estimates this timing would change. Like `onDone`, it is
   * given nothing until something here changes: looking at the page must not alter a count. */
  aside?: (timing?: SectionTimingDraft) => ReactNode;
  /** Known previous-section end and next-section context when editing a fermata. */
  fermataInfo?: FermataInfo | null;
  /** Active reference recording controls for capturing or picking a fermata's next timestamp. */
  mediaPick?: MediaTimePick | null;
  onDone: (timing?: SectionTimingDraft, options?: { fromMedia?: boolean }) => void;
  formId: string;
}) {
  const [fermata, setFermata] = useState(Boolean(initial.fermata));
  const [fermataUntil, setFermataUntil] = useState<number | undefined>(initial.fermataUntil);
  const [fermataCountIn, setFermataCountIn] = useState(Boolean(initial.fermataCountIn));
  const [capturedFromMedia, setCapturedFromMedia] = useState(false);
  const [typingUntil, setTypingUntil] = useState(false);
  const recordingOffset = mediaPick?.offset ?? 0;
  const prevEndSong = fermataInfo?.prevEnd ?? 0;
  const prevEndDisplay = Math.max(0, prevEndSong + recordingOffset);
  const [untilText, setUntilText] = useState(() =>
    initial.fermataUntil !== undefined
      ? preciseTime(Math.max(0, initial.fermataUntil + recordingOffset), 1)
      : '',
  );
  // Poll the recording clock while Fermata mode is open so "Use now" stays live during playback.
  const [currentNow, setCurrentNow] = useState<number | null>(
    () => mediaPick?.currentTime() ?? null,
  );
  useEffect(() => {
    if (!fermata || !mediaPick) return;
    const sync = () => {
      const next = mediaPick.currentTime();
      setCurrentNow((prev) =>
        prev === next || (prev !== null && next !== null && Math.abs(prev - next) < 0.04)
          ? prev
          : next,
      );
    };
    sync();
    const timer = window.setInterval(sync, 150);
    return () => window.clearInterval(timer);
  }, [fermata, mediaPick]);
  // Sync external updates (e.g. returning from waveform pick) into local text state.
  const [seenUntil, setSeenUntil] = useState(initial.fermataUntil);
  if (initial.fermataUntil !== seenUntil) {
    setSeenUntil(initial.fermataUntil);
    setFermataUntil(initial.fermataUntil);
    setUntilText(
      initial.fermataUntil !== undefined
        ? preciseTime(Math.max(0, initial.fermataUntil + recordingOffset), 1)
        : '',
    );
  }

  const [offset, setOffset] = useState(vocalOffset(initial));
  // While the vocal entry is held, the estimates listed below wait for the release, so
  // the sheet never changes height under the finger.
  const [held, setHeld] = useState<{ changed?: SectionTimingDraft } | null>(null);
  const start = nextTempo(before, initial);
  const timing: SectionTimingDraft = {
    ...sectionTimingDraft(initial),
    ...withVocalOffset(offset),
    fermata: fermata ? true : undefined,
    fermataUntil: fermata ? fermataUntil : undefined,
    fermataCountIn: fermata && fermataCountIn ? true : undefined,
  };
  const [opened] = useState(() => JSON.stringify(timing));
  const changed = JSON.stringify(timing) === opened ? undefined : timing;
  const shown = fermata ? null : preview(timing);
  const auto =
    fermata || offset === undefined ? shown : preview({ ...timing, ...withVocalOffset(undefined) });
  // Automatic timing places the downbeat itself: read back where it landed.
  const autoOffset = auto ? Math.round((auto.lyric.time - auto.current.start) / auto.beat) : 0;
  const effective = offset ?? autoOffset;
  const step = (beats: number) => setOffset(clamp(effective + beats));
  const entry = keepOne(vocalEntryLabel(effective, start.meter, start.unit));

  const parsedUntil = parseFermataTime(untilText, prevEndDisplay);
  const untilInvalid = fermata && parsedUntil.kind === 'invalid';
  const untilOverlap = fermata && fermataUntil !== undefined && fermataUntil <= prevEndSong + 1e-6;
  const fermataGap =
    fermata && fermataUntil !== undefined ? Math.max(0, fermataUntil - prevEndSong) : null;

  function setSongUntil(songSeconds: number | undefined) {
    if (songSeconds === undefined) {
      setFermataUntil(undefined);
      setUntilText('');
      return;
    }
    const clean = Math.max(0, Math.round(songSeconds * 1000) / 1000);
    setFermataUntil(clean);
    setUntilText(preciseTime(Math.max(0, clean + recordingOffset), 1));
  }

  // A short screen's sheet scrolls instead of growing, so a list appearing above would
  // push the controls down. Scroll by however far they moved, so they stay put.
  const firstControl = useRef<HTMLDivElement>(null);
  const anchor = useRef<{ offset: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const line = firstControl.current;
    const body = line?.closest<HTMLElement>('.pill-sheet-body');
    if (!line || !body) return;
    const prev = anchor.current;
    const now = readAnchor(line);
    if (prev && prev.offset !== now.offset && body.scrollHeight > body.clientHeight) {
      body.scrollTop += now.top - prev.top;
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

  const prevLabel = fermataInfo?.prevLabel ?? 'Start';
  const nextLabel = fermataInfo?.nextLabel ?? 'Next section';
  const oneBarSec = fermataInfo?.nextOneBarSeconds ?? null;
  const cueFits = fermataGap !== null && oneBarSec !== null && fermataGap >= oneBarSec - 1e-6;

  return (
    <form
      id={formId}
      className={styles.timing}
      onPointerDownCapture={trackAnchor}
      onKeyDownCapture={trackAnchor}
      onSubmit={(event) => {
        event.preventDefault();
        setTypingUntil(false);
        if (untilInvalid) {
          event.currentTarget.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus();
          return;
        }
        onDone(changed, { fromMedia: fermata && capturedFromMedia });
      }}
    >
      {/* The sheet grows upwards from the bar, so the list goes first: when it appears,
          the steppers and ruler below it stay under the finger. */}
      {aside?.(held ? held.changed : changed)}

      {initial.fermata && (
        <div
          ref={firstControl}
          className={styles.modeChoice}
          role="group"
          aria-label="Section timing mode"
        >
          <button type="button" aria-pressed={!fermata} onClick={() => setFermata(false)}>
            Counted bars
          </button>
          <button type="button" aria-pressed={fermata} onClick={() => setFermata(true)}>
            Fermata (no bars)
          </button>
        </div>
      )}

      {fermata ? (
        <div className={styles.fermataBlock}>
          <FermataGapRuler
            prevLabel={prevLabel}
            prevTone={fermataInfo?.prevTone}
            nextLabel={nextLabel}
            nextTone={fermataInfo?.nextTone}
            prevEndDisplay={prevEndDisplay}
            untilDisplay={
              !untilInvalid && fermataUntil !== undefined ? fermataUntil + recordingOffset : null
            }
            invalid={untilInvalid}
            overlap={!untilInvalid && untilOverlap}
            countIn={fermataCountIn}
            oneBarSeconds={oneBarSec}
            cueBeats={fermataInfo?.nextCueBeats ?? 4}
            onScrub={(nextDisplay) => {
              setTypingUntil(false);
              setCapturedFromMedia(Boolean(mediaPick));
              setSongUntil(Math.max(0, nextDisplay - recordingOffset));
            }}
          />

          <div className={styles.fermataRow}>
            <label className={styles.fermataField}>
              <span>Next at</span>
              <input
                type="text"
                inputMode="text"
                placeholder="m:ss.t or +8s"
                value={untilText}
                aria-label={`Timestamp when ${nextLabel} starts, or +seconds`}
                aria-invalid={(!typingUntil && (untilInvalid || untilOverlap)) || undefined}
                onBlur={() => setTypingUntil(false)}
                onChange={(event) => {
                  const next = event.target.value;
                  setTypingUntil(true);
                  setUntilText(next);
                  const res = parseFermataTime(next, prevEndDisplay);
                  if (res.kind === 'empty') setFermataUntil(undefined);
                  else if (res.kind === 'ok') {
                    setCapturedFromMedia(Boolean(mediaPick));
                    setFermataUntil(
                      Math.max(0, Math.round((res.displayTime - recordingOffset) * 1000) / 1000),
                    );
                  }
                }}
              />
            </label>
            {mediaPick ? (
              <button
                type="button"
                className={styles.pickBtn}
                onClick={() =>
                  mediaPick.onPick({
                    label: fermataInfo?.nextLabel
                      ? `Start of ${fermataInfo.nextLabel}`
                      : 'End of fermata',
                    initialTime:
                      fermataUntil !== undefined
                        ? Math.max(0, fermataUntil + recordingOffset)
                        : prevEndDisplay + 4,
                    timing,
                  })
                }
              >
                <Crosshair size={15} aria-hidden="true" />
                {mediaPick.source === 'youtube' ? 'Pick in video' : 'Pick in waveform'}
              </button>
            ) : (
              <button
                type="button"
                className={styles.clearFermataBtn}
                disabled={fermataUntil === undefined && !untilText}
                onClick={() => setSongUntil(undefined)}
              >
                Untimed
              </button>
            )}
          </div>

          {mediaPick && (
            <div className={styles.fermataCaptureRow}>
              <button
                type="button"
                className={styles.nowBtn}
                disabled={currentNow === null}
                onClick={() => {
                  const now = mediaPick.currentTime();
                  if (now !== null) {
                    setCapturedFromMedia(true);
                    setSongUntil(Math.max(0, now - recordingOffset));
                  }
                }}
              >
                <AudioLines size={14} aria-hidden="true" />
                {currentNow !== null
                  ? `Use now · ${preciseTime(currentNow, 1)}`
                  : 'Use current time'}
              </button>
              {fermataUntil !== undefined && (
                <button
                  type="button"
                  className={styles.clearLink}
                  onClick={() => {
                    setCapturedFromMedia(false);
                    setSongUntil(undefined);
                  }}
                >
                  Clear (untimed)
                </button>
              )}
            </div>
          )}

          <div
            className={styles.fermataNudges}
            role="group"
            aria-label="Nudge next section timestamp"
          >
            {[
              { by: -0.5, label: '−0.5s' },
              { by: -0.1, label: '−0.1s' },
              { by: 0.1, label: '+0.1s' },
              { by: 0.5, label: '+0.5s' },
            ].map(({ by, label }) => (
              <button
                key={by}
                type="button"
                disabled={fermataUntil === undefined || untilInvalid}
                onClick={() => {
                  if (fermataUntil === undefined) return;
                  setTypingUntil(false);
                  setCapturedFromMedia(Boolean(mediaPick));
                  setSongUntil(Math.max(0, fermataUntil + by));
                }}
              >
                {label}
              </button>
            ))}
          </div>

          <div className={styles.fermataCueRow}>
            <div className={styles.fermataCueCopy}>
              <span id={`${formId}-fermata-cue`}>1-bar count-in before {nextLabel}</span>
              <small
                className={styles.fermataStatusSlot}
                role={!typingUntil && (untilInvalid || untilOverlap) ? 'alert' : undefined}
                data-error={!typingUntil && (untilInvalid || untilOverlap) ? 'true' : undefined}
              >
                {!typingUntil && untilInvalid
                  ? 'Write a time like 1:50.2 or +8s.'
                  : !typingUntil && untilOverlap
                    ? `${prevLabel.length <= 16 ? `${prevLabel} ends` : 'Previous section ends'} at ${formatClock(prevEndDisplay)} — enter a later time.`
                    : untilInvalid
                      ? 'Enter a valid time to preview count-in'
                      : fermataUntil === undefined
                        ? 'Add a timestamp to time playback and count-in'
                        : !fermataCountIn
                          ? 'Off · click stays silent until beat 1'
                          : cueFits && oneBarSec !== null
                            ? `${oneBarSec.toFixed(1)}s${
                                fermataInfo?.nextBpmLabel
                                  ? ` at ${tempoText(fermataInfo.nextBpmLabel)}`
                                  : ''
                              } · shaded at end of hold`
                            : oneBarSec !== null
                              ? `Hold shorter than 1 bar (${oneBarSec.toFixed(1)}s) — skips`
                              : 'On · counts 1 bar when click is active'}
              </small>
            </div>
            <Switch
              checked={fermataCountIn}
              aria-labelledby={`${formId}-fermata-cue`}
              onChange={setFermataCountIn}
            />
          </div>
        </div>
      ) : (
        <div ref={initial.fermata ? undefined : firstControl} className={styles.vocal}>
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
      )}
    </form>
  );
}

/** Proportional time-gap ruler bridging the previous section's known end to the next section's start. */
function FermataGapRuler({
  prevLabel,
  prevTone,
  nextLabel,
  nextTone,
  prevEndDisplay,
  untilDisplay,
  invalid,
  overlap,
  countIn,
  oneBarSeconds,
  cueBeats = 4,
  onScrub,
}: {
  prevLabel: string;
  prevTone?: string;
  nextLabel: string;
  nextTone?: string;
  prevEndDisplay: number;
  untilDisplay: number | null;
  invalid: boolean;
  overlap: boolean;
  countIn: boolean;
  oneBarSeconds: number | null;
  cueBeats?: number;
  onScrub: (nextDisplay: number) => void;
}) {
  const [railWidth, setRailWidth] = useState(320);
  const measure = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    if (node.clientWidth > 0) setRailWidth(node.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (node.clientWidth > 0) setRailWidth(node.clientWidth);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Keep a steady linear scale between ruler and slider so releasing the thumb never jumps.
  // Only expand when an external value (typed, nudged, picked) exceeds the current range.
  const neededSpan =
    !invalid && untilDisplay !== null
      ? Math.max(20, Math.ceil(untilDisplay - prevEndDisplay + 4))
      : 20;
  const [scaleSpan, setScaleSpan] = useState(neededSpan);
  if (!invalid && untilDisplay !== null && untilDisplay > prevEndDisplay + scaleSpan) {
    setScaleSpan(neededSpan);
  }
  const sliderMax = prevEndDisplay + scaleSpan;
  const spanSec = Math.max(1, scaleSpan);

  const gap =
    !invalid && !overlap && untilDisplay !== null
      ? Math.max(0, untilDisplay - prevEndDisplay)
      : null;
  const sliderMin = Math.round((prevEndDisplay + 0.1) * 10) / 10;
  const sliderVal =
    !invalid && untilDisplay !== null ? Math.max(sliderMin, untilDisplay) : sliderMin;

  // Previous section occupies 0..22%, the linear hold range maps 22%..82%, next section takes 82%..100%.
  const PREV_PCT = 22;
  const MAX_PCT = 82;
  const RANGE_PCT = MAX_PCT - PREV_PCT;

  const targetPct =
    invalid || untilDisplay === null
      ? PREV_PCT + RANGE_PCT * 0.25
      : overlap
        ? Math.max(6, PREV_PCT - Math.min(16, ((prevEndDisplay - untilDisplay) / 10) * 16))
        : PREV_PCT +
          Math.min(1, Math.max(0, (untilDisplay - prevEndDisplay) / spanSec)) * RANGE_PCT;

  const holdPct = !invalid && !overlap ? Math.max(0, targetPct - PREV_PCT) : 0;
  const cueFits =
    countIn &&
    !invalid &&
    !overlap &&
    gap !== null &&
    oneBarSeconds !== null &&
    gap >= oneBarSeconds - 1e-6;
  const cuePct = cueFits ? Math.min(holdPct, (oneBarSeconds! / Math.max(0.01, gap!)) * holdPct) : 0;

  const holdPx = (holdPct / 100) * railWidth;
  const cuePx = (cuePct / 100) * railWidth;
  const silentPx = Math.max(0, holdPx - cuePx);
  const prevPx = (PREV_PCT / 100) * railWidth;
  const targetPx = (targetPct / 100) * railWidth;
  const prevLabelPx = overlap && !invalid ? targetPx : prevPx;
  const nextLabelPx = railWidth - (overlap ? prevPx : targetPx);
  // Hide short section names unless they fit whole; only allow ellipsis for long custom names in wide zones.
  const zoneLabelFits = (label: string, availablePx: number) =>
    label.length <= 12 ? availablePx >= label.length * 6.4 + 13 : availablePx >= 88;
  const beats = Math.max(1, cueBeats);
  const beatText = Array.from({ length: beats }, (_, i) => i + 1).join('·');
  const beatTextMinPx = beatText.length * 6.5 + 10;
  const labelsClose = Math.abs(targetPx - prevPx) < 52;

  const summaryText = invalid
    ? 'Invalid time'
    : overlap
      ? `Overlap · ${(prevEndDisplay - untilDisplay!).toFixed(1)}s early`
      : gap === null
        ? 'Untimed hold'
        : `Hold · ${gap.toFixed(1)}s`;

  const prevStyle = {
    width: `${PREV_PCT}%`,
    '--zone-tone': prevTone ?? 'var(--role-chorus, #b997e8)',
  } as CSSProperties;
  const nextStyle = {
    left: `${overlap ? PREV_PCT : targetPct}%`,
    width: `${100 - (overlap ? PREV_PCT : targetPct)}%`,
    '--zone-tone': nextTone ?? 'var(--role-verse, #a9c5b8)',
  } as CSSProperties;

  return (
    <div className={styles.gapRuler}>
      <div className={styles.gapSummary} data-overlap={overlap ? 'true' : undefined}>
        <span>{summaryText}</span>
        {cueFits && oneBarSeconds !== null && (
          <span className={styles.gapSummaryCue}>1-bar cue · {oneBarSeconds.toFixed(1)}s</span>
        )}
      </div>
      <div ref={measure} className={styles.gapRail} aria-hidden="true">
        <div className={`${styles.gapZone} ${styles.gapPrev}`} style={prevStyle}>
          {zoneLabelFits(prevLabel, prevLabelPx) && (
            <span
              style={
                overlap && !invalid
                  ? { maxWidth: `calc(${(targetPct / PREV_PCT) * 100}% - 6px)` }
                  : undefined
              }
            >
              {prevLabel}
            </span>
          )}
        </div>
        {overlap && !invalid ? (
          <div
            className={`${styles.gapZone} ${styles.gapHold}`}
            data-overlap="true"
            style={{ left: `${targetPct}%`, width: `${PREV_PCT - targetPct}%` }}
          />
        ) : (
          <div
            className={`${styles.gapZone} ${styles.gapHold}`}
            data-invalid={invalid ? 'true' : undefined}
            style={{
              left: `${PREV_PCT}%`,
              width: `${Math.max(0, targetPct - PREV_PCT - cuePct)}%`,
            }}
          >
            {!invalid && gap !== null && silentPx >= 54 && (
              <span>{silentPx >= 86 ? `Hold · ${gap.toFixed(1)}s` : `${gap.toFixed(1)}s`}</span>
            )}
          </div>
        )}
        {cueFits && (
          <div
            className={styles.gapCue}
            style={
              {
                left: `${targetPct - cuePct}%`,
                width: `${cuePct}%`,
                '--zone-tone': nextTone ?? 'var(--role-chorus, #b997e8)',
                '--cue-beats': beats,
              } as CSSProperties
            }
          >
            {cuePx >= beatTextMinPx ? (
              <span>{beatText}</span>
            ) : cuePx >= 30 ? (
              <span>1 bar</span>
            ) : (
              <span className={styles.gapCueTicks} />
            )}
          </div>
        )}
        <div className={`${styles.gapZone} ${styles.gapNext}`} style={nextStyle}>
          {zoneLabelFits(nextLabel, nextLabelPx) && <span>{nextLabel}</span>}
        </div>
        {overlap && !invalid && (
          <span className={styles.gapOverlapLine} style={{ left: `${targetPct}%` }} />
        )}
        <div className={styles.gapTimes}>
          <span
            data-align={labelsClose ? (overlap ? 'right' : 'left') : 'center'}
            style={{ left: `${PREV_PCT}%` }}
          >
            {formatClock(prevEndDisplay)}
          </span>
          <span
            data-target="true"
            data-overlap={overlap ? 'true' : undefined}
            data-align={
              overlap && targetPx < 48
                ? 'edge-left'
                : labelsClose
                  ? overlap
                    ? 'left'
                    : 'right'
                  : 'center'
            }
            style={{ left: overlap && targetPx < 48 ? '6px' : `${targetPct}%` }}
          >
            {!invalid && untilDisplay !== null ? formatClock(untilDisplay) : '—'}
          </span>
        </div>
      </div>
      <div className={styles.gapSliderTrack}>
        <input
          type="range"
          className={styles.gapSlider}
          style={{
            marginLeft: `calc(${PREV_PCT}% - 8px)`,
            width: `calc(${RANGE_PCT}% + 16px)`,
          }}
          min={sliderMin}
          max={sliderMax}
          step={0.1}
          value={Math.min(sliderMax, sliderVal)}
          aria-label={`When ${nextLabel} starts`}
          onChange={(event) => onScrub(Number(event.target.value))}
        />
      </div>
    </div>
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
  const hold = (nextDomain: Domain | null) => {
    setHeld(nextDomain);
    onHold(!!nextDomain);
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
