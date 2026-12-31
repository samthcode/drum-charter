import { DrumSheetSchema } from './drum-schema';
import {
  KIT,
  PART_DIVISIONS,
  PART_LENGTH,
  barMeter,
  beatCells,
  beatLengths,
  canLink,
  comparePoint,
  conflicts,
  divisions,
  emptyBar,
  feelAt,
  gapAfter,
  gridTick,
  gridTicks,
  isSpan,
  joinedBars,
  keepFeel,
  mapPassage,
  mapPoints,
  polyrhythmBars,
  restAt,
  restEnd,
  scoreBeats,
  scoreRange,
  setMeters,
  shiftBars,
  signAt,
  signSize,
  slot,
  syncMusic,
  writeOut,
  writeOutRest,
  type BarSign,
  type DrumBeat,
  type DrumHit,
  type DrumMeter,
  type DrumSheet,
  type Expression,
  type MultiBarRest,
  type Passage,
  type Point,
  type Polyrhythm,
} from './drums';
import { pluralize } from './format';
import { LOST_MARKS, LOST_REST, losesMarks } from './lost-marks';

/** Beats with their lengths in ticks: 48 (simple) or 72 (compound). */
export type BeatClipboard = { kind: 'beats'; beats: DrumBeat[]; lengths: number[] };
/** Whole bars with their metres. Repeats, phrase marks and polyrhythms count from the first
 * copied bar. */
export type BarClipboard = {
  kind: 'bars';
  bars: DrumBeat[][];
  meters: DrumMeter[];
  signs?: BarSign[];
  rests?: MultiBarRest[];
  passages?: Passage[];
  expressions?: Expression[];
  polyrhythms?: Polyrhythm[];
};
/** A run of steps with the beats they are in: from a step of the first beat to a step of the last.
 * Only their own hits stay in the beats. */
export type StepClipboard = {
  kind: 'steps';
  beats: DrumBeat[];
  lengths: number[];
  from: number;
  to: number;
};
/** Steps of a polyrhythm. Each hit's tick is its place among them, as they have no length alone. */
export type CountClipboard = { kind: 'counts'; hits: DrumHit[]; count: number };
export type DrumClipboard = StepClipboard | BeatClipboard | BarClipboard | CountClipboard;
export type PasteMode = 'new-bar' | 'overwrite';
/** An inclusive range. */
export type Range = [start: number, end: number];
export type PasteOptions = {
  mode: PasteMode;
  barIndex: number;
  beatIndex: number;
  /** Where in the beat an overwrite starts. */
  stepTick?: number;
  /** Bars the user selected on purpose, which the paste replaces in either mode. */
  selectedBars?: Range;
  /** Beats the user selected on purpose, which the paste overwrites from the first. */
  selectedBeats?: Range;
  /** Whether the user selected a run of steps from `stepTick`, to overwrite in either mode. */
  selectedSteps?: boolean;
};
/** Where the pasted music starts, or the last new bar. `loses` says that the score lost a mark of its
 * own, and `notice` speaks up for the copied marks too. */
export type PasteResult =
  | {
      sheet: DrumSheet;
      bar: number;
      beat: number;
      tick: number;
      loses: boolean;
      notice?: string;
    }
  | { error: string };

export const hasHits = (beats: readonly DrumBeat[]) => beats.some((b) => b.hits.length > 0);
export const orderedRange = (a: number, b: number): Range => [Math.min(a, b), Math.max(a, b)];

const metersOf = (sheet: DrumSheet) => sheet.bars.map((_, i) => barMeter(sheet, i));
/** A private copy of the lists that a paste changes. Untouched bars stay shared for undo. */
export const draftOf = (sheet: DrumSheet): DrumSheet => ({ ...sheet, bars: sheet.bars.slice() });
export const linkAt = (sheet: DrumSheet, bar: number) => {
  const sign = signAt(sheet, bar);
  return sign && sign.kind !== 'written' ? sign : undefined;
};

/** Insert empty bars at `index`, or remove as many when `count` is negative. */
export function resizeBars(sheet: DrumSheet, index: number, count: number, meter: DrumMeter) {
  const meters = metersOf(sheet);
  for (let i = 0; i < Math.abs(count); i++) {
    shiftBars(sheet, index, count > 0 ? 1 : -1);
    if (count > 0) {
      sheet.bars.splice(index, 0, emptyBar(meter));
      meters.splice(index, 0, meter);
    } else {
      sheet.bars.splice(index, 1);
      meters.splice(index, 1);
    }
  }
  setMeters(sheet, meters);
}

