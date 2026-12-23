import { draftOf, linkAt } from './drum-clipboard';
import { isFoot, KIT, scoreBeats, type DrumHit, type DrumSheet, type Point } from './drums';
import { beatAt, stepTimes } from './polyrhythm-edit';

export type Hand = 'L' | 'R';
/** Patterns every drummer knows by name, each played round and round. */
export const STICKINGS = [
  { name: 'Alternate', hands: 'RL' },
  { name: 'Paradiddle', hands: 'RLRRLRLL' },
  { name: 'Doubles', hands: 'RRLL' },
  { name: 'Paradiddle-diddle', hands: 'RLRRLL' },
  { name: 'Double paradiddle', hands: 'RLRLRRLRLRLL' },
  { name: 'Triples', hands: 'RRRLLL' },
] as const;

/** Everything the hands play at one moment, from the top of the stave down. In a polyrhythm
 * `tick` counts its steps, and the bar and beat are where that step falls. */
export type Stroke = Point & { hits: DrumHit[] };
function strokesIn(hits: DrumHit[], at: (tick: number) => Omit<Point, 'tick'>): Stroke[] {
  const hands = hits
    .filter((h) => !isFoot(h.drum))
    .sort((a, b) => a.tick - b.tick || KIT[a.drum].y - KIT[b.drum].y);
  return [...new Set(hands.map((h) => h.tick))].map((tick) => ({
    ...at(tick),
    tick,
    hits: hands.filter((h) => h.tick === tick),
  }));
}
/** The strokes of the beats' own layer, or of one polyrhythm. A bar that repeats another follows
 * its source, so it has none to change. */
export function handStrokes(sheet: DrumSheet, rhythm?: number): Stroke[] {
  if (rhythm !== undefined) {
    const p = sheet.polyrhythms![rhythm];
    const beats = scoreBeats(sheet);
    const times = stepTimes(sheet, p);
    return strokesIn(p.hits, (tick) => {
      const { bar, beat } = beatAt(beats, times[tick]);
      return { bar, beat };
    });
  }
  return sheet.bars.flatMap((bar, i) =>
    linkAt(sheet, i)
      ? []
      : bar.flatMap(({ hits }, beat) => strokesIn(hits, () => ({ bar: i, beat }))),
  );
}

/** Write a hand for each stroke, by its place among them, or take it off. Two drums struck at once
 * take both hands: the upper one the hand given, the lower one the other. */
export function setHands(
  sheet: DrumSheet,
  strokes: Stroke[],
  handOf: (stroke: Stroke, i: number) => Hand | undefined,
): DrumSheet {
  const hands = new Map<DrumHit, Hand | undefined>();
  strokes.forEach((stroke, i) => {
    const hand = handOf(stroke, i);
    stroke.hits.forEach((hit, j) => hands.set(hit, j % 2 ? otherHand(hand) : hand));
  });
  const change = (hits: DrumHit[]) =>
    hits.map((hit) => {
      if (!hands.has(hit) || hands.get(hit) === hit.hand) return hit;
      const { hand: _, ...rest } = hit;
      const hand = hands.get(hit);
      return hand ? { ...rest, hand } : rest;
    });
  const next = draftOf(sheet);
  for (const bar of new Set(strokes.map((s) => s.bar)))
    next.bars[bar] = next.bars[bar].map((b) => ({ ...b, hits: change(b.hits) }));
  if (sheet.polyrhythms)
    next.polyrhythms = sheet.polyrhythms.map((p) => ({ ...p, hits: change(p.hits) }));
  return next;
}
export const otherHand = (hand: Hand | undefined) =>
  hand && (hand === 'R' ? ('L' as const) : ('R' as const));
/** Play a pattern over the strokes, from its start. */
export const stick = (sheet: DrumSheet, strokes: Stroke[], pattern: string) =>
  setHands(sheet, strokes, (_, i) => pattern[i % pattern.length] as Hand);
/** Lead with the other hand. */
export const swapHands = (sheet: DrumSheet, strokes: Stroke[]) =>
  setHands(sheet, strokes, ({ hits }) => otherHand(hits[0].hand));
