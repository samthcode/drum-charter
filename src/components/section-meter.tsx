'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Minus, Plus, X } from 'lucide-react';
import { prefersReducedMotion } from '@/lib/motion';
import { uid, validMeter, type SectionChange } from '@/lib/model-core';
import { COMMON_METERS, meterRelation, stateTempo, type MeterRelation } from '@/lib/section-meter';
import { isGradualChange, pieceDuration, tempoPieces, type Run } from '@/lib/section-tempo';
import {
  beatUnitFor,
  nextTempo,
  noteUnitFrom,
  tempoText,
  tempoUnitText,
  tempoWords,
  unitSymbol,
  type Tempo,
} from '@/lib/tempo-unit';
import { numeric } from './ui';
import styles from './section-meter.module.css';

/** Common metres to tap, and a field for any other. */
export function MeterPicker({
  value,
  onChange,
  inherited,
  label = 'Time signature',
}: {
  value: string;
  onChange: (meter: string) => void;
  /** The metre in force anyway, marked while none is chosen. */
  inherited?: string;
  label?: string;
}) {
  const rail = useRef<HTMLDivElement>(null);
  const current = value || inherited;
  const common = (COMMON_METERS as readonly string[]).includes(current ?? '');
  const [draft, setDraft] = useState(common ? '' : (current ?? ''));
  // Going back to the inherited metre empties the typed field too.
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    if (!value) setDraft('');
  }
  const invalid = !!draft.trim() && !validMeter(draft.trim());
  useEffect(() => {
    const active = rail.current?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!rail.current || !active) return;
    rail.current.scrollLeft =
      active.offsetLeft - (rail.current.clientWidth - active.offsetWidth) / 2;
  }, []);
  return (
    <div className={styles.meter}>
      <div ref={rail} className={styles.rail} role="group" aria-label={label}>
        {COMMON_METERS.map((meter) => (
          <button
            key={meter}
            type="button"
            aria-pressed={current === meter}
            data-inherited={!value && current === meter ? 'true' : undefined}
            onClick={() => {
              setDraft('');
              onChange(meter);
            }}
          >
            {meter}
          </button>
        ))}
      </div>
      <input
        aria-label={`Other ${label.toLowerCase()}`}
        placeholder="Other"
        inputMode="text"
        maxLength={5}
        value={draft}
        aria-invalid={invalid}
        onChange={(event) => {
          const next = event.target.value;
          setDraft(next);
          if (next.trim() && validMeter(next.trim())) onChange(next.trim());
        }}
      />
      {invalid && <span role="alert">Write it like 7/4 or 10/8.</span>}
    </div>
  );
}

/** Which of two things holds into a metre with another beat: the beat, or the notes. */
export function RelationChoice({
  before,
  meter,
  value,
  onChange,
}: {
  before: Tempo;
  meter: string;
  value?: MeterRelation;
  onChange: (relation: MeterRelation) => void;
}) {
  const chosen = value ?? meterRelation(before, meter);
  if (!meterRelation(before, meter)) return null;
  const from = beatUnitFor(before.meter);
  const beat = beatUnitFor(meter);
  return (
    <div className={styles.choice} role="group" aria-label={`From ${before.meter} into ${meter}`}>
      {(['notes', 'beat'] as const).map((relation) => {
        const tempo = nextTempo(before, {
          meter,
          tempoUnit: relation === 'beat' ? beat : noteUnitFrom(before),
        });
        return (
          <button
            key={relation}
            type="button"
            aria-pressed={chosen === relation}
            aria-label={`${relation === 'beat' ? 'Same beat' : 'Same quavers'}${
              tempo.bpm ? `, ${tempoWords(tempo)}` : ''
            }`}
            onClick={() => onChange(relation)}
          >
            {relation === 'beat' ? 'Same beat' : 'Same quavers'}
            <small>
              {relation === 'beat' && from && beat
                ? `${unitSymbol(from)} = ${unitSymbol(beat)}`
                : '♪ = ♪'}
            </small>
          </button>
        );
      })}
    </div>
  );
}

/** Whether a tempo or a metre is for this section or carries on. */
export function ScopeChoice({
  label,
  value,
  onChange,
}: {
  label: string;
  value: 'section' | 'following';
  onChange: (scope: 'section' | 'following') => void;
}) {
  return (
    <div className={styles.choice} role="group" aria-label={label}>
      <button type="button" aria-pressed={value === 'section'} onClick={() => onChange('section')}>
        This section
      </button>
      <button
        type="button"
        aria-pressed={value === 'following'}
        onClick={() => onChange('following')}
      >
        From here
      </button>
    </div>
  );
}