function unitRange(sheet: DrumSheet, from: number, to: number): [number, number] {
  let [a, b] = joinedBars(sheet, from, to);
  for (;;) {
    const first = restAt(sheet, a);
    const last = restAt(sheet, b);
    const na = Math.min(a, first?.bar ?? a);
    const nb = last ? Math.max(b, last.bar + last.bars - 1) : b;
    if (na === a && nb === b) return [a, b];
    [a, b] = joinedBars(sheet, na, nb);
  }
}

/** The score with a blank bar after this one, or a copy of the chosen unit. A blank bar starts on
 * this bar's grids, as a groove rarely changes its feel at a barline. Bars that share a polyrhythm
 * or multi-bar rest are copied together, and nothing goes in between them. `through` is the last
 * bar to copy, and only applies when `copy` is true. `bar` is the first new one. */
export function insertBars(sheet: DrumSheet, index: number, copy: boolean, through = index) {
  const next = draftOf(sheet);
  const [from, to] = copy ? unitRange(sheet, index, through) : [index, index];
  const bar = Math.max(gapAfter(sheet, to + 1), restEnd(sheet, to) + 1);
  resizeBars(next, bar, to - from + 1, barMeter(sheet, index));
  if (!copy)
    next.bars[bar] = next.bars[bar].map((beat, i) => ({
      ...beat,
      division: sheet.bars[index][i].division,
    }));
  else {
    const { bars, polyrhythms, rests } = scoreRange(sheet, from, to + 1);
    next.bars.splice(bar, bars.length, ...structuredClone(bars));
    const meters = metersOf(next);
    bars.forEach((_, i) => (meters[bar + i] = barMeter(sheet, from + i)));
    setMeters(next, meters);
    if (polyrhythms?.length)
      next.polyrhythms = [
        ...next.polyrhythms!,
        ...structuredClone(polyrhythms).map((p) => ({ ...p, bar: p.bar + bar })),
      ];
    if (rests?.length)
      next.rests = [
        ...(next.rests ?? []),
        ...structuredClone(rests).map((r) => ({ ...r, bar: r.bar + bar })),
      ];
  }
  return { sheet: next, bar };
}
/** The score without these bars and any that share a polyrhythm with them. */
export function removeBars(sheet: DrumSheet, first: number, last = first) {
  const next = draftOf(sheet);
  const [from, to] = joinedBars(sheet, first, last);
  resizeBars(next, from, from - to - 1, sheet.meter);
  return next;
}

/** The score with a linked repeat of a bar, or of two, inserted after it. Nothing when the music
 * could not stay linked. Two bars that share a polyrhythm repeat as one. */
export function appendRepeatBar(sheet: DrumSheet, from: number, to = from): DrumSheet | undefined {
  if (!sheet.bars[to]) return;
  const [first, barIndex] = joinedBars(sheet, from, to);
  const size = barIndex - first + 1;
  const sign = linkAt(sheet, barIndex);
  if (size > 2 || (sign?.kind === 'two' && sign.bar === barIndex)) return;
  const at = barIndex + 1;
  const following = linkAt(sheet, at);
  const next = draftOf(sheet);
  resizeBars(next, at, size, barMeter(sheet, barIndex));
  // Repeating the last bar of a passage extends the passage to hold the new bar.
  if (next.passages)
    next.passages = next.passages.map((p) =>
      p.end === barIndex ? { ...p, end: barIndex + size } : p,
    );
  next.bars.splice(at, size, ...structuredClone(sheet.bars.slice(first, at)));
  // Check against the shifted expressions before syncMusic can prune a broken cross-bar swell.
  if (!canLink(next, at, size)) return;
  next.signs = [...(next.signs ?? []), { bar: at, kind: size === 2 ? 'two' : 'one' }];
  // Bars that already repeated these now repeat the new ones, which hold the same music.
  if (following && following.bar === at && signSize(following) === size)
    next.signs.push({ ...following, bar: at + size });
  syncMusic(next);
  return linkAt(next, at)?.bar === at ? next : undefined;
}

/** Copy a run of beats, counted through the whole score. */
export function copyBeats(sheet: DrumSheet, from: number, to: number): BeatClipboard {
  const beats = scoreBeats(sheet).slice(from, to + 1);
  return {
    kind: 'beats',
    beats: beats.map(({ bar, beat }) => structuredClone(sheet.bars[bar][beat])),
    lengths: beats.map((b) => b.length),
  };
}

/** Copy a run of steps, counted through the whole score as `scoreSteps` does. */
export function copySteps(sheet: DrumSheet, from: number, to: number): StepClipboard {
  const all = scoreSteps(sheet);
  const [first, last] = [all[from], all[to]];
  const { beats, lengths } = copyBeats(sheet, first.index, last.index);
  const place = ({ index }: ScoreStep, i: number) => i - all.findIndex((s) => s.index === index);
  const chosen = (index: number, tick: number) =>
    all.findIndex((s, i) => i >= from && i <= to && s.index === index && s.tick === tick) >= 0;
  beats.forEach((beat, i) => {
    beat.hits = beat.hits.filter((h) => chosen(first.index + i, h.tick));
  });
  return { kind: 'steps', beats, lengths, from: place(first, from), to: place(last, to) };
}

