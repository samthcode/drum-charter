'use client';
import { Minus, Plus, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { barChange, barBpm, barTempoReading, editBar, type SectionBar } from '@/lib/section-bars';
import type { SectionChange } from '@/lib/model-core';
import { tempoBeats, tempoText, tempoUnitText, type Tempo } from '@/lib/tempo-unit';
import type { Handle } from './bar-strip';
import styles from './section-bars.module.css';

type Props = {
  start: Tempo;
  bars: SectionBar[];
  bar: number;
  changes: SectionChange[];
  onChange: (changes: SectionChange[]) => void;
  onStart: (bpm: number | null) => void;
  onSelect: (bar: number) => void;
  onRevealTarget: () => void;
  stated: boolean;
};

/** When moving through a ramp keep its endpoints editable until the arrival bar, where a new ramp can start. */
export function barTempo({
  bars,
  bar,
  start,
  changes,
  onChange,
  onStart,
  onSelect,
  onRevealTarget,
  stated,
}: Props) {
  const count = bars.length;
  const tempos = changes.filter((c) => c.bpm).sort((a, b) => a.bar - b.bar);
  const active = tempos.findLast((c) => c.bar <= bar);
  const ramp = active?.toBar && (active.toBar === 'end' || active.toBar > bar) ? active : undefined;
  const from = ramp?.bar ?? bar;
  const until = ramp?.toBar;
  const arrival = typeof until === 'number' ? Math.min(until, count + 1) : count + 1;
  const here = bars[from - 1];
  // A carried pulse may be stored in a different unit from the one counted
  // in this metre. Edit the displayed number without changing the stored pulse.
  const reading = barTempoReading(here);
  const { factor } = reading;
  const rawTarget = ramp?.bpm ?? here.bpm;
  const target = barTempoReading({ ...here, bpm: rawTarget }).bpm;
  const max = barBpm(999 * factor);
  const stored = (value: number) => Math.min(999, value / factor);
  const base = from === 1 && !ramp && !tempos.some((c) => c.bar === 1);
  const last = Math.min(count + 1, tempos.find((c) => c.bar > from)?.bar ?? Infinity);
  // A later BPM can interrupt a stored ramp. Edit its audible span without
  // moving or replacing the interruption, or silently extending the ramp.
  const stop = Math.min(last, arrival);
  const interrupted = !!ramp && stop < arrival;
  const existing = barChange(changes, from, 'bpm');
  const previous = tempos.findLast((c) => c.bar <= from && c !== existing);
  const joinedStart = previous?.bar === from && !previous.toBar ? previous : undefined;
  const incoming = joinedStart?.bpm ?? (from === 1 ? start.bpm : bars[from - 2].endBpm);
  const canRamp = incoming > 0 && (!!existing || changes.length < 100);
  const limit = changes.length >= 100 && !existing && !base;
  // The pulse can be independent of the BPM, particularly at a merged boundary.
  const clear = () => editBar(changes, from, { bpm: null });
  function apply(value: number) {
    if (base) onStart(stored(value));
    else if (!limit) onChange(editBar(changes, from, { bpm: stored(value) }));
  }
  function gradual() {
    if (ramp || !canRamp) return;
    const end = Math.min(last, count + 1);
    onRevealTarget();
    onChange(editBar(changes, from, { bpm: rawTarget, toBar: end > count ? 'end' : end }));
  }
  function jump() {
    if (!ramp) return;
    // Keep the same change and its scope, including a ramp starting on bar 1.
    onChange(editBar(changes, from, { toBar: undefined }));
  }
  // Moving the ramp leaves pulse declarations on their own bars. Playback
  // converts the target at each pulse-only boundary, so undo that conversion
  // when extending the ramp backwards and apply it when shortening it.
  const pulses = changes.filter((c) => c.tempoUnit && !c.meter && (!c.bpm || c === ramp));
  function targetAt(next: number) {
    let bpm = rawTarget;
    for (const { bar: at } of pulses) {
      if (at <= Math.min(from, next) || at > Math.max(from, next)) continue;
      const before = bars[at - 2];
      const after = bars[at - 1];
      const ratio = tempoBeats(after.meter, after.unit) / tempoBeats(before.meter, before.unit);
      bpm *= next < from ? 1 / ratio : ratio;
    }
    return bpm;
  }
  function move(next: number) {
    if (!ramp || next === from || next <= (previous?.bar ?? 0) || next >= stop) return;
    onChange(editBar(clear(), next, { bpm: targetAt(next), toBar: until }));
    onSelect(next);
  }
  const handles: Handle[] = [];
  if (ramp && (!previous || joinedStart) && incoming && incoming === here.bpm) {
    handles.push({
      index: from - 1,
      label: 'Starting BPM',
      value: reading.bpm,
      max,
      position: here.bpm,
      sensitivity: factor,
      set: (n) => {
        if (joinedStart) onChange(editBar(changes, from, { bpm: stored(n) }, joinedStart));
        else onStart(stored(n));
      },
    });
  }
  if (target && !limit)
    handles.push({
      index: ramp ? stop - 1 : from - 1,
      target: !!ramp,
      max,
      position: ramp ? bars[stop - 2].endBpm : here.bpm,
      sensitivity: factor * (interrupted ? (arrival - from) / (stop - from) : 1),
      label: ramp ? 'Target BPM' : 'Tempo at bar ' + from,
      value: target,
      set: apply,
    });
  // Keep earlier joins reachable after selecting a different segment.
  for (const change of tempos) {
    if (!change.toBar || !change.bpm || change.bar > count) continue;
    const index = change.toBar === 'end' ? count : Math.min(change.toBar - 1, count);
    if (
      index < change.bar ||
      handles.some((h) => h.index === index) ||
      tempos.some((c) => c.bar > change.bar && c.bar <= index)
    )
      continue;
    const { factor: unit } = barTempoReading(bars[change.bar - 1]);
    handles.push({
      index,
      label: 'BPM at ' + (index === count ? 'section end' : 'bar ' + (index + 1)),
      max: barBpm(999 * unit),
      value: barBpm(change.bpm * unit),
      position: bars[index - 1].endBpm,
      sensitivity: unit,
      set: (value) =>
        onChange(editBar(changes, change.bar, { bpm: Math.min(999, value / unit) }, change)),
    });
  }
  const controls = (
    <>
      <div className={styles.row}>
        {ramp ? (
          <>
            <select
              aria-label="Ramp starts at"
              value={from}
              onChange={(e) => move(Number(e.target.value))}
            >
              {bars.slice(0, stop - 1).map((_, i) => (
                <option
                  key={i}
                  value={i + 1}
                  disabled={
                    i + 1 !== from && (i + 1 <= (previous?.bar ?? 0) || targetAt(i + 1) > 999)
                  }
                >
                  Bar {i + 1}
                </option>
              ))}
            </select>
            <strong>
              {reading.bpm} → {target}
            </strong>
            <select
              aria-label="Ramp arrives at"
              value={arrival}
              onChange={(e) => {
                const end = Number(e.target.value);
                onRevealTarget();
                onChange(editBar(changes, from, { toBar: end > count ? 'end' : end }));
                if (bar >= end) onSelect(from);
              }}
            >
              {bars.slice(from).map((_, i) => (
                <option key={i} value={from + i + 1} disabled={from + i + 1 > last}>
                  Bar {from + i + 1}
                </option>
              ))}
              <option value={count + 1} disabled={last <= count}>
                End
              </option>
            </select>
          </>
        ) : (
          <>
            <strong>{base ? 'Starting tempo' : 'From bar ' + bar}</strong>
            {((base && stated) || existing?.bpm) && (
              <button
                type="button"
                className={styles.action}
                onClick={() => (base ? onStart(null) : onChange(clear()))}
              >
                <Undo2 size={15} /> Inherit
              </button>
            )}
          </>
        )}
      </div>
      <BpmInput
        key={from + '-' + String(!!ramp)}
        value={target}
        max={max}
        onChange={apply}
        disabled={limit}
        label={(ramp ? 'Target ' : '') + tempoUnitText(here.meter, reading.unit)}
      />
      <div className={styles.choice}>
        {ramp && (
          <button type="button" onClick={() => onChange(clear())}>
            Remove
          </button>
        )}
        <button type="button" aria-pressed={!ramp} onClick={jump}>
          Jump
        </button>
        <button type="button" aria-pressed={!!ramp} disabled={!canRamp} onClick={gradual}>
          Gradual
        </button>
      </div>
      {ramp && existing?.meter && incoming !== here.bpm && (
        <span role="status">Ramp starts at {tempoText(reading)} to carry the incoming tempo.</span>
      )}
    </>
  );
  return { handles, controls };
}

function BpmInput({
  value,
  max,
  onChange,
  label,
  disabled,
}: {
  value: number;
  max: number;
  onChange: (n: number) => void;
  label: string;
  disabled: boolean;
}) {
  // Applying each digit can shrink an automatic count past the bar being edited.
  const [typed, setTyped] = useState<string | null>(null);
  function commit(input: HTMLInputElement) {
    if (typed !== null && input.validity.valid && input.valueAsNumber > 0)
      onChange(input.valueAsNumber);
    setTyped(null);
  }
  function step(delta: number) {
    setTyped(null);
    onChange(Math.max(0.01, Math.min(max, barBpm((value || 120) + delta))));
  }
  return (
    <div className={styles.row}>
      <span>{label}</span>
      <button
        type="button"
        className={styles.round}
        aria-label="Reduce BPM"
        disabled={disabled || value === 0.01}
        onClick={() => step(-1)}
      >
        <Minus size={17} />
      </button>
      <input
        type="number"
        inputMode="decimal"
        step="any"
        min={0.01}
        max={max}
        aria-label={label}
        placeholder="—"
        disabled={disabled}
        value={typed ?? (value || '')}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setTyped(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit(e.currentTarget);
          }
        }}
        onBlur={(e) => commit(e.currentTarget)}
      />
      <button
        type="button"
        className={styles.round}
        aria-label="Increase BPM"
        disabled={disabled || value >= max}
        onClick={() => step(1)}
      >
        <Plus size={17} />
      </button>
    </div>
  );
}
