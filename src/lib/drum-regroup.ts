import {
  barMeter,
  beatCells,
  beatLengths,
  divisions,
  fitsGrid,
  onGrid,
  splitBeat,
  type DrumBeat,
  type DrumMeter,
  type DrumSheet,
  type Expression,
  type Point,
} from './drums';

/** The beats of one bar, counted in other groups. Every hit still sounds when it did. Nothing where
 * a hit has no place in its new beat, such as a triplet that would run across two. */
function regroupBar(bar: DrumBeat[], from: number[], to: number[]): DrumBeat[] | undefined {
  const starts = (lengths: number[]) =>
    lengths.map((_, i) => lengths.slice(0, i).reduce((a, b) => a + b, 0));
  const old = starts(from);
  const cells = bar.flatMap((beat, i) =>
    beatCells(beat, from[i]).map((c) => ({ ...c, start: c.start + old[i] })),
  );
  const hits = bar.flatMap((beat, i) => beat.hits.map((h) => ({ ...h, tick: h.tick + old[i] })));
  const next: DrumBeat[] = [];
  for (const [i, start] of starts(to).entries()) {
    const length = to[i];
    const same = old.indexOf(start);
    if (same >= 0 && from[same] === length) {
      next.push(bar[same]);
      continue;
    }
    const inside = hits
      .filter((h) => h.tick >= start && h.tick < start + length)
      .map((h) => ({ ...h, tick: h.tick - start }));
    // Keep the size of the steps where the new beat has such a grid.
    const cell = cells.findLast((c) => c.start <= start)!;
    const usual = (length * cell.division) / cell.length;
    const grids = divisions(length);
    const division = [usual, ...[...grids].sort((a, b) => a - b)].find(
      (n) => grids.includes(n) && fitsGrid(inside, length, n),
    );
    const beat =
      division !== undefined
        ? { division, hits: inside }
        : splitBeat({ division: length / 24, hits: inside }, length);
    if (!beat) return;
    next.push(beat);
  }
  return next;
}

/** The same time in a bar whose beats have other lengths, or nothing past its end. */
export function samePlace(p: Point, from: number[], to: number[]): Point | undefined {
  let tick = p.tick + from.slice(0, p.beat).reduce((a, b) => a + b, 0);
  let beat = 0;
  while (tick >= to[beat]) tick -= to[beat++];
  return beat < to.length ? { bar: p.bar, beat, tick } : undefined;
}

/** A score with the beats of one bar in other groups: its hits and marks stay where they sound.
 * Nothing where one of them would have to move. */
export function regrouped(
  sheet: DrumSheet,
  index: number,
  meter: DrumMeter,
): Pick<DrumSheet, 'bars' | 'expressions'> | undefined {
  const from = beatLengths(barMeter(sheet, index));
  const to = beatLengths(meter);
  if (from.join() === to.join()) return { bars: sheet.bars, expressions: sheet.expressions };
  const bar = regroupBar(sheet.bars[index], from, to);
  if (!bar) return;
  const bars = sheet.bars.map((b, i) => (i === index ? bar : b));
  // Both groupings fill the bar, so every mark has a place in it.
  const place = (p: Point) => (p.bar === index ? samePlace(p, from, to)! : p);
  const expressions = sheet.expressions?.map((e): Expression =>
    'end' in e ? { ...e, at: place(e.at), end: place(e.end) } : { ...e, at: place(e.at) },
  );
  const next = {
    bars,
    meter: index ? sheet.meter : meter,
    meters: bars.map((_, i) => (i === index ? meter : barMeter(sheet, i))),
  };
  const points = expressions?.flatMap((e) => ('end' in e ? [e.at, e.end] : [e.at])) ?? [];
  return points.every((p) => onGrid({ ...sheet, ...next }, p)) ? { bars, expressions } : undefined;
}