/** Copy steps `from` to `to` of a polyrhythm. */
export const copyCounts = (rhythm: Polyrhythm, from: number, to: number): CountClipboard => ({
  kind: 'counts',
  hits: structuredClone(rhythm.hits)
    .filter((h) => h.tick >= from && h.tick <= to)
    .map((h) => ({ ...h, tick: h.tick - from })),
  count: to - from + 1,
});

/** Repeats, passages and phrase marks travel only when they lie wholly inside the range. Bars
 * that share a polyrhythm are always copied together. */
export function copyBars(sheet: DrumSheet, from: number, to: number): BarClipboard {
  const [startBar, endBar] = unitRange(sheet, from, to);
  const { bars, signs, rests, passages, expressions, polyrhythms } = scoreRange(
    sheet,
    startBar,
    endBar + 1,
  );
  const clip: BarClipboard = {
    kind: 'bars',
    bars: structuredClone(bars),
    meters: metersOf(sheet).slice(startBar, endBar + 1),
  };
  if (signs?.length) clip.signs = structuredClone(signs);
  if (rests?.length) clip.rests = structuredClone(rests);
  if (passages?.length) clip.passages = structuredClone(passages);
  if (expressions?.length) clip.expressions = structuredClone(expressions);
  if (polyrhythms?.length) clip.polyrhythms = structuredClone(polyrhythms);
  return clip;
}

/** What the clipboard holds, for the Paste button: "2 bars", "1 beat", "notes". */
export function describeClipboard(clip: DrumClipboard) {
  if (clip.kind === 'bars') return pluralize(clip.bars.length, 'bar');
  if (clip.kind === 'beats') return pluralize(clip.beats.length, 'beat');
  return 'notes';
}

/** Quintuplet and septuplet steps fall between ticks. Pasting works in 35ths of a tick, where
 * every grid is exact, so a hit either lands on a grid precisely or the paste is refused. */
export const FINE = 35;
const EIGHTH = PART_LENGTH * FINE;

/** The part of a beat that is pasted, in 35ths of a tick. */
export type Source = { beat: DrumBeat; length: number; start: number; end: number };
/** A source with its place in the pasted music. */
type Laid = Source & { from: number; to: number };
/** A hit, or a phrase mark, that needs a step on the new grid. */
type Note = {
  at: number;
  hit?: DrumHit;
  /** Whether it comes from a triplet, quintuplet or septuplet grid. */
  triple: boolean;
  /** Whole eighths from the start of its music, so it has no subdivision to lose. */
  plain: boolean;
  source?: Laid;
};

const isTriple = (length: number, division: number) => (length / division) % 3 !== 0;

/** Every step of a beat, with its exact place. */
export const stepsOf = (beat: DrumBeat, length: number) =>
  beatCells(beat, length).flatMap((cell) =>
    Array.from({ length: cell.division }, (_, i) => ({
      tick: cell.start + gridTick(i, cell.length, cell.division),
      at: Math.round((cell.start + (i * cell.length) / cell.division) * FINE),
      triple: isTriple(cell.length, cell.division),
    })),
  );

/** A step of the score's own grids: its place, the beat it is in counted through the score, and
 * when it starts in 35ths of a tick. */
export type ScoreStep = Point & { index: number; at: number };
export const scoreSteps = (sheet: DrumSheet): ScoreStep[] =>
  scoreBeats(sheet).flatMap(({ bar, beat, start, length }, index) =>
    stepsOf(sheet.bars[bar][beat], length).map(({ tick, at }) => ({
      bar,
      beat,
      tick,
      index,
      at: start * FINE + at,
    })),
  );
/** The copied steps, each with the beat of the clipboard it is in. */
const stepsIn = ({ beats, lengths, from, to }: StepClipboard) =>
  beats.flatMap((beat, i) =>
    stepsOf(beat, lengths[i])
      .filter((_, n) => (i > 0 || n >= from) && (i < beats.length - 1 || n <= to))
      .map((step) => ({ ...step, beat })),
  );

/** The hits of copied steps by their place among them, for a grid with a length of its own. */
function countsOf(clip: StepClipboard | CountClipboard): CountClipboard {
  if (clip.kind === 'counts') return clip;
  const steps = stepsIn(clip);
  return {
    kind: 'counts',
    count: steps.length,
    hits: steps.flatMap(({ beat, tick }, i) =>
      beat.hits.filter((h) => h.tick === tick).map((h) => ({ ...h, tick: i })),
    ),
  };
}
/** Put copied steps on consecutive steps, replacing what is there, or nothing when they run past
 * the last one. `ticks` are where the steps sit. */
