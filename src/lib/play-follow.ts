import { edgeScrollSpeed } from './reorder';
import { sectionBars } from './bar-count';
import { computeSectionSpans, hasValidLyricTiming } from './bar-detection';
import {
  barLength,
  barsInSeconds,
  pieceBarAtTime,
  pieceBpmAtTime,
  pieceDuration,
  pieceTimeAtBar,
  sectionTimings,
  tempoPieces,
  type Tempo,
  type TempoPiece,
} from './section-tempo';
import { sectionLineRange } from './cut';
import { clicksPerBar, type TempoUnit } from './tempo-unit';
import type { LyricRange, LyricSource, Section } from './model';
import { isUncertainBars } from './sheet';

export type { Tempo, TempoPiece } from './section-tempo';

/**
 * Play and follow: a silent song timer. Elapsed seconds become a position in bars from the
 * chart's BPM, meter and bar counts (the inverse of `calculateRawBars`), and that position
 * becomes the section the band is probably playing.
 */

export type FollowSegment = {
  /** Section ID, or `line:<index>` for a lyrics-only song. */
  id: string;
  label: string;
  start: number;
  duration: number;
  /** Bar count used for the readout; null when the length came from lyric timestamps or a fermata. */
  bars: number | null;
  /** True when the length is a guess, so the readout and the follow window say so. */
  estimated: boolean;
  /** True when nothing says how long the section is, so `bars` is only `ASSUMED_SECTION_BARS`. */
  assumed?: boolean;
  /** True when the user explicitly marked this section as an uncounted fermata. */
  fermata?: boolean;
  /** Pinned song-clock timestamp (seconds) where the section after this fermata begins. */
  fermataUntil?: number;
  /** True when this fermata's pinned timestamp is at or before the previous section's end. */
  fermataOverlap?: boolean;
  /** Optional 1-bar count-in cue before the next section starts. */
  fermataCountIn?: boolean;
  /** Length (seconds) of the active 1-bar count-in tail when it fits inside the hold. */
  fermataCueSeconds?: number;
  /** Beats in the active 1-bar count-in tail. */
  fermataCueBeats?: number;
  /** Source lyric lines this segment covers, for following the lyrics view. */
  lines: LyricRange | null;
  pieces: TempoPiece[];
  /** Tempo and meter in force at the segment's start; absent for a lyric-timed line. */
  tempo?: Tempo;
};

export type FollowTimeline = {
  segments: FollowSegment[];
  total: number;
  /** Tempo and meter at the first bar, for the count-in; absent for lyric-timed songs. */
  startTempo?: Tempo;
};

export type FollowPosition = {
  index: number;
  /** 0–1 through the segment's duration. */
  progress: number;
  /** 1-based bar within the segment, when its bar count is known or assumed. */
  bar: number | null;
  /** Live instantaneous BPM when currently inside a gradual tempo ramp; null otherwise. */
  bpm: number | null;
  /** Live instantaneous tempo (including metre & unit) inside a gradual ramp; null otherwise. */
  tempo: Tempo | null;
  /** Seconds remaining inside a timed fermata hold; null outside fermatas. */
  fermataLeft: number | null;
  /** 1-based count-in beat inside a fermata's 1-bar re-entry cue; null otherwise. */
  fermataCueBeat: number | null;
  ended: boolean;
};

/** Length assumed for a section with no bar count and no lyric timestamps. */
export const ASSUMED_SECTION_BARS = 8;

/** The time signature at a bar, or null in a song that keeps one throughout. */
export function meterAt(timeline: FollowTimeline, index: number, bar: number): string | null {
  const meters = timeline.segments.flatMap(({ pieces }) => pieces.map((piece) => piece.meter));
  if (new Set(meters).size < 2) return null;
  let end = 0;
  return (
    timeline.segments[index]?.pieces.find((piece) => bar <= (end += piece.bars))?.meter ?? null
  );
}

/** Sections the timer plays through: cue rows and undecided candidates take no time. */
export function isFollowSection(section: Section): boolean {
  return !section.cue && !section.candidate;
}

