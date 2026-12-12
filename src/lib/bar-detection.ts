import { beatsPerBar } from './count-in';
import {
  newSection,
  type Chart,
  type LyricLine,
  type LyricRange,
  type LyricSource,
  type Section,
} from './model-core';

export type BarSnapResult = {
  bars: number;
  rawBars: number;
  confident: boolean;
  snappedToMultipleOf4: boolean;
  errorBars: number;
};

export type TempoSuggestion = {
  baseBpm: number;
  suggestedBpm: number;
  adjustment: 'none' | 'half' | 'double';
  baseScore: number;
  suggestedScore: number;
};

export type SectionBarSuggestion = {
  sectionId: string;
  startSeconds: number;
  endSeconds: number;
  snap: BarSnapResult;
};

export type TimingGapSpot = {
  spotKey: string;
  role: 'intro' | 'instrumental' | 'outro';
  startSeconds: number;
  endSeconds: number;
  snap: BarSnapResult;
};

export type AutoTimingOptions = {
  bpm: number | null;
  meter?: string;
  duration?: number | null;
  allowTempoAdjustment?: boolean;
};

export type AutoTimingResult = {
  applied: boolean;
  bpm: number | null;
  tempoSuggestion: TempoSuggestion | null;
  spotsAdded: TimingGapSpot[];
  barSuggestions: SectionBarSuggestion[];
};

const MIN_BPM = 50;
const MAX_BPM = 220;
const MIN_INTRO_OUTRO_RAW_BARS = 0.85;
const MIN_INSTRUMENTAL_RAW_BARS = 3.5;
const INSTRUMENTAL_GAP_FACTOR = 2.5;
const INT_CONFIDENT_ERROR = 0.25;
const TEMPO_SWITCH_MARGIN = 0.28;

function resolveBeatsPerBar(meterOrBeats?: string | number): number {
  if (typeof meterOrBeats === 'number') {
    return Number.isFinite(meterOrBeats) && meterOrBeats > 0 ? meterOrBeats : 4;
  }
  return beatsPerBar(meterOrBeats);
}

/**
 * Bars = seconds × BPM ÷ (60 × beats per bar), which is seconds × BPM ÷ 240 in 4/4.
 */
export function calculateRawBars(
  seconds: number,
  bpm: number,
  meterOrBeats: string | number = '4/4',
): number | null {
  const bpb = resolveBeatsPerBar(meterOrBeats);
  if (
    !Number.isFinite(seconds) ||
    !Number.isFinite(bpm) ||
    !Number.isFinite(bpb) ||
    seconds <= 0 ||
    bpm <= 0 ||
    bpb <= 0
  )
    return null;
  return (seconds * bpm) / (60 * bpb);
}

/**
 * Snap a fractional bar count to a musical bar count:
 * - Strongly weighs calculations towards 4, 8, 12, 16, and multiples of 4 for long sections
 *   (accounting for vocal pickups, ad-libs, and slight tempo drift in LRCLIB timestamps).
 * - Still allows genuine non-multiples of 4 (e.g. 2, 5, 6, 10, 14 bars) when close to a whole
 *   integer outside the multiple-of-4 pull window.
 * - Flags `confident: false` when bar counts cannot be determined with confidence.
 */
export function snapBarCount(rawBars: number): BarSnapResult | null {
  if (!Number.isFinite(rawBars) || rawBars < 0.5) return null;

  const nearestInt = Math.max(1, Math.round(rawBars));
  const intError = Math.abs(rawBars - nearestInt);
  const nearestMult4 = Math.max(4, Math.round(rawBars / 4) * 4);
  const mult4Error = Math.abs(rawBars - nearestMult4);
  // Scales with section length while staying strictly below 2.0 so genuine
  // non-multiples (2, 5, 6, 10, 14, ...) remain reachable when close to an integer.
  const mult4Window =
    nearestMult4 <= 4 ? 0.7 : Math.min(1.5, 1.25 + ((nearestMult4 - 8) / 16) * 0.25);

  if (nearestInt % 4 === 0) {
    return {
      bars: nearestInt,
      rawBars,
      confident: true,
      snappedToMultipleOf4: true,
      errorBars: intError,
    };
  }

  if (mult4Error <= mult4Window) {
    return {
      bars: nearestMult4,
      rawBars,
      confident: true,
      snappedToMultipleOf4: true,
      errorBars: mult4Error,
    };
  }

  if (intError <= INT_CONFIDENT_ERROR) {
    return {
      bars: nearestInt,
      rawBars,
      confident: true,
      snappedToMultipleOf4: false,
      errorBars: intError,
    };
  }

  return {
    bars: nearestInt,
    rawBars,
    confident: false,
    snappedToMultipleOf4: false,
    errorBars: intError,
  };
}