/** Whether a change says anything: one with nothing set is dropped on Done. */
export const saysSomething = ({ meter, bpm, note }: SectionChange) =>
  Boolean(meter || bpm || note.trim());

/** Whether a change alters what is counted, and so could carry on into the next section. */
export const changesTiming = ({ meter, bpm }: SectionChange) => Boolean(meter || bpm);

function changeTitle(change: SectionChange) {
  if (change.toBar === undefined) return `Bar ${change.bar}`;
  return `Bar ${change.bar} → ${change.toBar === 'end' ? 'End' : `Bar ${change.toBar}`}`;
}

function changeSummary(change: SectionChange, before: Tempo) {
  const { meter, bpm, note, tempoUnit } = change;
  const tempo = nextTempo(before, { meter, bpm, tempoUnit });
  const bpmPart = bpm
    ? change.toBar !== undefined
      ? `Gradual to ${tempoText(tempo)}`
      : tempoText(tempo)
    : '';
  return [meter, bpmPart, note.trim()].filter(Boolean).join(' · ');
}

/** Build preview runs for a section's current draft changes, for the contour graph. */
function previewRuns(start: Tempo, changes: readonly SectionChange[], bars: number): Run[] {
  let current = start;
  const runs: Run[] = [{ ...current, offset: 0 }];
  for (const change of [...changes].sort((a, b) => a.bar - b.bar)) {
    if (change.bar > bars) break;
    const startOff = change.bar - 1;
    const last = runs.at(-1)!;
    if (last.endBpm !== undefined) {
      if (last.endOffset !== undefined && startOff < last.endOffset) {
        if (startOff === last.offset) {
          current = { bpm: last.bpm, meter: last.meter, ...(last.unit && { unit: last.unit }) };
          runs.pop();
        } else {
          const frac = (startOff - last.offset) / (last.endOffset - last.offset);
          const midBpm = last.bpm + (last.endBpm - last.bpm) * frac;
          last.endBpm = midBpm;
          last.endOffset = startOff;
          current = { bpm: midBpm, meter: last.meter, ...(last.unit && { unit: last.unit }) };
        }
      } else if (last.endOffset !== undefined && startOff > last.endOffset) {
        runs.push({ ...current, offset: last.endOffset });
      }
    } else if (last.offset === startOff) {
      runs.pop();
    }
    if (isGradualChange(change) && current.bpm > 0) {
      const startTempo = change.meter
        ? nextTempo(current, { meter: change.meter, tempoUnit: change.tempoUnit })
        : current;
      const target = nextTempo(current, change);
      const endOff = change.toBar === 'end' ? bars : Math.min(bars, change.toBar - 1);
      if (endOff <= startOff) {
        current = target;
        runs.push({ ...current, offset: startOff });
      } else {
        runs.push({ ...startTempo, offset: startOff, endBpm: target.bpm, endOffset: endOff });
        current = target;
      }
    } else {
      current = nextTempo(current, change);
      runs.push({ ...current, offset: startOff });
    }
  }
  const tail = runs.at(-1);
  if (tail && tail.endBpm !== undefined && tail.endOffset !== undefined && tail.endOffset < bars) {
    runs.push({ ...current, offset: tail.endOffset });
  }
  return runs;
}

