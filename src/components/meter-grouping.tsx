import { grouped, groupingOf, groupings, signatureOf, type DrumMeter } from '@/lib/drums';

/** How the beats of a bar are grouped, for a metre with more than one way. */
export function GroupingSelect({
  meter,
  bar,
  onPick,
}: {
  meter: DrumMeter;
  bar: number;
  onPick: (meter: DrumMeter) => void;
}) {
  const signature = signatureOf(meter);
  const options = groupings(signature);
  if (options.length < 2) return;
  return (
    <select
      value={groupingOf(meter)}
      title={`Beat grouping for bar ${bar + 1}`}
      aria-label="Beat grouping for this bar"
      onChange={(e) => onPick(grouped(signature, e.target.value))}
    >
      {options.map((grouping) => (
        <option key={grouping} value={grouping}>
          {grouping || 'Even'}
        </option>
      ))}
    </select>
  );
}