function scoreTempoCandidate(
  durations: readonly number[],
  bpm: number,
  bpb: number,
): { meanPenalty: number; confidentRatio: number; validCount: number } | null {
  let totalPenalty = 0;
  let confidentCount = 0;
  let validCount = 0;

  for (const seconds of durations) {
    const raw = calculateRawBars(seconds, bpm, bpb);
    if (raw === null) continue;
    const snap = snapBarCount(raw);
    if (!snap) continue;
    validCount++;
    if (snap.confident) confidentCount++;
    else totalPenalty += 1.0;

    if (snap.bars % 4 !== 0) totalPenalty += 0.45;
    totalPenalty += 1.2 * Math.min(0.5, snap.errorBars);
    if (snap.bars <= 2) totalPenalty += 0.25;
    if (snap.bars > 32) totalPenalty += 0.35;
  }

  if (validCount < 2) return null;
  return {
    meanPenalty: totalPenalty / validCount,
    confidentRatio: confidentCount / validCount,
    validCount,
  };
}

function cleanTempo(bpm: number): number {
  const rounded = Math.round(bpm);
  return Math.abs(bpm - rounded) < 0.01 ? rounded : Number(bpm.toFixed(1));
}

/**
 * Evaluate whether BPM × 2 or BPM ÷ 2 snaps much more cleanly across the song's sections.
 */
export function suggestTempoAdjustment(
  sectionDurations: readonly number[],
  bpm: number,
  meterOrBeats: string | number = '4/4',
): TempoSuggestion {
  const bpb = resolveBeatsPerBar(meterOrBeats);
  const baseEval = scoreTempoCandidate(sectionDurations, bpm, bpb);
  if (!baseEval) {
    return {
      baseBpm: bpm,
      suggestedBpm: bpm,
      adjustment: 'none',
      baseScore: 0,
      suggestedScore: 0,
    };
  }

  const candidates: {
    adjustment: 'half' | 'double';
    bpm: number;
    score: { meanPenalty: number; confidentRatio: number; validCount: number };
  }[] = [];

  const doubled = cleanTempo(bpm * 2);
  if (doubled <= MAX_BPM) {
    const score = scoreTempoCandidate(sectionDurations, doubled, bpb);
    if (score) candidates.push({ adjustment: 'double', bpm: doubled, score });
  }

  const halved = cleanTempo(bpm / 2);
  if (halved >= MIN_BPM) {
    const score = scoreTempoCandidate(sectionDurations, halved, bpb);
    if (score) candidates.push({ adjustment: 'half', bpm: halved, score });
  }

  const qualifying = candidates.filter(
    (candidate) =>
      candidate.score.meanPenalty <= baseEval.meanPenalty - TEMPO_SWITCH_MARGIN &&
      candidate.score.confidentRatio >= baseEval.confidentRatio,
  );

  if (!qualifying.length) {
    return {
      baseBpm: bpm,
      suggestedBpm: bpm,
      adjustment: 'none',
      baseScore: baseEval.meanPenalty,
      suggestedScore: baseEval.meanPenalty,
    };
  }

  qualifying.sort(
    (a, b) =>
      a.score.meanPenalty - b.score.meanPenalty || Math.abs(a.bpm - 120) - Math.abs(b.bpm - 120),
  );
  const best = qualifying[0];
  return {
    baseBpm: bpm,
    suggestedBpm: best.bpm,
    adjustment: best.adjustment,
    baseScore: baseEval.meanPenalty,
    suggestedScore: best.score.meanPenalty,
  };
}

