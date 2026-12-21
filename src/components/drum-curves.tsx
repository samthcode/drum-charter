import { Fragment } from 'react';
import { KIT, type Drum } from '@/lib/drums';
import { symbols } from './music-symbols';

/** A tapered slur or tie between two anchors. The middle is thicker than the tips. */
export function curve(x: number, y: number, end: number, finish: number, bend: number) {
  const span = (end - x) * 0.28;
  const outer = bend + Math.sign(bend) * 1.65;
  return (
    <path
      d={`M${x} ${y} C${x + span} ${y + bend} ${end - span} ${finish + bend} ${end} ${finish} C${end - span} ${finish + outer} ${x + span} ${y + outer} ${x} ${y}Z`}
    />
  );
}

/** Origin at the final grace stem. Legacy flams can have several heads. */
export function GraceGroup({
  notes,
  drag,
}: {
  notes: { x: number; y: number; drum: Drum }[];
  drag: boolean;
}) {
  const tip = notes.at(-1)!.y - 18;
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
