'use client';

import { useRef, useState } from 'react';
import { emptyTapTempo, recordTempoTap, type TapTempoState } from '@/lib/tap-tempo';
import { usePreferences } from './preferences';

/** One measurement is shared by the ribbon and drawer, and becomes one undo step. */
export function useTapTempo(onBpm: (value: number, remember: boolean) => void) {
  const { prefs } = usePreferences();
  const [measurement, setMeasurement] = useState(emptyTapTempo);
  const current = useRef(measurement),
    firstChange = useRef(true);
  function reset() {
    current.current = emptyTapTempo();
    firstChange.current = true;
    setMeasurement(current.current);
  }
  function tap() {
    const next = recordTempoTap(current.current, performance.now(), prefs.tapCount);
    if (next === current.current) return;
    if (next.taps.length === 1) firstChange.current = true;
    const changed = next.bpm !== null && next.bpm !== current.current.bpm;
    current.current = next;
    setMeasurement(next);
    if (changed) {
      onBpm(next.bpm!, firstChange.current);
      firstChange.current = false;
    }
  }
  return { measurement, tap, reset };
}

export function TempoTapButton({
  bpm,
  measurement,
  onTap,
  large = false,
}: {
  bpm: number | null;
  measurement: TapTempoState;
  onTap: () => void;
  large?: boolean;
}) {
  const { prefs } = usePreferences();
  const target = prefs.tapCount;
  const count = measurement.taps.length;
  const hint =
    count > 0 && count < target
      ? `${count} of ${target} taps`
      : large
        ? 'Tap along to the preview'
        : 'Tap BPM';
  return (
    <button type="button" className={`tempo-tap ${large ? 'tempo-tap-large' : ''}`} onClick={onTap}>
      <span className="sr-only">Tap tempo, </span>
      <span className="tempo-tap-value">
        <strong>{bpm ?? '—'}</strong> <small>BPM</small>
      </span>{' '}
      <small>{hint}</small>
      {large && (
        <span className="tempo-tap-beats" aria-hidden="true">
          {Array.from({ length: target }, (_, beat) => (
            <i key={beat} data-lit={count >= target || beat < count} />
          ))}
        </span>
      )}
    </button>
  );
}
