'use client';
import { Minus, Plus, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { editBar, type SectionBar } from '@/lib/section-bars';
import { displayBpm } from '@/lib/section-tempo';
import type { SectionChange } from '@/lib/model-core';
import { tempoUnitText, type Tempo } from '@/lib/tempo-unit';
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
  const target = ramp?.bpm ?? displayBpm(here.bpm);
  const base = from === 1 && !ramp && !tempos.some((c) => c.bar === 1);
  const last = Math.min(count + 1, tempos.find((c) => c.bar > from)?.bar ?? Infinity);
  // A later BPM can interrupt a stored ramp. Edit its audible span without
  // moving or replacing the interruption, or silently extending the ramp.
  const stop = Math.min(last, arrival);
  const interrupted = !!ramp && stop < arrival;
  const previous = tempos.findLast((c) => c.bar < from);
  const existing = changes.find((c) => c.bar === from);
  const incoming = from === 1 ? start.bpm : bars[from - 2].endBpm;
  const canRamp = incoming > 0 && (!!existing || changes.length < 100);
  const limit = changes.length >= 100 && !existing && !base;
  const clear = (list: SectionChange[]) =>
    editBar(list, from, {
      bpm: null,
      toBar: undefined,
      ...(!existing?.meter && { tempoUnit: undefined }),
    });
  function apply(value: number) {
    if (base) onStart(value);
    else if (!limit) onChange(editBar(changes, from, { bpm: value }));
  }
  function gradual() {
    if (ramp || !canRamp) return;
    const end = Math.min(last, count + 1);
    onChange(editBar(changes, from, { bpm: target, toBar: end > count ? 'end' : end }));
  }
  function jump() {
    if (!ramp) return;
    if (from === 1) {
      onChange(clear(changes));
      onStart(target);
    } else onChange(editBar(changes, from, { toBar: undefined }));
  }
  function move(next: number) {
    if (!ramp || next === from || next <= (previous?.bar ?? 0) || next >= stop) return;
    onChange(
      editBar(clear(changes), next, {
        bpm: ramp.bpm,
        toBar: until,
        ...(!ramp.meter && ramp.tempoUnit && { tempoUnit: ramp.tempoUnit }),
      }),
    );
    onSelect(next);
  }
  const handles: Handle[] = [];
  if (ramp && !previous && incoming && incoming === here.bpm) {
    handles.push({
      index: from - 1,
      label: 'Starting BPM',
      value: here.bpm,
      set: (n) => onStart(n),
    });
  }
  if (target && !limit)
    handles.push({
      index: ramp ? stop - 1 : from - 1,
      ...(interrupted && {
        position: bars[stop - 2].endBpm,
        sensitivity: (arrival - from) / (stop - from),
      }),
      label: ramp ? 'Target BPM' : 'Tempo at bar ' + from,
      value: target,
      set: apply,
    });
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
                <option key={i} value={i + 1} disabled={i + 1 <= (previous?.bar ?? 0)}>
                  Bar {i + 1}
                </option>
              ))}
            </select>
            <strong>
              {displayBpm(here.bpm)} → {target}
            </strong>
            <select
              aria-label="Ramp arrives at"
              value={arrival}
              onChange={(e) => {
                const end = Number(e.target.value);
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
                onClick={() => (base ? onStart(null) : onChange(clear(changes)))}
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
        onChange={apply}
        disabled={limit}
        label={(ramp ? 'Target ' : '') + tempoUnitText(here.meter, here.unit)}
      />
      <div className={styles.choice}>
        {ramp && (
          <button type="button" onClick={() => onChange(clear(changes))}>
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
    </>
  );
  return { handles, controls };
}

function BpmInput({
  value,
  onChange,
  label,
  disabled,
}: {
  value: number;
  onChange: (n: number) => void;
  label: string;
  disabled: boolean;
}) {
  // Applying each digit can shrink an automatic count past the bar being edited.
  const [typed, setTyped] = useState<string | null>(null);
  function step(delta: number) {
    setTyped(null);
    onChange(Math.max(1, Math.min(999, displayBpm((value || 120) + delta))));
  }
  return (
    <div className={styles.row}>
      <span>{label}</span>
      <button
        type="button"
        className={styles.round}
        aria-label="Reduce BPM"
        disabled={disabled || value === 1}
        onClick={() => step(-1)}
      >
        <Minus size={17} />
      </button>
      <input
        type="number"
        inputMode="decimal"
        step="any"
        min={0.01}
        max={999}
        aria-label={label}
        placeholder="—"
        disabled={disabled}
        value={typed ?? (value || '')}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setTyped(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
        onBlur={(e) => {
          const input = e.currentTarget;
          if (typed !== null && input.validity.valid && input.valueAsNumber > 0)
            onChange(input.valueAsNumber);
          setTyped(null);
        }}
      />
      <button
        type="button"
        className={styles.round}
        aria-label="Increase BPM"
        disabled={disabled || value >= 999}
        onClick={() => step(1)}
      >
        <Plus size={17} />
      </button>
    </div>
  );
}
