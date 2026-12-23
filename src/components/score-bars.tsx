import { memo, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, CopyPlus, Eraser, Repeat2, Trash2 } from 'lucide-react';
import {
  barMeter,
  beatLengths,
  isFoot,
  KIT,
  meterChanges,
  passageAt,
  scoreBeats,
  signAt,
  signatureOf,
  type Drum,
  type DrumHit,
  type DrumSheet,
} from '@/lib/drums';
import { stepTimes } from '@/lib/polyrhythm-edit';
import { symbols } from './music-symbols';
import styles from './score-entry.module.css';

export function drumFamily(drum: Drum): 'cymbal' | 'snare' | 'shell' | 'foot' {
  if (drum === 'snare') return 'snare';
  if (isFoot(drum)) return 'foot';
  return KIT[drum].head === 'black' ? 'shell' : 'cymbal';
}
/** Three lanes, as on the kit: cymbals over drums over feet. */
const LANE = { cymbal: 0, snare: 1, shell: 1, foot: 2 };
const WIDTH = 48;
const HEIGHT = 21;

/** A bar at a glance: where its cymbals, drums and feet fall, not how they are written. */
export const BarThumb = memo(
  function BarThumb({ sheet, bar }: { sheet: DrumSheet; bar: number }) {
    const lengths = beatLengths(barMeter(sheet, bar));
    const total = lengths.reduce((a, b) => a + b, 0);
    const sign = signAt(sheet, bar);
    if (sign && sign.kind !== 'written') {
      const symbol = sign.kind === 'two' ? 'repeat2Bars' : 'repeat1Bar';
      return (
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} aria-hidden="true">
          <path
            d={symbols[symbol]}
            fill="currentColor"
            opacity={sign.kind === 'two' && sign.bar !== bar ? 0.4 : 1}
            transform={`translate(${WIDTH / 2} ${HEIGHT / 2}) scale(.7)`}
          />
        </svg>
      );
    }
    const at = lengths.map((_, i) => lengths.slice(0, i).reduce((a, b) => a + b, 0));
    const marks: { hit: DrumHit; time: number }[] = sheet.bars[bar].flatMap(({ hits }, i) =>
      hits.map((hit) => ({ hit, time: at[i] + hit.tick })),
    );
    if (sheet.polyrhythms?.length) {
      const start = scoreBeats(sheet).find((b) => b.bar === bar)!.start;
      for (const p of sheet.polyrhythms) {
        const times = stepTimes(sheet, p);
        for (const hit of p.hits) {
          const time = times[hit.tick] - start;
          if (time >= -0.5 && time < total - 0.5) marks.push({ hit, time });
        }
      }
    }
    const x = (time: number) => 2 + (time / total) * (WIDTH - 4);
    // Two drums of a lane at one moment sit side by side in height, so neither hides the other.
    const y = ({ drum }: DrumHit) => {
      const lane = LANE[drumFamily(drum)];
      const lift = drum === 'pedal' || drum === 'snare' ? 1 : drum === 'kick' ? 0 : -0.6;
      return 3 + lane * 6.5 + lift;
    };
    return (
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} aria-hidden="true">
        {at.map((time) => (
          <rect
            key={time}
            x={x(time)}
            y={0}
            width={0.6}
            height={HEIGHT}
            fill="currentColor"
            opacity={0.24}
          />
        ))}
        {marks.map(({ hit, time }) => (
          <rect
            key={`${hit.drum}${time}`}
            data-fam={drumFamily(hit.drum)}
            x={x(time)}
            y={y(hit)}
            width={2.2}
            height={hit.mark === 'accent' || hit.mark === 'marcato' ? 4.6 : 3.4}
            rx={0.8}
            opacity={hit.mark === 'ghost' ? 0.42 : 1}
          />
        ))}
      </svg>
    );
  },
  // Only what the bar shows. Undo and edits elsewhere share its beats.
  (a, b) =>
    a.bar === b.bar &&
    a.sheet.bars[a.bar] === b.sheet.bars[b.bar] &&
    barMeter(a.sheet, a.bar) === barMeter(b.sheet, b.bar) &&
    a.sheet.polyrhythms === b.sheet.polyrhythms &&
    signAt(a.sheet, a.bar)?.kind === signAt(b.sheet, b.bar)?.kind &&
    signAt(a.sheet, a.bar)?.bar === signAt(b.sheet, b.bar)?.bar,
);

