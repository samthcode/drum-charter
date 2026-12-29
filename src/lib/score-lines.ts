import {
  barMeter,
  beatLengths,
  closesRepeat,
  meterChanges,
  passageAt,
  restAt,
  signAt,
  signSize,
  type DrumBeat,
  type DrumMeter,
  type DrumSheet,
} from './drums';
import { measureBeats, onsetEdges, type Measure } from './drum-notation';
import { continues, regionBeats } from './polyrhythm-notation';

type Range = {
  change?: DrumMeter;
  bar: number;
  from: number;
  to: number;
  /** Number of bars consolidated into this multi-bar rest, when >= 2. */
  restBars?: number;
};
export type StaveLine = {
  ranges: Range[];
  showMeter: boolean;
  width: number;
  /** Fraction of the column to draw this line across, when less than all of it. */
  share?: number;
};
export function repeatSpace(sheet: DrumSheet, bar: number, from: number, to: number, endBar = bar) {
  const passage = passageAt(sheet, bar);
  return (
    (passage?.start === bar && !from ? 17 : 0) +
    (passage && closesRepeat(passage, endBar) && to === sheet.bars[endBar].length ? 13 : 0)
  );
}

/** Whether a time signature takes two figures side by side. */
export const isWide = (meter: string) => meter.indexOf('/') === 2;

export function measureWidths(measure: Measure) {
  return measureBeats(measure).map((b) => b.width);
}

/** The first hit has no preceding step to make room for a grace note or
 * displaced head. Keep the same clearance after a clef, signature or barline. */
export function staveLead(
  beat: DrumBeat,
  prefix: DrumMeter | 'clef' | 'barline',
  left = onsetEdges(beat.hits.filter((h) => h.tick === 0)).left,
) {
  const base = prefix === 'barline' ? 20 : prefix === 'clef' ? 40 : isWide(prefix) ? 90 : 72;
  return base + Math.max(0, left - 11);
}

/** A written bar's room on the line, shared by the screen and print. */
export function measureBar(sheet: DrumSheet, bar: number) {
  const beats = sheet.bars[bar];
  const meter = barMeter(sheet, bar);
  const regions = regionBeats(sheet, bar);
  return {
    meter,
    change: meterChanges(sheet, bar),
    widths: measureWidths({
      beats,
      lengths: beatLengths(meter),
      bar,
      expressions: sheet.expressions,
      regions,
    }),
    /** A polyrhythm's steps stay even over a barline, so it takes no room there. */
    lead: (beat: number, prefix: DrumMeter | 'clef' | 'barline') =>
      prefix === 'barline' && continues(sheet, bar, beat)
        ? 0
        : staveLead(beats[beat], prefix, regions[beat]?.left),
    silent: beats.every((b, i) => !b.hits.length && !regions[i]),
    /** Where the bar may split between lines, which is never inside a polyrhythm. */
    splits: beats.flatMap((_, i) => (i && !continues(sheet, bar, i) ? [i] : [])),
  };
}

// A deliberate link is an indivisible printed unit. Its width is independent
// of the source's ornaments, grid and density. Excerpts without the source
// have already been written out by scoreRange.
export const SIGN_SPAN = 88;
export const REST_SPAN = 112;

export function placeRest(
  sheet: DrumSheet,
  bar: number,
  lines: StaveLine[],
  capacity: number,
  maxBars: number,
) {
  const rest = restAt(sheet, bar);
  if (!rest) return false;
  if (rest.bar !== bar) return true;
  const meter = barMeter(sheet, bar);
  const change = meterChanges(sheet, bar);
  const to = sheet.bars[bar].length;
  const endBar = bar + rest.bars - 1;
  const range: Range = {
    bar,
    from: 0,
    to,
    restBars: rest.bars,
    ...(change ? { change: meter } : {}),
  };
  const space = repeatSpace(sheet, bar, 0, to, endBar);
  const continuation =
    REST_SPAN + space + staveLead(sheet.bars[bar][0], change ? meter : 'barline');
  const prev = lines.at(-1);
  if (
    prev &&
    !prev.ranges[0].from &&
    prev.ranges.length < maxBars &&
    prev.width + continuation <= capacity
  ) {
    prev.ranges.push(range);
    prev.width += continuation;
  } else {
    const showMeter = change;
    const width = REST_SPAN + space + staveLead(sheet.bars[bar][0], showMeter ? meter : 'clef');
    lines.push({
      ranges: [{ bar, from: 0, to, restBars: rest.bars }],
      showMeter,
      width,
    });
  }
  return true;
}

export function placeSign(
  sheet: DrumSheet,
  bar: number,
  lines: StaveLine[],
  capacity: number,
  maxBars: number,
) {
  const sign = signAt(sheet, bar);
  if (!sign || sign.kind === 'written') return false;
  if (sign.bar !== bar) return true;
  const ranges = Array.from({ length: signSize(sign) }, (_, i) => ({
    bar: bar + i,
    from: 0,
    to: sheet.bars[bar + i].length,
  }));
  const width = ranges.reduce(
    (sum, r) => sum + SIGN_SPAN + 20 + repeatSpace(sheet, r.bar, 0, r.to),
    0,
  );
  const prev = lines.at(-1);
  if (
    prev &&
    !prev.ranges[0].from &&
    prev.ranges.length + ranges.length <= maxBars &&
    prev.width + width <= capacity
  ) {
    prev.ranges.push(...ranges);
    prev.width += width;
  } else lines.push({ ranges, showMeter: false, width: width + 20 });
  return true;
}

