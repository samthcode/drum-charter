import {
  positionAt,
  songClicks,
  type Click,
  type FollowTimeline,
  type Tempo,
} from '../play-follow';

/*
 * The recording and the chart keep different clocks. `offset` is where bar 1 falls in the
 * recording, so song time is media time less the offset, and is negative before bar 1.
 */

export const RATES = [0.5, 0.75, 1, 1.25, 1.5] as const;
/** The next speed down, wrapping to the fastest, from any speed YouTube may be at. */
export const nextRate = (rate: number) =>
  RATES.findLast((slower) => slower < rate) ?? RATES[RATES.length - 1];

/** The furthest bar 1 may be put from the start of a recording, either way. */
export const MAX_OFFSET = 3600;
/** How much of the recording before bar 1 Play starts with. */
export const LEAD_IN = 2;

export const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/** Offsets are kept to a hundredth of a second, finer than anybody can set one. */
export const tidyOffset = (seconds: number) =>
  Number.isFinite(seconds) ? Math.round(clamp(seconds, -MAX_OFFSET, MAX_OFFSET) * 100) / 100 : 0;

/** Where Play starts a recording: at its beginning, or just before a bar 1 further in. */
export const startPoint = (offset: number) => Math.max(0, offset - LEAD_IN);

export type Range = { start: number; end: number };

/** A stretch of the song in the recording's time, or null when the recording has none of it. */
export function toMedia(range: Range, offset: number, duration: number): Range | null {
  const start = Math.max(0, range.start + offset);
  const end = Math.min(duration || Infinity, range.end + offset);
  return end - start > 0.05 ? { start, end } : null;
}

/** Whether the loop is over and the recording should go back. A place past it plays on. */
export const loopIsOver = (loop: Range, before: number, now: number) =>
  before < loop.end && now >= loop.end;

/** Look ahead on the uninterrupted audio clock, including the first downbeat of each lap. */
export function recordingClicks(
  timeline: FollowTimeline,
  tempo: Tempo,
  from: number,
  to: number,
  loop?: Range | null,
): Click[] {
  if (!loop || to <= loop.end) return songClicks(timeline, tempo, Math.max(0, from), to);
  const { start, end } = loop;
  const length = end - start;
  const clicks = songClicks(timeline, tempo, Math.max(0, from), end);
  const first = Math.max(1, Math.floor((from - start) / length));
  for (let lap = first; start + lap * length < to; lap++) {
    const shift = lap * length;
    const beats = songClicks(
      timeline,
      tempo,
      Math.max(start, from - shift),
      Math.min(end, to - shift),
    );
    for (const beat of beats) clicks.push({ ...beat, time: beat.time + shift });
  }
  return clicks;
}

export type MediaSection = Range & { id: string; label: string };

/** The chart's sections where they fall in the recording. Timed lyric lines are not sections. */
export function mediaSections(
  timeline: FollowTimeline | null,
  offset: number,
  duration: number,
): MediaSection[] {
  return (timeline?.segments ?? []).flatMap((segment) => {
    if (segment.id.startsWith('line:')) return [];
    const { start, duration: length, id, label } = segment;
    const range = toMedia({ start, end: start + length }, offset, duration);
    return range ? [{ id, label, ...range }] : [];
  });
}

/** The section playing at a point of the song, or null before bar 1 and after the last. */
export function sectionAt(sections: readonly MediaSection[], time: number): MediaSection | null {
  return sections.find((section) => time >= section.start && time < section.end) ?? null;
}

export type BeatGrid = { times: Float64Array; accents: Uint8Array };

/** Every beat of the chart in song time, worked out once and searched while drawing. */
export function beatGrid(timeline: FollowTimeline | null, tempo: Tempo): BeatGrid | null {
  if (!timeline || !tempo.bpm) return null;
  const clicks = songClicks(timeline, tempo, 0, timeline.total);
  return {
    times: Float64Array.from(clicks, (click) => click.time),
    accents: Uint8Array.from(clicks, (click) => Number(click.accent)),
  };
}

/** The first index whose time is at or after `time`. */
export function firstFrom(times: Float64Array, time: number) {
  let low = 0;
  let high = times.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (times[middle] < time) low = middle + 1;
    else high = middle;
  }
  return low;
}

/** `m:ss.t`, for a place set to a tenth of a second. */
export function preciseTime(seconds: number) {
  const tenths = Math.round(Math.abs(seconds) * 10);
  const sign = seconds < 0 && tenths ? '−' : '';
  const whole = Math.floor(tenths / 10);
  return `${sign}${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}.${tenths % 10}`;
}

/** Where the song is, in words, for the rail's value. */
export function placeText(time: string, timeline: FollowTimeline | null, songTime: number) {
  if (!timeline || songTime < 0 || songTime >= timeline.total) return time;
  return `${time}, ${timeline.segments[positionAt(timeline, songTime).index].label}`;
}
