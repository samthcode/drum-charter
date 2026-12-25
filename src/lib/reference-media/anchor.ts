import type { Chart, ChartBeat, HeardBeats, SyncAnchor } from '../model-core';
import type { FollowSegment, FollowTimeline } from '../play-follow';
import { uid } from '../uid';
import { tidyOffset } from './sync';

/*
 * A recording is lined up with the chart by one beat whose place in it is known. Everything else is
 * counted from there, by the chart's bars, metres and tempos, so when those change before the beat
 * it is the start of the song that moves. Without such a beat, `offset` says where bar 1 is.
 *
 * The recording holds when the beat is heard. Which beat that is belongs to the chart: an edit
 * made against the recording can give it another name in one arrangement and not the next.
 */

export type Beat = ChartBeat;
export type Sync = { offset: number; anchor?: SyncAnchor };
/** A chart as a recording is lined up with it: how it plays, and its own names for known beats. */
export type Played = { timeline: FollowTimeline | null; beats?: HeardBeats };

/** Beats a chart keeps names for, so that a recording put back by Undo finds its own. */
const MOST_BEATS = 20;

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

function nameIn({ id, section, bar, beat }: SyncAnchor, beats?: HeardBeats): Beat | undefined {
  return beats?.[id] ? beats[id].beat : { section, bar, beat };
}

/** The beat a recording is lined up by in this chart, or null where only its offset counts. */
export function knownBeat({ anchor }: Sync, { timeline, beats }: Played): Beat | null {
  const beat = anchor && nameIn(anchor, beats);
  return beat && beatTime(timeline, beat) !== null ? beat : null;
}

/** Where bar 1 falls in the recording, which may be before it starts. */
export function offsetOf(sync: Sync, played: Played) {
  const { offset, anchor } = sync;
  if (!anchor) return offset;
  const beat = knownBeat(sync, played);
  const into = beat ? beatTime(played.timeline, beat)! : played.beats?.[anchor.id]?.into;
  return into === undefined ? offset : anchor.time - into;
}

/** A recording lined up by a beat, or without one by bar 1, wherever that comes to be. */
export function syncAt(timeline: FollowTimeline | null, beat: Beat | null, seconds: number): Sync {
  const time = tidyOffset(seconds);
  const into = beat && beatTime(timeline, beat);
  if (!beat || into === null) return { offset: time };
  return { offset: tidyOffset(time - into), anchor: { ...beat, id: uid(), time } };
}

/** The same beat, heard a little later or earlier. */
export const nudged = ({ offset, anchor }: Sync, seconds: number): Sync => ({
  offset: tidyOffset(offset + seconds),
  ...(anchor && { anchor: { ...anchor, time: tidyOffset(anchor.time + seconds) } }),
});

/**
 * After an edit has left `chart` playing as `after`, keep what it needs to find its recordings'
 * known beats again. `before` is how it played. An ordinary edit moves the beat along with its
 * section. One made against the recording itself, such as moving a boundary to where it is heard,
 * moves nothing else, so the beat takes its new name.
 */
export function keepBeats(
  chart: Pick<Chart, 'heardBeats'>,
  syncs: readonly Sync[],
  before: Played,
  after: FollowTimeline | null,
  onRecording: boolean,
) {
  for (const sync of syncs) {
    const { anchor } = sync;
    if (!anchor) continue;
    const was = anchor.time - offsetOf(sync, before);
    const name = nameIn(anchor, chart.heardBeats);
    const at = name ? beatTime(after, name) : null;
    const stayed = at !== null && Math.abs(at - was) < SAME;
    const next = onRecording
      ? { into: was, beat: beatAt(after, was) ?? (stayed ? name : undefined) }
      : { into: at ?? was, beat: name };
    const into = chart.heardBeats?.[anchor.id]?.into ?? anchor.time - sync.offset;
    if (sameBeat(next.beat, name) && Math.abs(next.into - into) <= SAME) continue;
    const others = Object.entries(chart.heardBeats ?? {}).filter(([id]) => id !== anchor.id);
    chart.heardBeats = Object.fromEntries([...others.slice(1 - MOST_BEATS), [anchor.id, next]]);
  }
}
const sameBeat = (a?: Beat, b?: Beat) =>
  a?.section === b?.section && a?.bar === b?.bar && a?.beat === b?.beat;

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
