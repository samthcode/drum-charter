'use client';

import { useState } from 'react';
import type { SectionTimingDraft } from '@/lib/sheet';
import { useTapTempo } from './tap-tempo';
import { TempoControls } from './tempo-controls';
import { numeric } from './ui';
import styles from './tempo-controls.module.css';

export function SectionTiming({
  initial,
  inherited,
  onDone,
  formId,
}: {
  initial: SectionTimingDraft;
  inherited: number | null;
  onDone: (timing: SectionTimingDraft) => void;
  formId: string;
}) {
  const [value, setValue] = useState(String(initial.bpm ?? ''));
  const [scope, setScope] = useState(initial.bpmScope ?? (initial.bpm ? 'following' : 'section'));
  const [pickup, setPickup] = useState(String(initial.pickupBeats ?? ''));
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
          pickupBeats: pickup.trim() ? Number(pickup) : undefined,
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
      <label className={styles.line}>
        Vocal pickup (beats)
        <input
          value={pickup}
          inputMode="decimal"
          placeholder="Auto"
          maxLength={6}
          aria-invalid={invalidPickup}
          onChange={(event) => setPickup(event.target.value)}
        />
      </label>
      {invalidPickup && <span role="alert">Enter a pickup of 0 to 16 beats.</span>}
    </form>
  );
}
