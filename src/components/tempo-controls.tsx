'use client';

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
}: {
  value: string;
  placeholder?: number | null;
  onChange: (value: string) => void;
  onCommit?: (value: string) => void;
  tap: ReturnType<typeof useTapTempo>;
  label?: string;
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
      <button type="button" className={styles.tap} onClick={tap.tap}>
        Tap BPM
        {count > 0 && (
          <span aria-live="polite">
            {count < prefs.tapCount
              ? `${count} of ${prefs.tapCount}`
              : `${tap.measurement.bpm} BPM`}
          </span>
        )}
      </button>
    </div>
  );
}
