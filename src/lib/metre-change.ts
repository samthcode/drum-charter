import { draftOf, FINE, linkAt, overwrite, resizeBars, type Source } from './drum-clipboard';
import { regrouped, samePlace } from './drum-regroup';
import { DrumSheetSchema } from './drum-schema';
import {
  barMeter,
  beatLengths,
  emptyBar,
  endOf,
  keepFeel,
  feelAt,
  polyrhythmBars,
  restAt,
  sameScore,
  scoreBeats,
  setMeters,
  signatureOf,
  signSize,
  syncMusic,
  type DrumBeat,
  type DrumMeter,
  type DrumSheet,
  type Expression,
  type Point,
  type Polyrhythm,
} from './drums';
import { losesMarks } from './lost-marks';
import { keptPolyrhythms } from './polyrhythm-edit';

/** Which bars take the new metre: the one on show, that one and all after it, or every bar. */
export type MetreScope = 'bar' | 'on' | 'all';
/** What becomes of the notes: each bar keeps those that fit, the same music runs on under new
 * barlines, or the bars start empty. */
export type MetreKeep = 'fit' | 'reflow' | 'empty';
export type MetreChange = {
  sheet: DrumSheet;
  /** Where the bar on show is now. */
  bar: number;
  /** Notes the new bars have no room for. */
  lost: number;
  /** Whether a repeat, a phrase mark or a rhythm had to go. */
  loose: boolean;
};

const total = (lengths: number[]) => lengths.reduce((a, b) => a + b, 0);
const notes = (sheet: DrumSheet) =>
  sheet.bars.flat().reduce((sum, b) => sum + b.hits.length, 0) +
  (sheet.polyrhythms ?? []).reduce((sum, p) => sum + p.hits.length, 0);

/** The music of some bars, as pieces to lay under other barlines, up to a length in ticks. */
function musicOf(sheet: DrumSheet, from: number, to: number, length = Infinity): Source[] {
  const beats = scoreBeats(sheet).filter((b) => b.bar >= from && b.bar <= to);
  return beats.flatMap(({ bar, beat, start, length: own }) => {
    const left = length - (start - beats[0].start);
    if (left <= 0) return [];
    return [
      { beat: sheet.bars[bar][beat], length: own, start: 0, end: Math.min(own, left) * FINE },
    ];
  });
}
/** A blank bar on the grids of the old one, wherever a beat of the same length stands. */
const blankLike = (old: DrumBeat[], from: number[], meter: DrumMeter) => {
  const lengths = beatLengths(meter);
  return emptyBar(meter).map((blank, i) => {
    const near =
      old[i] && from[i] === lengths[i] ? old[i] : old.findLast((_, j) => from[j] === lengths[i]);
    return near ? { ...blank, division: near.division } : blank;
  });
};

/** Lay one bar's music into a blank bar of another metre. Where it cannot go in whole, as when a
 * tuplet would lie across two beats, only the hits that cannot be written stay out. */
function layBar(draft: DrumSheet, music: Source[], bar: number) {
  if (!overwrite(draft, music, bar, 0, 0)) return;
  const lengths = beatLengths(barMeter(draft, bar));
  let start = 0;
  for (const source of music) {
    let at = start;
    let beat = 0;
    while (at >= lengths[beat]) at -= lengths[beat++];
    const lay = (hits: DrumBeat['hits']) =>
      overwrite(draft, [{ ...source, beat: { ...source.beat, hits } }], bar, beat, at * FINE, true);
    const { hits } = source.beat;
    if (hits.length && lay(hits)) for (const hit of hits) lay([hit]);
    start += source.length;
  }
}

/** The score with bars of one time signature counted in other groups. Bars that repeat a changed
 * one follow it. A polyrhythm goes where no beat starts with it any more. */
function regroupBars(
  sheet: DrumSheet,
  [from, to]: [number, number],
  meter: DrumMeter,
): DrumSheet | undefined {
  const meters = sheet.bars.map((_, i) => barMeter(sheet, i));
  const next = meters.map((m, i) =>
    i >= from && i <= to && signatureOf(m) === signatureOf(meter) ? meter : m,
  );
  for (const sign of (sheet.signs ?? [])
    .filter((s) => linkAt(sheet, s.bar))
    .toSorted((a, b) => a.bar - b.bar)) {
    const size = signSize(sign);
    // The bars of a repeat are all counted alike, so two of them change together or not at all.
    const source = next.slice(sign.bar - size, sign.bar);
    if (size && meters[sign.bar] !== meter && source.every((m) => m === meter))
      next.fill(meter, sign.bar, sign.bar + size);
  }
  let result = draftOf(sheet);
  for (const [i, m] of next.entries()) {
    if (m === meters[i]) continue;
    const music = regrouped(result, i, m);
    if (!music) return;
    result = { ...result, ...music, bars: music.bars.slice() };
    setMeters(
      result,
      next.map((n, j) => (j <= i ? n : meters[j])),
    );
  }
  result.polyrhythms = keptPolyrhythms(sheet, result);
  return result;
}

export function metreBars(sheet: DrumSheet, bar: number, scope: MetreScope): [number, number] {
  const last = sheet.bars.length - 1;
  if (scope === 'bar') {
    const rest = restAt(sheet, bar);
    return rest ? [rest.bar, rest.bar + rest.bars - 1] : [bar, bar];
  }
  return [scope === 'on' ? bar : 0, last];
}