/** Live tempo contour graph with start and end tempos marked directly on the graph. */
function TempoContour({
  start,
  changes,
  bars,
}: {
  start: Tempo;
  changes: readonly SectionChange[];
  bars: number;
}) {
  const { points, totalSeconds, startBpm, endBpm } = useMemo(() => {
    const runs = previewRuns(start, changes, bars);
    const pieces = tempoPieces(runs, bars);
    const pts: { x: number; bpm: number }[] = [];
    let off = 0;
    let total = 0;
    for (const piece of pieces) {
      total += pieceDuration(piece);
      if (!pts.length || Math.abs(pts.at(-1)!.bpm - piece.bpm) > 0.05) {
        pts.push({ x: off, bpm: piece.bpm });
      }
      off += piece.bars;
      pts.push({ x: off, bpm: piece.endBpm });
    }
    if (!pts.length) {
      pts.push({ x: 0, bpm: start.bpm }, { x: bars, bpm: start.bpm });
    }
    return {
      points: pts,
      totalSeconds: total,
      startBpm: Math.round(pts[0].bpm),
      endBpm: Math.round(pts.at(-1)!.bpm),
    };
  }, [start, changes, bars]);

  const bpms = points.map((p) => p.bpm);
  const lo = Math.min(...bpms);
  const hi = Math.max(...bpms);
  const pad = Math.max(8, (hi - lo) * 0.25);
  const minB = lo - pad;
  const maxB = hi + pad;
  const xOf = (b: number) => 12 + (b / Math.max(1, bars)) * 276;
  const yOf = (bpm: number) => 56 - ((bpm - minB) / Math.max(1, maxB - minB)) * 34;

  const d = points
    .map((p, i) => `${i ? 'L' : 'M'}${xOf(p.x).toFixed(1)},${yOf(p.bpm).toFixed(1)}`)
    .join(' ');
  const area = `${d} L${xOf(bars).toFixed(1)},60 L${xOf(0).toFixed(1)},60 Z`;
  const gridStep = bars > 16 ? 4 : bars > 8 ? 2 : 1;
  const gridBars: number[] = [];
  for (let b = 0; b <= bars; b += gridStep) gridBars.push(b);
  if (gridBars.at(-1) !== bars) gridBars.push(bars);

  const first = points[0];
  const last = points.at(-1)!;
  const firstY = yOf(first.bpm);
  const lastY = yOf(last.bpm);

  return (
    <div className={styles.contour}>
      <svg
        className={styles.contourSvg}
        viewBox="0 0 300 66"
        role="img"
        aria-label={`Tempo contour from ${startBpm} to ${endBpm} BPM across ${bars} bars`}
      >
        {gridBars.map((b) => (
          <line
            key={b}
            x1={xOf(b)}
            y1={14}
            x2={xOf(b)}
            y2={60}
            stroke="rgba(255,255,255,0.08)"
            strokeWidth={1}
          />
        ))}
        <path d={area} fill="rgba(185, 151, 232, 0.12)" />
        <path
          d={d}
          fill="none"
          stroke="var(--role-chorus, #b997e8)"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {points.map((p, i) => (
          <circle
            key={i}
            cx={xOf(p.x)}
            cy={yOf(p.bpm)}
            r={i === 0 || i === points.length - 1 ? 3.5 : 2.5}
            fill="var(--role-chorus, #b997e8)"
          />
        ))}
        <text
          x={xOf(0)}
          y={Math.max(11, firstY - 7)}
          textAnchor="start"
          className={styles.contourStart}
        >
          {startBpm}
        </text>
        <text
          x={xOf(bars)}
          y={Math.max(11, lastY - 7)}
          textAnchor="end"
          className={styles.contourEnd}
        >
          {endBpm}
        </text>
      </svg>
      <div className={styles.contourMeta}>
        <span>Bar 1 · {startBpm} BPM</span>
        <span>~{totalSeconds.toFixed(1)}s</span>
        <span>End · {endBpm} BPM</span>
      </div>
    </div>
  );
}

