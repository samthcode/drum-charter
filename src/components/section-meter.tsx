'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Minus, Plus, X } from 'lucide-react';
import { prefersReducedMotion } from '@/lib/motion';
import { uid, validMeter, type SectionChange } from '@/lib/model-core';
import { COMMON_METERS, meterRelation, stateTempo, type MeterRelation } from '@/lib/section-meter';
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

function changeSummary(change: SectionChange, before: Tempo) {
  const { meter, bpm, note, tempoUnit } = change;
  const tempo = nextTempo(before, { meter, bpm, tempoUnit });
  return [meter, bpm && tempoText(tempo), note.trim()].filter(Boolean).join(' · ');
}

/** Changes part-way through a section: a bar of 2/4, a new tempo, half-time from bar 5. */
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
    for (let bar = 2; bar <= max; bar++) if (!used.has(bar)) return bar;
    return null;
  };
  return (
    <div className={styles.changes}>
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
                    <strong>Bar {change.bar}</strong>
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
  max,
  taken,
  onChange,
}: {
  change: SectionChange;
  before: Tempo;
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
  const step = (delta: number) => {
    let bar = change.bar + delta;
    while (taken.includes(bar)) bar += delta;
    return bar >= 2 && bar <= max ? bar : null;
  };
  const invalid = !!bpm.trim() && !numeric(bpm);
  return (
    <div ref={root} className={styles.fields}>
      <div className={styles.pair}>
        <div className={styles.stepper} role="group" aria-label="Bar the change starts at">
          <button
            type="button"
            aria-label="One bar earlier"
            disabled={step(-1) === null}
            onClick={() => onChange({ bar: step(-1)! })}
          >
            <Minus size={16} aria-hidden="true" />
          </button>
          <span aria-live="polite">Bar {change.bar}</span>
          <button
            type="button"
            aria-label="One bar later"
            disabled={step(1) === null}
            onClick={() => onChange({ bar: step(1)! })}
          >
            <Plus size={16} aria-hidden="true" />
          </button>
        </div>
        <label className={styles.bpm}>
          <span>{tempoUnitText(inherited.meter, inherited.unit)}</span>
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
      </div>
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
        placeholder="Note, e.g. Half-time feel"
        maxLength={300}
        value={change.note}
        onChange={(event) => onChange({ note: event.target.value })}
      />
    </div>
  );
}
