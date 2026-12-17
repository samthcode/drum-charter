'use client';

import { useState } from 'react';
import { beatsPerBar } from '@/lib/count-in';
import type { SectionTimingDraft } from '@/lib/sheet';
import { useTapTempo } from './tap-tempo';
import { TempoControls } from './tempo-controls';
import { numeric } from './ui';
import styles from './tempo-controls.module.css';

export function SectionTiming({
  initial,
  inferredDelay,
  inherited,
  meter,
  onDone,
  formId,
}: {
  initial: SectionTimingDraft;
  inferredDelay?: number;
  inherited: number | null;
  meter: string;
  onDone: (timing: SectionTimingDraft) => void;
  formId: string;
}) {
  const [value, setValue] = useState(String(initial.bpm ?? ''));
  const [scope, setScope] = useState(initial.bpmScope ?? (initial.bpm ? 'following' : 'section'));
  const [late, setLate] = useState(!!initial.vocalDelayBeats || !!inferredDelay);
  const [pickup, setPickup] = useState(
    String(initial.vocalDelayBeats ?? initial.pickupBeats ?? ''),
  );
  const offset = pickup.trim() ? Number(pickup) : undefined;
  const tap = useTapTempo((next) => setValue(String(next)));
  const invalidPickup = !!pickup.trim() && !(Number(pickup) >= 0 && Number(pickup) <= 16);
  const bpm = numeric(value);
  return (
    <form
      id={formId}
      className={styles.timing}
      onSubmit={(event) => {
        event.preventDefault();
        if (invalidPickup || (value.trim() && !bpm)) {
          event.currentTarget.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus();
          return;
        }
        onDone({
          bpm,
          bpmScope: bpm ? scope : undefined,
          pickupBeats: late && offset ? undefined : offset,
          vocalDelayBeats: late && offset ? offset : undefined,
        });
      }}
    >
      <div className={styles.line}>
        <span>Tempo · BPM</span>
        <button
          type="button"
          disabled={!value}
          onClick={() => {
            tap.reset();
            setValue('');
          }}
        >
          {inherited ? `Inherit · ${inherited}` : 'Clear tempo'}
        </button>
      </div>
      <TempoControls
        label="Section BPM"
        value={value}
        onChange={setValue}
        placeholder={inherited}
        tap={tap}
      />
      <div className={styles.scope} role="group" aria-label="Apply tempo to">
        <button
          type="button"
          aria-pressed={scope === 'section'}
          onClick={() => setScope('section')}
        >
          This section
        </button>
        <button
          type="button"
          aria-pressed={scope === 'following'}
          onClick={() => setScope('following')}
        >
          From here
        </button>
      </div>
      <div className={styles.line}>
        Vocal entry
        <button
          type="button"
          onClick={() => {
            setLate(true);
            setPickup(String(beatsPerBar(meter)));
          }}
        >
          1 bar late
        </button>
      </div>
      <div className={styles.scope} role="group" aria-label="Vocal entry relative to section start">
        <button type="button" aria-pressed={!late} onClick={() => setLate(false)}>
          Early
        </button>
        <button type="button" aria-pressed={late} onClick={() => setLate(true)}>
          Late
        </button>
      </div>
      <label className={styles.line}>
        {late ? 'Vocal delay (beats)' : 'Vocal pickup (beats)'}
        <input
          value={pickup}
          inputMode="decimal"
          placeholder="Auto"
          maxLength={6}
          aria-invalid={invalidPickup}
          onChange={(event) => setPickup(event.target.value)}
        />
      </label>
      {invalidPickup ? (
        <span role="alert">Enter 0 to 16 beats.</span>
      ) : (
        <p className={styles.hint}>
          {offset
            ? `Section starts ${offset} beat${offset === 1 ? '' : 's'} ${late ? 'before' : 'after'} the first lyric.`
            : offset === 0
              ? 'Section starts on the first lyric.'
              : late && inferredDelay
                ? 'Other choruses suggest the vocal starts 1 bar late. Enter 0 to start on the first lyric.'
                : 'Automatic timing. Enter 0 to start on the first lyric.'}
        </p>
      )}
    </form>
  );
}
