import type { Box } from './polyrhythm-notation';

/*
 * The editor's layer labels sit in whatever space the finished music leaves around the clef.
 * They never move the music. Only when nothing is free does the view grow, up or down.
 */

/** What to place, in CSS pixels. `up` puts it over the stave, on its notes' side, and `y` level
 * with its bracket in the music. */
export type LabelSize = { width: number; height: number; up: boolean; y?: number };
export type PlacedLabel = { left: number; top: number; width: number; height: number };
type View = { width: number; above: number; height: number };

const STEP = 2;
const CLEAR = 2.5;
/** What it costs to sit on the other side of the stave from its notes. */
const ASTRAY = 64;
/** How much further off a label may sit before the view makes new room for it. */
const BEYOND = 16;

/** The clear spot nearest to the clef, or nothing when there is none in reach. */
function clearSpot(
  ink: readonly Box[],
  { width, height, up, y: level }: LabelSize,
  [left, right]: readonly [number, number],
  [top, bottom]: readonly [number, number],
) {
  let best: { cost: number; left: number; top: number } | undefined;
  const from = level !== undefined ? level - height / 2 : up ? -height - 5 : 45;
  const astray = (y: number) => (up ? y >= 40 : y + height <= 0);
  for (let y = top; y + height <= bottom; y += STEP)
    for (let x = left; x + width <= Math.max(right, left + width); x += STEP) {
      const cost = Math.abs(x) + Math.abs(y - from) / 2 + (astray(y) ? ASTRAY : 0);
      if (best && best.cost <= cost) continue;
      const blocker = ink.find(
        ([l, t, r, b]) =>
          x - CLEAR < r && x + width + CLEAR > l && y - CLEAR < b && y + height + CLEAR > t,
      );
      if (!blocker) best = { cost, left: x, top: y };
      // Go straight to the far side of whatever is in the way.
      else x += Math.floor((blocker[2] + CLEAR - x) / STEP) * STEP;
    }
  return best;
}

/** Places labels in turn around the music in `view`, drawn in a stage of the given size. They
 * keep to the clef and time signature, left of `home`, while there is room there. */
export function placeStaveLabels(
  view: View,
  ink: readonly Box[],
  labels: readonly LabelSize[],
  stage: { width: number; height: number },
  home: number,
) {
  if (!labels.length) return { labels: [], above: view.above, height: view.height };
  const full = Math.max(view.width / stage.width, view.height / stage.height);
  // Keep the music as large as it can be: draw it smaller only while the labels find no room in
  // the space that size leaves over it, under it and beside it.
  for (let unit = full; ; unit *= 1.03) {
    // A stage too low for the labels gets more height than it has, rather than none.
    const last = unit > full * 2.5;
    const stacked = labels.reduce((sum, l) => sum + (l.height + 4) * unit, 0);
    const side = Math.max(0, (stage.width * unit - view.width) / 2 - 6 * unit);
    const spare = last ? stacked : stage.height * unit - view.height;
    const taken = [...ink];
    const placed: PlacedLabel[] = [];
    let [top, bottom] = [-view.above, view.height - view.above];
    for (const label of labels) {
      const size = { ...label, width: label.width * unit, height: label.height * unit };
      const room = Math.max(0, spare - (bottom - top - view.height));
      const within = clearSpot(taken, size, [0, home], [top, bottom]);
      const beyond = clearSpot(taken, size, [-side, home], [top - room, bottom + room]);
      // Room the music does not use yet is for a label it would otherwise send far off.
      const spot = within && (!beyond || within.cost <= beyond.cost + BEYOND) ? within : beyond;
      if (!spot) break;
      const box = { left: spot.left, top: spot.top, width: size.width, height: size.height };
      placed.push(box);
      taken.push([box.left, box.top, box.left + box.width, box.top + box.height]);
      top = Math.min(top, box.top - 1);
      bottom = Math.max(bottom, box.top + box.height + 1);
    }
    if (placed.length < labels.length) continue;
    // Labels beside the music count on this size, so hold it even where the height would not.
    const beside = placed.some((l) => l.left < 0);
    const blank = beside ? Math.max(0, stage.height * unit - (bottom - top)) : 0;
    return { labels: placed, above: blank / 2 - top, height: bottom - top + blank };
  }
}