/**
 * Build the follow timeline for a chart's sections. Returns null without a BPM or without
 * any structural section. Sections without a bar count use their lyric-timestamp span when
 * one exists, otherwise `ASSUMED_SECTION_BARS` at the current tempo, marked as estimated, as
 * are automatic bar counts the app has flagged as uncertain. Fermata sections use the pinned
 * `fermataUntil` timestamp minus the previous section's known end (or 0s if untimed).
 */
export function buildSectionTimeline(
  sections: readonly Section[],
  options: {
    bpm: number | null;
    meter?: string;
    unit?: TempoUnit;
    source?: LyricSource;
    duration?: number | null;
    /** The label the reader sees for a section; defaults to its name. */
    labelOf?: (section: Section) => string;
  },
): FollowTimeline | null {
  if (!options.bpm || !Number.isFinite(options.bpm) || options.bpm <= 0) return null;
  const structural = sections.filter(isFollowSection);
  if (!structural.length) return null;

  const spans =
    options.source && structural.some((section) => !section.fermata && !sectionBars(section))
      ? computeSectionSpans(sections, options.source, {
          bpm: options.bpm,
          meter: options.meter,
          unit: options.unit,
          duration: options.duration,
        })
      : new Map<string, { start: number; end: number }>();

  const timings = sectionTimings(sections, options.bpm, options.meter || '4/4', options.unit);
  const segments: FollowSegment[] = [];
  let start = 0;
  let startTempo: Tempo | undefined;
  for (const section of structural) {
    const { runs } = timings.get(section.id)!;
    const { bpm, meter, unit } = runs[0];
    const sectionTempo: Tempo = { bpm, meter, ...(unit && { unit }) };
    if (!section.fermata) startTempo ??= sectionTempo;
    const label = options.labelOf?.(section) ?? section.name;
    const lines = options.source ? sectionLineRange(section, options.source) : null;

    if (section.fermata) {
      const until = section.fermataUntil;
      const overlap = until !== undefined && until <= start + 1e-6;
      const duration = until !== undefined ? Math.max(0, until - start) : 0;
      segments.push({
        id: section.id,
        label,
        start,
        duration,
        bars: null,
        estimated: false,
        fermata: true,
        ...(until !== undefined && { fermataUntil: until }),
        ...(overlap && { fermataOverlap: true }),
        ...(section.fermataCountIn && { fermataCountIn: true }),
        lines,
        pieces: [],
        tempo: sectionTempo,
      });
      start += duration;
      continue;
    }

    const bars = sectionBars(section);
    // The first timed section also covers the gap before its opening vocal.
    const span = !bars ? spans.get(section.id) : undefined;
    const timed = span ? span.end - (span.end > start ? start : span.start) : null;
    const pieces = tempoPieces(
      runs,
      bars ?? (timed ? barsInSeconds(runs, timed) : ASSUMED_SECTION_BARS),
    );
    const duration = timed ?? pieces.reduce((sum, piece) => sum + pieceDuration(piece), 0);
    segments.push({
      id: section.id,
      label,
      start,
      duration,
      bars: timed ? null : (bars ?? ASSUMED_SECTION_BARS),
      estimated: !bars || isUncertainBars(section),
      ...(!bars && !timed && { assumed: true }),
      lines,
      pieces,
      tempo: sectionTempo,
    });
    start += duration;
  }

  // Resolve optional 1-bar count-in cue at the tail of each timed fermata using the next section's tempo.
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (!seg.fermata || !seg.fermataCountIn || seg.duration <= 0) continue;
    const nextTempo =
      segments.slice(i + 1).find((next) => !next.fermata && next.tempo?.bpm)?.tempo ?? seg.tempo;
    if (!nextTempo?.bpm) continue;
    const oneBar = barLength(nextTempo);
    if (seg.duration >= oneBar - 1e-6) {
      seg.fermataCueSeconds = oneBar;
      seg.fermataCueBeats = clicksPerBar(nextTempo.meter, nextTempo.unit);
    }
  }

  startTempo ??= segments[0]?.tempo;
  return { segments, total: start, startTempo };
}

/**
 * Build a timeline for a lyrics-only song from its line timestamps: one segment per timed
 * line, ending at the song's duration (or a typical line length after the last line).
 */
