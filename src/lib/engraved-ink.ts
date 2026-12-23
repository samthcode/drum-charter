import { symbols } from '@/components/music-symbols';
import type { Shape } from './print/display';

/*
 * For tests: the real outlines of what a score draws, filled in, so that a test can ask whether two
 * signs share ink. It never says where anything should stand.
 */

export type Kind =
  | 'head'
  | 'dot'
  | 'stem'
  | 'beam'
  | 'rest'
  | 'flag'
  | 'mark'
  | 'digit'
  | 'bracket'
  | 'tie'
  | 'metre'
  | 'other';
export type Ink = {
  kind: Kind;
  name: string;
  /** The half-unit squares inside along one row, as runs. */
  runs: (row: number) => Point[];
  box: number[];
  middle: number;
};
type Point = [number, number];

const NAMES = new Map(Object.entries(symbols).map(([name, d]) => [d as string, name]));
const KINDS: [RegExp, Kind][] = [
  [/^(black|cross|open|diamond|triangle|slashed)$/, 'head'],
  [/^rest/, 'rest'],
  [/^(up|down)\d/, 'flag'],
  [/^t(\d|colon)$/, 'digit'],
  [/^(accent|marcato|marcatoBelow|closed|half)$/, 'mark'],
  [/^\d$/, 'metre'],
];

const outlines = new Map<string, Point[][]>();
/** The corners of an outline, with its curves cut into short lines. */
function outline(d: string) {
  const known = outlines.get(d);
  if (known) return known;
  const shapes: Point[][] = [];
  outlines.set(d, shapes);
  let at: Point = [0, 0];
  const curve = (points: Point[]) => {
    const from = at;
    for (let k = 1; k <= 6; k++) {
      let level = [from, ...points];
      while (level.length > 1)
        level = level.slice(1).map(([x, y], i) => {
          const [a, b] = level[i];
          return [a + ((x - a) * k) / 6, b + ((y - b) * k) / 6];
        });
      shapes.at(-1)!.push((at = level[0]));
    }
  };
  for (const [, command, rest] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
    const n = (rest.match(/-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g) ?? []).map(Number);
    const pairs = Array.from({ length: n.length >> 1 }, (_, i): Point => [n[2 * i], n[2 * i + 1]]);
    if (command === 'M') shapes.push([]);
    if (command === 'M' || command === 'L') for (at of pairs) shapes.at(-1)!.push(at);
    else if (command === 'H') shapes.at(-1)!.push((at = [n[0], at[1]]));
    else if (command === 'V') shapes.at(-1)!.push((at = [at[0], n[0]]));
    else if (command === 'v') shapes.at(-1)!.push((at = [at[0], at[1] + n[0]]));
    else if (command === 'C' || command === 'Q') {
      const size = command === 'C' ? 3 : 2;
      for (let i = 0; i < pairs.length; i += size) curve(pairs.slice(i, i + size));
    } else if (command !== 'Z') throw new Error(`Unknown path command ${command}`);
  }
  return shapes;
}
/** The half-unit squares inside some outlines along one row, as runs: where each starts and ends. */
function filled(shapes: Point[][], row: number) {
  const y = (row + 0.5) / 2;
  const edges: Point[] = [];
  for (const shape of shapes)
    shape.forEach(([ax, ay], i) => {
      const [bx, by] = shape[(i + 1) % shape.length];
      if (ay <= y !== by <= y)
        edges.push([ax + ((y - ay) / (by - ay)) * (bx - ax), by > ay ? 1 : -1]);
    });
  edges.sort((a, b) => a[0] - b[0]);
  const runs: Point[] = [];
  edges.reduce((winding, [x, turn], i) => {
    if (winding) runs.push([Math.round(edges[i - 1][0] * 2), Math.round(x * 2)]);
    return winding + turn;
  }, 0);
  return runs;
}
/** Whether the boxes around two signs meet. */
export const boxesMeet = ({ box: a }: Ink, { box: b }: Ink) =>
  a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];
/** How many half-unit squares two signs share. */
export function sharedInk(a: Ink, b: Ink) {
  if (!boxesMeet(a, b)) return 0;
  let shared = 0;
  const last = Math.min(a.box[3], b.box[3]) * 2;
  for (let row = Math.floor(Math.max(a.box[1], b.box[1]) * 2); row <= last; row++)
    for (const [from, to] of a.runs(row))
      for (const [start, end] of b.runs(row))
        shared += Math.max(0, Math.min(to, end) - Math.max(from, start));
  return shared;
}
const thick = ([ax, ay]: Point, [bx, by]: Point, width: number): Point[] => {
  const length = Math.hypot(bx - ax, by - ay) || 1;
  const [x, y] = [((ay - by) / length) * (width / 2), ((bx - ax) / length) * (width / 2)];
  return [
    [ax + x, ay + y],
    [bx + x, by + y],
    [bx - x, by - y],
    [ax - x, ay - y],
  ];
};
/** What each shape of a drawn system is, leaving out the lines of the stave. */
export function inkOf(shape: Shape): Ink[] {
  const ink = (kind: Kind, name: string, shapes: Point[][]): Ink[] => {
    const box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const points of shapes)
      for (const [x, y] of points) {
        if (x < box[0]) box[0] = x;
        if (y < box[1]) box[1] = y;
        if (x > box[2]) box[2] = x;
        if (y > box[3]) box[3] = y;
      }
    // Filling in is slow, so it is only done for rows where another sign comes near.
    const found = new Map<number, Point[]>();
    const runs = (row: number) => {
      const known = found.get(row) ?? filled(shapes, row);
      found.set(row, known);
      return known;
    };
    return [{ kind, name, runs, box, middle: (box[0] + box[2]) / 2 }];
  };
  if (shape.kind === 'line') {
    if (shape.opacity) return [];
    const { x1, y1, x2, y2, width } = shape;
    const line = [thick([x1, y1], [x2, y2], width)];
    if (Math.abs(x1 - x2) < 0.01)
      return width > 1.05 && width <= 1.5 && y1 !== y2
        ? ink('stem', 'stem', line)
        : ink('other', 'line', line);
    return width === 5 ? ink('beam', 'beam', line) : ink('other', 'line', line);
  }
  if (shape.kind === 'circle') {
    const { cx, cy, r } = shape;
    const round = Array.from({ length: 12 }, (_, i): Point => {
      const turn = (i * Math.PI) / 6;
      return [cx + r * Math.cos(turn), cy + r * Math.sin(turn)];
    });
    return ink('dot', 'dot', [round]);
  }
  const name = NAMES.get(shape.d) ?? '';
  const placed = outline(shape.d).map((points) =>
    points.map(([x, y]): Point => [shape.tx + shape.s * x, shape.ty + shape.s * y]),
  );
  if (shape.stroke && shape.stroke !== 1.4)
    return ink(
      'bracket',
      'bracket',
      placed.flatMap((points) =>
        points.slice(1).map((point, i) => thick(points[i], point, shape.stroke! * shape.s)),
      ),
    );
  // The only filled shape without a name is a swell's tie, as no score here has a flam.
  const kind = name ? KINDS.find(([pattern]) => pattern.test(name))?.[1] : 'tie';
  return ink(kind ?? 'other', name, placed);
}
