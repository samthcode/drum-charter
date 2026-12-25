import type { SyncAnchor } from '../model-core';
import type { FollowSegment, FollowTimeline } from '../play-follow';
import { tidyOffset } from './sync';

/*
 * A recording is lined up with the chart by one beat whose place in it is known. Everything else is
 * counted from there, by the chart's bars, metres and tempos, so when those change before the beat
 * it is the start of the song that moves. Without such a beat, `offset` says where bar 1 is.
 */

export type { SyncAnchor };
export type Beat = Omit<SyncAnchor, 'time'>;
export type Sync = { offset: number; anchor?: SyncAnchor };

/** How far apart, in seconds, two places can be and still be the same beat. */
const SAME = 0.005;

/** The sections a beat can be chosen in. Timed lyric lines have no bars to count. */
export const countedSegments = (timeline: FollowTimeline | null) =>
  timeline?.segments.filter((segment) => segment.pieces.length > 0) ?? [];

/** How many beats each bar of a section has, a last bar cut short included. */
export const barBeats = (segment: FollowSegment) =>
  segment.pieces.flatMap(({ bars, beats }) =>
    Array<number>(Math.max(1, Math.ceil(bars - 1e-6))).fill(beats),
  );

/**
 * Where a beat falls in song time, or null when its section isn't in this chart. A bar past the
 * section's end is counted on at its last tempo: a section cut or shortened still starts where it did.
 */
export function beatTime(timeline: FollowTimeline | null, { section, bar, beat }: Beat) {
  const segment = countedSegments(timeline).find(({ id }) => id === section);
  if (!segment) return null;
  let at = segment.start;
  let left = bar - 1;
  for (const [i, { bars, beats, secondsPerBar }] of segment.pieces.entries()) {
    if (left < bars - 1e-6 || i === segment.pieces.length - 1)
      return at + (left + (beat - 1) / beats) * secondsPerBar;
    at += bars * secondsPerBar;
    left -= bars;
  }
  return null;
}

/** The beat at a point in song time, or null when there is none just there. */
export function beatAt(timeline: FollowTimeline | null, time: number): Beat | null {
  const segment = countedSegments(timeline).findLast(({ start }) => start <= time + SAME);
  if (!segment) return null;
  for (const [bar, beats] of barBeats(segment).entries())
    for (let beat = 1; beat <= beats; beat++) {
      const found = { section: segment.id, bar: bar + 1, beat };
      if (Math.abs(beatTime(timeline, found)! - time) < SAME) return found;
    }
  return null;
}

/** The beat a recording is lined up by in this chart, or null where only its offset counts. */
export function anchorIn({ anchor }: Sync, timeline: FollowTimeline | null, chartId: string) {
  if (!anchor || (anchor.chart && anchor.chart !== chartId)) return null;
  return beatTime(timeline, anchor) === null ? null : anchor;
}

/** Where bar 1 falls in the recording, which may be before it starts. */
export function offsetOf(sync: Sync, timeline: FollowTimeline | null, chartId: string) {
  const anchor = anchorIn(sync, timeline, chartId);
  return anchor ? anchor.time - beatTime(timeline, anchor)! : sync.offset;
}

/** A recording lined up by a beat. The song's first beat is bar 1, which needs no anchor. */
export function syncAt(timeline: FollowTimeline | null, beat: Beat | null, seconds: number): Sync {
  const time = tidyOffset(seconds);
  const into = beat && beatTime(timeline, beat);
  if (!beat || !into) return { offset: time };
  return { offset: tidyOffset(time - into), anchor: { ...beat, time } };
}

/**
 * The same alignment after an edit made against the recording itself, such as moving a boundary to
 * where it is heard: nothing else may move, so the known beat takes its new name in this chart.
 */
export function heldSync(
  sync: Sync,
  before: FollowTimeline | null,
  after: FollowTimeline | null,
  chartId: string,
): Sync {
  const anchor = anchorIn(sync, before, chartId);
  if (!anchor) return sync;
  const exact = offsetOf(sync, before, chartId);
  const offset = tidyOffset(exact);
  const beat = beatAt(after, anchor.time - exact);
  if (!beat) return { offset };
  const same = beat.section === anchor.section && beat.bar === anchor.bar;
  if (same && beat.beat === anchor.beat) return { offset, anchor };
  return { offset, anchor: { ...beat, time: anchor.time, chart: chartId } };
}

/** The beat as it is counted now: beat 4 of a bar cut to 3/4 is the next bar's first. */
export function countedBeat(timeline: FollowTimeline | null, beat: Beat): Beat {
  const time = beatTime(timeline, beat);
  return (time !== null && beatAt(timeline, time)) || beat;
}

/** A beat in words, as short as it can be: "Chorus bar 1", "Verse 2 bar 3 beat 2", "bar 1". */
export function beatName(timeline: FollowTimeline | null, named: Beat | null) {
  const beat = named && countedBeat(timeline, named);
  const label = beat && countedSegments(timeline).find(({ id }) => id === beat.section)?.label;
  if (!label || beatTime(timeline, beat) === 0) return 'bar 1';
  return `${label} bar ${beat.bar}${beat.beat > 1 ? ` beat ${beat.beat}` : ''}`;
}