export function buildLyricTimeline(
  source: LyricSource,
  duration?: number | null,
): FollowTimeline | null {
  if (!hasValidLyricTiming(source)) return null;
  const timed = source.lines
    .map((line, index) => ({ index, time: line.time, text: line.text }))
    .filter((line): line is { index: number; time: number; text: string } => line.time != null);
  if (!timed.length) return null;
  const gaps = timed.slice(1).map((line, i) => line.time - timed[i].time);
  const typical = gaps.length ? gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)] : 4;
  const end = Math.max(
    timed[timed.length - 1].time + typical,
    duration ?? source.timing?.duration ?? 0,
  );
  const segments = timed.map((line, i): FollowSegment => {
    // The first line starts at zero so the intro before it counts towards it.
    const start = i === 0 ? 0 : line.time;
    const next = timed[i + 1]?.time ?? end;
    return {
      id: `line:${line.index}`,
      // The line itself is marked on the page; the shelf only has room for where it is.
      label: `Line ${i + 1}`,
      start,
      duration: Math.max(0, next - start),
      bars: null,
      estimated: false,
      lines: { start: line.index, end: line.index + 1 },
      pieces: [],
    };
  });
  return { segments, total: end };
}

/** Where `seconds` of elapsed time falls in the timeline. Clamps at both ends. */
export function positionAt(timeline: FollowTimeline, seconds: number): FollowPosition {
  const { segments, total } = timeline;
  const ended = seconds >= total;
  const t = Math.max(0, Math.min(seconds, total));
  let index = 0;
  while (index < segments.length - 1 && segments[index + 1].start <= t) index++;
  const segment = segments[index];
  const offset = t - segment.start;
  const progress = ended ? 1 : segment.duration > 0 ? Math.min(1, offset / segment.duration) : 1;

  if (segment.fermata) {
    const left = ended ? 0 : Math.max(0, segment.duration - offset);
    let fermataCueBeat: number | null = null;
    if (
      !ended &&
      segment.fermataCueSeconds &&
      segment.fermataCueBeats &&
      left <= segment.fermataCueSeconds + 1e-6
    ) {
      const cueElapsed = Math.max(0, segment.fermataCueSeconds - left);
      const beatSec = segment.fermataCueSeconds / segment.fermataCueBeats;
      fermataCueBeat = Math.min(segment.fermataCueBeats, Math.floor(cueElapsed / beatSec) + 1);
    }
    return {
      index,
      progress,
      bar: null,
      bpm: null,
      tempo: null,
      fermataLeft: left,
      fermataCueBeat,
      ended,
    };
  }

  const place = placeWithin(segment, offset);
  return {
    index,
    progress,
    bar: place.bar,
    bpm: place.bpm,
    tempo: place.tempo,
    fermataLeft: null,
    fermataCueBeat: null,
    ended,
  };
}

function placeWithin(
  segment: FollowSegment,
  offset: number,
): { bar: number | null; bpm: number | null; tempo: Tempo | null } {
  let bar = 0;
  let remaining = offset;
  for (const piece of segment.pieces) {
    const length = pieceDuration(piece);
    if (remaining < length) {
      const ramping = Math.abs(piece.endBpm - piece.bpm) >= 1e-6;
      const barPos = pieceBarAtTime(piece, remaining);
      const bpm = ramping ? Math.round(pieceBpmAtTime(piece, remaining)) : null;
      return {
        bar: segment.bars === null ? null : Math.min(segment.bars, bar + Math.floor(barPos) + 1),
        bpm,
        tempo:
          bpm !== null
            ? { bpm, meter: piece.meter, ...(piece.unit && { unit: piece.unit }) }
            : null,
      };
    }
    remaining -= length;
    bar += piece.bars;
  }
  const last = segment.pieces.at(-1);
  const endBpm = last && Math.abs(last.endBpm - last.bpm) >= 1e-6 ? Math.round(last.endBpm) : null;
  return {
    bar: segment.bars,
    bpm: endBpm,
    tempo:
      endBpm !== null && last
        ? { bpm: endBpm, meter: last.meter, ...(last.unit && { unit: last.unit }) }
        : null,
  };
}

