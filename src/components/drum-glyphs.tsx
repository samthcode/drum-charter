import { Fragment } from 'react';
import { chordLayout, graceChord } from '@/lib/drum-notation';
import { hasGrace, headOf, isFoot, KIT, type Drum, type DrumBeat, type DrumHit } from '@/lib/drums';
import type { Box } from '@/lib/polyrhythm-notation';
import { GraceGroup, graceSlur } from './drum-curves';
import { symbols } from './music-symbols';

// All geometry uses ten units per staff space. x is the centre of a notehead.
export function glyph(symbol: keyof typeof symbols, x: number, y: number, scale = 1) {
  return <path transform={`translate(${x} ${y}) scale(${scale})`} d={symbols[symbol]} />;
}
export function line(x: number, y: number, x2: number, y2: number, width = 1.2) {
  return <line x1={x} y1={y} x2={x2} y2={y2} stroke="currentColor" strokeWidth={width} />;
}

// Beams are 5 units thick, 2.5 apart, stacked from the stem tip towards the heads.
export const beamOffset = (level: number) => 2.5 + 7.5 * (level - 1);

export function heads(
  hits: DrumHit[],
  x: number,
  feet: boolean,
  /** Whether every head has a dot, or which ones do. */
  dotted: boolean | ReadonlySet<Drum>,
  beat?: DrumBeat,
  marks?: { buzzY?: number; rollY?: number },
  /** Where polyrhythms share the stave: other ink a slur must clear, further room for the grace
   * notes and how strongly to draw each head. */
  shared?: {
    obstacles: readonly Box[];
    graceShift: number;
    opacity: (drum: Drum) => number | undefined;
  },
) {
  const chord = chordLayout(hits, feet);
  const left = x + Math.min(...chord.map((head) => head.left));
  const grace = graceChord(hits);
  const top = Math.min(...chord.map((h) => h.y));
  const bottom = Math.max(...chord.map((h) => h.y));
  // On a ghosted floor tom over a ghosted kick, the two voices share
  // only one space. Shorten their facing curves to leave a gap.
  const closeGhosts =
    hits.some((h) => h.mark === 'ghost' && h.drum === (feet ? 'kick' : 'floor')) &&
    beat?.hits.some(
      (h) => h.tick === hits[0].tick && h.mark === 'ghost' && h.drum === (feet ? 'floor' : 'kick'),
    );
  const upper = closeGhosts && feet ? 3.7 : 8;
  const lower = closeGhosts && !feet ? 3.7 : 8;
  const right = x + Math.max(...chord.map((h) => h.right));
  const owner = chord.find((h) => hasGrace(h.hit));
  const graceX = left - 12 - (shared?.graceShift ?? 0);
  const feetHere =
    feet || !owner
      ? []
      : (beat?.hits.filter((h) => isFoot(h.drum) && h.tick === owner?.hit.tick) ?? []);
  return (
    <>
      {grace.length > 0 && (
        <>
          <g transform={`translate(${graceX} 0)`}>
            <GraceGroup notes={grace} drag={owner?.hit.stroke === 'drag'} />
          </g>
          {owner &&
            grace.length === 1 &&
            graceSlur({
              stem: graceX,
              source: grace[0].y,
              x: x + owner.offset,
              y: owner.y,
              rising: grace[0].y - owner.y >= 10,
              ghost: owner.hit.mark === 'ghost',
              drag: owner.hit.stroke === 'drag',
              blocked: (px, py) =>
                shared?.obstacles.some(
                  ([l, t, r, b]) => px > l - 1 && px < r + 1 && py > t - 1 && py < b + 1,
                ) ||
                (!feet && px >= x + 5 && py < bottom) ||
                (Math.abs(px - x - 6) < 6 &&
                  ((marks?.buzzY !== undefined && Math.abs(py - marks.buzzY) < 6) ||
                    (marks?.rollY !== undefined && Math.abs(py - marks.rollY) < 11))) ||
                chord.some(
                  (h) =>
                    h !== owner &&
                    px >= x + h.left - 1 &&
                    px <= x + h.right + 1 &&
                    Math.abs(py - h.y) < (h.hit.mark === 'ghost' ? 9 : 6.5),
                ) ||
                feetHere.some(
                  (h) => px >= x - 14 && py > KIT[h.drum].y * 10 - (h.mark === 'ghost' ? 9 : 7),
                ) ||
                (owner.y <= -10 && px >= x + owner.offset - 11 && Math.abs(py + 10) < 2),
            })}
        </>
      )}
      {chord[0].groupedGhost && (
        <path
          d={`M${left + 3} ${top - upper} Q${left - 3} ${(top + bottom) / 2} ${left + 3} ${bottom + lower} M${right - 3} ${top - upper} Q${right + 3} ${(top + bottom) / 2} ${right - 3} ${bottom + lower}`}
          stroke="currentColor"
          strokeWidth="1.4"
          fill="none"
        />
      )}
      {chord.map(({ hit, y, offset, dotX, dotY, groupedGhost }) => {
        const space = KIT[hit.drum].y;
        const head = headOf(hit);
        const centre = x + offset;
        return (
          <g key={hit.drum} opacity={shared?.opacity(hit.drum)}>
            {space <= -1 && line(centre - 10, -10, centre + 10, -10, 1.5)}
            {glyph(head, centre, y)}
            {hit.mark === 'ghost' && !groupedGhost && (
              <path
                transform={`translate(${centre} ${y})`}
                d={`M-8 -${upper}Q-14 0 -8 ${lower}M8 -${upper}Q14 0 8 ${lower}`}
                stroke="currentColor"
                strokeWidth="1.4"
                fill="none"
              />
            )}
            {(typeof dotted === 'boolean' ? dotted : dotted.has(hit.drum)) && (
              <circle cx={x + dotX} cy={dotY} r={1.65} />
            )}
          </g>
        );
      })}
    </>
  );
}
