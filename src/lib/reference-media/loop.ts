import type { Role } from '../model-core';
import { positionAt, type FollowSegment, type FollowTimeline } from '../play-follow';
import { pieceDuration, pieceTimeAtBar } from '../section-tempo';
import {
  clamp,
  firstFrom,
  preciseTime,
  tidyOffset,
  toMedia,
  type BeatGrid,
  type MediaSection,
  type Range,
} from './sync';

/** Shortest allowed arbitrary loop (seconds). Prevents tight seek loops on YouTube or elements. */
export const MIN_LOOP_SECONDS = 0.25;
/** Default free-time loop length (seconds) when looping an unsectioned song. */
export const DEFAULT_FREE_LOOP_SECONDS = 8;
/** Default step (seconds) for +/- nudges in free-time mode. */
export const FREE_NUDGE_SECONDS = 0.5;
/** Fine step (seconds) for Shift+Arrow nudges in free-time mode. */
export const FREE_FINE_NUDGE_SECONDS = 0.1;

export type LoopSnap = 'bars' | 'beats' | 'free';

/**
 * Musical or time anchor for one end of an arbitrary loop.
 * `bar` is 1-based within `sectionId`; `bar === sectionBars + 1` denotes the end of the section.
 */
export type LoopAnchor =
  | { kind: 'bar'; sectionId: string; bar: number }
  | { kind: 'beat'; sectionId: string; bar: number; beat: number }
  | { kind: 'section-start'; sectionId: string }
  | { kind: 'section-end'; sectionId: string }
  | { kind: 'time'; songTime: number };

export type LoopBounds = {
  from: LoopAnchor;
  to: LoopAnchor;
};

/** One bar (or uncounted span such as a fermata) in the song, mapped to media time. */
export type LoopBar = {
  sectionId: string;
  sectionLabel: string;
  role: Role;
  /** 1-based bar index within the section, or null for fermatas / uncounted spans. */
  bar: number | null;
  /** Total counted bars in this section, or null when uncounted. */
  totalBars: number | null;
  songStart: number;
  songEnd: number;
  mediaStart: number;
  mediaEnd: number;
  /** Number of beats inside this bar (0 for uncounted spans). */
  beats: number;
  /** Exact media timestamps of each beat in this bar (handles tempo ramps). */
  beatTimes: number[];
  isSectionStart: boolean;
  isSectionEnd: boolean;
};

/** A discrete snap boundary on the recording (section seam, bar downbeat, or beat). */
export type LoopBoundary = {
  mediaTime: number;
  songTime: number;
  anchor: LoopAnchor;
  /** Optional anchor tied to the ending section when a seam separates two sections. */
  endAnchor?: LoopAnchor;
  sectionId: string | null;
  sectionLabel: string | null;
  bar: number | null;
  beat: number | null;
  isSectionStart: boolean;
  isSectionEnd: boolean;
};

export type LoopGrid = {
  offset: number;
  duration: number;
  sections: readonly (MediaSection & { role: Role })[];
  bars: readonly LoopBar[];
  coarseBoundaries: readonly LoopBoundary[];
  barBoundaries: readonly LoopBoundary[];
  beatBoundaries: readonly LoopBoundary[];
  /** True when the chart has counted bars we can snap to. */
  hasBars: boolean;
  /** True when beat snapping is available (either chart beats or detected audio beats). */
  hasBeats: boolean;
};

const EPS = 1e-4;

function countedBarCount(segment: FollowSegment): number {
  if (segment.fermata || !segment.pieces.length) return 0;
  return segment.pieces.reduce((sum, piece) => sum + Math.max(0, Math.ceil(piece.bars - 1e-6)), 0);
}

/**
 * Build the unified bar, beat and section grid used by both audio and video loop picking,
 * the dwell-to-zoom precision ruler, and bar/span stepping.
 */
