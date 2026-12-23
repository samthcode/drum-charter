import { regrouped } from '@/lib/drum-regroup';
import {
  barMeter,
  grouped,
  groupingOf,
  groupings,
  setMeters,
  signatureOf,
  type DrumSheet,
} from '@/lib/drums';
import { meterKeepsPolyrhythms } from '@/lib/polyrhythm-edit';

/** How the beats of a bar are grouped, for a metre with more than one way. */
export function GroupingSelect({
  sheet,
  bar,
  change,
  onBlocked,
}: {
  sheet: DrumSheet;
  bar: number;
  change: (fn: (draft: DrumSheet) => void) => void;
  onBlocked: (message: string) => void;
}) {
  const meter = barMeter(sheet, bar);
  const signature = signatureOf(meter);
  const options = groupings(signature);
  if (options.length < 2) return;
  return (
    <select
      value={groupingOf(meter)}
      title={`Beat grouping for bar ${bar + 1}`}
      aria-label="Beat grouping for this bar"
      onChange={(e) => {
        const next = grouped(signature, e.target.value);
        const music = meterKeepsPolyrhythms(sheet, bar, next) && regrouped(sheet, bar, next);
        if (!music) {
          onBlocked('A rhythm in this bar runs across those groups.');
          return;
        }
        change((draft) => {
          setMeters(
            draft,
            sheet.bars.map((_, i) => (i === bar ? next : barMeter(sheet, i))),
          );
          draft.bars = music.bars.slice();
          if (music.expressions) draft.expressions = music.expressions;
        });
      }}
    >
      {options.map((grouping) => (
        <option key={grouping} value={grouping}>
          {grouping || 'Even'}
        </option>
      ))}
    </select>
  );
}