// A scaled-down line may squeeze a little further to take in one more bar.
const SQUEEZE = 1.25;

/**
 * Pack complete measures first. Only split a dense measure where a beat ends. `scale` follows
 * the surrounding text; `musicScale` is the score's own size. Below 1 it shrinks the staff from
 * its full-size layout, so more bars share each line of the same column.
 */
export function scoreLines(
  sheet: DrumSheet,
  available: number,
  large = false,
  scale = 1,
  musicScale = 1,
): StaveLine[] {
  const shrink = large ? 1 : Math.min(1, musicScale);
  if (!large) scale *= Math.max(1, musicScale);
  // The column's width in stave units at the reduced size. Every full-size line shares one
  // width, except a dense beat that overflows it.
  const row =
    shrink < 1
      ? Math.min(...scoreLines(sheet, available, large, scale).map((l) => l.width)) / shrink
      : Infinity;
  const maxBars = Math.floor(4 / shrink);
  const minScale = large ? Math.min(1.26, Math.max(0.81, available / 450)) : 0.6;
  const desired = large ? 1.55 : Math.min(1.12, Math.max(0.74, available / 500)) * scale;
  const target = available / Math.max(minScale, desired);
  const limit = Math.min(available / (minScale * shrink), row * SQUEEZE);
  const lines: StaveLine[] = [];
  const capacity = large
    ? Math.max(available / 1.25, Math.min(560, available / 0.5))
    : Math.min(available / (0.55 * scale * shrink), row * SQUEEZE);
  for (const [bar, beats] of sheet.bars.entries()) {
    if (placeRest(sheet, bar, lines, capacity, maxBars)) continue;
    if (placeSign(sheet, bar, lines, capacity, maxBars)) continue;
    const { meter, change, widths, lead: leadAt, splits, silent } = measureBar(sheet, bar);
    const span = widths.reduce((sum, n) => sum + n, 0);
    const previous = lines.at(-1);
    const continuation =
      repeatSpace(sheet, bar, 0, beats.length) + span + leadAt(0, change ? meter : 'barline');
    // Use complete bars across the line, including changes of metre. On a
    // phone a pair of ordinary bars can share a system even in the reader.
    if (
      previous &&
      previous.ranges.length < maxBars &&
      previous.ranges[0].from === 0 &&
      previous.width + continuation <= capacity
    ) {
      previous.ranges.push({
        bar,
        from: 0,
        to: beats.length,
        ...(change ? { change: meter } : {}),
      });
      previous.width += continuation;
      continue;
    }
    // Balance overflowing systems, then keep splitting either half as needed.
    // Even a bar full of sextuplets can break between any two beats.
    function place(from: number, to: number, span: number) {
      const showMeter = change && from === 0;
      const lead = repeatSpace(sheet, bar, from, to) + leadAt(from, showMeter ? meter : 'clef');
      const inside = splits.filter((i) => i > from && i < to);
      if (lead + span <= limit || !inside.length || silent) {
        lines.push({ ranges: [{ bar, from, to }], showMeter, width: lead + span });
        return;
      }
      let split = inside[0];
      let smallest = Infinity;
      for (const i of inside) {
        const left = widths.slice(from, i).reduce((sum, n) => sum + n, 0);
        const longest = Math.max(lead + left, leadAt(i, 'clef') + span - left);
        if (longest < smallest) {
          smallest = longest;
          split = i;
        }
      }
      const left = widths.slice(from, split).reduce((sum, n) => sum + n, 0);
      place(from, split, left);
      place(split, to, span - left);
    }
    place(0, beats.length, span);
  }
  if (shrink < 1) {
    const widest = lines.reduce((max, l) => Math.max(max, l.width), row);
    const full = Math.min(widest, Math.max(row, capacity));
    const most = Math.max(...lines.map((l) => l.ranges.length));
    for (const [i, line] of lines.entries()) {
      // Fill the column, except for a score of one line or a short final line. Those keep to
      // their full-size share, so the notes hold their spacing instead of spreading out.
      let share = 1;
      if (lines.length === 1) share = shrink;
      else if (i === lines.length - 1) share = Math.max(shrink, line.ranges.length / most);
      line.width = Math.max(line.width, full * share);
      line.share = Math.min(1, line.width / full);
    }
    return lines;
  }
  // Hold the staff size steady through short final lines without letting
  // a single dense beat shrink a whole score.
  const widest = lines.reduce((max, l) => Math.max(max, l.width), target);
  for (const line of lines)
    line.width = Math.max(line.width, Math.min(widest, Math.max(target, available / 0.55)));
  return lines;
}
