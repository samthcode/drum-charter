import { hasGrace, headOf, KIT, strokeOf, type Drum, type DrumHit } from '@/lib/drums';
import { BRUSH_DRUMS, brushChoices, BRUSHES, type Brush, type BrushChoice } from '@/lib/drum-brush';
import { ActionMenu } from './action-menu';
import { GraceGroup } from './drum-curves';
import { symbols } from './music-symbols';
import { useHoldPress } from './use-hold-press';
import styles from './score-entry.module.css';

/** The drum that shows a choice best. */
const SHOWN_ON: Partial<Record<BrushChoice['id'], Drum>> = {
  'half-open': 'hat',
  bark: 'hat',
  choke: 'crash',
  splash: 'pedal',
};

/** What a choice puts in the score, in the score's own symbols. */
function BrushGlyph({ id, brush }: Pick<BrushChoice, 'id' | 'brush'>) {
  if (id === 'left' || id === 'right')
    return (
      <svg width="15" height="16" viewBox="-8 -13 16 16" fill="currentColor" aria-hidden="true">
        <path d={symbols[id === 'left' ? 'labelL' : 'labelR']} />
      </svg>
    );
  if (id === 'accent' || id === 'marcato')
    return (
      <svg width="16" height="16" viewBox="-9 -9 18 18" fill="currentColor" aria-hidden="true">
        <path d={symbols[id]} transform={id === 'accent' ? 'translate(0 3)' : undefined} />
      </svg>
    );
  const hit: DrumHit = { tick: 0, drum: SHOWN_ON[id] ?? 'snare', ...brush };
  const grace = hasGrace(hit);
  return (
    <svg width="25" height="20" viewBox="-17 -18 30 28" fill="currentColor" aria-hidden="true">
      {id === 'ghost' ? (
        <path
          d="M-7 -6Q-11 0 -7 6M7 -6Q11 0 7 6"
          stroke="currentColor"
          strokeWidth="1.6"
          fill="none"
        />
      ) : (
        <line x1="5.4" y1="0" x2="5.4" y2="-18" stroke="currentColor" strokeWidth="1.5" />
      )}
      {grace && (
        <g transform="translate(-9 0) scale(.66)">
          <GraceGroup notes={[{ x: -3.6, y: 0, drum: 'snare' }]} drag={strokeOf(hit) === 'drag'} />
        </g>
      )}
      {id === 'buzz' && <path d={symbols.buzz} transform="translate(5.4 -10) scale(.8)" />}
      {id === 'half-open' && <path d={symbols.half} transform="translate(-6 -12) scale(.8)" />}
      {id === 'bark' && <path d={symbols.closed} transform="translate(-6 -11) scale(.7)" />}
      {id === 'choke' && <path d={symbols.labelchoke} transform="translate(-1 -9) scale(.62)" />}
      <path
        d={symbols[id === 'ghost' ? KIT.snare.head : headOf(hit)]}
        transform={id === 'ghost' ? 'scale(.72)' : 'scale(.9)'}
      />
    </svg>
  );
}

const MARKS = BRUSHES.slice(0, 3);
const PALETTE = [
  { label: 'Strokes', items: BRUSHES.slice(3, 6) },
  { label: 'Techniques', items: BRUSHES.slice(6, 12) },
  { label: 'Sticking', items: BRUSHES.slice(12) },
];

/** The three marks, for new hits, the selected notes or the note in Focus. */
export function MarkButtons({
  value,
  onPick,
}: {
  value: Brush;
  onPick: (choice: BrushChoice) => void;
}) {
  return MARKS.map((choice) => (
    <button
      type="button"
      key={choice.id}
      aria-label={choice.name}
      title={choice.name}
      aria-pressed={value.mark === choice.brush.mark}
      onClick={() => onPick(choice)}
    >
      <BrushGlyph {...choice} />
    </button>
  ));
}
/** Which hand plays the note in Focus. */
export function HandButtons({
  value,
  disabled,
  onPick,
}: {
  value: Brush;
  disabled: boolean;
  onPick: (choice: BrushChoice) => void;
}) {
  return BRUSHES.slice(12).map((choice) => (
    <button
      type="button"
      key={choice.id}
      disabled={disabled}
      aria-label={choice.name}
      title={choice.name}
      aria-pressed={value.hand === choice.brush.hand}
      onClick={() => onPick(choice)}
    >
      <BrushGlyph {...choice} />
    </button>
  ));
}

/** Every way to play a hit. A choice stays on for each new hit until it is tapped again, or goes
 * straight onto the selected notes. Holding any of them puts the whole brush down. */
export function BrushTools({
  value,
  sticky,
  onPick,
  onClear,
}: {
  value: Brush;
  /** Whether a choice stays on. Otherwise it goes onto the selected notes at once. */
  sticky: boolean;
  onPick: (choice: BrushChoice) => void;
  onClear: () => void;
}) {
  const { handlers } = useHoldPress({ enabled: sticky, onTrigger: onClear });
  const chosen = brushChoices(value).filter((c) => !c.brush.mark);
  const more = sticky ? chosen.at(-1) : undefined;
  return (
    <div
      className={styles.brushes}
      role="group"
      aria-label={sticky ? 'Brush for new hits' : 'Mark the selected notes'}
      {...handlers}
    >
      <MarkButtons value={value} onPick={onPick} />
      {more ? (
        <button
          type="button"
          aria-label={more.name}
          title={`${more.name} · tap to put it down`}
          aria-pressed="true"
          onClick={() => onPick(more)}
        >
          <BrushGlyph {...more} />
        </button>
      ) : (
        <ActionMenu
          label="More brushes"
          className={styles.slot}
          triggerClassName={styles.more}
          panelClassName={styles.palette}
          placement="bottom-start"
          minWidth={286}
          trigger={
            <span className={styles.dots} aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          }
          groups={PALETTE.map(({ label, items }) => ({
            label,
            items: items.map((choice) => ({
              label: choice.name,
              value: BRUSH_DRUMS[choice.id],
              checked: chosen.includes(choice),
              icon: (
                <span className={styles.paletteGlyph}>
                  <BrushGlyph {...choice} />
                </span>
              ),
              onClick: () => onPick(choice),
            })),
          }))}
        />
      )}
    </div>
  );
}