/**
 * Inverse of the spine playhead. Rows can have very different heights (lyrics, scores),
 * so look up just the boxes needed for this frame. Cue rows have no duration of their own.
 */
export function timeAtY(
  timeline: FollowTimeline,
  y: number,
  box: (segment: FollowSegment) => { top: number; bottom: number } | null,
): number | null {
  let low = 0;
  let high = timeline.segments.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const segment = timeline.segments[mid];
    const rect = box(segment);
    if (!rect) return null;
    if (y < rect.top) high = mid;
    else if (y >= rect.bottom) low = mid + 1;
    else return segment.start + segment.duration * ((y - rect.top) / (rect.bottom - rect.top));
  }
  return timeline.segments[low]?.start ?? timeline.total;
}

/** The finger can travel over the header or dock at full speed. The handle
 * stays clear of both, easing in from its existing position if grabbed there. */
export function scrubPoint(
  pointer: number,
  offset: number,
  previous: number,
  top: number,
  height: number,
) {
  const bottom = top + height;
  const min = Math.min(top + 16, previous);
  const max = Math.max(bottom - 50, previous);
  return {
    y: Math.max(min, Math.min(max, pointer - offset)),
    speed: edgeScrollSpeed(pointer, top, bottom, Math.min(80, height * 0.22), 720),
  };
}

/** Elapsed seconds at which a segment starts, for restarting from a chosen section. */
export function segmentStart(timeline: FollowTimeline, index: number): number {
  return timeline.segments[Math.max(0, Math.min(index, timeline.segments.length - 1))].start;
}

export type Click = { time: number; accent: boolean };

/**
 * The click under the song between `from` (inclusive) and `to` (exclusive) seconds: every
 * beat of each segment's bars, including gradual tempo ramps and changes inside lyric-timed
 * sections. Fermatas stay silent except for an optional 1-bar count-in cue at the end of the hold.
 * Lyric-only lines use the fallback tempo, restarting the accent at each line.
 */
export function songClicks(
  timeline: FollowTimeline,
  fallback: Tempo,
  from: number,
  to: number,
): Click[] {
  const clicks: Click[] = [];
  const end = Math.min(to, timeline.total);
  for (const segment of timeline.segments) {
    if (segment.start >= end) break;
    if (segment.start + segment.duration <= from) continue;

    if (segment.fermata) {
      if (segment.fermataCueSeconds && segment.fermataCueBeats) {
        const cueStart = segment.start + segment.duration - segment.fermataCueSeconds;
        const beatSec = segment.fermataCueSeconds / segment.fermataCueBeats;
        for (let i = 0; i < segment.fermataCueBeats; i++) {
          const time = cueStart + i * beatSec;
          if (time >= from - 1e-6 && time < end - 1e-6) {
            clicks.push({ time, accent: i === 0 });
          }
        }
      }
      continue;
    }

    const tempo = segment.tempo ?? fallback;
    const pieces = segment.pieces.length
      ? segment.pieces
      : tempoPieces([{ ...tempo, offset: 0 }], segment.duration / barLength(tempo));
    let at = segment.start;
    for (const piece of pieces) {
      const length = pieceDuration(piece);
      const { bars, beats } = piece;
      if (at + length > from && at < end) {
        // Window edges map through the exact ramp inverse so adjacent windows share no beat and drop none.
        const indexAt = (time: number) => {
          const local = time - at;
          if (local <= 0) return 0;
          if (local >= length) return Math.ceil(bars * beats - 1e-6);
          return Math.ceil(pieceBarAtTime(piece, local) * beats - 1e-6);
        };
        const last = Math.min(Math.ceil(bars * beats - 1e-6), indexAt(end));
        for (let i = Math.max(0, indexAt(from)); i < last; i++) {
          clicks.push({ time: at + pieceTimeAtBar(piece, i / beats), accent: i % beats === 0 });
        }
      }
      at += length;
    }
  }
  return clicks;
}