/** The inside of a bar's tab: its number, any new metre, and what it plays. */
export function BarTab({ sheet, bar }: { sheet: DrumSheet; bar: number }) {
  const passage = passageAt(sheet, bar);
  const ends = passage?.end === bar && passage.plays;
  return (
    <>
      <span className={styles.barNumber}>
        {bar + 1}
        {(!bar || meterChanges(sheet, bar)) && <small>{signatureOf(barMeter(sheet, bar))}</small>}
        {ends && <small>{ends}×</small>}
      </span>
      <BarThumb sheet={sheet} bar={bar} />
      {passage && (
        <span
          className={styles.bracket}
          data-start={passage.start === bar || undefined}
          data-end={passage.end === bar || undefined}
        />
      )}
    </>
  );
}
/** A hairpin in the score's proportions. */
function Hairpin({ opens }: { opens: boolean }) {
  return (
    <svg width="22" height="12" viewBox="0 0 22 12" fill="none" aria-hidden="true">
      <path
        d={opens ? 'M21 1L1 6L21 11' : 'M1 1L21 6L1 11'}
        stroke="currentColor"
        strokeWidth="1.5"
      />
    </svg>
  );
}
export type RangeAction =
  | 'earlier'
  | 'later'
  | 'crescendo'
  | 'diminuendo'
  | 'swell'
  | 'repeat'
  | 'fill'
  | 'clear'
  | 'remove';
/** What can be done to the selected notes, in place of the bar's own actions. */
export function RangeTools({
  bars,
  name,
  drum,
  disabled,
  onAction,
}: {
  /** Whether whole bars are selected, which can also go. */
  bars: boolean;
  /** "beats 2–4" */
  name: string;
  drum: Drum;
  disabled: ReadonlySet<RangeAction>;
  onAction: (action: RangeAction) => void;
}) {
  const items: { action: RangeAction; label: string; icon: ReactNode }[] = [
    { action: 'earlier', label: 'Move a step earlier', icon: <ChevronLeft size={18} /> },
    { action: 'later', label: 'Move a step later', icon: <ChevronRight size={18} /> },
    { action: 'crescendo', label: `Crescendo over ${name}`, icon: <Hairpin opens /> },
    { action: 'diminuendo', label: `Diminuendo over ${name}`, icon: <Hairpin opens={false} /> },
    {
      action: 'swell',
      label: `Cymbal swell over ${name}`,
      icon: 'Swell',
    },
    {
      action: 'repeat',
      label: `Repeat ${name}`,
      icon: bars ? <CopyPlus size={16} /> : <Repeat2 size={17} />,
    },
    {
      action: 'fill',
      label: `Fill ${name} · ${KIT[drum].name}`,
      icon: (
        <span className={styles.fill}>
          <i data-fam={drumFamily(drum)} />
          Fill
        </span>
      ),
    },
    { action: 'clear', label: `Clear ${name}`, icon: <Eraser size={16} /> },
  ];
  if (bars) items.push({ action: 'remove', label: `Remove ${name}`, icon: <Trash2 size={15} /> });
  return (
    <div className={styles.range} role="group" aria-label={`Change ${name}`}>
      {items
        .filter(({ action }) => !(bars && action === 'swell'))
        .map(({ action, label, icon }) => (
          <button
            key={action}
            type="button"
            aria-label={label}
            title={label}
            disabled={disabled.has(action)}
            onClick={() => onAction(action)}
          >
            {icon}
          </button>
        ))}
    </div>
  );
}
