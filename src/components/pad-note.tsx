import type { CSSProperties } from 'react';
import { hasGrace, headOf, KIT, strokeOf, type Drum } from '@/lib/drums';
import {
  beatPadHalfOpenTransform,
  beatPadMarkTransform,
  type BeatPadHitLayout,
} from '@/lib/beat-pad-layout';
import { GraceGroup, graceSlur } from './drum-curves';
import { symbols } from './music-symbols';
import { drumFamily } from './score-glyphs';
import styles from './pad-note.module.css';

const VIEW = '-11 -8 22 16';
/** The ledger line under or through the highest cymbals, `space` being one staff space. */
function Ledger({ drum, width, space }: { drum: Drum; width: number; space: number }) {
  const { y } = KIT[drum];
  if (y > -1) return;
  const at = ((-1 - y) * space * 22) / width;
  return <line x1={-10} x2={10} y1={at} y2={at} stroke="currentColor" />;
}

/** A drum's own notehead, for a name, a preview or a note from another layer. */
export function NoteHead({
  drum,
  width,
  space = 0,
  className = '',
  style,
}: {
  drum: Drum;
  width: number;
  /** The height of a staff space, to draw the ledger line too. */
  space?: number;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <svg
      className={`${styles.head} ${className}`}
      data-fam={drumFamily(drum)}
      style={{ ...style, width }}
      viewBox={VIEW}
      aria-hidden="true"
    >
      {!!space && <Ledger drum={drum} width={width} space={space} />}
      <path d={symbols[KIT[drum].head]} />
    </svg>
  );
}

/** One written note, large enough to touch, with everything that says how it is played. */
export function PadNote({
  note: { hit, dx, width, accent, halfBelow = false },
  x,
  y,
  space,
  focus,
  graceTo,
}: {
  note: BeatPadHitLayout;
  /** Its step, in pixels along the pad. */
  x: number;
  /** Where a height in staff spaces comes on the pad. */
  y: (space: number) => number;
  /** The height of a staff space. */
  space: number;
  /** In Focus: whether this is the note being edited. */
  focus?: boolean;
  /** Where its grace note is being dragged. */
  graceTo?: Drum;
}) {
  const { drum, mark } = hit;
  const large = focus !== undefined;
  const source = graceTo ?? hit.graceFrom ?? drum;
  const rise = KIT[source].y - KIT[drum].y;
  const gx = large ? -25 : mark === 'ghost' ? -17 : -14;
  const graceScale = ((large ? 1 : 0.69) * width) / 22;
  const common = { 'data-fam': drumFamily(drum), 'data-selected': focus };
  return (
    <>
      <svg
        className={styles.head}
        {...common}
        data-note={drum}
        style={{ left: x + dx, top: y(KIT[drum].y), width }}
        viewBox={VIEW}
      >
        <Ledger drum={drum} width={width} space={space} />
        {mark === 'ghost' && (
          <path
            d="M-8 -7Q-13 0 -8 7M8 -7Q13 0 8 7"
            stroke="currentColor"
            strokeWidth="1.35"
            fill="none"
          />
        )}
        {(mark === 'accent' || mark === 'marcato') && (
          <path d={symbols[mark]} transform={beatPadMarkTransform(hit, accent)} />
        )}
        {hasGrace(hit) &&
          graceSlur({
            stem: gx,
            source: (rise * space * 22) / width,
            x: 0,
            y: 0,
            rising: rise >= 1,
            ghost: mark === 'ghost',
            drag: hit.stroke === 'drag',
            scale: large ? 1 : 0.69,
          })}
        {hit.stroke === 'buzz' && <path d={symbols.buzz} transform="translate(12 -6) scale(.7)" />}
        {hit.technique === 'bark' && (
          <path d={symbols.closed} transform="translate(12 -4) scale(.64)" />
        )}
        {hit.technique === 'half-open' && (
          <path d={symbols.half} transform={beatPadHalfOpenTransform(hit, accent, halfBelow)} />
        )}
        <path d={symbols[headOf(hit)]} />
      </svg>
      {/* WebKit only hit-tests the part of an SVG inside its viewport. Keep the graces in a
        viewport of their own at the height of their drum. */}
      {hasGrace(hit) && (
        <svg
          className={styles.head}
          {...common}
          style={{
            left: x + dx,
            top: y(KIT[source].y),
            width: 30 * graceScale,
            transform: `translate(${(gx * width) / 22 - 22 * graceScale}px,${-22 * graceScale}px)`,
          }}
          viewBox="-22 -22 30 32"
        >
          <g data-grace={large ? drum : undefined} data-preview={graceTo && ''}>
            <GraceGroup notes={[{ x: -3.6, y: 0, drum: source }]} drag={strokeOf(hit) === 'drag'} />
            <rect
              x={hit.stroke === 'drag' ? -21 : -10}
              y={-21}
              width={hit.stroke === 'drag' ? 28 : 17}
              height={30}
              fill="transparent"
            />
          </g>
        </svg>
      )}
    </>
  );
}
