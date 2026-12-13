import { calculateRawBars, computeSectionSpans, hasValidLyricTiming } from './bar-detection';
import { beatsPerBar } from './count-in';
import { sectionLineRange } from './cut';
import type { LyricRange, LyricSource, Section } from './model';
import { isUncertainBars } from './sheet';

/**
 * Play and follow: a silent song timer. Elapsed seconds become a position in bars from the
 * chart's BPM, meter and bar counts (the inverse of `calculateRawBars`), and that position
 * becomes the section the band is probably playing.
 */

/** A stretch of the bar count played at one tempo and meter. */
type TempoPiece = { bars: number; secondsPerBar: number; /** Beats in each bar. */ beats: number };

export type FollowSegment = {
  /** Section ID, or `line:<index>` for a lyrics-only song. */
  id: string;
  label: string;
  start: number;
  duration: number;
  /** Bar count used for the readout; null when the length came from lyric timestamps. */
  bars: number | null;
  /** True when the length is a guess, so the readout and the follow window say so. */
  estimated: boolean;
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
  ended: boolean;
};

/** Length assumed for a section with no bar count and no lyric timestamps. */
export const ASSUMED_SECTION_BARS = 8;

function secondsPerBar(bpm: number, meter: string): number {
  // calculateRawBars(seconds, bpm, meter) is bars per `seconds`; one bar is its inverse.
  return 1 / (calculateRawBars(1, bpm, meter) ?? 1);
}

export type Tempo = { bpm: number; meter: string };

function piece(bars: number, tempo: Tempo): TempoPiece {
  return {
    bars,
    secondsPerBar: secondsPerBar(tempo.bpm, tempo.meter),
    beats: beatsPerBar(tempo.meter),
  };
}

function applyChange(tempo: Tempo, change: Section['changes'][number]): Tempo {
  return { bpm: change.bpm || tempo.bpm, meter: change.meter || tempo.meter };
}

/**
 * Split a section's bars at its tempo or meter changes, returning the pieces and the tempo it
 * hands to the next section. Mirrors the carry-forward in render.ts: changes past a known bar
 * count are ignored; without a bar count every change applies.
 */
function tempoPieces(
  changes: Section['changes'],
  bars: number | null,
  start: Tempo,
): { pieces: TempoPiece[]; tempo: Tempo } {
  const sorted = changes
    .filter((change) => bars === null || change.bar <= bars)
    .sort((a, b) => a.bar - b.bar);
  if (bars === null) return { pieces: [], tempo: sorted.reduce(applyChange, start) };
  const pieces: TempoPiece[] = [];
  let tempo = start;
  let from = 1;
  for (const change of sorted) {
    // A change at bar 1 applies to the whole section.
    if (change.bar > from) {
      pieces.push(piece(change.bar - from, tempo));
      from = change.bar;
    }
    tempo = applyChange(tempo, change);
  }
  pieces.push(piece(bars - from + 1, tempo));
  return { pieces, tempo };
}

/** Sections the timer plays through: cue rows and undecided candidates take no time. */
export function isFollowSection(section: Section): boolean {
  return !section.cue && !section.candidate;
}

/**
 * Build the follow timeline for a chart's sections. Returns null without a BPM or without
 * any structural section. Sections without a bar count use their lyric-timestamp span when
 * one exists, otherwise `ASSUMED_SECTION_BARS` at the current tempo, marked as estimated, as
 * are automatic bar counts the app has flagged as uncertain.
 */
