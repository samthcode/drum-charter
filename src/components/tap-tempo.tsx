'use client';

import { useId, useState } from 'react';
import { Check, Hand, RotateCcw } from 'lucide-react';
import { emptyTapTempo, recordTempoTap } from '@/lib/tap-tempo';
import { Button } from './ui';
import styles from './tap-tempo.module.css';

type TempoProps = {
  currentBpm: number | null;
  measurementKey: string;
  onApply: (bpm: number) => void;
};

export function TapTempoControls({ currentBpm, measurementKey, onApply }: TempoProps) {
  const hintId = useId();
  const [measurement, setMeasurement] = useState({
    currentBpm,
    key: measurementKey,
    tempo: emptyTapTempo(),
    applied: false,
  });
  // Manual edits, undo/redo, beat-unit and recording changes start a fresh measurement.
  // Reset during render so returning to an old value cannot resurrect an old suggestion.
  if (measurement.currentBpm !== currentBpm || measurement.key !== measurementKey) {
    setMeasurement({ currentBpm, key: measurementKey, tempo: emptyTapTempo(), applied: false });
  }
  const { taps, bpm } = measurement.tempo;
  function tap() {
    const time = performance.now();
    setMeasurement((previous) => ({
      ...previous,
      tempo: recordTempoTap(previous.tempo, time),
      applied: false,
    }));
  }
  return (
    <div className={`tempo-inline ${styles.controls}`} role="group" aria-label="Tap tempo">
      <Button
        className={styles.tap}
        aria-describedby={hintId}
        onPointerDown={(event) => {
          if (event.button === 0 && event.isPrimary) tap();
        }}
        onKeyDown={(event) => {
          if (event.key === ' ' || event.key === 'Enter') {
            event.preventDefault();
            if (!event.repeat) tap();
          }
        }}
        onKeyUp={(event) => {
          if (event.key === ' ' || event.key === 'Enter') event.preventDefault();
        }}
        onClick={(event) => {
          // Assistive-technology activation has no pointer/key event. Pointer presses
          // are already recorded on onset, rather than waiting for release.
          if (event.detail === 0) tap();
        }}
      >
        <Hand size={15} aria-hidden="true" />
        Tap BPM
      </Button>
      <div className={styles.suggestion} role="status" aria-live="polite" aria-atomic="true">
        {bpm === null ? (
          <span className={styles.progress}>
            {taps.length === 0
              ? 'Tap 4 beats'
              : taps.length < 4
                ? `${taps.length} of 4 taps`
                : 'Keep tapping'}
          </span>
        ) : (
          <Button
            className={styles.apply}
            aria-label={measurement.applied ? `Applied ${bpm} BPM` : `Use ${bpm} BPM`}
            aria-disabled={measurement.applied}
            onClick={() => {
              if (measurement.applied) return;
              setMeasurement((previous) => ({ ...previous, currentBpm: bpm, applied: true }));
              if (bpm !== currentBpm) onApply(bpm);
            }}
          >
            {measurement.applied && <Check size={13} aria-hidden="true" />}
            <span className={measurement.applied ? styles.appliedLabel : undefined}>
              {measurement.applied ? 'Applied' : 'Use'}{' '}
            </span>
            <span>
              {bpm}
              <span className={styles.unit}> BPM</span>
            </span>
          </Button>
        )}
      </div>
      <Button
        kind="ghost"
        className={styles.reset}
        title="Reset taps"
        aria-label="Reset taps"
        disabled={!taps.length}
        onClick={() =>
          setMeasurement({
            currentBpm,
            key: measurementKey,
            tempo: emptyTapTempo(),
            applied: false,
          })
        }
      >
        <RotateCcw size={14} aria-hidden="true" />
      </Button>
      <span className="sr-only" id={hintId}>
        Tap at least four beats. You can also press Space or Enter while this button is focused.
        Keep tapping for a steadier estimate. Click the suggestion to apply it. After a pause, the
        next tap starts a new measurement.
      </span>
    </div>
  );
}