/** Known timing context for a section if treated as a fermata (prev end, next section, 1-bar cue length). */
export function fermataContext(
  sections: readonly Section[],
  sectionId: string,
  options: {
    bpm: number | null;
    meter?: string;
    unit?: TempoUnit;
    source?: LyricSource;
    duration?: number | null;
    labelOf?: (section: Section) => string;
  },
): {
  prevEnd: number;
  prevLabel: string | null;
  prevId: string | null;
  nextLabel: string | null;
  nextId: string | null;
  nextOneBarSeconds: number | null;
  nextCueBeats: number | null;
  nextBpmLabel: Tempo | null;
} | null {
  const timeline = buildSectionTimeline(sections, options);
  if (!timeline) return null;
  const index = timeline.segments.findIndex((seg) => seg.id === sectionId);
  if (index < 0) return null;
  const seg = timeline.segments[index];
  const prev = index > 0 ? timeline.segments[index - 1] : null;
  const next = timeline.segments.slice(index + 1).find((s) => !s.fermata) ?? null;
  const nextTempo = next?.tempo ?? seg.tempo ?? null;
  return {
    prevEnd: seg.start,
    prevLabel: prev?.label ?? null,
    prevId: prev?.id ?? null,
    nextLabel: next?.label ?? null,
    nextId: next?.id ?? null,
    nextOneBarSeconds: nextTempo?.bpm ? barLength(nextTempo) : null,
    nextCueBeats: nextTempo?.bpm ? clicksPerBar(nextTempo.meter, nextTempo.unit) : null,
    nextBpmLabel: nextTempo?.bpm ? nextTempo : null,
  };
}

/**
 * The count-in beat (1-based) at `t` seconds, which runs negative up to the downbeat at 0. A
 * moment before the first click (the audio latency allowance) still reads beat 1.
 */
export function countInBeat(t: number, beats: number, beatSeconds: number): number {
  return Math.min(beats, Math.max(1, beats - Math.ceil(-t / beatSeconds) + 1));
}

/** m:ss for the transport readout. */
export function formatElapsed(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/**
 * The scroll that suits one point of the song: the anchor sits a little above the middle of
 * the visible band, then the scroll is nudged so the previous and next sections stay in view
 * whenever they fit together. All values are document pixels. The follow glides between the
 * scrolls that suit the start of each segment, so its target never jumps.
 */
export function followScrollTarget({
  anchor,
  previousTop,
  nextBottom,
  bandTop,
  bandHeight,
  maxScroll,
}: {
  anchor: number;
  previousTop: number;
  nextBottom: number;
  bandTop: number;
  bandHeight: number;
  maxScroll: number;
}): number {
  const margin = Math.min(16, bandHeight * 0.05);
  let target = anchor - bandTop - bandHeight * 0.35;
  if (nextBottom - previousTop <= bandHeight - margin * 2) {
    const lowest = nextBottom - bandTop - bandHeight + margin;
    const highest = previousTop - bandTop - margin;
    target = Math.min(Math.max(target, lowest), highest);
  }
  return Math.max(0, Math.min(target, maxScroll));
}

/** The follow's catch-up speed: it never closes a gap faster than this many pixels a second. */
export const FOLLOW_MAX_SPEED = 28;
/** How quickly the follow closes a gap to its target, per second. */
const FOLLOW_RATE = 1.2;
/** Seconds over which the scroll's speed eases into a new one (critically damped with the rate). */
const FOLLOW_EASE = 1 / (4 * FOLLOW_RATE);

export type FollowMotion = { pos: number; velocity: number };

/**
 * One frame of the follow. The scroll travels at the song's own pace (`pace`, how fast the
 * target is moving, in pixels a second) plus a gentle correction towards `target`, capped at
 * `FOLLOW_MAX_SPEED`. Its speed eases into each new pace rather than switching, so a section
 * change or a layout shift never jolts the text.
 */
export function stepFollow(
  motion: FollowMotion,
  target: number,
  pace: number,
  dt: number,
): FollowMotion {
  const correction = Math.max(
    -FOLLOW_MAX_SPEED,
    Math.min(FOLLOW_MAX_SPEED, (target - motion.pos) * FOLLOW_RATE),
  );
  const velocity =
    motion.velocity + (pace + correction - motion.velocity) * (1 - Math.exp(-dt / FOLLOW_EASE));
  return { pos: motion.pos + velocity * dt, velocity };
}