export function buildSectionTimeline(
  sections: readonly Section[],
  options: {
    bpm: number | null;
    meter?: string;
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
    options.source && structural.some((section) => !section.bars)
      ? computeSectionSpans(structural, options.source, {
          bpm: options.bpm,
          meter: options.meter,
          duration: options.duration,
        })
      : new Map<string, { start: number; end: number }>();

  let tempo: Tempo = { bpm: options.bpm, meter: options.meter || '4/4' };
  const segments: FollowSegment[] = [];
  let start = 0;
  let startTempo: Tempo | undefined;
  for (const section of sections) {
    // Undecided candidates are not part of the chart, as in print.
    if (section.candidate) continue;
    // Tempo and meter carry forward through every row, cue rows included, as in print.
    if (section.bpm) tempo = { ...tempo, bpm: section.bpm };
    if (section.meter) tempo = { ...tempo, meter: section.meter };
    const bars = section.bars && section.bars > 0 ? section.bars : null;
    const sectionTempo = tempo;
    const split = tempoPieces(section.changes, bars, tempo);
    tempo = split.tempo;
    if (!isFollowSection(section)) continue;
    // The count-in runs at the tempo of the first bar played, bar-1 changes included.
    startTempo ??= section.changes
      .filter((change) => change.bar <= 1)
      .reduce(applyChange, sectionTempo);

    const label = options.labelOf?.(section) ?? section.name;
    const lines = options.source ? sectionLineRange(section, options.source) : null;
    let segment: Omit<FollowSegment, 'start'>;
    if (bars) {
      segment = {
        id: section.id,
        label,
        duration: split.pieces.reduce((sum, piece) => sum + piece.bars * piece.secondsPerBar, 0),
        bars,
        estimated: isUncertainBars(section),
        lines,
        pieces: split.pieces,
        tempo: sectionTempo,
      };
    } else {
      const span = spans.get(section.id);
      // A timed section ends where its lyrics say, so any gap before them (the time before
      // the first line, or after an earlier section counted in bars) belongs to it.
      const timed =
        span && span.end > span.start
          ? span.end > start
            ? span.end - start
            : span.end - span.start
          : null;
      const perBar = secondsPerBar(sectionTempo.bpm, sectionTempo.meter);
      segment = {
        id: section.id,
        label,
        duration: timed ?? ASSUMED_SECTION_BARS * perBar,
        bars: timed ? null : ASSUMED_SECTION_BARS,
        estimated: true,
        lines,
        pieces: timed ? [] : [piece(ASSUMED_SECTION_BARS, sectionTempo)],
        tempo: sectionTempo,
      };
    }
    segments.push({ ...segment, start });
    start += segment.duration;
  }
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
  return { index, progress, bar: barWithin(segment, offset), ended };
}

function barWithin(segment: FollowSegment, offset: number): number | null {
  if (segment.bars === null) return null;
  let bar = 0;
  let remaining = offset;
  for (const piece of segment.pieces) {
    const length = piece.bars * piece.secondsPerBar;
    if (remaining < length)
      return Math.min(segment.bars, bar + Math.floor(remaining / piece.secondsPerBar) + 1);
    remaining -= length;
    bar += piece.bars;
  }
  return segment.bars;
}

/** Elapsed seconds at which a segment starts, for restarting from a chosen section. */
export function segmentStart(timeline: FollowTimeline, index: number): number {
  return timeline.segments[Math.max(0, Math.min(index, timeline.segments.length - 1))].start;
}

export type Click = { time: number; accent: boolean };

/**
 * The click under the song between `from` (inclusive) and `to` (exclusive) seconds: every
 * beat of each segment's bars, with beat one of each bar marked. A segment without a bar count
 * (timed from its lyrics, or a lyric line) keeps the beat of the tempo in force at its start,
 * else of `fallback`, counting its bars from where it starts.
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
    const tempo = segment.tempo ?? fallback;
    const grid = piece(0, tempo);
    const pieces = segment.pieces.length
      ? segment.pieces
      : [{ ...grid, bars: segment.duration / grid.secondsPerBar }];
    let at = segment.start;
    for (const { bars, secondsPerBar: barSeconds, beats } of pieces) {
      const length = bars * barSeconds;
      const beat = barSeconds / beats;
      if (at + length > from && at < end) {
        // Window edges become beat indices the same way at both ends, so windows that meet
        // share no beat and drop none. The piece's last beat starts before it ends; the next
        // piece's first beat is its own.
        const index = (time: number) => Math.ceil((time - at) / beat - 1e-6);
        const last = Math.min(Math.ceil(bars * beats - 1e-6), index(end));
        for (let i = Math.max(0, index(from)); i < last; i++) {
          clicks.push({ time: at + i * beat, accent: i % beats === 0 });
        }
      }
      at += length;
    }
  }
  return clicks;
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
