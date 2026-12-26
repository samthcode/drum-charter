import type { FollowTimeline } from '../play-follow';
import { countedSegments, type Beat } from './anchor';
import { clamp } from './sync';

/** The ruler counts pulses, not seconds. Keep one run per metre or tempo change, even in long charts. */
export function beatRuler(timeline: FollowTimeline | null) {
  let length = 0;
  const sections = countedSegments(timeline).map(({ id, label, pieces, estimated }) => {
    const start = length;
    let bar = 1;
    const runs = pieces.map(({ bars, beats }) => {
      const run = { start: length, bar, beats };
      // A timestamp can cut the last bar short. Don't offer beats in the next section.
      length += Math.ceil(bars * beats - 1e-6);
      bar += Math.ceil(bars);
      return run;
    });
    return { id, label, estimated, start, end: length, runs };
  });
  function at(position: number) {
    const index = clamp(Math.round(position), 0, length - 1);
    const section = sections.findLast((part) => part.start <= index)!;
    const run = section.runs.findLast((piece) => piece.start <= index)!;
    const into = index - run.start;
    return {
      index,
      section,
      beat: {
        section: section.id,
        bar: run.bar + Math.floor(into / run.beats),
        beat: 1 + (into % run.beats),
      },
    };
  }
  function indexOf(beat: Beat | null) {
    const section = beat && sections.find((part) => part.id === beat.section);
    if (!section) return 0;
    const run = section.runs.findLast((piece) => piece.bar <= beat.bar)!;
    return clamp(
      run.start + (beat.bar - run.bar) * run.beats + beat.beat - 1,
      section.start,
      section.end - 1,
    );
  }
  return length ? { sections, length, at, indexOf } : null;
}

export type BeatRuler = NonNullable<ReturnType<typeof beatRuler>>;