/** Changes part-way through a section: a bar of 2/4, a new tempo, gradual ramps, half-time feel. */
export function SectionChanges({
  changes,
  start,
  bars,
  onChange,
}: {
  changes: readonly SectionChange[];
  /** The tempo and metre at bar 1. */
  start: Tempo;
  bars: number | null;
  onChange: (changes: SectionChange[]) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const max = bars ?? 999;
  const ordered = [...changes].sort((a, b) => a.bar - b.bar);
  const rows = ordered.map((change, i) => ({
    change,
    before: ordered.slice(0, i).reduce(nextTempo, start),
  }));
  const update = (id: string, patch: Partial<SectionChange>) =>
    onChange(changes.map((change) => (change.id === id ? { ...change, ...patch } : change)));
  const free = () => {
    const used = new Set(changes.map((change) => change.bar));
    for (let bar = Math.max(2, (ordered.at(-1)?.bar ?? 1) + 1); bar <= max; bar++)
      if (!used.has(bar)) return bar;
    for (let bar = 1; bar <= max; bar++) if (!used.has(bar)) return bar;
    return null;
  };
  const showContour = start.bpm > 0 && changes.some((c) => Boolean(c.bpm));
  const contourBars =
    bars ?? Math.max(8, ...changes.map((c) => (typeof c.toBar === 'number' ? c.toBar : c.bar)));

  return (
    <div className={styles.changes}>
      {showContour && <TempoContour start={start} changes={changes} bars={contourBars} />}
      <div className={styles.head}>
        <span id="section-changes">Changes inside this section</span>
        <button
          type="button"
          disabled={free() === null || changes.length >= 100}
          onClick={() => {
            const bar = free();
            if (bar === null) return;
            const id = uid();
            onChange([...changes, { id, bar, bpm: null, meter: '', note: '' }]);
            setOpenId(id);
          }}
        >
          <Plus size={15} aria-hidden="true" />
          Add change
        </button>
      </div>
      {rows.length > 0 && (
        <ul aria-labelledby="section-changes">
          {rows.map(({ change, before }) => {
            const open = change.id === openId;
            const summary = changeSummary(change, before);
            return (
              <li key={change.id}>
                <div className={styles.change}>
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setOpenId(open ? null : change.id)}
                  >
                    <strong>{changeTitle(change)}</strong>
                    <span>{summary || 'Choose what changes'}</span>
                    {open ? (
                      <ChevronUp size={15} aria-hidden="true" />
                    ) : (
                      <ChevronDown size={15} aria-hidden="true" />
                    )}
                  </button>
                  <button
                    type="button"
                    className={styles.remove}
                    aria-label={`Remove the change at bar ${change.bar}`}
                    onClick={() => onChange(changes.filter((item) => item.id !== change.id))}
                  >
                    <X size={16} aria-hidden="true" />
                  </button>
                </div>
                {open && (
                  <ChangeFields
                    change={change}
                    before={before}
                    bars={bars}
                    max={max}
                    taken={changes.filter((c) => c.id !== change.id).map((c) => c.bar)}
                    onChange={(patch) => update(change.id, patch)}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function ChangeFields({
  change,
  before,
  bars,
  max,
  taken,
  onChange,
}: {
  change: SectionChange;
  before: Tempo;
  bars: number | null;
  max: number;
  taken: number[];
  onChange: (patch: Partial<SectionChange>) => void;
}) {
  const [bpm, setBpm] = useState(String(change.bpm ?? ''));
  // Opened near the foot of a short sheet, its controls would be out of sight.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    root.current?.scrollIntoView({
      block: 'nearest',
      behavior: prefersReducedMotion() ? 'instant' : 'smooth',
    });
  }, []);
  // A typed BPM stores its own unit, so the choice is kept here for when it is cleared.
  const [relation, setRelation] = useState(() =>
    change.bpm ? undefined : meterRelation(before, change.meter, change.tempoUnit),
  );
  const { inherited } = stateTempo(before, { meter: change.meter, bpm: null, relation });
  const state = (meter: string, value: number | null, holds = relation) => {
    const { tempoUnit } = stateTempo(before, { meter, bpm: value, relation: holds });
    onChange({ meter, bpm: value, tempoUnit });
  };

  const gradual = change.toBar !== undefined;
  const minStartBar = gradual ? 1 : 2;
  const stepStart = (delta: number) => {
    let bar = change.bar + delta;
    while (taken.includes(bar)) bar += delta;
    return bar >= minStartBar && bar <= max ? bar : null;
  };

  // Arrival target stepper for gradual ramps: bar+1 .. bars, then 'end'.
  const arriveLimit = bars ?? Math.max(max, change.bar + 1);
  const arriveNum = change.toBar === 'end' ? arriveLimit + 1 : (change.toBar ?? arriveLimit + 1);
  const canStepArriveDown = gradual && arriveNum > change.bar + 1;
  const canStepArriveUp = gradual && change.toBar !== 'end';
  const stepArrive = (delta: number) => {
    const next = arriveNum + delta;
    if (next <= change.bar) return;
    if (next > arriveLimit) onChange({ toBar: 'end' });
    else onChange({ toBar: next });
  };

  const setGradual = (on: boolean) => {
    if (!on) {
      // Instant jump starts at bar 2+ (bar 1's tempo is the section's own BPM).
      const nextBar = change.bar < 2 ? Math.min(max, stepStart(1) ?? 2) : change.bar;
      onChange({ toBar: undefined, bar: nextBar });
    } else {
      const defaultTo: number | 'end' = bars && change.bar < bars ? bars : 'end';
      onChange({ toBar: defaultTo });
    }
  };

  const arriveLabel = change.toBar === 'end' ? 'End' : `Bar ${change.toBar}`;
  const invalid = !!bpm.trim() && !numeric(bpm);
  const unitLabel = tempoUnitText(inherited.meter, inherited.unit);

  return (
    <div ref={root} className={styles.fields}>
      {before.bpm > 0 && (
        <div className={styles.choice} role="group" aria-label="Tempo transition style">
          <button type="button" aria-pressed={!gradual} onClick={() => setGradual(false)}>
            Jump
          </button>
          <button type="button" aria-pressed={gradual} onClick={() => setGradual(true)}>
            Gradual
          </button>
        </div>
      )}
      <div className={styles.pair}>
        <div
          className={styles.stepper}
          role="group"
          aria-label={gradual ? 'Bar the ramp starts at' : 'Bar the change starts at'}
        >
          <button
            type="button"
            aria-label="One bar earlier"
            disabled={stepStart(-1) === null}
            onClick={() => {
              const next = stepStart(-1)!;
              onChange({ bar: next });
            }}
          >
            <Minus size={16} aria-hidden="true" />
          </button>
          <span aria-live="polite">{gradual ? `From ${change.bar}` : `Bar ${change.bar}`}</span>
          <button
            type="button"
            aria-label="One bar later"
            disabled={stepStart(1) === null}
            onClick={() => {
              const next = stepStart(1)!;
              const patch: Partial<SectionChange> = { bar: next };
              if (gradual && typeof change.toBar === 'number' && change.toBar <= next) {
                patch.toBar = next >= arriveLimit ? 'end' : next + 1;
              }
              onChange(patch);
            }}
          >
            <Plus size={16} aria-hidden="true" />
          </button>
        </div>
        {gradual ? (
          <div className={styles.stepper} role="group" aria-label="Bar the target tempo arrives on">
            <button
              type="button"
              aria-label="Arrive one bar earlier"
              disabled={!canStepArriveDown}
              onClick={() => stepArrive(-1)}
            >
              <Minus size={16} aria-hidden="true" />
            </button>
            <span aria-live="polite">At {arriveLabel}</span>
            <button
              type="button"
              aria-label="Arrive one bar later"
              disabled={!canStepArriveUp}
              onClick={() => stepArrive(1)}
            >
              <Plus size={16} aria-hidden="true" />
            </button>
          </div>
        ) : (
          <label className={styles.bpm}>
            <span>{unitLabel}</span>
            <input
              aria-label={`Tempo from bar ${change.bar}, ${tempoUnitText(inherited.meter, inherited.unit, true)}`}
              inputMode="decimal"
              maxLength={6}
              placeholder={inherited.bpm ? String(inherited.bpm) : '—'}
              value={bpm}
              aria-invalid={invalid}
              onChange={(event) => {
                setBpm(event.target.value);
                state(change.meter, numeric(event.target.value));
              }}
            />
          </label>
        )}
      </div>
      {gradual && (
        <label className={styles.targetBpm}>
          <span>
            {change.toBar === 'end'
              ? `Reach ${unitLabel} at end of section`
              : `Reach ${unitLabel} on bar ${change.toBar} beat 1`}
          </span>
          <input
            aria-label={`Target tempo reaching ${arriveLabel}, ${tempoUnitText(inherited.meter, inherited.unit, true)}`}
            inputMode="decimal"
            maxLength={6}
            placeholder={inherited.bpm ? String(inherited.bpm) : '—'}
            value={bpm}
            aria-invalid={invalid}
            onChange={(event) => {
              setBpm(event.target.value);
              state(change.meter, numeric(event.target.value));
            }}
          />
        </label>
      )}
      <MeterPicker
        value={change.meter}
        inherited={before.meter}
        label={`Time signature from bar ${change.bar}`}
        onChange={(meter) => state(meter === before.meter ? '' : meter, change.bpm)}
      />
      {change.meter && !change.bpm && (
        <RelationChoice
          before={before}
          meter={change.meter}
          value={relation}
          onChange={(next) => {
            setRelation(next);
            state(change.meter, null, next);
          }}
        />
      )}
      <input
        className={styles.note}
        aria-label={`Note at bar ${change.bar}`}
        placeholder={gradual ? 'Note, e.g. Build on floor tom' : 'Note, e.g. Half-time feel'}
        maxLength={300}
        value={change.note}
        onChange={(event) => onChange({ note: event.target.value })}
      />
    </div>
  );
}
