'use client';

import { useId, useRef, useState } from 'react';
import { ChevronLeft, RotateCcw, Trash2 } from 'lucide-react';
import type { Chart } from '@/lib/model-core';
import { startAgainOptions, type StartAgainChoice } from '@/lib/start-again';
import { PillHeroButton } from './pill-dock';
import { PillSheet, type PillSheetHandle } from './ui';
import styles from './start-again-sheet.module.css';

/** Pick how far to go back, and see what that keeps and clears before doing it. */
export function StartAgainSheet({
  chart,
  onChoose,
  onBack,
  onClose,
}: {
  chart: Chart;
  onChoose: (choice: StartAgainChoice) => void;
  /** Where this is a page of a menu, the way back to it. */
  onBack?: () => void;
  onClose: () => void;
}) {
  const sheet = useRef<PillSheetHandle>(null);
  const name = useId();
  const ledger = useId();
  const [choice, setChoice] = useState<StartAgainChoice>('update');
  const options = startAgainOptions(chart);
  const picked = options.find((option) => option.choice === choice) ?? options[0];
  return (
    <PillSheet
      sheetRef={sheet}
      title="Start again"
      subtitle="You can undo any of these"
      initialFocus="input:checked"
      closeLabel="Cancel"
      onClose={onClose}
      actions={
        <>
          {onBack && (
            <button type="button" className={`pill-sheet-back-btn ${styles.back}`} onClick={onBack}>
              <ChevronLeft size={16} aria-hidden="true" />
              <span>Back</span>
            </button>
          )}
          <PillHeroButton
            kind={picked.clears ? 'danger' : 'primary'}
            icon={picked.clears ? <Trash2 size={14} /> : <RotateCcw size={14} />}
            aria-describedby={ledger}
            onClick={() => sheet.current?.close({ onAfterClose: () => onChoose(picked.choice) })}
          >
            {picked.label}
          </PillHeroButton>
        </>
      }
    >
      <div role="radiogroup" aria-label="Start again" className={styles.options}>
        {options.map((option) => (
          <label key={option.choice} className={styles.option}>
            <input
              type="radio"
              name={name}
              checked={option === picked}
              onChange={() => setChoice(option.choice)}
            />
            <span>
              <strong>{option.label}</strong>
              <small>{option.hint}</small>
            </span>
          </label>
        ))}
      </div>
      {/* Every ledger holds its place, so the choices never move under the finger. */}
      <div id={ledger} className={styles.ledgers} aria-live="polite">
        {options.map((option) => (
          <dl key={option.choice} className={styles.ledger} data-shown={option === picked}>
            {(
              [
                ['Keeps', option.keeps],
                ['Changes', option.changes],
                ['Clears', option.clears],
              ] as const
            ).map(([term, items]) =>
              items?.length ? (
                <div key={term} data-clears={term === 'Clears' || undefined}>
                  <dt>{term}</dt>
                  <dd>{items.join(', ')}</dd>
                </div>
              ) : null,
            )}
          </dl>
        ))}
      </div>
    </PillSheet>
  );
}