function placeCounts(
  hits: DrumHit[],
  ticks: number[],
  clip: StepClipboard | CountClipboard,
): DrumHit[] | undefined {
  const { count, hits: pasted } = countsOf(clip);
  if (count > ticks.length) return;
  const covered = ticks.slice(0, count);
  return [
    ...hits.filter((h) => !covered.includes(h.tick)),
    ...structuredClone(pasted).map((h) => ({ ...h, tick: covered[h.tick] })),
  ].sort((a, b) => a.tick - b.tick || KIT[a.drum].y - KIT[b.drum].y);
}
/** Paste copied steps onto a polyrhythm from one of its steps. */
export function pasteCounts(
  { steps, hits }: Polyrhythm,
  from: number,
  clip: StepClipboard | CountClipboard,
) {
  const ticks = Array.from({ length: steps - from }, (_, i) => from + i);
  return placeCounts(hits, ticks, clip);
}

const wholeBeat = (beat: DrumBeat, length: number): Source => ({
  beat,
  length,
  start: 0,
  end: length * FINE,
});
function sourcesOf(clip: Exclude<DrumClipboard, CountClipboard>): Source[] {
  if (clip.kind === 'steps') {
    const { beats, lengths, from, to } = clip;
    const at = (i: number, step: number) =>
      stepsOf(beats[i], lengths[i])[step]?.at ?? lengths[i] * FINE;
    return beats.map((beat, i) => ({
      beat,
      length: lengths[i],
      start: i ? 0 : at(0, from),
      end: i < beats.length - 1 ? lengths[i] * FINE : at(i, to + 1),
    }));
  }
  if (clip.kind === 'beats') return clip.beats.map((beat, i) => wholeBeat(beat, clip.lengths[i]));
  return clip.bars.flatMap((beats, i) => {
    const lengths = beatLengths(clip.meters[i]);
    return beats.map((beat, j) => wholeBeat(beat, lengths[j]));
  });
}

function notesOf(source: Laid): Note[] {
  const { beat, length, start, end, from } = source;
  const steps = stepsOf(beat, length);
  return beat.hits.flatMap((hit) => {
    const step = steps.find((s) => s.tick === hit.tick);
    if (!step || step.at < start || step.at >= end) return [];
    const at = step.at - start;
    return [{ at: from + at, hit, triple: step.triple, plain: at % EIGHTH === 0, source }];
  });
}

/** Each eighth's own grid, or nothing when the whole-beat grid does not divide into eighths. */
function partDivision({ beat, length }: Pick<Source, 'beat' | 'length'>, part: number) {
  const n = beat.split ? beat.split[part].division : (beat.division * PART_LENGTH) / length;
  return (PART_DIVISIONS as readonly number[]).includes(n) ? n : undefined;
}

/** Whether a note sits exactly on an n-step grid of its own kind. Triplet and straight notes
 * share a tick now and then, but one never turns into the other. */
const suits = ({ at, triple, plain }: Note, length: number, n: number) =>
  (at * n) % (length * FINE) === 0 &&
  (plain || at % EIGHTH === 0 || triple === isTriple(length, n));

/** A beat on a grid that holds every note where it is, or nothing when no grid does. `laid` is
 * the pasted music, which runs from `-origin` to `span - origin` in this beat's own time. */
