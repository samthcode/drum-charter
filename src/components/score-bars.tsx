import { memo, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Eraser, RefreshCw, Repeat2, Trash2 } from 'lucide-react';
import {
  barMeter,
  beatLengths,
  isFoot,
  KIT,
  meterChanges,
  passageAt,
  restAt,
  scoreBeats,
  signAt,
  signatureOf,
  type Drum,
  type DrumHit,
  type DrumSheet,
} from '@/lib/drums';
import type { BarUnit } from '@/lib/score-rests';
import { stepTimes } from '@/lib/polyrhythm-edit';
import { computeBarLayout, DrumBar } from './drum-stave';
import { useCrossStick } from './use-cross-stick';
import { symbols } from './music-symbols';
import styles from './score-entry.module.css';

export function drumFamily(drum: Drum): 'cymbal' | 'snare' | 'shell' | 'foot' {
  if (drum === 'snare') return 'snare';
  if (isFoot(drum)) return 'foot';
  return KIT[drum].head === 'black' ? 'shell' : 'cymbal';
}
const WIDTH = 48;
const HEIGHT = 21;
/** From the highest cymbal over the stave to the pedal under it, in stave spaces as in `KIT`. */
const [TOP, BOTTOM] = [-1.5, 4.5];
const SPACE = (HEIGHT - 3) / (BOTTOM - TOP);
const staveY = (space: number) => 1.5 + (space - TOP) * SPACE;

/** An H-bar icon for multi-bar rests, matching the score's proportions. */
export function RestBarIcon({ width = 18, height = 14 }: { width?: number; height?: number }) {
  return (
    <svg width={width} height={height} viewBox="0 0 22 14" fill="currentColor" aria-hidden="true">
      <rect x="2" y="2" width="2" height="10" />
      <rect x="18" y="2" width="2" height="10" />
      <rect x="3" y="5" width="16" height="4" />
    </svg>
  );
}

/** A bar at a glance: each hit in its place on the stave, without its rhythm. */
export const BarThumb = memo(
  function BarThumb({ sheet, bar }: { sheet: DrumSheet; bar: number }) {
    const rest = restAt(sheet, bar);
    if (rest && rest.bar === bar) {
      return (
        <svg viewBox="0 0 60 21" aria-hidden="true">
          {[6, 10.5, 15].map((y) => (
            <line
              key={y}
              x1="2"
              y1={y}
              x2="58"
              y2={y}
              stroke="currentColor"
              strokeWidth="0.6"
              opacity={0.32}
            />
          ))}
          <rect x="8" y="6.5" width="1.6" height="8" fill="currentColor" />
          <rect x="50.4" y="6.5" width="1.6" height="8" fill="currentColor" />
          <rect x="9" y="9.1" width="42" height="2.8" fill="currentColor" />
        </svg>
      );
    }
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
    const loud = ({ mark }: DrumHit) => mark === 'accent' || mark === 'marcato';
    return (
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} aria-hidden="true">
        {[0, 1, 2, 3, 4].map((line) => (
          <rect
            key={line}
            y={staveY(line) - 0.5}
            width={WIDTH}
            height={0.5}
            fill="currentColor"
            opacity={0.4}
          />
        ))}
        {marks.map(({ hit, time }) => (
          <rect
            key={`${hit.drum}${time}`}
            data-fam={drumFamily(hit.drum)}
            x={x(time)}
            y={staveY(KIT[hit.drum].y) - (loud(hit) ? 1.7 : 1.2)}
            width={2.4}
            height={loud(hit) ? 3.4 : 2.4}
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
    signAt(a.sheet, a.bar)?.bar === signAt(b.sheet, b.bar)?.bar &&
    restAt(a.sheet, a.bar)?.bars === restAt(b.sheet, b.bar)?.bars &&
    restAt(a.sheet, a.bar)?.bar === restAt(b.sheet, b.bar)?.bar,
);

/** The regular single-bar engraving, including repeat signs and multi-bar rests. */
const VideoBar = memo(function VideoBar({ sheet, bar }: { sheet: DrumSheet; bar: number }) {
  useCrossStick();
  const meter = barMeter(sheet, bar);
  const beats = sheet.bars[bar];
  const layout = computeBarLayout(beats, meter, sheet, bar);
  const marked = layout.marks.some(({ box: [left, top] }) => top < 0 && left < 100);
  return (
    <span className={styles.stave} data-marked={marked || undefined}>
      <DrumBar sheet={sheet} bar={beats} meter={meter} layout={layout} />
    </span>
  );
});

/** The inside of a bar's tab: its number, any new metre, and what it plays. */
export function BarTab({
  sheet,
  unit,
  preview,
}: {
  sheet: DrumSheet;
  unit: BarUnit;
  preview: 'thumb' | 'stave' | null;
}) {
  const { start: bar, end: lastBar, rest } = unit;
  const passage = passageAt(sheet, bar);
  const ends = passage?.end === lastBar && passage.plays;
  return (
    <>
      <span className={styles.barNumber} data-corner={preview !== 'thumb' || undefined}>
        {lastBar !== bar ? `${bar + 1}–${lastBar + 1}` : bar + 1}
        {/* A full stave already shows its metre, rest length and repeats. */}
        {preview === 'thumb' && (
          <>
            {(!bar || meterChanges(sheet, bar)) && (
              <small>{signatureOf(barMeter(sheet, bar))}</small>
            )}
            {rest ? (
              <small style={{ marginLeft: 'auto' }}>{rest.bars}</small>
            ) : (
              ends && <small>{ends}×</small>
            )}
          </>
        )}
      </span>
      {preview === 'stave' && <VideoBar sheet={sheet} bar={bar} />}
      {preview === 'thumb' && <BarThumb sheet={sheet} bar={bar} />}
      {passage && (
        <span
          className={styles.bracket}
          data-start={passage.start === bar || undefined}
          data-end={passage.end === lastBar || undefined}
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
  | 'rest'
  | 'fill'
  | 'clear'
  | 'remove';
/** What can be done to the selected notes, in place of the bar's own actions. */
export function RangeTools({
  bars,
  repeats,
  onPad,
  name,
  disabled,
  onAction,
}: {
  /** Whether whole bars are selected, which can also go. */
  bars: boolean;
  /** Whether Repeat opens the Repeats page. */
  repeats: boolean;
  onPad: boolean;
  /** "beats 2–4" */
  name: string;
  disabled: ReadonlySet<RangeAction>;
  onAction: (action: RangeAction) => void;
}) {
  const items: { action: RangeAction; label: string; icon: ReactNode }[] = [
    { action: 'earlier', label: 'Move earlier', icon: <ChevronLeft size={18} /> },
    { action: 'later', label: 'Move later', icon: <ChevronRight size={18} /> },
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
      icon: repeats ? <RefreshCw size={16} /> : <Repeat2 size={17} />,
    },
    ...(bars
      ? [
          {
            action: 'rest' as const,
            label: `Multi-bar rest for ${name}`,
            icon: <RestBarIcon width={16} height={13} />,
          },
        ]
      : []),
    { action: 'clear', label: `Clear ${name}`, icon: <Eraser size={16} /> },
  ];
  if (bars) items.push({ action: 'remove', label: `Delete ${name}`, icon: <Trash2 size={15} /> });
  return (
    <div className={styles.range} role="group" aria-label={`Change ${name}`}>
      {items
        .filter(({ action }) => !(bars && action === 'swell') && !(onPad && action === 'repeat'))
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
