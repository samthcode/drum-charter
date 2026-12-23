import { useMemo, useRef, useState } from 'react';
import { barMeter, meterText, type DrumMeter, type DrumSheet } from '@/lib/drums';
import { hasSelectedHits } from '@/lib/score-selection';
import {
  changeMetre,
  metreBars,
  type MetreChange,
  type MetreKeep,
  type MetreScope,
} from '@/lib/metre-change';
import { pluralize } from '@/lib/format';
import { PillHeroButton } from './pill-dock';
import { PillSheet, type PillSheetHandle } from './ui';
import styles from './score-entry.module.css';

/** What a new metre covers and what it keeps, when there is more than one answer. */
export function MetreSheet({
  sheet,
  bar,
  meter,
  onChange,
  close,
}: {
  sheet: DrumSheet;
  bar: number;
  meter: DrumMeter;
  onChange: (change: MetreChange) => void;
  close: () => void;
}) {
  const modal = useRef<PillSheetHandle>(null);
  const [scope, setScope] = useState<MetreScope>('bar');
  const [chosen, setChosen] = useState<MetreKeep>('fit');
  const last = sheet.bars.length - 1;
  const [from, to] = metreBars(sheet, bar, scope);
  const results = useMemo(
    () => ({
      fit: changeMetre(sheet, bar, meter, scope, 'fit'),
      reflow: scope === 'bar' ? undefined : changeMetre(sheet, bar, meter, scope, 'reflow'),
      empty: changeMetre(sheet, bar, meter, scope, 'empty'),
    }),
    [sheet, bar, meter, scope],
  );
  const filled = hasSelectedHits(sheet, { kind: 'bars', from, to });
  const keep = results[chosen] ? chosen : 'fit';
  const result = results[keep];
  const scopes = (
    [
      ['bar', 'This bar', `Bar ${bar + 1}`],
      ['on', 'From here on', `Bars ${bar + 1}–${last + 1}`],
      ['all', 'Every bar', `Bars 1–${last + 1}`],
    ] as const
  ).filter(([id]) => !(id === 'on' && (!bar || bar === last)) && !(id === 'all' && !last));
  const keeps = (
    [
      [
        'fit',
        'Keep the notes that fit',
        results.fit?.lost
          ? `${pluralize(results.fit.lost, 'note')} left out`
          : 'Every note fits where it is',
      ],
      [
        'reflow',
        'Move the barlines',
        results.reflow &&
          `Every note stays, over ${pluralize(results.reflow.sheet.bars.length - from, 'bar')}`,
      ],
      ['empty', 'Start empty', 'Clear the notes in these bars'],
    ] as const
  ).filter(([id]) => results[id]);
  return (
    <PillSheet
      title={`Change to ${meterText(meter)}`}
      subtitle={`Bar ${bar + 1} is in ${meterText(barMeter(sheet, bar))}`}
      sheetRef={modal}
      closeLabel="Cancel metre change"
      onClose={close}
      actions={
        <PillHeroButton
          disabled={!result}
          onClick={() => {
            if (!result) return;
            modal.current?.close({ onAfterClose: () => onChange(result) });
          }}
        >
          Change
        </PillHeroButton>
      }
    >
      <div className={styles.metre}>
        {scopes.length > 1 && (
          <div role="group" aria-label="Bars to change">
            {scopes.map(([id, name, bars]) => (
              <button
                key={id}
                type="button"
                aria-pressed={scope === id}
                onClick={() => setScope(id)}
              >
                <strong>{name}</strong>
                <small>{bars}</small>
              </button>
            ))}
          </div>
        )}
        {filled && (
          <div role="group" aria-label="What to keep" data-list="">
            {keeps.map(([id, name, detail]) => (
              <button
                key={id}
                type="button"
                aria-pressed={keep === id}
                onClick={() => setChosen(id)}
              >
                <strong>{name}</strong>
                <small>{detail}</small>
              </button>
            ))}
          </div>
        )}
        {!result && <p role="alert">A repeat or a rhythm holds these bars in their metre.</p>}
      </div>
    </PillSheet>
  );
}