function regrid(
  old: DrumBeat,
  length: number,
  notes: Note[],
  laid: Laid[],
  origin: number,
  span: number,
  merge: boolean,
): DrumBeat | undefined {
  const hits = notes
    .flatMap(({ at, hit }) =>
      hit ? [{ ...structuredClone(hit), tick: Math.round(at / FINE) }] : [],
    )
    .sort((a, b) => a.tick - b.tick || KIT[a.drum].y - KIT[b.drum].y);
  const end = origin + length * FINE;

  // A tuplet over the whole beat stays whole.
  const tuplets: number[] = [];
  if ((merge || origin < 0 || end > span) && !partDivision({ beat: old, length }, 0))
    tuplets.push(old.division);
  for (const { source, plain } of notes)
    if (source && !plain && source.length === length && !partDivision(source, 0))
      tuplets.push(source.beat.division);
  const tuplet = tuplets.find((n) => notes.every((note) => suits(note, length, n)));
  if (tuplet) return { division: tuplet, hits };

  // Otherwise each eighth keeps its own grid: the pasted one where the paste covers it.
  const oldGrids = Array.from({ length: length / PART_LENGTH }, (_, part) =>
    partDivision({ beat: old, length }, part),
  );
  const grids: number[] = [];
  const held = new Set<number>();
  for (const [part, oldGrid] of oldGrids.entries()) {
    const start = part * EIGHTH;
    const inside = notes
      .filter((n) => n.at >= start && n.at < start + EIGHTH)
      .map((n) => ({ ...n, at: n.at - start }));
    // Part of a whole-beat tuplet has no eighth-note grid of its own.
    if (inside.some((n) => isCut(n, origin, end) && n.at)) return;
    const pasted = [origin + start, origin + start + EIGHTH - 1].map((at) => {
      const source = laid.find((s) => at >= s.from && at < s.to);
      return source && partDivision(source, Math.floor((at - source.from + source.start) / EIGHTH));
    });
    const covered = !merge && origin + start >= 0 && origin + start + EIGHTH <= span;
    const n = [...(covered ? [] : [oldGrid]), ...pasted, ...PART_DIVISIONS].find(
      (n) => n && inside.every((note) => suits(note, PART_LENGTH, n)),
    );
    if (!n) return;
    grids.push(n);
    if (inside.length) held.add(n);
  }
  if (!held.size || grids.every((n, i) => n === oldGrids[i])) return { ...old, hits };
  // An empty eighth takes on its neighbours' grid, so the beat stays whole where it can.
  const whole = [...held][0] * grids.length;
  if (held.size === 1 && divisions(length).includes(whole)) return { division: whole, hits };
  return { division: old.division, hits, split: grids.map((division) => ({ division })) };
}
/** Whether a note belongs to a whole-beat tuplet that a beat boundary would cut in two. */
const isCut = ({ source, plain }: Note, start: number, end: number) =>
  !!source && !plain && !partDivision(source, 0) && (source.from < start || source.to > end);

/** Lay music over the score from a step, replacing only what it covers. Every pasted hit keeps
 * its exact place in time, so the music may cross beats and barlines but its rhythm never
 * changes. Bars are added in the last metre when the music runs past the end. `at` is where in
 * the beat it starts, in 35ths of a tick. With `merge`, the music already there stays too. */
export function overwrite(
  sheet: DrumSheet,
  sources: Source[],
  bar: number,
  beat: number,
  at: number,
  merge = false,
) {
  let span = 0;
  const laid = sources.map((source): Laid => {
    const from = span;
    span += source.end - source.start;
    return { ...source, from, to: span };
  });
  const pasted = laid.flatMap(notesOf);
  // Where the beat being written starts, counted from the start of the pasted music.
  let origin = -at;
  for (; origin < span; bar++, beat = 0) {
    if (bar === sheet.bars.length) resizeBars(sheet, bar, 1, barMeter(sheet, bar - 1));
    const link = linkAt(sheet, bar);
    if (link) writeOut(sheet, link);
    const rest = restAt(sheet, bar);
    if (rest) writeOutRest(sheet, rest);
    const lengths = beatLengths(barMeter(sheet, bar));
    const beats = sheet.bars[bar].slice();
    for (; beat < lengths.length && origin < span; beat++) {
      const start = origin;
      const length = lengths[beat];
      const end = (origin += length * FINE);
      const same = laid.find(
        (s) => s.from === start && s.to === end && !s.start && s.length === length,
      );
      if (same && !(merge && beats[beat].hits.length)) {
        beats[beat] = structuredClone(same.beat);
        continue;
      }
      const old = beats[beat];
      const laidHere = pasted
        .filter((n) => n.at >= start && n.at < end)
        .map((n) => ({ ...n, at: n.at - start }));
      const kept = stepsOf(old, length)
        .filter((s) => merge || start + s.at < 0 || start + s.at >= span)
        .map((step) => ({ ...step, plain: step.at % EIGHTH === 0 }));
      const notes: Note[] = [
        ...kept.flatMap((step) =>
          old.hits
            .filter(
              (h) =>
                h.tick === step.tick &&
                !laidHere.some((n) => n.at === step.at && slot(n.hit!.drum) === slot(h.drum)),
            )
            .map((hit) => ({ ...step, hit })),
        ),
        ...laidHere,
      ];
      // Phrase marks outside the paste keep their steps too, unless the music needs another grid.
      const marks = kept.filter((step) =>
        sheet.expressions?.some((e) =>
          pointsOf(e).some((p) => p.bar === bar && p.beat === beat && p.tick === step.tick),
        ),
      );
      const next =
        regrid(old, length, [...notes, ...marks], laid, start, span, merge) ??
        regrid(old, length, notes, laid, start, span, merge);
      if (!next)
        return notes.some((n) => isCut(n, start, end))
          ? 'Can’t split this tuplet across beats.'
          : 'These rhythms don’t fit in one beat.';
      beats[beat] = next;
    }
    sheet.bars[bar] = beats;
  }
}

const pointsOf = (e: Expression) => (isSpan(e) ? [e.at, e.end] : [e.at]);

