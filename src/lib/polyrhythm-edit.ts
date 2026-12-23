import {
  barMeter,
  beatLengths,
  coveredBeats,
  polyrhythmBars,
  polyrhythmsFit,
  POLYRHYTHM_STEPS,
  scoreBeats,
  validPolyrhythm,
  type BeatPlace,
  type BeatSpan,
  type DrumHit,
  type DrumMeter,
  type DrumSheet,
  type Polyrhythm,
} from './drums';

/** The run of beats from one place in `scoreBeats` up to and including another. */
export const spanBetween = (all: BeatPlace[], from: number, to: number): BeatSpan => ({
  bar: all[from].bar,
  beat: all[from].beat,
  beats: to - from + 1,
});
/** The first and last beat a run covers, as places in `scoreBeats`. */
export function spanEnds(all: BeatPlace[], { bar, beat, beats }: BeatSpan): [number, number] {
  const from = all.findIndex((b) => b.bar === bar && b.beat === beat);
  return [from, from + beats - 1];
}

/** When each step starts, and the end of the last, in ticks from the start of the score. */
export function stepTimes(sheet: DrumSheet, p: Polyrhythm) {
  const beats = coveredBeats(sheet, p);
  const from = beats[0].start;
  const length = beats.at(-1)!.start + beats.at(-1)!.length - from;
  return Array.from({ length: p.steps + 1 }, (_, i) => from + (i * length) / p.steps);
}
/** The beat that sounds at a time. */
export const beatAt = (all: BeatPlace[], time: number) =>
  all.findLast((b) => b.start <= time + 1e-6) ?? all[0];
/** The step that starts nearest to a time, in the same bar where there is one. */
export function nearestStep(sheet: DrumSheet, p: Polyrhythm, time: number) {
  const all = scoreBeats(sheet);
  const { bar } = beatAt(all, time);
  const score = (at: number) => Math.abs(at - time) + (beatAt(all, at).bar === bar ? 0 : 1e9);
  const times = stepTimes(sheet, p).slice(0, -1);
  return times.reduce((best, at, i) => (score(at) < score(times[best]) ? i : best), 0);
}

/** Whether a polyrhythm may cover these beats. `except` is the one that would move there. */
export function spanFits(sheet: DrumSheet, span: BeatSpan, except?: Polyrhythm) {
  const next = { ...span, steps: POLYRHYTHM_STEPS[0], hits: [] };
  return (
    validPolyrhythm(sheet, next) &&
    polyrhythmsFit({
      ...sheet,
      polyrhythms: [...(sheet.polyrhythms ?? []).filter((p) => p !== except), next],
    })
  );
}
/** A new, empty polyrhythm. It starts on the first count that differs from the beats and from
 * any other over the same ones. */
export function newPolyrhythm(sheet: DrumSheet, span: BeatSpan): Polyrhythm {
  const taken = (sheet.polyrhythms ?? [])
    .filter((p) => p.bar === span.bar && p.beat === span.beat && p.beats === span.beats)
    .map((p) => p.steps);
  const free = (n: number) => !taken.includes(n) && span.beats % n !== 0;
  return { ...span, steps: [3, 5, 7, 2].find(free) ?? 3, hits: [] };
}
/** The polyrhythms of a score that still start, cross barlines and end when they did once its bars
 * have other metres, each on the beat that now starts there. The others have no place left. */
export function keptPolyrhythms(before: DrumSheet, after: DrumSheet) {
  const [old, all] = [scoreBeats(before), scoreBeats(after)];
  const inBar = (beats: BeatPlace[], { bar, start }: BeatPlace) =>
    start - beats.find((b) => b.bar === bar)!.start;
  /** Its length, and where the barlines inside it fall. */
  const shape = (beats: BeatPlace[]) => {
    const [first, last] = [beats[0], beats.at(-1)!];
    const barlines = beats.filter((b) => b !== first && !b.beat).map((b) => b.start);
    return [...barlines, last.start + last.length].map((time) => time - first.start).join();
  };
  return before.polyrhythms?.flatMap((p) => {
    const was = coveredBeats(before, p, old);
    const at = all.find((b) => b.bar === p.bar && inBar(all, b) === inBar(old, was[0]));
    if (!at) return [];
    const span = { ...p, beat: at.beat };
    const now = coveredBeats(after, span, all);
    return now.length === p.beats && shape(now) === shape(was) ? [span] : [];
  });
}

/** A hit from another layer, by how far through the shown time it falls (0 to 1), and how near the
 * next of its layer comes. */
export type Ghost = { hit: DrumHit; at: number; gap: number };
/** What the other layers play between two times. `active` is the layer on show: a polyrhythm's
 * place in the score, or -1 for the beats' own hits. */
export function otherHits(sheet: DrumSheet, active: number, from: number, to: number): Ghost[] {
  const inside = ({ at }: { at: number }) => at > from - 1e-6 && at < to - 1e-6;
  const own =
    active < 0
      ? []
      : scoreBeats(sheet)
          .filter((b) => b.start < to && b.start + b.length > from)
          .flatMap(({ bar, beat, start }) =>
            sheet.bars[bar][beat].hits.map((hit) => ({ hit, at: start + hit.tick })),
          );
  const others = (sheet.polyrhythms ?? []).map((p, i) => {
    if (i === active || !p.hits.length) return [];
    const times = stepTimes(sheet, p);
    return p.hits.map((hit) => ({ hit, at: times[hit.tick] }));
  });
  return [own, ...others].flatMap((layer) =>
    layer.filter(inside).map(({ hit, at }, _, all) => ({
      hit,
      at: (at - from) / (to - from),
      gap: Math.min(...all.map((h) => Math.abs(h.at - at) || Infinity)) / (to - from),
    })),
  );
}
