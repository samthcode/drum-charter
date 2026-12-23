import { draftOf, FINE, linkAt, overwrite, resizeBars, type Source } from './drum-clipboard';
import { DrumSheetSchema } from './drum-schema';
import {
  barMeter,
  beatLengths,
  emptyBar,
  endOf,
  keepFeel,
  feelAt,
  polyrhythmBars,
  scoreBeats,
  setMeters,
  signatureOf,
  syncMusic,
  type DrumBeat,
  type DrumMeter,
  type DrumSheet,
} from './drums';
import { meterKeepsPolyrhythms } from './polyrhythm-edit';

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
  /** Whether a repeat or a phrase mark had to go. */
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

export function metreBars(sheet: DrumSheet, bar: number, scope: MetreScope): [number, number] {
  const last = sheet.bars.length - 1;
  return scope === 'bar' ? [bar, bar] : [scope === 'on' ? bar : 0, last];
}

/** The score in another metre, for one bar or more. Nothing where that cannot be done, as when
 * the barlines would have to cross a polyrhythm or a tuplet. */
export function changeMetre(
  sheet: DrumSheet,
  bar: number,
  meter: DrumMeter,
  scope: MetreScope,
  keep: MetreKeep,
): MetreChange | undefined {
  const [from, to] = metreBars(sheet, bar, scope);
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
    // A rhythm over beats that change goes, and takes its notes with it.
    next.polyrhythms = sheet.polyrhythms?.filter((p) => {
      const [a, b] = polyrhythmBars(sheet, p);
      for (let i = a; i <= b; i++)
        if (
          changed(i) &&
          (keep === 'empty' || !meterKeepsPolyrhythms({ ...sheet, polyrhythms: [p] }, i, meter))
        )
          return false;
      return true;
    });
    for (let i = from; i <= to; i++) {
      if (!changed(i)) continue;
      const old = beatLengths(meters[i]);
      const lengths = beatLengths(meter);
      const blank = blankLike(sheet.bars[i], old, meter);
      next.bars[i] = blank;
      if (keep === 'empty' || linkAt(sheet, i)) continue;
      const music = musicOf(sheet, i, i, total(lengths));
      const problem = overwrite(next, music, i, 0, 0);
      // Where the beats fall differently, a tuplet can lie across two. Keep up to the first change.
      if (problem) {
        const split = old.findIndex((length, j) => length !== lengths[j]);
        next.bars[i] = blank.map((b, j) => (j < split ? sheet.bars[i][j] : b));
      }
    }
    if (feel) keepFeel(next, to + 1, feel);
  }
  syncMusic(next);
  if (!DrumSheetSchema.safeParse(next).success) return;
  const lost = keep === 'empty' ? 0 : Math.max(0, notes(sheet) - notes(next));
  const marks = (s: DrumSheet) =>
    (s.expressions?.length ?? 0) + (s.signs?.length ?? 0) + (s.passages?.length ?? 0);
  return {
    sheet: next,
    lost,
    loose: marks(next) < marks(sheet),
    bar: Math.min(bar, next.bars.length - 1),
  };
}
