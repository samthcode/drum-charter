import { Fragment } from 'react';
import { KIT, type Drum } from '@/lib/drums';
import { symbols } from './music-symbols';

// Bend in the frame of the chord between the two tips. In particular, a
// steep approach still has equal curvature at both ends of the ribbon.
function ribbon(x: number, y: number, end: number, finish: number, bend: number) {
  const dx = end - x,
    dy = finish - y;
  const length = Math.hypot(dx, dy) || 1;
  function handles(depth: number) {
    const u = (-dy * depth) / length,
      v = (dx * depth) / length;
    return {
      x1: x + dx * 0.28 + u,
      y1: y + dy * 0.28 + v,
      x2: end - dx * 0.28 + u,
      y2: finish - dy * 0.28 + v,
    };
  }
  const inner = handles(bend),
    outer = handles(bend + Math.sign(bend) * 1.65);
  return {
    path: (
      <path
        d={`M${x} ${y} C${inner.x1} ${inner.y1} ${inner.x2} ${inner.y2} ${end} ${finish} C${outer.x2} ${outer.y2} ${outer.x1} ${outer.y1} ${x} ${y}Z`}
      />
    ),
    clear(blocked: (x: number, y: number) => boolean) {
      for (let i = 0; i <= 16; i++) {
        const t = i / 16,
          a = 1 - t;
        const at = (start: number, c1: number, c2: number, stop: number) =>
          a ** 3 * start + 3 * a * t * (a * c1 + t * c2) + t ** 3 * stop;
        for (const c of [inner, outer]) {
          if (blocked(at(x, c.x1, c.x2, end), at(y, c.y1, c.y2, finish))) return false;
        }
      }
      return true;
    },
  };
}

export function curve(x: number, y: number, end: number, finish: number, bend: number) {
  return ribbon(x, y, end, finish, bend).path;
}

const STEM = 20;
export function graceSlur({
  stem,
  source,
  x,
  y,
  rising,
  ghost,
  drag,
  scale = 1,
  blocked,
}: {
  stem: number;
  source: number;
  x: number;
  y: number;
  rising: boolean;
  ghost: boolean;
  drag: boolean;
  scale?: number;
  blocked?: (x: number, y: number) => boolean;
}) {
  // Favour the stem tip on a rising approach, the head otherwise. The
  // second route is only useful when it clears the flag or both beams.
  for (const above of [rising, !rising]) {
    const start = stem - ((drag ? 11 : 0) + (above ? 0 : 3.6)) * scale;
    const top = source - STEM * scale;
    const from = above ? top - 2 * scale : source + 5 * scale;
    const end = x - (ghost ? 1 : above ? 4 : 2.5);
    const to = y + (above ? -1 : 1) * (ghost ? 10 : 7);
    // Longer descending pulls need extra depth to approach a ghost from
    // below its left bracket instead of cutting across it.
    const bow = Math.min(6, Math.max(2.8, Math.hypot(end - start, to - from) * 0.2));
    for (const depth of ghost ? [bow, bow + 3, bow + 6, bow + 9] : [bow]) {
      const arc = ribbon(start, from, end, to, above ? -depth : depth);
      if (
        arc.clear((px, py) => {
          if (blocked?.(px, py)) return true;
          if (
            above &&
            px <= stem + (drag ? 1 : 6) * scale &&
            py > top + (drag ? -1 : (px - stem) / scale) * scale
          )
            return true;
          if (!above && px <= stem + scale && py < source + 4 * scale) return true;
          // Stay outside the main head and the upper/lower lip of a ghost bracket.
          if (
            ghost &&
            px > x - 12 &&
            px < x - 6 &&
            Math.abs(py - y) < 9 &&
            px - x > -12.5 + 3 * ((py - y) / 9) ** 2
          )
            return true;
          return ((px - x) / 7) ** 2 + ((py - y) / 6) ** 2 < 1;
        })
      )
        return arc.path;
    }
  }
  return null;
}

/** Origin at the final grace stem. Legacy flams can have several heads. */
export function GraceGroup({
  notes,
  drag,
}: {
  notes: { x: number; y: number; drum: Drum }[];
  drag: boolean;
}) {
  const tip = notes.at(-1)!.y - STEM;
  return (
    <g strokeWidth=".95">
      {(drag ? [-11, 0] : [0]).map((x) => (
        <g key={x} transform={`translate(${x} 0)`}>
          {notes.map((n, i) => (
            <Fragment key={i}>
              {n.y <= -10 && (
                <line x1={n.x - 6} x2={n.x + 6} y1={-10} y2={-10} stroke="currentColor" />
              )}
              <path
                d={symbols[KIT[n.drum].head]}
                transform={`translate(${n.x} ${n.y}) scale(.6)`}
              />
            </Fragment>
          ))}
          <line x1={0} x2={0} y1={notes[0].y - 1} y2={tip} stroke="currentColor" strokeWidth={1} />
        </g>
      ))}
      {drag ? (
        [1, 5].map((d) => (
          <line
            key={d}
            x1={-11.5}
            x2={0.5}
            y1={tip + d}
            y2={tip + d}
            stroke="currentColor"
            strokeWidth={2.6}
          />
        ))
      ) : (
        <>
          <path d={symbols.up8} transform={`translate(-.4 ${tip}) scale(.6)`} />
          <line x1={-4} y1={tip + 13} x2={5} y2={tip + 6} stroke="currentColor" strokeWidth={1.1} />
        </>
      )}
    </g>
  );
}
