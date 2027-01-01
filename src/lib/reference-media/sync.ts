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

/** Keep millisecond adjustments through saving and subsequent nudges. */
export const tidyOffset = (seconds: number) =>
  Number.isFinite(seconds) ? Math.round(clamp(seconds, -MAX_OFFSET, MAX_OFFSET) * 1000) / 1000 : 0;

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

/**
 * A stretch of uninterrupted audio time, cut where a loop turns: the part of the song each piece
 * plays, and how much later than in the song it is heard.
 */
export function laps(from: number, to: number, loop?: Range | null) {
  if (!loop || loop.end <= loop.start || to <= loop.end) return [{ from, to, shift: 0 }];
  const { start, end } = loop;
  const length = end - start;
  const pieces = [{ from, to: end, shift: 0 }];
  for (
    let lap = Math.max(1, Math.floor((from - start) / length));
    start + lap * length < to;
    lap++
  ) {
    const shift = lap * length;
    pieces.push({ from: Math.max(start, from - shift), to: Math.min(end, to - shift), shift });
  }
  return pieces.filter((piece) => piece.from < piece.to);
}

/** Look ahead on the uninterrupted audio clock, including the first downbeat of each lap. */
export function recordingClicks(
  timeline: FollowTimeline,
  tempo: Tempo,
  from: number,
  to: number,
  loop?: Range | null,
): Click[] {
  return laps(Math.max(0, from), to, loop).flatMap((piece) =>
    songClicks(timeline, tempo, piece.from, piece.to).map((click) => ({
      ...click,
      time: click.time + piece.shift,
    })),
  );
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

/** `m:ss.t`, or with extra precision for lining up a beat. */
export function preciseTime(seconds: number, digits: 1 | 2 | 3 = 1) {
  const scale = 10 ** digits;
  const parts = Math.round(Math.abs(seconds) * scale);
  const sign = seconds < 0 && parts ? '−' : '';
  const whole = Math.floor(parts / scale);
  const rest = String(parts % scale).padStart(digits, '0');
  return `${sign}${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}.${rest}`;
}

/** Accept a displayed timestamp or decimal seconds from a phone's number pad. */
export function parseSyncTime(text: string) {
  const match = /^(?:(\d+):([0-5]?\d)|(\d+))(?:[.,](\d{1,3}))?$/.exec(text.trim());
  if (!match) return null;
  const [, minutes, seconds, total, fraction] = match;
  const whole = total ? Number(total) : Number(minutes) * 60 + Number(seconds);
  return Number.isSafeInteger(whole) ? Number(`${whole}.${fraction ?? '0'}`) : null;
}

/** Where the song is, in words, for the rail's value. */
export function placeText(time: string, timeline: FollowTimeline | null, songTime: number) {
  if (!timeline || songTime < 0 || songTime >= timeline.total) return time;
  return `${time}, ${timeline.segments[positionAt(timeline, songTime).index].label}`;
}
