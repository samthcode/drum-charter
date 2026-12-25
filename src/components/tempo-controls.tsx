'use client';

import { useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { usePreferences } from './preferences';
import { useTapTempo } from './tap-tempo';
import { numeric } from './ui';
import styles from './tempo-controls.module.css';

/** The section page only changes its draft. The song page commits on blur or a step. */
export function TempoControls({
  value,
  placeholder,
  onChange,
  onCommit,
  tap,
  label = 'Tempo',
  barsAt,
  counting,
}: {
  value: string;
  placeholder?: number | null;
  onChange: (value: string) => void;
  onCommit?: (value: string) => void;
  tap: ReturnType<typeof useTapTempo>;
  label?: string;
  /** What the bar counts come to at another tempo, shown before ½× or 2× is pressed. */
  barsAt?: (bpm: number) => string | null;
  /** The beat to tap, when it is not the plain one: `dotted crotchet`. */
  counting?: string;
}) {
  const { prefs } = usePreferences();
  const count = tap.measurement.taps.length;
  const bpm = numeric(value) ?? placeholder ?? 120;
  const invalid = !!value.trim() && !numeric(value);
  function step(delta: number) {
    tap.reset();
    const next = String(Math.min(999, Math.max(1, Math.round((bpm + delta) * 100) / 100)));
    onChange(next);
    onCommit?.(next);
  }
  const current = numeric(value) ?? placeholder;
  // Halving 123.05 has to round, so doubling it again goes back to the number it came from.
  const [last, setLast] = useState<{ from: number; to: number; factor: number } | null>(null);
  const scaled = (factor: number, sign: string, name: string) => {
    const back = last && current === last.to && factor * last.factor === 1;
    const next = back ? last.from : current ? Math.round(current * factor * 100) / 100 : null;
    const usable = next !== null && next >= 1 && next <= 999;
    const bars = usable && barsAt?.(next);
    return (
      <button
        type="button"
        className={styles.scale}
        disabled={!usable}
        aria-label={[usable ? `${name}, ${next} BPM` : name, bars].filter(Boolean).join(', ')}
        onClick={() => {
          if (!usable || !current) return;
          setLast({ from: current, to: next, factor });
          tap.reset();
          onChange(String(next));
          onCommit?.(String(next));
        }}
      >
        {sign}
        {usable && <small>{[next, bars].filter(Boolean).join(' · ')}</small>}
      </button>
    );
  };
  return (
    <div className={styles.controls}>
      <div className={styles.stepper}>
        <button
          type="button"
          aria-label="Decrease tempo"
          onClick={() => step(-1)}
          disabled={bpm <= 1}
        >
          <Minus size={19} />
        </button>
        <input
          aria-label={label}
          inputMode="decimal"
          placeholder={placeholder ? String(placeholder) : '—'}
          maxLength={6}
          value={value}
          aria-invalid={invalid}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => {
            tap.reset();
            onChange(event.target.value);
          }}
          onBlur={() => onCommit?.(value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter') {
              event.preventDefault();
              event.currentTarget.blur();
            }
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
              event.preventDefault();
              step(event.key === 'ArrowUp' ? 1 : -1);
            }
          }}
        />
        <button
          type="button"
          aria-label="Increase tempo"
          onClick={() => step(1)}
          disabled={bpm >= 999}
        >
          <Plus size={19} />
        </button>
      </div>
      {invalid && <span role="alert">Enter a BPM above 0 and up to 999.</span>}
      <div className={styles.tapRow}>
        {scaled(0.5, '½×', 'Half the tempo')}
        <button type="button" className={styles.tap} onClick={tap.tap}>
          Tap BPM
          {counting && count === 0 && <span>{counting}s</span>}
          {count > 0 && (
            <span aria-live="polite">
              {count < prefs.tapCount
                ? `${count} of ${prefs.tapCount}`
                : `${tap.measurement.bpm} BPM`}
            </span>
          )}
        </button>
        {scaled(2, '2×', 'Double the tempo')}
      </div>
    </div>
  );
}