/** Replace `count` bars from `start` with copied bars. A count of zero inserts them. Returns how
 * many repeat and phrase marks of the score could not be kept, how many copied ones were left out,
 * and those that went in. */
function replaceBars(sheet: DrumSheet, start: number, count: number, clip: BarClipboard) {
  const total = clip.bars.length;
  const inside = (n: number) => n >= start && n < start + total;
  const replaced = (n: number) => n >= start && n < start + count;
  // Marks inside the replaced bars go with them. One that reaches outside is a loss to report.
  let lost = 0;
  let left = 0;
  const copied = new Set<Expression | BarSign>();
  const feel = feelAt(sheet, start + count);
  // A feel or tempo set where the new bars start still holds for them, unless they bring their own.
  const opens = (e: Expression) =>
    (e.kind === 'feel' || e.kind === 'tempo') &&
    !comparePoint(e.at, { bar: start, beat: 0, tick: 0 }) &&
    !clip.expressions?.some((other) => other.kind === e.kind && !other.at.bar);
  if (count)
    sheet.expressions = sheet.expressions?.filter((e) => {
      if (opens(e)) return true;
      const gone = pointsOf(e).filter((p) => replaced(p.bar)).length;
      if (gone && gone < pointsOf(e).length) lost++;
      return !gone;
    });

  const linkOutside = (s: BarSign, inRange: (n: number) => boolean) =>
    s.kind !== 'written' && !(inRange(s.bar) && (s.kind !== 'two' || inRange(s.bar + 1)));
  if (count)
    sheet.polyrhythms = sheet.polyrhythms?.filter((p) => {
      const [a, b] = polyrhythmBars(sheet, p);
      return a >= start + count || b < start;
    });
  const beforeLinks = (sheet.signs ?? []).filter((s) => linkOutside(s, replaced)).length;
  resizeBars(sheet, start + Math.min(count, total), total - count, clip.meters[0]);
  const meters = metersOf(sheet);
  for (let i = start; i < start + total; i++) {
    const link = linkAt(sheet, i);
    if (link) writeOut(sheet, link);
    sheet.bars[i] = structuredClone(clip.bars[i - start]);
    meters[i] = clip.meters[i - start];
  }
  setMeters(sheet, meters);
  const afterLinks = (sheet.signs ?? []).filter((s) => linkOutside(s, inside)).length;
  lost += Math.max(0, beforeLinks - afterLinks);

  const signs = (clip.signs ?? []).map((s) => ({ ...s, bar: s.bar + start }));
  for (const sign of signs) copied.add(sign);
  sheet.signs = [...(sheet.signs ?? []).filter((s) => !inside(s.bar)), ...signs];
  const keptRests = (sheet.rests ?? []).filter(
    (r) => r.bar + r.bars <= start || r.bar >= start + total,
  );
  const addedRests = (clip.rests ?? []).map((r) => ({ ...r, bar: r.bar + start }));
  if (keptRests.length || addedRests.length) sheet.rests = [...keptRests, ...addedRests];
  else delete sheet.rests;
  if (clip.polyrhythms)
    sheet.polyrhythms = [
      ...(sheet.polyrhythms ?? []),
      ...clip.polyrhythms.map((p) => ({ ...structuredClone(p), bar: p.bar + start })),
    ];
  if (clip.passages) {
    const kept = (sheet.passages ?? []).filter((p) => !inside(p.start) || !inside(p.end));
    const added = clip.passages
      .map((p) => mapPassage(p, (n) => n + start))
      .filter((p) => !kept.some((q) => q.start <= p.end && q.end >= p.start));
    left += clip.passages.length - added.length;
    sheet.passages = [...kept, ...added];
  }
  if (clip.expressions) {
    const kept = sheet.expressions ?? [];
    const added = clip.expressions
      .map((e) => mapPoints(e, (n) => n + start))
      .filter((e) => !kept.some((other) => conflicts(e, other)));
    left += clip.expressions.length - added.length;
    for (const e of added) copied.add(e);
    sheet.expressions = [...kept, ...added];
    // Bars often come from under the same feel or tempo, which needs no second mark.
    for (const e of added) if (isRestated(sheet, e)) dropExpression(sheet, e);
  }
  if (start + total < sheet.bars.length) keepFeel(sheet, start + total, feel);
  return { lost, left, copied };
}