function lowerMedian(values: readonly number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

/** Check whether a lyric source carries valid monotonic timestamps usable for bar math & spotting. */
export function hasValidLyricTiming(source: LyricSource): boolean {
  const { lines } = source;
  if (!lines.length) return false;
  if (source.warnings.some((warning) => /invalid LRC|timing order/i.test(warning))) return false;
  for (let i = 0; i < lines.length; i++) {
    const time = lines[i].time;
    if (time === null || !Number.isFinite(time) || time < 0 || time > 86_400) return false;
    if (i > 0 && time < lines[i - 1].time!) return false;
  }
  return true;
}

function resolveDuration(source: LyricSource, fallbackDuration?: number | null): number | null {
  const candidate = source.timing?.duration ?? fallbackDuration ?? null;
  if (candidate === null || !Number.isFinite(candidate) || candidate <= 0 || candidate > 86_400)
    return null;
  const lastTime = source.lines.at(-1)?.time;
  if (lastTime != null && candidate < lastTime) return null;
  return candidate;
}

function resolveRange(section: Section, source: LyricSource): LyricRange | null {
  const max = source.lines.length;
  if (section.lyricRange) {
    const start = Math.max(0, Math.min(max, section.lyricRange.start));
    const end = Math.max(start, Math.min(max, section.lyricRange.end));
    return { start, end };
  }
  if (!section.lines.length) return null;
  const firstId = section.lines[0].id;
  const start = source.lines.findIndex((line) => line.id === firstId);
  if (start < 0 || start + section.lines.length > max) return null;
  for (let offset = 0; offset < section.lines.length; offset++) {
    if (source.lines[start + offset]?.id !== section.lines[offset].id) return null;
  }
  return { start, end: start + section.lines.length };
}

function visibleStructuralSections(sections: readonly Section[]): Section[] {
  return sections.filter((section) => !section.candidate && !section.cue);
}

function typicalLineLength(
  lines: readonly LyricLine[],
  startIdx: number,
  endIdx: number,
  songMedian: number,
  barSeconds: number,
): number {
  const sectionGaps: number[] = [];
  for (let i = startIdx; i < endIdx - 1; i++) {
    const gap = lines[i + 1].time! - lines[i].time!;
    if (gap > 0 && (songMedian <= 0 || gap < songMedian * INSTRUMENTAL_GAP_FACTOR)) {
      sectionGaps.push(gap);
    }
  }
  if (sectionGaps.length > 0) {
    const median = lowerMedian(sectionGaps);
    return songMedian > 0 ? Math.min(median, songMedian * 1.5) : median;
  }
  if (songMedian > 0) return songMedian;
  return barSeconds;
}

function makeSpottedSection(
  role: 'intro' | 'instrumental' | 'outro',
  spotKey: string,
  anchorIndex: number,
  snap: BarSnapResult,
  evidence: string,
): Section {
  const section = newSection('', role, []);
  section.lyricRange = { start: anchorIndex, end: anchorIndex };
  section.titleMode = 'auto';
  section.locked = false;
  section.boundaryLocked = true;
  section.candidate = false;
  section.provenance = 'lyric-timing';
  section.spotKey = spotKey;
  section.bars = snap.bars;
  section.barsAuto = true;
  section.barsConfident = snap.confident;
  section.confidence = snap.confident ? 'medium' : 'low';
  section.boundaryConfidence = snap.confident ? 'medium' : 'low';
  section.evidence = evidence;
  return section;
}

function canAutoUpdateBars(section: Section): boolean {
  if (section.cue || section.candidate) return false;
  if (section.expression !== undefined && section.expression !== '') return false;
  if (section.barsAuto === false) return false;
  return section.bars === null || section.barsAuto === true;
}

/** Record a deleted spotted section so recalculating the chart keeps it deleted. */
export function recordDismissedSpot(chart: Chart, section: Pick<Section, 'spotKey'>): void {
  if (!section.spotKey) return;
  const current = chart.content.dismissedSpots ?? [];
  if (!current.includes(section.spotKey)) {
    chart.content.dismissedSpots = [...current, section.spotKey].slice(-100);
  }
}

type SpottingContext = {
  trimmedEndTimes: Map<string, number>;
  spottedSpans: Map<string, { start: number; end: number }>;
  spotsAdded: TimingGapSpot[];
};

function computeSongMedianGap(lines: readonly LyricLine[]): { positive: number[]; median: number } {
  const positive: number[] = [];
  for (let i = 0; i < lines.length - 1; i++) {
    const gap = lines[i + 1].time! - lines[i].time!;
    if (gap > 0) positive.push(gap);
  }
  return { positive, median: lowerMedian(positive) };
}

/**
 * Spot Intro, Instrumental, and Outro sections from LRCLIB timestamps + BPM.
 * Respects `dismissedSpots` so deleted spotted sections stay deleted on recalculation.
 * Mutates `sections` in place and returns trimmed boundary times for bar-count math.
 */
export function spotTimingGapsInSections(
  sections: Section[],
  source: LyricSource,
  options: {
    bpm: number;
    meter?: string;
    duration?: number | null;
    dismissedSpots?: readonly string[];
    pinnedLines?: readonly number[];
  },
): SpottingContext {
  const ctx: SpottingContext = {
    trimmedEndTimes: new Map(),
    spottedSpans: new Map(),
    spotsAdded: [],
  };
  if (!hasValidLyricTiming(source) || !Number.isFinite(options.bpm) || options.bpm <= 0) return ctx;

  const bpb = resolveBeatsPerBar(options.meter);
  const barSeconds = (60 * bpb) / options.bpm;
  const dismissed = new Set(options.dismissedSpots ?? []);
  const duration = resolveDuration(source, options.duration);
  const { lines } = source;
  const { positive, median: songMedian } = computeSongMedianGap(lines);

  // 1. Intro: 0:00 to first timestamped line, skipped if under ~1 bar.
  const firstTime = lines[0].time!;
  const introRaw = firstTime / barSeconds;
  const visibleStart = visibleStructuralSections(sections);
  const existingIntro = visibleStart[0];
  const startsWithIntro =
    existingIntro &&
    (existingIntro.role === 'intro' || existingIntro.spotKey === 'intro') &&
    existingIntro.lines.length === 0;

  if (startsWithIntro) {
    ctx.spottedSpans.set(existingIntro.id, { start: 0, end: firstTime });
  } else if (
    introRaw >= MIN_INTRO_OUTRO_RAW_BARS &&
    !dismissed.has('intro') &&
    existingIntro?.role !== 'intro' &&
    sections.length < 300
  ) {
    const snap = snapBarCount(introRaw);
    if (snap) {
      const introSection = makeSpottedSection(
        'intro',
        'intro',
        0,
        snap,
        `0.0–${firstTime.toFixed(1)}s before the first vocal line (~${snap.bars} bars at ${options.bpm} BPM).`,
      );
      const insertAt = existingIntro ? sections.indexOf(existingIntro) : 0;
      sections.splice(Math.max(0, insertAt), 0, introSection);
      ctx.spottedSpans.set(introSection.id, { start: 0, end: firstTime });
      ctx.spotsAdded.push({
        spotKey: 'intro',
        role: 'intro',
        startSeconds: 0,
        endSeconds: firstTime,
        snap,
      });
    }
  }

  // 2. Instrumentals: exceptionally long gaps between consecutive lines leaving >= ~4 bars.
  if (positive.length >= 2 && songMedian > 0) {
    for (let i = 0; i < lines.length - 1; i++) {
      const gap = lines[i + 1].time! - lines[i].time!;
      if (gap < songMedian * INSTRUMENTAL_GAP_FACTOR) continue;

      const at = i + 1;
      const spotKey = `instrumental:${at}`;

      // Locate the vocal section currently owning line `i`.
      const visible = visibleStructuralSections(sections);
      let ownerIdx = -1;
      let ownerRange: LyricRange | null = null;
      for (let v = 0; v < visible.length; v++) {
        const range = resolveRange(visible[v], source);
        if (range && range.start <= i && i < range.end) {
          ownerIdx = v;
          ownerRange = range;
          break;
        }
      }
      if (ownerIdx < 0 || !ownerRange) continue;

      const owner = visible[ownerIdx];
      const lineAllowance = typicalLineLength(
        lines,
        ownerRange.start,
        ownerRange.end,
        songMedian,
        barSeconds,
      );
      const estimatedInstStart = lines[i].time! + lineAllowance;
      const instEnd = lines[at].time!;
      const instSeconds = instEnd - estimatedInstStart;
      const instRaw = instSeconds / barSeconds;
      if (instRaw < MIN_INSTRUMENTAL_RAW_BARS) continue;

      const snap = snapBarCount(instRaw);
      if (!snap) continue;

      // Align the instrumental's start to its snapped bar count (never earlier than the preceding line's onset)
      // so the section before it is trimmed cleanly to match.
      const instStart = Math.max(lines[i].time!, instEnd - snap.bars * barSeconds);

      // Check if an existing lyric-free section (previously spotted or manual) already occupies this gap.
      const nextVisible = visible[ownerIdx + 1];
      const alreadyOccupied =
        at === ownerRange.end &&
        nextVisible &&
        nextVisible.lines.length === 0 &&
        (nextVisible.spotKey === spotKey ||
          ['instrumental', 'solo', 'breakdown'].includes(nextVisible.role));

      if (alreadyOccupied) {
        ctx.trimmedEndTimes.set(owner.id, instStart);
        ctx.spottedSpans.set(nextVisible.id, { start: instStart, end: instEnd });
        continue;
      }

      if (dismissed.has(spotKey)) continue;
      if (sections.length >= 299) continue;

      const instSection = makeSpottedSection(
        'instrumental',
        spotKey,
        at,
        snap,
        `${instStart.toFixed(1)}–${instEnd.toFixed(1)}s instrumental gap (~${snap.bars} bars at ${options.bpm} BPM).`,
      );
      const ownerRawIndex = sections.indexOf(owner);

      if (at === ownerRange.end) {
        // Gap sits cleanly on a section boundary: insert Instrumental between owner and next section.
        sections.splice(ownerRawIndex + 1, 0, instSection);
      } else {
        // Gap sits inside `owner`: split `owner` at `at` and insert Instrumental in between.
        const oldEnd = ownerRange.end;
        const hasChartPins = options.pinnedLines !== undefined;
        const pinnedIndices = hasChartPins ? new Set(options.pinnedLines) : null;
        const ownerCueSet = new Set(owner.cueIds);
        const beforeLines = structuredClone(lines.slice(ownerRange.start, at));
        const afterLines = structuredClone(lines.slice(at, oldEnd));

        owner.lyricRange = { start: ownerRange.start, end: at };
        owner.lines = beforeLines;
        owner.cueIds = pinnedIndices
          ? beforeLines
              .filter((_, offset) => pinnedIndices.has(ownerRange.start + offset))
              .map((line) => line.id)
          : beforeLines.filter((line) => ownerCueSet.has(line.id)).map((line) => line.id);

        const afterSection = newSection('', owner.role, afterLines);
        afterSection.lyricRange = { start: at, end: oldEnd };
        afterSection.titleMode = 'auto';
        afterSection.locked = false;
        afterSection.boundaryLocked = false;
        afterSection.provenance = owner.provenance;
        afterSection.cueIds = pinnedIndices
          ? afterLines.filter((_, offset) => pinnedIndices.has(at + offset)).map((line) => line.id)
          : afterLines.filter((line) => ownerCueSet.has(line.id)).map((line) => line.id);
        if (!hasChartPins && !afterSection.cueIds.length && afterLines[0]?.text.trim()) {
          afterSection.cueIds = [afterLines[0].id];
        }

        sections.splice(ownerRawIndex + 1, 0, instSection, afterSection);
      }

      ctx.trimmedEndTimes.set(owner.id, instStart);
      ctx.spottedSpans.set(instSection.id, { start: instStart, end: instEnd });
      ctx.spotsAdded.push({
        spotKey,
        role: 'instrumental',
        startSeconds: instStart,
        endSeconds: instEnd,
        snap,
      });
    }
  }

  // 3. Outro: gap from estimated end of last line to track duration.
  if (duration !== null) {
    const visibleEnd = visibleStructuralSections(sections);
    const lastLineIdx = lines.length - 1;
    const lastLineTime = lines[lastLineIdx].time!;
    let lastVocalIdx = -1;
    let lastVocalRange: LyricRange | null = null;
    for (let v = visibleEnd.length - 1; v >= 0; v--) {
      const range = resolveRange(visibleEnd[v], source);
      if (range && range.end > range.start) {
        lastVocalIdx = v;
        lastVocalRange = range;
        break;
      }
    }

    if (lastVocalIdx >= 0 && lastVocalRange) {
      const lastVocal = visibleEnd[lastVocalIdx];
      const lineAllowance = typicalLineLength(
        lines,
        lastVocalRange.start,
        lastVocalRange.end,
        songMedian,
        barSeconds,
      );
      const estimatedOutroStart = lastLineTime + lineAllowance;
      const outroSeconds = duration - estimatedOutroStart;
      const outroRaw = outroSeconds / barSeconds;
      const outroSnap = outroRaw >= MIN_INTRO_OUTRO_RAW_BARS ? snapBarCount(outroRaw) : null;
      const outroStart = outroSnap
        ? Math.max(lastLineTime, duration - outroSnap.bars * barSeconds)
        : estimatedOutroStart;
      const lastSection = visibleEnd.at(-1);
      const endsWithEmptyOutro =
        lastSection &&
        lastSection !== lastVocal &&
        (lastSection.role === 'outro' || lastSection.spotKey === 'outro') &&
        lastSection.lines.length === 0;

      if (endsWithEmptyOutro && outroSeconds > 0) {
        ctx.trimmedEndTimes.set(lastVocal.id, outroStart);
        ctx.spottedSpans.set(lastSection.id, { start: outroStart, end: duration });
      } else if (
        outroSnap &&
        !dismissed.has('outro') &&
        lastSection?.role !== 'outro' &&
        sections.length < 300
      ) {
        const outroSection = makeSpottedSection(
          'outro',
          'outro',
          lines.length,
          outroSnap,
          `${outroStart.toFixed(1)}–${duration.toFixed(1)}s after the final vocal line (~${outroSnap.bars} bars at ${options.bpm} BPM).`,
        );
        sections.push(outroSection);
        ctx.trimmedEndTimes.set(lastVocal.id, outroStart);
        ctx.spottedSpans.set(outroSection.id, { start: outroStart, end: duration });
        ctx.spotsAdded.push({
          spotKey: 'outro',
          role: 'outro',
          startSeconds: outroStart,
          endSeconds: duration,
          snap: outroSnap,
        });
      }
    }
  }

  return ctx;
}

/** Resolve `[startSeconds, endSeconds]` for every timed section in order. */
export function computeSectionSpans(
  sections: readonly Section[],
  source: LyricSource,
  options: {
    bpm?: number | null;
    meter?: string;
    duration?: number | null;
    trimmedEndTimes?: ReadonlyMap<string, number>;
    spottedSpans?: ReadonlyMap<string, { start: number; end: number }>;
  } = {},
): Map<string, { start: number; end: number }> {
  const spans = new Map<string, { start: number; end: number }>();
  if (!hasValidLyricTiming(source)) return spans;

  const visible = visibleStructuralSections(sections);
  const duration = resolveDuration(source, options.duration);
  const { median: songMedian } = computeSongMedianGap(source.lines);
  const barSeconds =
    options.bpm && Number.isFinite(options.bpm) && options.bpm > 0
      ? (60 * resolveBeatsPerBar(options.meter)) / options.bpm
      : null;

  const trimmedEndTimes = new Map<string, number>(options.trimmedEndTimes ?? []);
  const spottedSpans = new Map<string, { start: number; end: number }>(options.spottedSpans ?? []);

  // Reconstruct spans for existing timing-spotted lyric-free sections when not supplied directly.
  for (let i = 0; i < visible.length; i++) {
    const section = visible[i];
    if (spottedSpans.has(section.id) || section.lines.length > 0 || !section.spotKey) continue;
    if (section.spotKey === 'intro' && i === 0) {
      const firstTime = source.lines[0]?.time;
      if (firstTime != null && firstTime > 0) {
        spottedSpans.set(section.id, { start: 0, end: firstTime });
      }
    } else if (section.spotKey.startsWith('instrumental:')) {
      const at = Number(section.spotKey.slice('instrumental:'.length));
      const prev = visible[i - 1];
      const prevRange = prev ? resolveRange(prev, source) : null;
      if (
        Number.isInteger(at) &&
        at > 0 &&
        at < source.lines.length &&
        prev &&
        prevRange &&
        prevRange.end === at
      ) {
        const lineAllowance = typicalLineLength(
          source.lines,
          prevRange.start,
          prevRange.end,
          songMedian,
          barSeconds ?? (songMedian || 2),
        );
        const estimatedStart = source.lines[at - 1].time! + lineAllowance;
        const end = source.lines[at].time!;
        const snap =
          barSeconds && end > estimatedStart
            ? snapBarCount((end - estimatedStart) / barSeconds)
            : null;
        const start =
          snap && barSeconds
            ? Math.max(source.lines[at - 1].time!, end - snap.bars * barSeconds)
            : estimatedStart;
        if (end > start) {
          trimmedEndTimes.set(prev.id, start);
          spottedSpans.set(section.id, { start, end });
        }
      }
    } else if (section.spotKey === 'outro' && duration !== null) {
      const prev = visible[i - 1];
      const prevRange = prev ? resolveRange(prev, source) : null;
      if (prev && prevRange && prevRange.end > prevRange.start) {
        const lineAllowance = typicalLineLength(
          source.lines,
          prevRange.start,
          prevRange.end,
          songMedian,
          barSeconds ?? (songMedian || 2),
        );
        const lastLineTime = source.lines[prevRange.end - 1].time!;
        const estimatedStart = lastLineTime + lineAllowance;
        const snap =
          barSeconds && duration > estimatedStart
            ? snapBarCount((duration - estimatedStart) / barSeconds)
            : null;
        const start =
          snap && barSeconds
            ? Math.max(lastLineTime, duration - snap.bars * barSeconds)
            : estimatedStart;
        if (duration > start) {
          trimmedEndTimes.set(prev.id, start);
          spottedSpans.set(section.id, { start, end: duration });
        }
      }
    }
  }

  const starts: (number | null)[] = visible.map((section, index) => {
    const spotted = spottedSpans.get(section.id);
    if (spotted) return spotted.start;
    const range = resolveRange(section, source);
    if (range && range.end > range.start) return source.lines[range.start].time!;
    if (index === 0 && section.role === 'intro') return 0;
    return null;
  });

  for (let i = 0; i < visible.length; i++) {
    const section = visible[i];
    const spotted = spottedSpans.get(section.id);
    if (spotted && spotted.end > spotted.start) {
      spans.set(section.id, spotted);
      continue;
    }
    const start = starts[i];
    if (start === null) continue;

    let end: number | null = trimmedEndTimes.get(section.id) ?? null;
    if (end === null) {
      if (i + 1 < visible.length) {
        end = starts[i + 1];
      } else {
        end = duration;
      }
    }
    if (end !== null && end > start) {
      spans.set(section.id, { start, end });
    }
  }

  return spans;
}

/**
 * Compute bar-count suggestions for every section with reliable timestamps and BPM.
 */
export function computeSectionBarSuggestions(
  sections: readonly Section[],
  source: LyricSource,
  options: {
    bpm: number;
    meter?: string;
    duration?: number | null;
    trimmedEndTimes?: ReadonlyMap<string, number>;
    spottedSpans?: ReadonlyMap<string, { start: number; end: number }>;
  },
): SectionBarSuggestion[] {
  if (!Number.isFinite(options.bpm) || options.bpm <= 0) return [];
  const spans = computeSectionSpans(sections, source, options);
  const results: SectionBarSuggestion[] = [];
  for (const section of visibleStructuralSections(sections)) {
    const span = spans.get(section.id);
    if (!span) continue;
    const raw = calculateRawBars(span.end - span.start, options.bpm, options.meter);
    if (raw === null) continue;
    const snap = snapBarCount(raw);
    if (!snap) continue;
    results.push({
      sectionId: section.id,
      startSeconds: span.start,
      endSeconds: span.end,
      snap,
    });
  }
  return results;
}

/**
 * Check if half-time or double-time snaps much more cleanly for a chart's current sections.
 */
export function analyzeChartTempoSuggestion(
  chart: Chart,
  duration?: number | null,
): TempoSuggestion | null {
  const bpm = chart.content.bpm;
  if (!bpm || !hasValidLyricTiming(chart.source)) return null;
  const spans = computeSectionSpans(chart.content.sections, chart.source, {
    bpm,
    meter: chart.content.meter,
    duration,
  });
  const durations = [...spans.values()].map((span) => span.end - span.start);
  if (durations.length < 2) return null;
  return suggestTempoAdjustment(durations, bpm, chart.content.meter);
}

/**
 * Compute a suggested bar count for a single section (plugs into `cut.ts` `BarCountSuggester`).
 */
export function suggestBarsForSection(
  section: Section,
  source: LyricSource,
  chart?: Chart,
  fallbackDuration?: number | null,
): BarSnapResult | null {
  const bpm = chart?.content.bpm;
  if (!bpm || !hasValidLyricTiming(source)) return null;
  const range = resolveRange(section, source);
  if (!range || range.end <= range.start) return null;

  const start = source.lines[range.start].time!;
  const duration = resolveDuration(source, fallbackDuration);
  const end = range.end < source.lines.length ? source.lines[range.end].time! : duration;
  if (end === null || end <= start) return null;

  const raw = calculateRawBars(end - start, bpm, chart.content.meter);
  return raw === null ? null : snapBarCount(raw);
}

/**
 * Apply automatic gap spotting (Intro/Instrumental/Outro) and bar-count determination to a chart.
 * - Never overwrites user-edited bars (`barsAuto === false`, manual bars, or expressions).
 * - Never re-inserts spotted sections recorded in `chart.content.dismissedSpots`.
 * - Quietly does nothing when timestamps or BPM are absent.
 */
export function applyAutoTimingToChart(
  chart: Chart,
  options: {
    duration?: number | null;
    allowTempoAdjustment?: boolean;
    spotGaps?: boolean;
  } = {},
): AutoTimingResult {
  const baseBpm = chart.content.bpm;
  if (!baseBpm || !hasValidLyricTiming(chart.source)) {
    return {
      applied: false,
      bpm: baseBpm,
      tempoSuggestion: null,
      spotsAdded: [],
      barSuggestions: [],
    };
  }

  // First check half/double time against existing section spans.
  const initialSpans = computeSectionSpans(chart.content.sections, chart.source, {
    bpm: baseBpm,
    meter: chart.content.meter,
    duration: options.duration,
  });
  const initialDurations = [...initialSpans.values()].map((span) => span.end - span.start);
  const tempoSuggestion =
    initialDurations.length >= 2
      ? suggestTempoAdjustment(initialDurations, baseBpm, chart.content.meter)
      : null;

  let effectiveBpm = baseBpm;
  if (
    options.allowTempoAdjustment &&
    chart.content.bpmAuto === true &&
    tempoSuggestion &&
    tempoSuggestion.adjustment !== 'none'
  ) {
    effectiveBpm = tempoSuggestion.suggestedBpm;
    chart.content.bpm = effectiveBpm;
  }

  // Gaps are spotted between sections; a lyrics-only song has none and gains no Intro or Outro.
  const sectioned = chart.content.sections.some((section) => !section.candidate && !section.cue);
  const spotting =
    options.spotGaps !== false && sectioned
      ? spotTimingGapsInSections(chart.content.sections, chart.source, {
          bpm: effectiveBpm,
          meter: chart.content.meter,
          duration: options.duration,
          dismissedSpots: chart.content.dismissedSpots,
          pinnedLines: chart.content.pinnedLines,
        })
      : { trimmedEndTimes: new Map(), spottedSpans: new Map(), spotsAdded: [] };

  const barSuggestions = computeSectionBarSuggestions(chart.content.sections, chart.source, {
    bpm: effectiveBpm,
    meter: chart.content.meter,
    duration: options.duration,
    trimmedEndTimes: spotting.trimmedEndTimes,
    spottedSpans: spotting.spottedSpans,
  });

  const byId = new Map(barSuggestions.map((item) => [item.sectionId, item]));
  let applied = spotting.spotsAdded.length > 0 || effectiveBpm !== baseBpm;

  for (const section of chart.content.sections) {
    if (!canAutoUpdateBars(section)) continue;
    const suggestion = byId.get(section.id);
    if (!suggestion) continue;
    if (
      section.bars !== suggestion.snap.bars ||
      section.barsAuto !== true ||
      section.barsConfident !== suggestion.snap.confident
    ) {
      section.bars = suggestion.snap.bars;
      section.barsAuto = true;
      section.barsConfident = suggestion.snap.confident;
      applied = true;
    }
  }

  return {
    applied,
    bpm: effectiveBpm,
    tempoSuggestion,
    spotsAdded: spotting.spotsAdded,
    barSuggestions,
  };
}