export function buildLoopGrid({
  timeline,
  sections,
  roles,
  offset,
  duration,
  audioGrid,
}: {
  timeline: FollowTimeline | null;
  sections: readonly (MediaSection & { role: Role })[];
  roles: ReadonlyMap<string, Role>;
  offset: number;
  duration: number;
  audioGrid?: BeatGrid | null;
}): LoopGrid {
  const maxMedia = duration > 0 ? duration : Infinity;
  const bars: LoopBar[] = [];
  const coarseBoundaries: LoopBoundary[] = [];
  const barBoundaries: LoopBoundary[] = [];
  const beatBoundaries: LoopBoundary[] = [];

  const pushUnique = (list: LoopBoundary[], item: LoopBoundary) => {
    if (item.mediaTime < -EPS || item.mediaTime > maxMedia + EPS) return;
    const clampedMedia = clamp(item.mediaTime, 0, maxMedia);
    const prev = list.at(-1);
    if (prev && Math.abs(prev.mediaTime - clampedMedia) < 0.002) {
      // Prefer section starts/ends over plain interior boundaries at the same timestamp.
      if (
        (item.isSectionStart || item.isSectionEnd) &&
        !prev.isSectionStart &&
        !prev.isSectionEnd
      ) {
        list[list.length - 1] = { ...item, mediaTime: clampedMedia };
      } else if (item.isSectionStart && prev.isSectionEnd) {
        // Keep section-start semantics for start-edge snaps, while preserving the previous
        // section's end anchor for end-edge snaps so edits to the following section don't break it.
        list[list.length - 1] = {
          ...item,
          mediaTime: clampedMedia,
          endAnchor: prev.endAnchor ?? prev.anchor,
          isSectionEnd: true,
        };
      } else if (item.isSectionEnd && prev.isSectionStart) {
        list[list.length - 1] = {
          ...prev,
          endAnchor: item.anchor,
          isSectionEnd: true,
        };
      }
      return;
    }
    list.push({ ...item, mediaTime: clampedMedia });
  };

  if (timeline) {
    for (const segment of timeline.segments) {
      if (segment.id.startsWith('line:')) continue;
      if (segment.duration <= 1e-4) continue;
      const role = roles.get(segment.id) ?? ('unknown' as Role);
      const segStartMedia = segment.start + offset;
      const segEndMedia = segment.start + segment.duration + offset;
      if (segEndMedia <= 0.01 || segStartMedia >= maxMedia - 0.01) continue;

      const totalBars = countedBarCount(segment);
      pushUnique(coarseBoundaries, {
        mediaTime: segStartMedia,
        songTime: segment.start,
        anchor:
          totalBars > 0
            ? { kind: 'bar', sectionId: segment.id, bar: 1 }
            : { kind: 'section-start', sectionId: segment.id },
        sectionId: segment.id,
        sectionLabel: segment.label,
        bar: totalBars > 0 ? 1 : null,
        beat: totalBars > 0 ? 1 : null,
        isSectionStart: true,
        isSectionEnd: false,
      });

      if (totalBars > 0 && segment.pieces.length > 0) {
        let barIndex = 1;
        let pieceStart = segment.start;
        for (const piece of segment.pieces) {
          const pieceBars = Math.max(1, Math.ceil(piece.bars - 1e-6));
          for (let b = 0; b < pieceBars; b++) {
            const localStart = pieceTimeAtBar(piece, b);
            const localEnd = pieceTimeAtBar(piece, Math.min(piece.bars, b + 1));
            const songStart = pieceStart + localStart;
            const songEnd = pieceStart + localEnd;
            const mediaStart = songStart + offset;
            const mediaEnd = songEnd + offset;
            const beatCount = Math.max(1, piece.beats);
            const beatTimes: number[] = [];
            for (let beat = 0; beat < beatCount; beat++) {
              const barFrac = b + beat / beatCount;
              if (barFrac >= piece.bars - 1e-6) break;
              const beatSong = pieceStart + pieceTimeAtBar(piece, barFrac);
              const beatMedia = beatSong + offset;
              beatTimes.push(beatMedia);
              pushUnique(beatBoundaries, {
                mediaTime: beatMedia,
                songTime: beatSong,
                anchor:
                  beat === 0
                    ? { kind: 'bar', sectionId: segment.id, bar: barIndex }
                    : { kind: 'beat', sectionId: segment.id, bar: barIndex, beat: beat + 1 },
                sectionId: segment.id,
                sectionLabel: segment.label,
                bar: barIndex,
                beat: beat + 1,
                isSectionStart: barIndex === 1 && beat === 0,
                isSectionEnd: false,
              });
            }
            const isFirst = barIndex === 1;
            const isLast = barIndex === totalBars;
            if (mediaEnd > 0.01 && mediaStart < maxMedia - 0.01) {
              bars.push({
                sectionId: segment.id,
                sectionLabel: segment.label,
                role,
                bar: barIndex,
                totalBars,
                songStart,
                songEnd,
                mediaStart: clamp(mediaStart, 0, maxMedia),
                mediaEnd: clamp(mediaEnd, 0, maxMedia),
                beats: beatTimes.length,
                beatTimes,
                isSectionStart: isFirst,
                isSectionEnd: isLast,
              });
            }
            pushUnique(barBoundaries, {
              mediaTime: mediaStart,
              songTime: songStart,
              anchor: { kind: 'bar', sectionId: segment.id, bar: barIndex },
              sectionId: segment.id,
              sectionLabel: segment.label,
              bar: barIndex,
              beat: 1,
              isSectionStart: isFirst,
              isSectionEnd: false,
            });
            barIndex++;
          }
          pieceStart += pieceDuration(piece);
        }
      } else {
        // Fermata or lyric-timed span without counted bars.
        bars.push({
          sectionId: segment.id,
          sectionLabel: segment.label,
          role,
          bar: null,
          totalBars: null,
          songStart: segment.start,
          songEnd: segment.start + segment.duration,
          mediaStart: clamp(segStartMedia, 0, maxMedia),
          mediaEnd: clamp(segEndMedia, 0, maxMedia),
          beats: 0,
          beatTimes: [],
          isSectionStart: true,
          isSectionEnd: true,
        });
        pushUnique(barBoundaries, {
          mediaTime: segStartMedia,
          songTime: segment.start,
          anchor: { kind: 'section-start', sectionId: segment.id },
          sectionId: segment.id,
          sectionLabel: segment.label,
          bar: null,
          beat: null,
          isSectionStart: true,
          isSectionEnd: false,
        });
      }

      const endAnchor: LoopAnchor =
        totalBars > 0
          ? { kind: 'bar', sectionId: segment.id, bar: totalBars + 1 }
          : { kind: 'section-end', sectionId: segment.id };
      const endBoundary: LoopBoundary = {
        mediaTime: segEndMedia,
        songTime: segment.start + segment.duration,
        anchor: endAnchor,
        sectionId: segment.id,
        sectionLabel: segment.label,
        bar: totalBars > 0 ? totalBars + 1 : null,
        beat: null,
        isSectionStart: false,
        isSectionEnd: true,
      };
      pushUnique(coarseBoundaries, endBoundary);
      pushUnique(barBoundaries, endBoundary);
      pushUnique(beatBoundaries, endBoundary);
    }
  }

  // When the chart has no beat grid yet, fall back to audio-detected beats if available.
  if (beatBoundaries.length === 0 && audioGrid && audioGrid.times.length > 0) {
    const { times, accents } = audioGrid;
    for (let i = 0; i < times.length; i++) {
      const mediaTime = times[i];
      if (mediaTime < 0 || mediaTime > maxMedia) continue;
      const songTime = tidyOffset(mediaTime - offset);
      const boundary: LoopBoundary = {
        mediaTime,
        songTime,
        anchor: { kind: 'time', songTime },
        sectionId: null,
        sectionLabel: null,
        bar: null,
        beat: null,
        isSectionStart: false,
        isSectionEnd: false,
      };
      pushUnique(beatBoundaries, boundary);
      if (accents[i] === 1) pushUnique(barBoundaries, boundary);
    }
  }

  return {
    offset,
    duration,
    sections,
    bars,
    coarseBoundaries,
    barBoundaries,
    beatBoundaries,
    hasBars: bars.some((bar) => bar.bar !== null),
    hasBeats: beatBoundaries.length > 0,
  };
}

/** Resolve a `LoopAnchor` to song seconds against the current `timeline`. Returns null if its section vanished. */
export function resolveAnchor(anchor: LoopAnchor, timeline: FollowTimeline | null): number | null {
  if (anchor.kind === 'time') return anchor.songTime;
  if (!timeline) return null;
  const segment = timeline.segments.find((item) => item.id === anchor.sectionId);
  if (!segment) return null;
  if (anchor.kind === 'section-start') return segment.start;
  if (anchor.kind === 'section-end') return segment.start + segment.duration;
  const total = countedBarCount(segment);
  if (!total || !segment.pieces.length) {
    return anchor.bar <= 1 ? segment.start : segment.start + segment.duration;
  }
  const targetBar = clamp(anchor.bar, 1, total + 1);
  if (targetBar > total) return segment.start + segment.duration;
  let at = segment.start;
  let left = targetBar - 1;
  const beatOffset = anchor.kind === 'beat' ? Math.max(0, anchor.beat - 1) : 0;
  for (const [i, piece] of segment.pieces.entries()) {
    const pieceBars = Math.max(1, Math.ceil(piece.bars - 1e-6));
    if (left < pieceBars || i === segment.pieces.length - 1) {
      const clampedBeat = Math.min(piece.beats - 1, beatOffset);
      const frac = Math.min(piece.bars, left + clampedBeat / Math.max(1, piece.beats));
      return at + pieceTimeAtBar(piece, frac);
    }
    at += pieceDuration(piece);
    left -= pieceBars;
  }
  return segment.start + segment.duration;
}

export type LoopSpec = Range & {
  id: string;
  label: string;
  bounds?: LoopBounds;
};