/** Whether a feel or tempo mark says only what is in force before it. */
function isRestated(sheet: DrumSheet, mark: Expression) {
  if (mark.kind !== 'feel' && mark.kind !== 'tempo') return false;
  const before = (sheet.expressions ?? [])
    .filter((e) => e !== mark && comparePoint(e.at, mark.at) <= 0)
    .toSorted((a, b) => comparePoint(a.at, b.at));
  if (mark.kind === 'feel')
    return (before.findLast((e) => e.kind === 'feel')?.value ?? 'straight') === mark.value;
  const last = before.findLast((e) => ['tempo', 'a-tempo', 'rit', 'accel'].includes(e.kind));
  return last?.kind === 'tempo' && last.bpm === mark.bpm && last.unit === mark.unit;
}
function dropExpression(sheet: DrumSheet, mark: Expression) {
  sheet.expressions = sheet.expressions!.filter((e) => e !== mark);
}

const sum = (values: number[]) => values.reduce((total, n) => total + n, 0);

/** Paste into a copy of the score. Whole bars go in as new bars after the current one, and beats
 * and steps do as `mode` says, unless the user selected a run to replace. Refuses rather than move
 * a hit or change a subdivision. */
export function pasteClipboard(
  sheet: DrumSheet,
  clip: DrumClipboard,
  {
    mode,
    barIndex,
    beatIndex,
    stepTick = 0,
    selectedBars: selected,
    selectedBeats,
    selectedSteps,
  }: PasteOptions,
): PasteResult {
  const selectedBars = selected && unitRange(sheet, ...selected);
  /** Where new bars go in, clear of any polyrhythm or multi-bar rest crossing the next barline. */
  const after = Math.max(gapAfter(sheet, barIndex + 1), restEnd(sheet, barIndex) + 1);
  const next = draftOf(sheet);
  const intoRun = !!selectedBeats || !!selectedSteps;
  let bar = barIndex;
  let beat = 0;
  let tick = 0;
  /** Counted where whole bars go in, as replaced bars take their phrase marks and signs along. */
  let marks: ReturnType<typeof replaceBars> | undefined;
  let problem: string | undefined;

  if (clip.kind === 'bars' && selectedBars) {
    bar = selectedBars[0];
    marks = replaceBars(next, bar, selectedBars[1] - bar + 1, clip);
  } else if (clip.kind === 'bars') {
    marks = replaceBars(next, after, 0, clip);
    // The last new bar, so that pasting again carries on after it.
    bar = after + clip.bars.length - 1;
  } else if (clip.kind === 'counts') {
    beat = selectedBeats?.[0] ?? beatIndex;
    const link = linkAt(next, bar);
    if (link) writeOut(next, link);
    const target = next.bars[bar][beat];
    const ticks = gridTicks(target, beatLengths(barMeter(next, bar))[beat]);
    tick = selectedBeats ? 0 : stepTick;
    const hits = placeCounts(target.hits, ticks.slice(ticks.indexOf(tick)), clip);
    if (hits) {
      next.bars[bar] = next.bars[bar].slice();
      next.bars[bar][beat] = { ...target, hits };
    } else problem = 'Those notes don’t fit in this beat.';
  } else {
    const sources = sourcesOf(clip);
    if (!intoRun && (selectedBars || mode === 'new-bar')) {
      // Room for the music in blank bars of the metre here. Any beats left over stay as rests.
      const meter = barMeter(sheet, selectedBars?.[0] ?? barIndex);
      const count = Math.ceil(
        sum(sources.map((s) => s.end - s.start)) / (sum(beatLengths(meter)) * FINE),
      );
      const blank: BarClipboard = {
        kind: 'bars',
        bars: Array.from({ length: count }, () => emptyBar(meter)),
        meters: Array(count).fill(meter),
      };
      const start = selectedBars?.[0] ?? after;
      marks = replaceBars(next, start, selectedBars ? selectedBars[1] - start + 1 : 0, blank);
      problem = overwrite(next, sources, start, 0, 0);
      bar = selectedBars ? start : after + count - 1;
    } else {
      beat = selectedBeats?.[0] ?? beatIndex;
      tick = selectedBeats ? 0 : stepTick;
      const steps = stepsOf(next.bars[bar][beat], beatLengths(barMeter(next, bar))[beat]);
      const at = steps.find((s) => s.tick === tick)?.at ?? tick * FINE;
      problem = overwrite(next, sources, barIndex, beat, at);
    }
  }
  if (problem) return { error: problem };

  const laid = [...(next.expressions ?? []), ...(next.signs ?? []).filter((s) => signSize(s))];
  syncMusic(next);
  const { passages, jumps } = sheet;
  const beforeMarks = marks ? { passages, jumps } : sheet;
  let loses = losesMarks(beforeMarks, next);
  let nonRestLoss = losesMarks({ ...beforeMarks, rests: [] }, next);
  let left = false;
  if (marks) {
    const held = new Set<Expression | BarSign>([
      ...(next.expressions ?? []),
      ...(next.signs ?? []),
    ]);
    const gone = laid.filter((mark) => !held.has(mark));
    const markLoss = marks.lost > 0 || gone.some((mark) => !marks.copied.has(mark));
    loses ||= markLoss;
    nonRestLoss ||= markLoss;
    left = marks.left > 0 || gone.length > 0;
  }
  if (!DrumSheetSchema.safeParse(next).success)
    return {
      error:
        clip.kind === 'bars' && clip.polyrhythms && next.passages?.length
          ? 'A rhythm can’t start or end inside a repeated passage.'
          : 'That can’t be pasted here.',
    };
  return {
    sheet: next,
    bar,
    beat,
    tick,
    loses,
    ...(loses || left ? { notice: !nonRestLoss && !left ? LOST_REST : LOST_MARKS } : {}),
  };
}

