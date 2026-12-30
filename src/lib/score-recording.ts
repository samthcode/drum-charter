import { barMeter, beatLengths, type DrumSheet } from './drums';
import type { ScorePass } from './playback/grooves';
import type { Tape } from './score-tape';

/** Where a stretch of the tape comes in the song, evenly from one end to the other. */
export type TimedSpan = { left: number; right: number; from: number; to: number };

/** The bars heard on one time through the score: the one at that moment, or else the nearest.
 * Where one ends as another starts, it is the one that starts. */
export function passesAt(passes: readonly ScorePass[], time: number): ScorePass[] {
  const laps: ScorePass[][] = [];
  for (const pass of passes) {
    const lap = laps.at(-1);
    if (lap && lap.at(-1)!.index < pass.index) lap.push(pass);
    else laps.push([pass]);
  }
  const away = (lap: ScorePass[]) => Math.max(lap[0].start - time, time - lap.at(-1)!.end, 0);
  return laps.reduce((best, lap) => (away(lap) <= away(best) ? lap : best), laps[0] ?? []);
}

/** The song under the tape, step by step, so that what is heard comes over the note that plays it.
 * A bar that repeats inside the score has its first time through. */
export function songSpans(sheet: DrumSheet, tape: Tape, passes: readonly ScorePass[]): TimedSpan[] {
  const spans: TimedSpan[] = [];
  let last: { x: number; time: number } | undefined;
  const to = (x: number, time: number) => {
    if (last) {
      // Swing can move a note past one of a polyrhythm that is written after it.
      if (time <= last.time || x <= last.x) return;
      spans.push({ left: last.x, right: x, from: last.time, to: time });
    }
    last = { x, time };
  };
  /** The end of the bar before, until it is known whether the song carries on from there. */
  let ending: { x: number; time: number } | undefined;
  for (const { bar, end, left, right, card } of tape.bars) {
    const pass = passes.find((p) => p.bar === bar);
    if (ending && (!pass || card || Math.abs(ending.time - pass.start) > 0.01)) {
      to(ending.x, ending.time);
      last = undefined;
    }
    ending = undefined;
    if (!pass) continue;
    if (card) {
      last = undefined;
      to(left, pass.start);
      // The song can leave before the rest is over.
      const run = passes.slice(passes.indexOf(pass)).filter((p, i) => p.bar === bar + i);
      const heard = run.findLast((p) => p.bar <= end)!;
      const bars = heard.bar - bar + (heard.end - heard.start) / heard.whole;
      to(left + ((right - left) * bars) / (end - bar + 1), heard.end);
      last = undefined;
      continue;
    }
    const lengths = beatLengths(barMeter(sheet, bar));
    const starts = lengths.map((_, i) => lengths.slice(0, i).reduce((a, b) => a + b, 0));
    const steps = tape.columns
      .filter((c) => c.bar === bar)
      .map(({ beat, tick, x }) => ({
        x,
        time: pass.at(starts[beat] + tick),
      }));
    // A shorter bar of the song leaves the rest of this one out.
    const cut = steps.find((s) => s.time > pass.end - 1e-6);
    for (const { x, time } of steps) if (time < pass.end - 1e-6) to(x, time);
    if (cut) {
      to(cut.x, pass.end);
      last = undefined;
    } else ending = { x: right, time: pass.end };
  }
  if (ending) to(ending.x, ending.time);
  return spans;
}