/** The score in another metre, for one bar or more. Nothing where that cannot be done, as when
 * the barlines would have to cross a polyrhythm or a tuplet. Where the bar on show is in that time
 * signature already, its beats are grouped anew. Notes, marks and polyrhythms that stay all keep
 * their time in the bar. */
export function changeMetre(
  sheet: DrumSheet,
  bar: number,
  meter: DrumMeter,
  scope: MetreScope,
  keep: MetreKeep,
): MetreChange | undefined {
  const [from, to] = metreBars(sheet, bar, scope);
  if (signatureOf(barMeter(sheet, bar)) === signatureOf(meter)) {
    const next = regroupBars(sheet, [from, to], meter);
    return next && settled(sheet, next, bar);
  }
  const next = draftOf(sheet);
  const meters = sheet.bars.map((_, i) => barMeter(sheet, i));
  const changed = (i: number) =>
    i >= from && i <= to && signatureOf(meters[i]) !== signatureOf(meter);
  const feel = to + 1 < sheet.bars.length ? feelAt(sheet, to + 1) : undefined;

  if (keep === 'reflow') {
    if (sheet.polyrhythms?.some((p) => polyrhythmBars(sheet, p)[1] >= from && p.bar <= to)) return;
    // Repeats and marks count bars, so only plain music can run on under other barlines.
    const inside = (n: number) => n >= from && n <= to;
    if (
      sheet.signs?.some((s) => inside(s.bar)) ||
      sheet.rests?.some((r) => r.bar <= to && r.bar + r.bars - 1 >= from) ||
      sheet.jumps?.length ||
      sheet.passages?.some((p) => p.end >= from && p.start <= to) ||
      sheet.expressions?.some((e) =>
        [e.at, endOf(e)].some((p) => inside(p.bar) && (p.bar > from || p.beat || p.tick)),
      )
    )
      return;
    const music = musicOf(sheet, from, to);
    const length = music.reduce((sum, s) => sum + s.end, 0) / FINE;
    const count = Math.ceil(length / total(beatLengths(meter)));
    resizeBars(next, to + 1, count, meter);
    for (let i = 0; i < count; i++)
      next.bars[to + 1 + i] = blankLike(sheet.bars[from], beatLengths(meters[from]), meter);
    if (overwrite(next, music, to + 1, 0, 0)) return;
    const marks = sheet.expressions;
    resizeBars(next, from, from - to - 1, meter);
    if (marks) next.expressions = marks.filter((e) => e.at.bar <= from);
  } else {
    setMeters(
      next,
      meters.map((m, i) => (changed(i) ? meter : m)),
    );
    // Bars that start empty lose their polyrhythms too.
    const emptied = (p: Polyrhythm) => {
      const [a, b] = polyrhythmBars(sheet, p);
      return keep === 'empty' && meters.some((_, i) => i >= a && i <= b && changed(i));
    };
    next.polyrhythms = sheet.polyrhythms?.filter((p) => !emptied(p));
    const place = (p: Point) =>
      changed(p.bar) ? samePlace(p, beatLengths(meters[p.bar]), beatLengths(meter)) : p;
    next.expressions = sheet.expressions?.flatMap((e): Expression[] => {
      const at = place(e.at);
      if (!at) return [];
      if (!('end' in e)) return [{ ...e, at }];
      const end = place(e.end);
      return end ? [{ ...e, at, end }] : [];
    });
    // A repeat bar has its music too, in case the bar it repeats keeps its metre. Where they
    // change alike, the repeat holds and takes its music from there.
    const loose = { ...next, signs: undefined };
    for (let i = from; i <= to; i++) {
      if (!changed(i)) continue;
      next.bars[i] = blankLike(sheet.bars[i], beatLengths(meters[i]), meter);
      if (keep !== 'empty') layBar(loose, musicOf(sheet, i, i, total(beatLengths(meter))), i);
    }
    next.polyrhythms = keptPolyrhythms({ ...sheet, polyrhythms: next.polyrhythms }, next);
    if (feel) keepFeel(next, to + 1, feel);
  }
  const change = settled(sheet, next, bar);
  // What a bar holds is meant to go where it starts empty.
  return change && keep === 'empty'
    ? { ...change, lost: 0, loose: losesMarks(sheet, change.sheet) }
    : change;
}
function settled(sheet: DrumSheet, next: DrumSheet, bar: number): MetreChange | undefined {
  syncMusic(next);
  if (!DrumSheetSchema.safeParse(next).success) return;
  return {
    sheet: next,
    lost: Math.max(0, notes(sheet) - notes(next)),
    loose:
      losesMarks(sheet, next) || (next.polyrhythms?.length ?? 0) < (sheet.polyrhythms?.length ?? 0),
    bar: Math.min(bar, next.bars.length - 1),
  };
}

/** The change to make without asking, where every choice comes to the same. */
export function plainChange(sheet: DrumSheet, bar: number, meter: DrumMeter) {
  const one = changeMetre(sheet, bar, meter, 'bar', 'fit');
  if (!one) return;
  if (signatureOf(barMeter(sheet, bar)) !== signatureOf(meter))
    return sheet.bars.length === 1 && !one.lost && !one.loose ? one : undefined;
  const every = changeMetre(sheet, bar, meter, 'all', 'fit');
  return !one.lost && every && sameScore(every.sheet, one.sheet) ? one : undefined;
}