/** Exact single-section loop (preserves canonical `id = section.id` and `label = section.label`). */
export function sectionLoop(section: MediaSection, offset: number): LoopSpec {
  return {
    id: section.id,
    label: section.label,
    start: section.start - offset,
    end: section.end - offset,
    bounds: {
      from: { kind: 'section-start', sectionId: section.id },
      to: { kind: 'section-end', sectionId: section.id },
    },
  };
}

/** Find the closest boundary in a sorted list within `[minTime, maxTime]`. */
function nearestBoundary(
  list: readonly LoopBoundary[],
  target: number,
  minTime: number,
  maxTime: number,
): LoopBoundary | null {
  if (!list.length) return null;
  let best: LoopBoundary | null = null;
  let bestDist = Infinity;
  // Binary search to neighbourhood, then check nearby candidates.
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].mediaTime < target) lo = mid + 1;
    else hi = mid;
  }
  for (let i = Math.max(0, lo - 2); i < Math.min(list.length, lo + 2); i++) {
    const item = list[i];
    if (item.mediaTime < minTime - EPS || item.mediaTime > maxTime + EPS) continue;
    const dist = Math.abs(item.mediaTime - target);
    if (dist < bestDist) {
      bestDist = dist;
      best = item;
    }
  }
  if (best) return best;
  // Fallback scan if target was outside the valid clamp window.
  for (const item of list) {
    if (item.mediaTime < minTime - EPS || item.mediaTime > maxTime + EPS) continue;
    const dist = Math.abs(item.mediaTime - target);
    if (dist < bestDist) {
      bestDist = dist;
      best = item;
    }
  }
  return best;
}

/** Snap a media timestamp to the requested granularity (coarse rail drag, bars, beats, or free time). */
export function snapLoopPoint(
  grid: LoopGrid,
  mediaTime: number,
  mode: 'coarse' | LoopSnap,
  options: {
    edge?: 'start' | 'end';
    minMedia?: number;
    maxMedia?: number;
    /** Pixel width of the rail during coarse drag, for magnetic section-seam attraction. */
    coarseMagnetSeconds?: number;
  } = {},
): { mediaTime: number; songTime: number; anchor: LoopAnchor } {
  const maxDuration = grid.duration > 0 ? grid.duration : Math.max(mediaTime + 1, 1);
  const minMedia = clamp(options.minMedia ?? 0, 0, maxDuration);
  const maxMedia = clamp(options.maxMedia ?? maxDuration, minMedia, maxDuration);
  const clamped = clamp(mediaTime, minMedia, maxMedia);
  const anchorOf = (b: LoopBoundary) =>
    options.edge === 'end' && b.endAnchor ? b.endAnchor : b.anchor;

  if (mode === 'coarse') {
    const magnet = options.coarseMagnetSeconds ?? Math.max(0.75, maxDuration * 0.025);
    const coarse = nearestBoundary(grid.coarseBoundaries, clamped, minMedia, maxMedia);
    if (coarse && Math.abs(coarse.mediaTime - clamped) <= magnet) {
      return { mediaTime: coarse.mediaTime, songTime: coarse.songTime, anchor: anchorOf(coarse) };
    }
    if (grid.barBoundaries.length) {
      const bar = nearestBoundary(grid.barBoundaries, clamped, minMedia, maxMedia);
      // Only snap to bars if inside or close to the charted range; allow free loops before bar 1 / after outro.
      const firstBar = grid.barBoundaries[0].mediaTime;
      const lastBar = grid.barBoundaries[grid.barBoundaries.length - 1].mediaTime;
      if (bar && clamped >= firstBar - magnet && clamped <= lastBar + magnet) {
        return { mediaTime: bar.mediaTime, songTime: bar.songTime, anchor: anchorOf(bar) };
      }
    }
    const rounded = clamp(Math.round(clamped * 2) / 2, minMedia, maxMedia);
    const songTime = tidyOffset(rounded - grid.offset);
    return { mediaTime: rounded, songTime, anchor: { kind: 'time', songTime } };
  }

  if (mode === 'bars' && grid.barBoundaries.length) {
    const first = grid.barBoundaries[0].mediaTime;
    const last = grid.barBoundaries[grid.barBoundaries.length - 1].mediaTime;
    if (clamped >= first - 0.5 && clamped <= last + 0.5) {
      const bar = nearestBoundary(grid.barBoundaries, clamped, minMedia, maxMedia);
      if (bar) return { mediaTime: bar.mediaTime, songTime: bar.songTime, anchor: anchorOf(bar) };
    }
  }

  if (mode === 'beats' && grid.beatBoundaries.length) {
    const first = grid.beatBoundaries[0].mediaTime;
    const last = grid.beatBoundaries[grid.beatBoundaries.length - 1].mediaTime;
    if (clamped >= first - 0.5 && clamped <= last + 0.5) {
      const beat = nearestBoundary(grid.beatBoundaries, clamped, minMedia, maxMedia);
      if (beat)
        return { mediaTime: beat.mediaTime, songTime: beat.songTime, anchor: anchorOf(beat) };
    }
  }

  // Free mode (or outside charted bounds): clean 0.1s resolution.
  const rounded = clamp(Math.round(clamped * 10) / 10, minMedia, maxMedia);
  const songTime = tidyOffset(rounded - grid.offset);
  return { mediaTime: rounded, songTime, anchor: { kind: 'time', songTime } };
}

/** Describe a single loop point concisely for drag badges and screen readers. */
export function formatPointLabel(
  mediaTime: number,
  grid: LoopGrid,
  edge: 'start' | 'end' = 'start',
): string {
  if (grid.bars.length) {
    // Check if the point aligns with a bar boundary.
    if (edge === 'end') {
      // End edge names the last included bar ("through bar N"), matching drummer language.
      const ended = grid.bars.find((bar) => Math.abs(bar.mediaEnd - mediaTime) < 0.04);
      if (ended) {
        if (ended.isSectionEnd) return `${ended.sectionLabel} end`;
        if (ended.bar !== null) return `${ended.sectionLabel} · bar ${ended.bar}`;
        return `${ended.sectionLabel} end`;
      }
    }
    const started = grid.bars.find((bar) => Math.abs(bar.mediaStart - mediaTime) < 0.04);
    if (started) {
      if (started.bar !== null) return `${started.sectionLabel} · bar ${started.bar}`;
      return started.sectionLabel;
    }
    // Check interior beat inside a bar.
    const inside = grid.bars.find(
      (bar) => mediaTime > bar.mediaStart + 0.02 && mediaTime < bar.mediaEnd - 0.02,
    );
    if (inside && inside.bar !== null && inside.beatTimes.length > 0) {
      let beatIdx = 0;
      for (let i = 0; i < inside.beatTimes.length; i++) {
        if (Math.abs(inside.beatTimes[i] - mediaTime) < 0.04) {
          beatIdx = i + 1;
          break;
        }
      }
      if (beatIdx > 0) return `${inside.sectionLabel} · b.${inside.bar} beat ${beatIdx}`;
    }
  }
  const hasTenths = Math.abs(mediaTime - Math.round(mediaTime)) >= 0.05;
  return hasTenths ? preciseTime(mediaTime, 1) : formatWholeTime(mediaTime);
}