/** Check stored music through the score schema, by laying it out as a score of its own. */
export function parseClipboard(input: unknown): DrumClipboard | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as
    | Partial<BarClipboard>
    | Partial<BeatClipboard>
    | Partial<StepClipboard>
    | Partial<CountClipboard>;
  const score = (bars: unknown, meters: unknown[], rest = {}) => {
    const parsed = DrumSheetSchema.safeParse({
      ...rest,
      revision: 1,
      id: 'clipboard',
      meter: meters[0],
      meters,
      bars,
    });
    return parsed.success ? parsed.data : null;
  };
  /** One beat a bar, in a metre that starts with a beat of its length. */
  const parseBeats = (beats: unknown[], lengths: unknown[]) => {
    if (beats.length !== lengths.length || lengths.some((n) => n !== 48 && n !== 72)) return null;
    const meters = lengths.map((n) => (n === 72 ? '6/8' : '2/4'));
    const sheet = score(
      beats.map((beat, i) => [beat, emptyBar(meters[i])[1]]),
      meters,
    );
    return sheet && sheet.bars.map(([beat]) => beat);
  };
  switch (raw.kind) {
    case 'bars': {
      const { bars, meters, signs, rests, passages, expressions, polyrhythms } = raw;
      if (!Array.isArray(meters)) return null;
      const sheet = score(bars, meters, { signs, rests, passages, expressions, polyrhythms });
      return sheet && copyBars(sheet, 0, sheet.bars.length - 1);
    }
    case 'beats': {
      if (!Array.isArray(raw.beats) || !Array.isArray(raw.lengths)) return null;
      const beats = parseBeats(raw.beats, raw.lengths);
      return beats && { kind: 'beats', beats, lengths: [...raw.lengths] };
    }
    case 'steps': {
      const { from, to } = raw;
      if (!Array.isArray(raw.beats) || !raw.beats.length || !Array.isArray(raw.lengths))
        return null;
      const beats = parseBeats(raw.beats, raw.lengths);
      if (!beats || !Number.isInteger(from) || !Number.isInteger(to)) return null;
      const clip: StepClipboard = {
        kind: 'steps',
        beats,
        lengths: [...raw.lengths],
        from: from!,
        to: to!,
      };
      const last = beats.length - 1;
      if (from! < 0 || to! < 0 || (!last && from! > to!)) return null;
      if (
        from! >= gridTicks(beats[0], clip.lengths[0]).length ||
        to! >= gridTicks(beats[last], clip.lengths[last]).length
      )
        return null;
      const steps = stepsIn(clip);
      if (
        beats.some((b) => b.hits.some((h) => !steps.some((s) => s.beat === b && s.tick === h.tick)))
      )
        return null;
      return clip;
    }
    case 'counts': {
      const { hits, count } = raw;
      // Checked as a polyrhythm over one beat, which always has room for a second step.
      const sheet = score([emptyBar('2/4')], ['2/4'], {
        polyrhythms: [{ bar: 0, beat: 0, beats: 1, steps: Math.max(2, Number(count)), hits }],
      });
      const [parsed] = sheet?.polyrhythms ?? [];
      if (!parsed || !count || parsed.hits.some((h) => h.tick >= count)) return null;
      return { kind: 'counts', hits: parsed.hits, count };
    }
    default:
      return null;
  }
}

const CLIPBOARD_KEY = 'drumcharter:drum-clipboard:v1';
/** Covers private browsing and full storage. It is always as fresh as the stored copy. */
let memory: DrumClipboard | null = null;

export function readDrumClipboard(): DrumClipboard | null {
  if (memory || typeof window === 'undefined') return memory;
  try {
    memory = parseClipboard(JSON.parse(window.sessionStorage.getItem(CLIPBOARD_KEY) ?? 'null'));
  } catch {
    // Nothing usable is stored.
  }
  return memory;
}
export function writeDrumClipboard(clip: DrumClipboard) {
  memory = clip;
  try {
    window.sessionStorage.setItem(CLIPBOARD_KEY, JSON.stringify(clip));
  } catch {
    // The copy in memory still works until the page reloads.
  }
}
