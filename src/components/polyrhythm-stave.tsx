import { Fragment } from 'react';
import { secondaryBeams } from '@/lib/drum-notation';
import type { DrumHit } from '@/lib/drums';
import { DIGIT, tupletGlyphs, type PlacedRegion } from '@/lib/polyrhythm-notation';
import { beamOffset, glyph, heads, line } from './drum-glyphs';

/** The music where polyrhythms sound. `active` is the rhythm being edited, as an index into the
 * score's polyrhythms or -1 for the beats' own hits, and the other layers step back. */
export function PolyrhythmStave({
  region: { source, columns, beams, marks, rests, brackets, barlines },
  active,
}: {
  region: PlacedRegion;
  active?: number;
}) {
  const fade = (voices: number[]) =>
    active === undefined || voices.some((v) => (source.voices[v].rhythm ?? -1) === active)
      ? undefined
      : 0.42;
  return (
    <>
      {barlines.map((x) => (
        <Fragment key={x}>{line(x, 0, x, 40, 1.8)}</Fragment>
      ))}
      {beams.map(({ dir, y, events, all, xs, voices }, i) => {
        const at = (level: number) => y - dir * beamOffset(level);
        return (
          <g key={i} opacity={fade(voices)}>
            {line(xs[0] - 0.6, at(1), xs.at(-1)! + 0.6, at(1), 5)}
            {secondaryBeams(events, all).map(({ level, from, to, side }) => {
              const reach = side ? Math.min(10, Math.abs(xs[from + side] - xs[from]) * 0.4) : 0;
              const end = to === undefined ? xs[from] + (side ?? 0) * reach : xs[to];
              return (
                <Fragment key={`${level}-${from}`}>
                  {line(xs[from], at(level), end, at(level), 5)}
                </Fragment>
              );
            })}
          </g>
        );
      })}
      {columns.map(({ x, at, stems, players }) =>
        stems.map((stem) => {
          const { dir, hits, value, dots, beamed, base, tip, shift, buzzY, rollY } = stem;
          const left = x + stem.x;
          return (
            <Fragment key={`${at}:${dir}`}>
              <g opacity={fade(stem.voices)}>
                {line(left, base, left, tip)}
                {!beamed &&
                  value !== 4 &&
                  glyph(`${dir > 0 ? 'down' : 'up'}${value}`, left - 0.55, tip)}
                {buzzY !== undefined && glyph('buzz', left, buzzY, 0.7)}
                {rollY !== undefined && glyph('roll', left, rollY, 0.74)}
              </g>
              {hits.length > 0 &&
                heads(hits, x + shift, dir > 0, dots, undefined, undefined, {
                  obstacles: stem.obstacles.map(([l, t, r, b]) => [l + x, t, r + x, b]),
                  graceShift: stem.graceShift,
                  opacity: (drum) => fade(players.get(drum)!),
                })}
            </Fragment>
          );
        }),
      )}
      {marks.map(({ symbol, x, y, scale, voices }, i) => (
        <g key={i} opacity={fade(voices)}>
          {glyph(symbol, x, y, scale)}
        </g>
      ))}
      {rests.map(({ x, y, value, dotted, voices }, i) => (
        <g key={i} opacity={fade(voices)}>
          {glyph(`rest${value}`, x, y)}
          {dotted && <circle cx={x + 10} cy={y - 4} r={1.65} />}
        </g>
      ))}
      {brackets.map(({ dir, y, middle, label, voices, line: ends }, i) => {
        const { width, glyphs } = tupletGlyphs(label, middle);
        return (
          <g key={i} opacity={fade(voices)}>
            {ends && (
              <path
                d={
                  (ends.opens ? `M${ends.left} ${y}` : `M${ends.left} ${y - dir * 5}v${dir * 5}`) +
                  `H${middle - width / 2 - 3}M${middle + width / 2 + 3} ${y}H${ends.right}` +
                  (ends.closes ? '' : `v${-dir * 5}`)
                }
                stroke="currentColor"
                fill="none"
              />
            )}
            {glyphs.map(({ symbol, x }, n) => (
              <Fragment key={n}>{glyph(symbol, x, y + 6, DIGIT)}</Fragment>
            ))}
          </g>
        );
      })}
    </>
  );
}

/** Sticking and chokes over one onset, on rows shared by the whole line. */
export function strokeLabels(hits: DrumHit[], x: number, handY: number, chokeY: number) {
  const hands = hits.filter((h) => h.hand);
  return (
    <>
      {hands.map((h, i) => (
        <Fragment key={h.drum}>
          {glyph(
            h.hand === 'R' ? 'labelR' : 'labelL',
            x + (i - (hands.length - 1) / 2) * 10,
            handY,
            0.88,
          )}
        </Fragment>
      ))}
      {hits.some((h) => h.technique === 'choke') && glyph('labelchoke', x, chokeY, 0.86)}
    </>
  );
}