function formatWholeTime(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export type LoopMeta = {
  /** Standard readable label, e.g. "Verse 1", "Verse 1 · bars 5–8", "Verse 1 · b.1 beat 2 – b.4", "0:42 – 0:54". */
  label: string;
  /** Compact label for narrow viewports. */
  compactLabel: string;
  /** Length badge, e.g. "4 bars", "1 bar", "6 beats", "12s". */
  lengthLabel: string;
  /** Spoken accessible label. */
  ariaLabel: string;
  /** Exact matched single-section ID if the loop covers exactly one whole section; null otherwise. */
  exactSectionId: string | null;
  /** Number of whole bars spanned if aligned to counted bars, else null. */
  barsCount: number | null;
  /** Number of whole beats spanned if aligned to chart beats, else null. */
  beatsCount?: number | null;
};

function findBeatBoundary(
  list: readonly LoopBoundary[],
  mediaTime: number,
): { index: number; boundary: LoopBoundary } | null {
  let bestIdx = -1;
  let bestDist = 0.045;
  for (let i = 0; i < list.length; i++) {
    const d = Math.abs(list[i].mediaTime - mediaTime);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  return bestIdx >= 0 ? { index: bestIdx, boundary: list[bestIdx] } : null;
}

/** Inspect an active loop against the current grid to produce honest, drummer-friendly labels. */
export function describeLoop(range: Range, grid: LoopGrid): LoopMeta {
  const media = toMedia(range, grid.offset, grid.duration);
  const start = media?.start ?? Math.max(0, range.start + grid.offset);
  const end = media?.end ?? Math.max(start, range.end + grid.offset);
  const spanSec = Math.max(0, end - start);

  // 1. Exact single section?
  const exactSection = grid.sections.find(
    (s) => Math.abs(s.start - start) < 0.05 && Math.abs(s.end - end) < 0.05,
  );
  const coveredBars = grid.bars.filter(
    (bar) => bar.mediaStart >= start - 0.04 && bar.mediaEnd <= end + 0.04,
  );
  const firstBar = coveredBars[0];
  const lastBar = coveredBars.at(-1);
  const alignedToBars =
    coveredBars.length > 0 &&
    Math.abs(firstBar.mediaStart - start) < 0.05 &&
    Math.abs(lastBar!.mediaEnd - end) < 0.05;
  const countedCount =
    alignedToBars && coveredBars.every((b) => b.bar !== null) ? coveredBars.length : null;
  const lengthLabel =
    countedCount !== null
      ? `${countedCount} ${countedCount === 1 ? 'bar' : 'bars'}`
      : spanSec >= 10 || Math.abs(spanSec - Math.round(spanSec)) < 0.05
        ? `${Math.max(1, Math.round(spanSec))}s`
        : `${spanSec.toFixed(1)}s`;

  if (exactSection) {
    return {
      label: exactSection.label,
      compactLabel: exactSection.label,
      lengthLabel,
      ariaLabel: `${exactSection.label}, ${lengthLabel}`,
      exactSectionId: exactSection.id,
      barsCount: countedCount,
    };
  }

  // 2. Contiguous whole sections? (e.g. Verse 1 – Chorus 1)
  const startSection = grid.sections.find((s) => Math.abs(s.start - start) < 0.05);
  const endSection = grid.sections.find((s) => Math.abs(s.end - end) < 0.05);
  if (
    startSection &&
    endSection &&
    startSection.id !== endSection.id &&
    startSection.start < endSection.end
  ) {
    const label = `${startSection.label} – ${endSection.label}`;
    return {
      label,
      compactLabel: label,
      lengthLabel,
      ariaLabel: `${startSection.label} to ${endSection.label}, ${lengthLabel}`,
      exactSectionId: null,
      barsCount: countedCount,
    };
  }

  // 3. Exact bar range inside one or more sections?
  if (alignedToBars && firstBar && lastBar && firstBar.bar !== null && lastBar.bar !== null) {
    if (firstBar.sectionId === lastBar.sectionId) {
      const sameBar = firstBar.bar === lastBar.bar;
      const label = sameBar
        ? `${firstBar.sectionLabel} · bar ${firstBar.bar}`
        : `${firstBar.sectionLabel} · bars ${firstBar.bar}–${lastBar.bar}`;
      const compactLabel = sameBar
        ? `${firstBar.sectionLabel} · b.${firstBar.bar}`
        : `${firstBar.sectionLabel} · b.${firstBar.bar}–${lastBar.bar}`;
      const ariaLabel = sameBar
        ? `${firstBar.sectionLabel}, bar ${firstBar.bar}, ${lengthLabel}`
        : `${firstBar.sectionLabel}, bars ${firstBar.bar} to ${lastBar.bar}, ${lengthLabel}`;
      return {
        label,
        compactLabel,
        lengthLabel,
        ariaLabel,
        exactSectionId: null,
        barsCount: countedCount,
      };
    }
    const label = `${firstBar.sectionLabel} b.${firstBar.bar} – ${lastBar.sectionLabel} b.${lastBar.bar}`;
    const ariaLabel = `${firstBar.sectionLabel} bar ${firstBar.bar} to ${lastBar.sectionLabel} bar ${lastBar.bar}, ${lengthLabel}`;
    return {
      label,
      compactLabel: label,
      lengthLabel,
      ariaLabel,
      exactSectionId: null,
      barsCount: countedCount,
    };
  }

  // 4. Chart beat-aligned range (e.g. Verse 1 · b.1 beat 2 – b.4 beat 3)?
  if (grid.hasBars && grid.beatBoundaries.length >= 2) {
    const startHit = findBeatBoundary(grid.beatBoundaries, start);
    const endHit = findBeatBoundary(grid.beatBoundaries, end);
    if (startHit && endHit && endHit.index > startHit.index) {
      const beatsCount = endHit.index - startHit.index;
      const beatLengthLabel = `${beatsCount} ${beatsCount === 1 ? 'beat' : 'beats'}`;
      const a = startHit.boundary;
      // For the exclusive end boundary, check whether it ends cleanly on a bar/section end or an interior beat.
      const prevBeat = grid.beatBoundaries[endHit.index - 1];
      const endBarEnded = grid.bars.find((bar) => Math.abs(bar.mediaEnd - end) < 0.045);
      const bSectionId = endBarEnded?.sectionId ?? prevBeat?.sectionId ?? endHit.boundary.sectionId;
      const bSectionLabel =
        endBarEnded?.sectionLabel ?? prevBeat?.sectionLabel ?? endHit.boundary.sectionLabel;
      const aBar = a.bar;
      const aBeat = a.beat ?? 1;
      const bBar = endBarEnded?.bar ?? prevBeat?.bar ?? null;
      const bBeat = endBarEnded
        ? aBar === bBar && aBeat > 1
          ? Math.max(aBeat, endBarEnded.beats)
          : null
        : (prevBeat?.beat ?? null);

      if (a.sectionLabel && aBar !== null && bSectionLabel && bBar !== null) {
        const sameSection = a.sectionId === bSectionId;
        const startCompact = aBeat > 1 ? `b.${aBar}.${aBeat}` : `b.${aBar}`;
        const startSpoken = aBeat > 1 ? `bar ${aBar} beat ${aBeat}` : `bar ${aBar}`;
        const endCompact = bBeat !== null ? `b.${bBar}.${bBeat}` : `b.${bBar}`;
        const endSpoken = bBeat !== null ? `bar ${bBar} beat ${bBeat}` : `bar ${bBar}`;
        if (sameSection) {
          const sameBar = aBar === bBar && bBeat !== null;
          const label = sameBar
            ? aBeat === bBeat
              ? `${a.sectionLabel} · b.${aBar} beat ${aBeat}`
              : `${a.sectionLabel} · b.${aBar} beats ${aBeat}–${bBeat}`
            : `${a.sectionLabel} · ${startCompact}–${endCompact}`;
          const ariaLabel = sameBar
            ? aBeat === bBeat
              ? `${a.sectionLabel}, bar ${aBar} beat ${aBeat}, ${beatLengthLabel}`
              : `${a.sectionLabel}, bar ${aBar} beats ${aBeat} to ${bBeat}, ${beatLengthLabel}`
            : `${a.sectionLabel}, ${startSpoken} to ${endSpoken}, ${beatLengthLabel}`;
          return {
            label,
            compactLabel: label,
            lengthLabel: beatLengthLabel,
            ariaLabel,
            exactSectionId: null,
            barsCount: null,
            beatsCount,
          };
        }
        const label = `${a.sectionLabel} ${startCompact} – ${bSectionLabel} ${endCompact}`;
        const ariaLabel = `${a.sectionLabel} ${startSpoken} to ${bSectionLabel} ${endSpoken}, ${beatLengthLabel}`;
        return {
          label,
          compactLabel: label,
          lengthLabel: beatLengthLabel,
          ariaLabel,
          exactSectionId: null,
          barsCount: null,
          beatsCount,
        };
      }
    }
  }

  // 5. General time range (free time or unsectioned audio/video).
  const needsTenths =
    Math.abs(start - Math.round(start)) >= 0.05 || Math.abs(end - Math.round(end)) >= 0.05;
  const fmt = (t: number) => (needsTenths ? preciseTime(t, 1) : formatWholeTime(t));
  const label = `${fmt(start)} – ${fmt(end)}`;
  return {
    label,
    compactLabel: `${fmt(start)}–${fmt(end)}`,
    lengthLabel,
    ariaLabel: `${fmt(start)} to ${fmt(end)}, ${lengthLabel}`,
    exactSectionId: null,
    barsCount: null,
    beatsCount: null,
  };
}

/** Build a normalised `LoopSpec` from start/end media times and optional anchors. */
export function makeLoop(
  grid: LoopGrid,
  startMedia: number,
  endMedia: number,
  anchors?: { from?: LoopAnchor; to?: LoopAnchor },
): LoopSpec | null {
  const maxDuration = grid.duration > 0 ? grid.duration : Math.max(endMedia, 1);
  let a = clamp(startMedia, 0, maxDuration);
  let b = clamp(endMedia, 0, maxDuration);
  if (b - a < MIN_LOOP_SECONDS) {
    if (a + MIN_LOOP_SECONDS <= maxDuration) b = a + MIN_LOOP_SECONDS;
    else a = Math.max(0, b - MIN_LOOP_SECONDS);
  }
  if (b - a < 0.05) return null;

  const songStart = tidyOffset(a - grid.offset);
  const songEnd = tidyOffset(b - grid.offset);
  const meta = describeLoop({ start: songStart, end: songEnd }, grid);
  if (meta.exactSectionId) {
    const matched = grid.sections.find((s) => s.id === meta.exactSectionId)!;
    return sectionLoop(matched, grid.offset);
  }
  return {
    id: 'custom',
    label: meta.label,
    start: songStart,
    end: songEnd,
    bounds: {
      from: anchors?.from ?? { kind: 'time', songTime: songStart },
      to: anchors?.to ?? { kind: 'time', songTime: songEnd },
    },
  };
}

/**
 * Create a sensible 1-tap default loop at the current playhead:
 * - inside a section -> that whole section (exact existing UX)
 * - outside sections on a charted song -> nearest 4 bars (or nearest section)
 * - unsectioned audio/video -> 8-second window at the playhead
 */
export function defaultLoopAt(grid: LoopGrid, mediaTime: number): LoopSpec | null {
  const inside = grid.sections.find((s) => mediaTime >= s.start - 0.02 && mediaTime < s.end - 0.02);
  if (inside) return sectionLoop(inside, grid.offset);

  const maxDuration = grid.duration > 0 ? grid.duration : 0;
  if (maxDuration <= MIN_LOOP_SECONDS) return null;

  // If charted bars exist, pick a 4-bar phrase starting near the playhead when close to the chart.
  if (grid.bars.length > 0) {
    const first = grid.bars[0].mediaStart;
    const last = grid.bars[grid.bars.length - 1].mediaEnd;
    if (mediaTime >= first - 2 && mediaTime <= last + 2) {
      let idx = grid.bars.findIndex((b) => b.mediaEnd > mediaTime);
      if (idx < 0) idx = Math.max(0, grid.bars.length - 4);
      const startBar = grid.bars[idx];
      const endBar = grid.bars[Math.min(grid.bars.length - 1, idx + 3)];
      return makeLoop(grid, startBar.mediaStart, endBar.mediaEnd, {
        from:
          startBar.bar !== null
            ? { kind: 'bar', sectionId: startBar.sectionId, bar: startBar.bar }
            : { kind: 'section-start', sectionId: startBar.sectionId },
        to:
          endBar.bar !== null
            ? { kind: 'bar', sectionId: endBar.sectionId, bar: endBar.bar + 1 }
            : { kind: 'section-end', sectionId: endBar.sectionId },
      });
    }
  }

  const len = Math.min(DEFAULT_FREE_LOOP_SECONDS, maxDuration);
  const start = clamp(mediaTime, 0, Math.max(0, maxDuration - len));
  return makeLoop(grid, start, Math.min(maxDuration, start + len));
}

/** Re-resolve an existing loop when the chart timeline changes (tempo, bar count, rename, delete). */
export function resolveLoop(
  loop: LoopSpec,
  timeline: FollowTimeline | null,
  grid: LoopGrid,
): LoopSpec | null {
  // Pure single-section loop without explicit bounds (legacy shape)
  if (!loop.bounds && loop.id !== 'custom') {
    if (!timeline) return null;
    const segment = timeline.segments.find((item) => item.id === loop.id);
    if (!segment) return null;
    return {
      id: segment.id,
      label: segment.label,
      start: segment.start,
      end: segment.start + segment.duration,
      bounds: {
        from: { kind: 'section-start', sectionId: segment.id },
        to: { kind: 'section-end', sectionId: segment.id },
      },
    };
  }
  if (!loop.bounds) return loop;
  const from = resolveAnchor(loop.bounds.from, timeline);
  const to = resolveAnchor(loop.bounds.to, timeline);
  if (from === null || to === null) return null;
  if (to - from < 0.05) return null;
  const meta = describeLoop({ start: from, end: to }, grid);
  return {
    id: meta.exactSectionId ?? 'custom',
    label: meta.label,
    start: from,
    end: to,
    bounds: loop.bounds,
  };
}

/** Set either the start (A) or end (B) of the loop to the current playhead time. */
export function setLoopEdgeAtTime(
  current: LoopSpec | null,
  edge: 'start' | 'end',
  mediaTime: number,
  grid: LoopGrid,
  snap: LoopSnap,
): LoopSpec | null {
  const maxDuration = grid.duration > 0 ? grid.duration : Math.max(mediaTime + 1, 1);
  if (maxDuration <= MIN_LOOP_SECONDS) return null;
  const point = snapLoopPoint(grid, mediaTime, snap, { edge });

  if (!current) {
    // Creating a loop directly with A or B when none is active.
    if (edge === 'start') {
      const targetEnd = defaultEndAfter(point.mediaTime, grid, snap, maxDuration);
      const endPoint = snapLoopPoint(grid, targetEnd, snap, {
        edge: 'end',
        minMedia: Math.min(maxDuration, point.mediaTime + MIN_LOOP_SECONDS),
        maxMedia: maxDuration,
      });
      return makeLoop(grid, point.mediaTime, endPoint.mediaTime, {
        from: point.anchor,
        to: endPoint.anchor,
      });
    }
    const targetStart = defaultStartBefore(point.mediaTime, grid, snap);
    const startPoint = snapLoopPoint(grid, targetStart, snap, {
      edge: 'start',
      minMedia: 0,
      maxMedia: Math.max(0, point.mediaTime - MIN_LOOP_SECONDS),
    });
    return makeLoop(grid, startPoint.mediaTime, point.mediaTime, {
      from: startPoint.anchor,
      to: point.anchor,
    });
  }

  const curMedia = toMedia(current, grid.offset, grid.duration) ?? {
    start: clamp(current.start + grid.offset, 0, maxDuration),
    end: clamp(current.end + grid.offset, 0, maxDuration),
  };
  const curLen = Math.max(MIN_LOOP_SECONDS, curMedia.end - curMedia.start);

  if (edge === 'start') {
    if (point.mediaTime < curMedia.end - MIN_LOOP_SECONDS + 0.01) {
      return makeLoop(grid, point.mediaTime, curMedia.end, {
        from: point.anchor,
        to: current.bounds?.to,
      });
    }
    // Setting A at or past B shifts the loop forward keeping its length (or fits before end).
    const start = Math.min(point.mediaTime, Math.max(0, maxDuration - MIN_LOOP_SECONDS));
    const endPoint = snapLoopPoint(grid, Math.min(maxDuration, start + curLen), snap, {
      edge: 'end',
      minMedia: Math.min(maxDuration, start + MIN_LOOP_SECONDS),
      maxMedia: maxDuration,
    });
    return makeLoop(grid, start, endPoint.mediaTime, {
      from: point.anchor,
      to: endPoint.anchor,
    });
  }

  // edge === 'end'
  if (point.mediaTime > curMedia.start + MIN_LOOP_SECONDS - 0.01) {
    return makeLoop(grid, curMedia.start, point.mediaTime, {
      from: current.bounds?.from,
      to: point.anchor,
    });
  }
  // Setting B at or before A pulls A back keeping the loop length.
  const end = Math.max(point.mediaTime, Math.min(maxDuration, MIN_LOOP_SECONDS));
  const startPoint = snapLoopPoint(grid, Math.max(0, end - curLen), snap, {
    edge: 'start',
    minMedia: 0,
    maxMedia: Math.max(0, end - MIN_LOOP_SECONDS),
  });
  return makeLoop(grid, startPoint.mediaTime, end, {
    from: startPoint.anchor,
    to: point.anchor,
  });
}

function defaultEndAfter(startMedia: number, grid: LoopGrid, snap: LoopSnap, maxDuration: number) {
  if (snap !== 'free' && grid.barBoundaries.length >= 2) {
    const idx = grid.barBoundaries.findIndex((b) => b.mediaTime >= startMedia - 0.02);
    if (idx >= 0) {
      const targetIdx = Math.min(grid.barBoundaries.length - 1, idx + 4);
      if (grid.barBoundaries[targetIdx].mediaTime > startMedia + MIN_LOOP_SECONDS) {
        return grid.barBoundaries[targetIdx].mediaTime;
      }
    }
  }
  return Math.min(maxDuration, startMedia + DEFAULT_FREE_LOOP_SECONDS);
}

function defaultStartBefore(endMedia: number, grid: LoopGrid, snap: LoopSnap) {
  if (snap !== 'free' && grid.barBoundaries.length >= 2) {
    let idx = -1;
    for (let i = grid.barBoundaries.length - 1; i >= 0; i--) {
      if (grid.barBoundaries[i].mediaTime <= endMedia + 0.02) {
        idx = i;
        break;
      }
    }
    if (idx >= 1) {
      const targetIdx = Math.max(0, idx - 4);
      if (grid.barBoundaries[targetIdx].mediaTime < endMedia - MIN_LOOP_SECONDS) {
        return grid.barBoundaries[targetIdx].mediaTime;
      }
    }
  }
  return Math.max(0, endMedia - DEFAULT_FREE_LOOP_SECONDS);
}

/** Step one edge (`start` or `end`) earlier (`-1`) or later (`+1`) by one bar, beat, or time step. */
export function nudgeLoopEdge(
  current: LoopSpec,
  edge: 'start' | 'end',
  direction: -1 | 1,
  grid: LoopGrid,
  snap: LoopSnap,
  fine = false,
): LoopSpec | null {
  const maxDuration = grid.duration > 0 ? grid.duration : Math.max(current.end + grid.offset, 1);
  const curMedia = toMedia(current, grid.offset, grid.duration) ?? {
    start: clamp(current.start + grid.offset, 0, maxDuration),
    end: clamp(current.end + grid.offset, 0, maxDuration),
  };
  const target = edge === 'start' ? curMedia.start : curMedia.end;
  const effectiveSnap: LoopSnap = fine && snap === 'bars' && grid.hasBeats ? 'beats' : snap;
  const boundaries =
    effectiveSnap === 'bars'
      ? grid.barBoundaries
      : effectiveSnap === 'beats'
        ? grid.beatBoundaries
        : [];

  let nextMedia: number;
  let nextAnchor: LoopAnchor;

  if (boundaries.length >= 2) {
    const first = boundaries[0].mediaTime;
    const last = boundaries[boundaries.length - 1].mediaTime;
    if (target >= first - 0.15 && target <= last + 0.15) {
      // Find next strictly earlier or strictly later boundary.
      const candidate =
        direction < 0
          ? boundaries.findLast((b) => b.mediaTime < target - 0.015)
          : boundaries.find((b) => b.mediaTime > target + 0.015);
      if (candidate) {
        nextMedia = candidate.mediaTime;
        nextAnchor = edge === 'end' && candidate.endAnchor ? candidate.endAnchor : candidate.anchor;
      } else {
        // Step past the end of the charted grid into free time if room remains.
        const step = fine ? FREE_FINE_NUDGE_SECONDS : FREE_NUDGE_SECONDS;
        nextMedia = clamp(target + direction * step, 0, maxDuration);
        nextAnchor = { kind: 'time', songTime: tidyOffset(nextMedia - grid.offset) };
      }
    } else {
      const step = fine ? FREE_FINE_NUDGE_SECONDS : FREE_NUDGE_SECONDS;
      nextMedia = clamp(target + direction * step, 0, maxDuration);
      nextAnchor = { kind: 'time', songTime: tidyOffset(nextMedia - grid.offset) };
    }
  } else {
    const step = fine ? FREE_FINE_NUDGE_SECONDS : FREE_NUDGE_SECONDS;
    nextMedia = clamp(Math.round((target + direction * step) * 10) / 10, 0, maxDuration);
    nextAnchor = { kind: 'time', songTime: tidyOffset(nextMedia - grid.offset) };
  }

  if (edge === 'start') {
    if (nextMedia > curMedia.end - MIN_LOOP_SECONDS + 0.005) return current;
    return makeLoop(grid, nextMedia, curMedia.end, {
      from: nextAnchor,
      to: current.bounds?.to,
    });
  }
  if (nextMedia < curMedia.start + MIN_LOOP_SECONDS - 0.005) return current;
  return makeLoop(grid, curMedia.start, nextMedia, {
    from: current.bounds?.from,
    to: nextAnchor,
  });
}

/**
 * Shift the entire loop earlier (`-1`) or later (`+1`):
 * - Whole single section -> previous/next section
 * - Bar-aligned span of N bars -> previous/next N bars across the song
 * - Free time range of T seconds -> shift by T seconds
 */
export function shiftLoop(current: LoopSpec, direction: -1 | 1, grid: LoopGrid): LoopSpec | null {
  const maxDuration = grid.duration > 0 ? grid.duration : Math.max(current.end + grid.offset, 1);
  const curMedia = toMedia(current, grid.offset, grid.duration) ?? {
    start: clamp(current.start + grid.offset, 0, maxDuration),
    end: clamp(current.end + grid.offset, 0, maxDuration),
  };
  const meta = describeLoop(current, grid);

  // 1. Whole single section -> jump to adjacent section.
  if (meta.exactSectionId) {
    const idx = grid.sections.findIndex((s) => s.id === meta.exactSectionId);
    const nextSection = idx >= 0 ? grid.sections[idx + direction] : undefined;
    if (!nextSection) return current;
    return sectionLoop(nextSection, grid.offset);
  }

  // 2. Bar-aligned span -> walk by the same number of bars.
  if (meta.barsCount !== null && grid.barBoundaries.length >= 2) {
    const startIdx = grid.barBoundaries.findIndex(
      (b) => Math.abs(b.mediaTime - curMedia.start) < 0.05,
    );
    const endIdx = grid.barBoundaries.findIndex((b) => Math.abs(b.mediaTime - curMedia.end) < 0.05);
    if (startIdx >= 0 && endIdx > startIdx) {
      const span = endIdx - startIdx;
      const maxStart = Math.max(0, grid.barBoundaries.length - 1 - span);
      const nextStartIdx = clamp(startIdx + direction * span, 0, maxStart);
      const nextEndIdx = Math.min(grid.barBoundaries.length - 1, nextStartIdx + span);
      if (nextStartIdx === startIdx && nextEndIdx === endIdx) return current;
      const a = grid.barBoundaries[nextStartIdx];
      const b = grid.barBoundaries[nextEndIdx];
      return makeLoop(grid, a.mediaTime, b.mediaTime, {
        from: a.anchor,
        to: b.endAnchor ?? b.anchor,
      });
    }
  }

  // 3. Beat-aligned span -> walk by the same number of beats.
  if (meta.beatsCount && grid.beatBoundaries.length >= 2) {
    const startHit = findBeatBoundary(grid.beatBoundaries, curMedia.start);
    const endHit = findBeatBoundary(grid.beatBoundaries, curMedia.end);
    if (startHit && endHit && endHit.index > startHit.index) {
      const span = endHit.index - startHit.index;
      const maxStart = Math.max(0, grid.beatBoundaries.length - 1 - span);
      const nextStartIdx = clamp(startHit.index + direction * span, 0, maxStart);
      const nextEndIdx = Math.min(grid.beatBoundaries.length - 1, nextStartIdx + span);
      if (nextStartIdx === startHit.index && nextEndIdx === endHit.index) return current;
      const a = grid.beatBoundaries[nextStartIdx];
      const b = grid.beatBoundaries[nextEndIdx];
      return makeLoop(grid, a.mediaTime, b.mediaTime, {
        from: a.anchor,
        to: b.endAnchor ?? b.anchor,
      });
    }
  }

  // 4. Free span -> walk by its duration.
  const span = Math.max(MIN_LOOP_SECONDS, curMedia.end - curMedia.start);
  const nextStart = clamp(curMedia.start + direction * span, 0, Math.max(0, maxDuration - span));
  const nextEnd = Math.min(maxDuration, nextStart + span);
  if (Math.abs(nextStart - curMedia.start) < 0.02 && Math.abs(nextEnd - curMedia.end) < 0.02) {
    return current;
  }
  return makeLoop(grid, nextStart, nextEnd);
}

/** Slide the entire loop to start at `newStartMedia` while keeping its bar count (or duration). */
export function slideLoopTo(
  current: LoopSpec,
  newStartMedia: number,
  grid: LoopGrid,
  snap: LoopSnap,
): LoopSpec | null {
  const maxDuration = grid.duration > 0 ? grid.duration : Math.max(current.end + grid.offset, 1);
  const curMedia = toMedia(current, grid.offset, grid.duration) ?? {
    start: clamp(current.start + grid.offset, 0, maxDuration),
    end: clamp(current.end + grid.offset, 0, maxDuration),
  };
  const meta = describeLoop(current, grid);

  if (snap === 'bars' && meta.barsCount !== null && grid.barBoundaries.length >= 2) {
    const startIdx = grid.barBoundaries.findIndex(
      (b) => Math.abs(b.mediaTime - curMedia.start) < 0.05,
    );
    const endIdx = grid.barBoundaries.findIndex((b) => Math.abs(b.mediaTime - curMedia.end) < 0.05);
    if (startIdx >= 0 && endIdx > startIdx) {
      const span = endIdx - startIdx;
      const maxStart = Math.max(0, grid.barBoundaries.length - 1 - span);
      const nearest = nearestBoundary(
        grid.barBoundaries.slice(0, maxStart + 1),
        newStartMedia,
        0,
        maxDuration,
      );
      if (nearest) {
        const idx = grid.barBoundaries.indexOf(nearest);
        if (idx >= 0 && idx + span < grid.barBoundaries.length) {
          const endB = grid.barBoundaries[idx + span];
          return makeLoop(grid, nearest.mediaTime, endB.mediaTime, {
            from: nearest.anchor,
            to: endB.endAnchor ?? endB.anchor,
          });
        }
      }
    }
  }

  const span = Math.max(MIN_LOOP_SECONDS, curMedia.end - curMedia.start);
  const start = clamp(newStartMedia, 0, Math.max(0, maxDuration - span));
  const snapped = snapLoopPoint(grid, start, snap, {
    minMedia: 0,
    maxMedia: Math.max(0, maxDuration - span),
  });
  return makeLoop(grid, snapped.mediaTime, Math.min(maxDuration, snapped.mediaTime + span), {
    from: snapped.anchor,
  });
}

/** Expand or reset the current loop to the whole section containing its start (or current playhead). */
export function resetLoopToSection(
  current: LoopSpec | null,
  mediaTime: number,
  grid: LoopGrid,
): LoopSpec | null {
  const probe = current
    ? clamp(current.start + grid.offset + 0.02, 0, grid.duration || Infinity)
    : mediaTime;
  const target =
    grid.sections.find((s) => probe >= s.start - 0.02 && probe < s.end - 0.02) ??
    grid.sections.find((s) => mediaTime >= s.start - 0.02 && mediaTime < s.end - 0.02);
  return target ? sectionLoop(target, grid.offset) : current;
}

/** Compute the recommended zoomed pixel-per-second scale for the Precision Bar Loupe around `mediaTime`. */
export function precisionScale(
  grid: LoopGrid,
  mediaTime: number,
  viewportWidth: number,
  fitSpanSeconds?: number,
): number {
  const bar =
    grid.bars.find((b) => mediaTime >= b.mediaStart && mediaTime <= b.mediaEnd) ??
    grid.bars.find((b) => b.bar !== null);
  let scale: number;
  if (bar && bar.mediaEnd - bar.mediaStart > 0.2) {
    const barDur = bar.mediaEnd - bar.mediaStart;
    // Target ~36–52px per bar regardless of slow 12/8 or fast punk tempos.
    const desiredBarPx = clamp(viewportWidth / 9, 32, 52);
    scale = clamp(desiredBarPx / barDur, 4, 96);
    if (fitSpanSeconds && fitSpanSeconds > 0) {
      // When pinning open the picker, fit both A and B with ~1 bar of context when comfortable.
      const fitScale = (viewportWidth * 0.72) / fitSpanSeconds;
      const minReadableBarScale = 26 / barDur;
      if (fitScale < scale) scale = Math.max(minReadableBarScale, fitScale);
    }
    return scale;
  }
  // Unsectioned recording: ~28–42px per second (~10–14s visible on a phone).
  scale = clamp(viewportWidth / 12, 22, 48);
  if (fitSpanSeconds && fitSpanSeconds > 0) {
    const fitScale = (viewportWidth * 0.72) / fitSpanSeconds;
    if (fitScale < scale) scale = Math.max(8, fitScale);
  }
  return scale;
}

/**
 * Compute vertical spine coordinates (`top`, `bottom` relative to `.timeline-body`) for a loop range,
 * using the exact same segment-progress interpolation as `TimelinePlayhead`.
 */
export function spineLoopSpan(
  timeline: FollowTimeline,
  loop: Range,
  boxOf: (segment: FollowSegment) => { top: number; bottom: number } | null,
): { top: number; bottom: number } | null {
  if (!timeline.segments.length || loop.end <= 0 || loop.start >= timeline.total) return null;
  const start = positionAt(timeline, clamp(loop.start, 0, timeline.total));
  const end = positionAt(timeline, clamp(loop.end, 0, timeline.total));
  const startBox = boxOf(timeline.segments[start.index]);
  const endBox = boxOf(timeline.segments[end.index]);
  if (!startBox || !endBox) return null;
  const top = startBox.top + start.progress * (startBox.bottom - startBox.top);
  // When loop.end falls cleanly on a section boundary, `positionAt` places it at progress 0 of the
  // next segment; clamp to the bottom of the preceding section if it's on an exact seam.
  const atSeam =
    end.index > start.index &&
    end.progress === 0 &&
    !end.ended &&
    timeline.segments[end.index].start - loop.end > -1e-4;
  const bottomBox = atSeam ? (boxOf(timeline.segments[end.index - 1]) ?? endBox) : endBox;
  const bottom = atSeam
    ? bottomBox.bottom
    : endBox.top + end.progress * (endBox.bottom - endBox.top);
  return bottom > top ? { top, bottom } : null;
}

/** Next snap mode in the cycle, omitting modes the current song cannot meaningfully snap to. */
export function nextSnapMode(current: LoopSnap, grid: LoopGrid): LoopSnap {
  const order: LoopSnap[] = [
    ...(grid.hasBeats ? (['beats'] as const) : []),
    ...(grid.hasBars ? (['bars'] as const) : []),
    'free',
  ];
  const idx = order.indexOf(current);
  return order[(idx + 1) % order.length] ?? 'free';
}

/** Clamp a snap preference to one supported by the current song. */
export function effectiveSnap(preferred: LoopSnap, grid: LoopGrid): LoopSnap {
  if (preferred === 'beats' && grid.hasBeats) return 'beats';
  if (preferred === 'bars' && grid.hasBars) return 'bars';
  if (preferred === 'beats' && !grid.hasBeats) return grid.hasBars ? 'bars' : 'free';
  if (preferred === 'bars' && !grid.hasBars) return grid.hasBeats ? 'beats' : 'free';
  return 'free';
}

/** Find the bar index inside `grid.bars` containing `mediaTime`, if any. */
export function barIndexAt(grid: LoopGrid, mediaTime: number): number {
  const times = Float64Array.from(grid.bars, (b) => b.mediaEnd);
  const idx = firstFrom(times, mediaTime + 1e-4);
  if (idx >= grid.bars.length) return -1;
  return grid.bars[idx].mediaStart <= mediaTime + 1e-4 ? idx : -1;
}
