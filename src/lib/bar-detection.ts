import { timingOptions } from './song-tempo';
import { tempoBeats, tempoWords, writtenBeatSeconds, type TempoUnit } from './tempo-unit';
import {
  barLength,
  barsInSeconds,
  buildSectionRuns,
  isGradualChange,
  secondsInBars,
  sectionTimings,
  type Run,
  type SectionTiming,
  type Tempo,
} from './section-tempo';
import { sectionBars } from './bar-count';
import { followCount } from './score-moves';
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
  /** `third`: a compound metre's tempo that counted quavers rather than dotted crotchets. */
  adjustment: 'none' | 'half' | 'double' | 'third';
  baseScore: number;
  suggestedScore: number;
};

export type SectionBarSuggestion = {
  sectionId: string;
  startSeconds: number;
  endSeconds: number;
  /** Unaligned span boundaries (before bar-grid DP shifts), for honest confidence checks. */
  rawStartSeconds: number;
  rawEndSeconds: number;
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
  unit?: TempoUnit;
  duration?: number | null;
  allowTempoAdjustment?: boolean;
};

/** A song's tempo and length, as `timingOptions` reads them from a chart. */
export type SongTiming = {
  bpm: number | null;
  meter?: string;
  unit?: TempoUnit;
  duration?: number | null;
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
/** The same range felt in dotted crotchets. */
const MIN_DOTTED_BPM = 33;
const MAX_DOTTED_BPM = 150;
const MIN_INTRO_RAW_BARS = 0.85;
const MIN_OUTRO_RAW_BARS = 2.4;
const MIN_OUTRO_SECONDS = 4.5;
const MIN_INSTRUMENTAL_RAW_BARS = 3.5;
const MIN_INSTRUMENTAL_SECONDS = 7.5;
const MIN_SPLIT_INSTRUMENTAL_RAW_BARS = 5.5;
const MIN_SPLIT_INSTRUMENTAL_SECONDS = 12;
const INSTRUMENTAL_GAP_FACTOR = 2.5;
const SPLIT_INSTRUMENTAL_GAP_FACTOR = 3.5;
const INT_CONFIDENT_ERROR = 0.25;
const TEMPO_SWITCH_MARGIN = 0.28;

function resolveBeatsPerBar(meterOrBeats?: string | number): number {
  if (typeof meterOrBeats === 'number') {
    return Number.isFinite(meterOrBeats) && meterOrBeats > 0 ? meterOrBeats : 4;
  }
  return tempoBeats(meterOrBeats);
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

/** Prefer a four-bar phrase only near a tie. A close odd count wins outright. */
export function snapBarCount(rawBars: number): BarSnapResult | null {
  if (!Number.isFinite(rawBars) || rawBars < 0.5) return null;
  const phrase = Math.round(rawBars / 4) * 4;
  const bars =
    phrase > 0 && Math.abs(phrase - rawBars) <= 0.6 + 1e-9 ? phrase : Math.round(rawBars);
  if (bars > 9999) return null;
  const errorBars = Math.abs(bars - rawBars);
  return {
    bars,
    rawBars,
    confident: errorBars <= INT_CONFIDENT_ERROR,
    snappedToMultipleOf4: bars % 4 === 0,
    errorBars,
  };
}

export function sectionStartBpm(
  sections: readonly Section[],
  sectionId: string,
  songBpm: number | null,
): number | null {
  return sectionTimings(sections, songBpm).get(sectionId)?.runs[0].bpm || null;
}

function vocalStarts(
  sections: readonly Section[],
  source: LyricSource,
  timings: ReadonlyMap<string, SectionTiming>,
) {
  const starts = new Map<number, number>();
  for (const section of visibleStructuralSections(sections)) {
    const range = resolveRange(section, source);
    if (!range || range.start === range.end) continue;
    const tempo = timings.get(section.id)!.runs[0];
    // Late singing puts the downbeat before the timestamp. Both neighbours use this boundary.
    const beats = section.vocalDelayBeats ? -section.vocalDelayBeats : (section.pickupBeats ?? 0);
    const offset = tempo.bpm ? beats * writtenBeatSeconds(tempo) : 0;
    starts.set(range.start, Math.max(0, source.lines[range.start].time! + offset));
  }
  return (line: number) => starts.get(line) ?? source.lines[line].time!;
}

function constantRuns(tempo: Tempo) {
  return [{ ...tempo, offset: 0 }];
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
  unit?: TempoUnit,
): TempoSuggestion {
  const bpb = resolveBeatsPerBar(meterOrBeats);
  const dotted = unit === 'dotted-quarter';
  const slowest = dotted ? MIN_DOTTED_BPM : MIN_BPM;
  const fastest = dotted ? MAX_DOTTED_BPM : MAX_BPM;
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
    adjustment: 'half' | 'double' | 'third';
    bpm: number;
    score: { meanPenalty: number; confidentRatio: number; validCount: number };
  }[] = [];

  const doubled = cleanTempo(bpm * 2);
  if (doubled <= fastest) {
    const score = scoreTempoCandidate(sectionDurations, doubled, bpb);
    if (score) candidates.push({ adjustment: 'double', bpm: doubled, score });
  }

  const halved = cleanTempo(bpm / 2);
  if (halved >= slowest) {
    const score = scoreTempoCandidate(sectionDurations, halved, bpb);
    if (score) candidates.push({ adjustment: 'half', bpm: halved, score });
  }

  const third = cleanTempo(bpm / 3);
  if (dotted && third >= slowest) {
    const score = scoreTempoCandidate(sectionDurations, third, bpb);
    if (score) candidates.push({ adjustment: 'third', bpm: third, score });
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

/** The source lines a section sings, with their timestamps; its own lines when it is a copy. */
export function sectionLyricLines(section: Section, source: LyricSource): LyricLine[] {
  const range = resolveRange(section, source);
  return range ? source.lines.slice(range.start, range.end) : section.lines;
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

export function canAutoUpdateBars(section: Section): boolean {
  if (section.cue || section.candidate || section.fermata) return false;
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
 * Choose a clean bar count for a spotted instrumental or outro gap that stays close to
 * `estimatedStart` while preferring boundaries where both the preceding vocal section
 * and the spotted gap land on regular 4-bar phrases.
 */
function refineGapBoundary(
  ownerStart: number,
  lastLineTime: number,
  estimatedStart: number,
  gapEnd: number,
  ownerRuns: SectionTiming['runs'],
  gapRuns: SectionTiming['runs'],
  baseSnap: BarSnapResult,
  minBars: number,
): { start: number; snap: BarSnapResult } {
  const baseStart = Math.max(lastLineTime, gapEnd - secondsInBars(gapRuns, baseSnap.bars));
  if (ownerStart >= lastLineTime || !ownerRuns[0].bpm || !gapRuns[0].bpm) {
    return { start: baseStart, snap: baseSnap };
  }
  const ownerBarSec = barLength(ownerRuns.at(-1)!);
  const gapBarSec = barLength(gapRuns[0]);
  const baseOwnerRaw = barsInSeconds(ownerRuns, baseStart - ownerStart);
  const baseOwnerSnap = snapBarCount(baseOwnerRaw);
  // If both sides are already confident multiples of 4, keep the base placement.
  if (
    baseSnap.snappedToMultipleOf4 &&
    baseSnap.confident &&
    baseOwnerSnap?.snappedToMultipleOf4 &&
    baseOwnerSnap.confident
  ) {
    return { start: baseStart, snap: baseSnap };
  }
  let bestStart = baseStart;
  let bestSnap = baseSnap;
  let bestCost = Infinity;
  const lo = Math.max(minBars, baseSnap.bars - 2);
  const hi = baseSnap.bars + 2;
  for (let candBars = lo; candBars <= hi; candBars++) {
    // Only adjust away from baseSnap when the candidate lands BOTH sides on multiples of 4.
    if (candBars % 4 !== 0) continue;
    const candStart = gapEnd - secondsInBars(gapRuns, candBars);
    if (candStart < lastLineTime + 0.15 * ownerBarSec) continue;
    if (candStart > estimatedStart + 1.5 * gapBarSec) continue;
    if (candStart <= ownerStart + ownerBarSec) continue;
    const ownerRaw = barsInSeconds(ownerRuns, candStart - ownerStart);
    const ownerSnap = snapBarCount(ownerRaw);
    if (!ownerSnap || ownerSnap.bars % 4 !== 0 || ownerSnap.errorBars > 0.35) continue;
    const estDrift = Math.abs(candStart - estimatedStart) / gapBarSec;
    if (estDrift > 1.25) continue;
    const cost = estDrift * 0.75 + ownerSnap.errorBars * 1.4;
    if (cost < bestCost) {
      bestCost = cost;
      bestStart = candStart;
      bestSnap = {
        bars: candBars,
        rawBars: baseSnap.rawBars,
        confident: ownerSnap.confident && estDrift <= 0.85,
        snappedToMultipleOf4: true,
        errorBars: Math.abs(candBars - baseSnap.rawBars),
      };
    }
  }
  return { start: bestStart, snap: bestSnap };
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
    unit?: TempoUnit;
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

  const timings = sectionTimings(sections, options.bpm, options.meter, options.unit);
  const vocalStart = vocalStarts(sections, source, timings);
  const opening = { bpm: options.bpm, meter: options.meter || '4/4', unit: options.unit };
  const dismissed = new Set(options.dismissedSpots ?? []);
  const duration = resolveDuration(source, options.duration);
  const { lines } = source;
  const { positive, median: songMedian } = computeSongMedianGap(lines);

  // 1. Intro: 0:00 to first timestamped line, skipped if under ~1 bar.
  const firstTime = vocalStart(0);
  const introRaw = firstTime / barLength(opening);
  const visibleStart = visibleStructuralSections(sections);
  const existingIntro = visibleStart[0];
  const startsWithIntro =
    existingIntro &&
    (existingIntro.role === 'intro' || existingIntro.spotKey === 'intro') &&
    existingIntro.lines.length === 0;

  const hasAuthoritativeIntro =
    existingIntro?.role === 'intro' &&
    (existingIntro.lines.length === 0 ||
      existingIntro.provenance === 'source-heading' ||
      existingIntro.locked);

  if (startsWithIntro) {
    ctx.spottedSpans.set(existingIntro.id, { start: 0, end: firstTime });
  } else if (
    introRaw >= MIN_INTRO_RAW_BARS &&
    !dismissed.has('intro') &&
    !hasAuthoritativeIntro &&
    sections.length < 300
  ) {
    const snap = snapBarCount(introRaw);
    if (snap) {
      const introSection = makeSpottedSection(
        'intro',
        'intro',
        0,
        snap,
        `0.0–${firstTime.toFixed(1)}s before the first vocal line (~${snap.bars} bars at ${tempoWords(opening)}).`,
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
      if (gap < songMedian * 2.1) continue;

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
      // Check if an existing lyric-free section (previously spotted or manual) already occupies this gap.
      const nextVisible = visible[ownerIdx + 1];
      const atBoundary = at === ownerRange.end;
      const alreadyOccupied =
        atBoundary &&
        nextVisible &&
        nextVisible.lines.length === 0 &&
        (nextVisible.spotKey === spotKey ||
          ['instrumental', 'solo', 'breakdown'].includes(nextVisible.role));

      // Splitting would reassign authored timing to just the first half.
      if (
        !atBoundary &&
        (!canAutoUpdateBars(owner) || owner.changes.length || owner.bpmScope === 'section')
      )
        continue;
      const timing = timings.get(owner.id)!;
      const runs = alreadyOccupied
        ? timings.get(nextVisible.id)!.runs
        : constantRuns(timing.following);
      const lineAllowance = typicalLineLength(
        lines,
        ownerRange.start,
        ownerRange.end,
        songMedian,
        barLength(timing.runs.at(-1)!),
      );
      const estimatedInstStart = lines[i].time! + lineAllowance;
      const instEnd = vocalStart(at);
      const instSeconds = instEnd - estimatedInstStart;
      const instRaw = barsInSeconds(runs, instSeconds);
      if (!alreadyOccupied) {
        if (atBoundary) {
          const standardGap =
            gap >= songMedian * INSTRUMENTAL_GAP_FACTOR &&
            instRaw >= MIN_INSTRUMENTAL_RAW_BARS &&
            instSeconds >= MIN_INSTRUMENTAL_SECONDS;
          // Slow ballads can have long line spacing (e.g. 5-6s) where a true 4-bar solo
          // is 12+ seconds long even if slightly below 2.5x the line cadence.
          const slowSongSolo =
            gap >= songMedian * 2.1 && instRaw >= MIN_INSTRUMENTAL_RAW_BARS && instSeconds >= 12;
          if (!standardGap && !slowSongSolo) continue;
        } else {
          if (
            gap < songMedian * SPLIT_INSTRUMENTAL_GAP_FACTOR ||
            instRaw < MIN_SPLIT_INSTRUMENTAL_RAW_BARS ||
            instSeconds < MIN_SPLIT_INSTRUMENTAL_SECONDS
          )
            continue;
        }
      }
      const baseSnap = snapBarCount(instRaw);
      if (!baseSnap) continue;
      const ownerStart = lines[ownerRange.start].time!;
      const refined = refineGapBoundary(
        ownerStart,
        lines[i].time!,
        estimatedInstStart,
        instEnd,
        timing.runs,
        runs,
        baseSnap,
        4,
      );
      const instStart = refined.start;
      const snap = refined.snap;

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
        `${instStart.toFixed(1)}–${instEnd.toFixed(1)}s instrumental gap (~${snap.bars} bars at ${tempoWords(runs[0])}).`,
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
        timings.set(afterSection.id, {
          runs: constantRuns(timing.following),
          start: timing.following,
          following: timing.following,
        });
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
      const lastSection = visibleEnd.at(-1);
      const endsWithEmptyOutro =
        lastSection &&
        lastSection !== lastVocal &&
        (lastSection.role === 'outro' || lastSection.spotKey === 'outro') &&
        lastSection.lines.length === 0;

      const timing = timings.get(lastVocal.id)!;
      const runs = endsWithEmptyOutro
        ? timings.get(lastSection.id)!.runs
        : constantRuns(timing.following);
      const lineAllowance = typicalLineLength(
        lines,
        lastVocalRange.start,
        lastVocalRange.end,
        songMedian,
        barLength(timing.runs.at(-1)!),
      );
      const estimatedOutroStart = lastLineTime + lineAllowance;
      const outroSeconds = duration - estimatedOutroStart;
      const outroRaw = barsInSeconds(runs, outroSeconds);
      const baseOutroSnap =
        outroRaw >= MIN_OUTRO_RAW_BARS && outroSeconds >= MIN_OUTRO_SECONDS
          ? snapBarCount(outroRaw)
          : endsWithEmptyOutro && outroSeconds > 0
            ? snapBarCount(outroRaw)
            : null;
      const refinedOutro = baseOutroSnap
        ? refineGapBoundary(
            lines[lastVocalRange.start].time!,
            lastLineTime,
            estimatedOutroStart,
            duration,
            timing.runs,
            runs,
            baseOutroSnap,
            3,
          )
        : null;
      const outroSnap = refinedOutro?.snap ?? baseOutroSnap;
      const outroStart = refinedOutro ? refinedOutro.start : estimatedOutroStart;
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
          `${outroStart.toFixed(1)}–${duration.toFixed(1)}s after the final vocal line (~${outroSnap.bars} bars at ${tempoWords(runs[0])}).`,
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

type SectionSpan = { start: number; end: number };

type SectionSpanDetail = SectionSpan & {
  rawStart: number;
  rawEnd: number;
};

function hasExplicitVocalEntry(section: Section): boolean {
  return section.pickupBeats !== undefined || section.vocalDelayBeats !== undefined;
}

/** Resolve `[startSeconds, endSeconds]` for every timed section in order. */
export function computeSectionSpans(
  sections: readonly Section[],
  source: LyricSource,
  options: {
    bpm?: number | null;
    meter?: string;
    unit?: TempoUnit;
    duration?: number | null;
    trimmedEndTimes?: ReadonlyMap<string, number>;
    spottedSpans?: ReadonlyMap<string, { start: number; end: number }>;
    alignGrid?: boolean;
  } = {},
): Map<string, SectionSpan> {
  const details = computeSectionSpanDetails(sections, source, options);
  const spans = new Map<string, SectionSpan>();
  for (const [id, detail] of details) spans.set(id, { start: detail.start, end: detail.end });
  return spans;
}

function buildUnalignedSpans(
  visible: readonly Section[],
  sections: readonly Section[],
  source: LyricSource,
  timings: ReadonlyMap<string, SectionTiming>,
  duration: number | null,
  positiveGapCount: number,
  songMedian: number,
  options: {
    trimmedEndTimes?: ReadonlyMap<string, number>;
    spottedSpans?: ReadonlyMap<string, { start: number; end: number }>;
    ignoreVocalEntries?: boolean;
  },
): Map<string, SectionSpan> {
  const spans = new Map<string, SectionSpan>();
  const vocalStart = options.ignoreVocalEntries
    ? (line: number) => source.lines[line].time!
    : vocalStarts(sections, source, timings);

  const trimmedEndTimes = new Map<string, number>(
    options.ignoreVocalEntries ? [] : (options.trimmedEndTimes ?? []),
  );
  const spottedSpans = new Map<string, { start: number; end: number }>(
    options.ignoreVocalEntries ? [] : (options.spottedSpans ?? []),
  );

  // Reconstruct spans for lyric-free gap sections (both auto-spotted and explicit headings)
  // using the same rules as spotTimingGapsInSections so initial, spotGaps:false, and
  // vocal-independent base passes stay identical.
  let lastVocalIdx = -1;
  let lastVocalRange: LyricRange | null = null;
  for (let v = visible.length - 1; v >= 0; v--) {
    const range = resolveRange(visible[v], source);
    if (range && range.end > range.start) {
      lastVocalIdx = v;
      lastVocalRange = range;
      break;
    }
  }

  for (let i = 0; i < visible.length; i++) {
    const section = visible[i];
    if (spottedSpans.has(section.id) || section.lines.length > 0) continue;

    // 1. Opening lyric-free Intro (auto-spotted or explicit heading).
    if (i === 0 && (section.role === 'intro' || section.spotKey === 'intro')) {
      const firstEnd = vocalStart(0);
      if (firstEnd > 0) spottedSpans.set(section.id, { start: 0, end: firstEnd });
      continue;
    }

    // 2. Trailing lyric-free Outro (auto-spotted or explicit heading), anchored to the
    // last sung section just like spotTimingGapsInSections's endsWithEmptyOutro path.
    if (
      i === visible.length - 1 &&
      lastVocalIdx >= 0 &&
      lastVocalIdx < i &&
      lastVocalRange &&
      duration !== null &&
      (section.role === 'outro' || section.spotKey === 'outro')
    ) {
      const lastVocal = visible[lastVocalIdx];
      const runs = timings.get(section.id)!.runs;
      const prevTiming = timings.get(lastVocal.id)!;
      const lastTime = source.lines[source.lines.length - 1].time!;
      const prevTempo = prevTiming.runs.at(-1)!;
      const estimate =
        lastTime +
        typicalLineLength(
          source.lines,
          lastVocalRange.start,
          lastVocalRange.end,
          songMedian,
          prevTempo.bpm ? barLength(prevTempo) : songMedian || 2,
        );
      if (duration <= estimate) continue;
      const snap = runs[0].bpm ? snapBarCount(barsInSeconds(runs, duration - estimate)) : null;
      const start = snap
        ? refineGapBoundary(
            source.lines[lastVocalRange.start].time!,
            lastTime,
            estimate,
            duration,
            prevTiming.runs,
            runs,
            snap,
            3,
          ).start
        : estimate;
      if (duration > start) {
        trimmedEndTimes.set(lastVocal.id, start);
        spottedSpans.set(section.id, { start, end: duration });
      }
      continue;
    }

    // 3. Lyric-free Instrumental / Solo / Breakdown gap (auto-spotted or explicit heading).
    const prev = visible[i - 1];
    const range = prev && resolveRange(prev, source);
    if (!range || range.end <= range.start || range.end >= source.lines.length) continue;
    const expectedSpotKey = `instrumental:${range.end}`;
    const isSpottedInst = section.spotKey === expectedSpotKey;
    const isHeadingInst =
      !section.spotKey && ['instrumental', 'solo', 'breakdown'].includes(section.role);
    if (!isSpottedInst && !isHeadingInst) continue;
    if (isHeadingInst) {
      const gap = source.lines[range.end].time! - source.lines[range.end - 1].time!;
      if (positiveGapCount < 2 || songMedian <= 0 || gap < songMedian * 2.1) continue;
    }
    const end = vocalStart(range.end);
    const runs = timings.get(section.id)!.runs;
    const prevTiming = timings.get(prev.id)!;
    const lastTime = source.lines[range.end - 1].time!;
    const prevTempo = prevTiming.runs.at(-1)!;
    const estimate =
      lastTime +
      typicalLineLength(
        source.lines,
        range.start,
        range.end,
        songMedian,
        prevTempo.bpm ? barLength(prevTempo) : songMedian || 2,
      );
    const snap = runs[0].bpm ? snapBarCount(barsInSeconds(runs, end - estimate)) : null;
    if (isHeadingInst && runs[0].bpm && !snap) continue;
    const start = snap
      ? refineGapBoundary(
          source.lines[range.start].time!,
          lastTime,
          estimate,
          end,
          prevTiming.runs,
          runs,
          snap,
          4,
        ).start
      : estimate;
    if (end > start) {
      trimmedEndTimes.set(prev.id, start);
      spottedSpans.set(section.id, { start, end });
    }
  }

  const starts: (number | null)[] = visible.map((section, index) => {
    const spotted = spottedSpans.get(section.id);
    if (spotted) return spotted.start;
    const range = resolveRange(section, source);
    if (range && range.end > range.start) return vocalStart(range.start);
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

function computeSectionSpanDetails(
  sections: readonly Section[],
  source: LyricSource,
  options: {
    bpm?: number | null;
    meter?: string;
    unit?: TempoUnit;
    duration?: number | null;
    trimmedEndTimes?: ReadonlyMap<string, number>;
    spottedSpans?: ReadonlyMap<string, { start: number; end: number }>;
    alignGrid?: boolean;
  } = {},
): Map<string, SectionSpanDetail> {
  const details = new Map<string, SectionSpanDetail>();
  if (!hasValidLyricTiming(source)) return details;

  const visible = visibleStructuralSections(sections);
  const duration = resolveDuration(source, options.duration);
  const { positive, median: songMedian } = computeSongMedianGap(source.lines);
  const timings = sectionTimings(sections, options.bpm ?? null, options.meter, options.unit);
  const spans = buildUnalignedSpans(
    visible,
    sections,
    source,
    timings,
    duration,
    positive.length,
    songMedian,
    {
      trimmedEndTimes: options.trimmedEndTimes,
      spottedSpans: options.spottedSpans,
    },
  );

  const preAlign = new Map<string, SectionSpan>();
  for (const [id, span] of spans) preAlign.set(id, { ...span });

  if (options.alignGrid !== false) {
    const baseSpans = visible.some(hasExplicitVocalEntry)
      ? buildUnalignedSpans(
          visible,
          sections,
          source,
          timings,
          duration,
          positive.length,
          songMedian,
          { ignoreVocalEntries: true },
        )
      : null;
    alignBoundariesToBarGrid(visible, source, timings, spans, baseSpans);
  }

  const postAlign = new Map<string, SectionSpan>();
  for (const [id, span] of spans) postAlign.set(id, { ...span });

  followCountedBars(
    visible,
    timings,
    spans,
    (section) =>
      sectionLyricLines(section, source).find((line) => line.time !== null)?.time ?? undefined,
  );

  for (const [id, span] of spans) {
    const pre = preAlign.get(id) ?? span;
    const post = postAlign.get(id) ?? span;
    // Measure alignment displacement before followCountedBars so confirming a displayed
    // count never perturbs a neighbour's confidence.
    const rawStart = span.start === post.start ? pre.start : span.start;
    const rawEnd = span.end === post.end ? pre.end : span.end;
    details.set(id, {
      start: span.start,
      end: span.end,
      rawStart: rawEnd > rawStart ? rawStart : span.start,
      rawEnd: rawEnd > rawStart ? rawEnd : span.end,
    });
  }
  return details;
}

/**
 * Globally align vocal section boundaries to the song's inferred bar-grid phase so
 * early vocal pickups and late vocal delays across multi-section chains land cleanly
 * on regular 4-bar downbeats without altering drummer-entered vocal offsets or counts.
 */
function alignBoundariesToBarGrid(
  visible: readonly Section[],
  source: LyricSource,
  timings: ReadonlyMap<string, SectionTiming>,
  spans: Map<string, SectionSpan>,
  baseSpans: ReadonlyMap<string, SectionSpan> | null,
): void {
  // Split into contiguous constant-tempo runs with known spans.
  let runStart = 0;
  while (runStart < visible.length) {
    const first = visible[runStart];
    const firstSpan = spans.get(first.id);
    const firstTiming = timings.get(first.id);
    if (
      !firstSpan ||
      !firstTiming?.runs[0].bpm ||
      firstTiming.runs.length > 1 ||
      firstTiming.runs[0].endBpm !== undefined
    ) {
      runStart++;
      continue;
    }
    const baseTempo = firstTiming.runs[0];
    const barSec = barLength(baseTempo);
    let runEnd = runStart + 1;
    while (runEnd < visible.length) {
      const prev = visible[runEnd - 1];
      const curr = visible[runEnd];
      const prevSpan = spans.get(prev.id);
      const currSpan = spans.get(curr.id);
      const currTiming = timings.get(curr.id);
      if (
        !prevSpan ||
        !currSpan ||
        prevSpan.end !== currSpan.start ||
        !currTiming?.runs[0].bpm ||
        currTiming.runs.length > 1 ||
        currTiming.runs[0].endBpm !== undefined ||
        Math.abs(barLength(currTiming.runs[0]) - barSec) > 1e-4
      ) {
        break;
      }
      runEnd++;
    }

    const M = runEnd - runStart;
    if (M >= 2) {
      const runSecs = visible.slice(runStart, runEnd);
      const actualT = [
        spans.get(runSecs[0].id)!.start,
        ...runSecs.map((s) => spans.get(s.id)!.end),
      ];
      // Run grid alignment on un-offset spans (including spotted gaps rebuilt without
      // vocal entries) so setting an explicit pickup or vocal delay on section k never
      // shifts later boundaries; overlay explicit entries and lyric-free boundaries after.
      let T = [...actualT];
      if (baseSpans) {
        const candT = [...actualT];
        for (let i = 0; i < M; i++) {
          const b = baseSpans.get(runSecs[i].id);
          if (b) candT[i] = b.start;
        }
        const lastBase = baseSpans.get(runSecs[M - 1].id);
        if (lastBase) candT[M] = lastBase.end;
        if (candT.every((t, k) => k === 0 || t > candT[k - 1])) T = candT;
      }
      const rawBars = runSecs.map((_, k) => (T[k + 1] - T[k]) / barSec);

      // Preserve genuinely odd-phrased songs where almost every section already lands
      // right on an exact integer bar count (e.g. 5, 10, 5, 7 bars).
      const exactIntCount = rawBars.filter((r) => Math.abs(r - Math.round(r)) < 0.08).length;
      const mult4Count = rawBars.filter((r) => {
        const snap = snapBarCount(r);
        return snap?.snappedToMultipleOf4 && snap.confident;
      }).length;
      const genuinelyOddPhrased = exactIntCount === M && mult4Count * 2 < M;

      if (!genuinelyOddPhrased) {
        // Estimate the song's consensus bar-grid phase phi in [0, barSec) via circular mean
        // of internal boundary timestamps modulo one bar.
        let sinSum = 0;
        let cosSum = 0;
        for (let i = 1; i < M; i++) {
          const angle = (2 * Math.PI * (T[i] % barSec)) / barSec;
          cosSum += Math.cos(angle);
          sinSum += Math.sin(angle);
        }
        const phi =
          ((((Math.atan2(sinSum, cosSum) / (2 * Math.PI)) * barSec) % barSec) + barSec) % barSec;

        const lastLines = runSecs.map((s) =>
          s.lines.length ? (sectionLyricLines(s, source).at(-1)?.time ?? null) : null,
        );

        const cands: number[][] = [[T[0]]];
        for (let i = 1; i < M; i++) {
          const prev = runSecs[i - 1];
          const curr = runSecs[i];
          const opts = [T[i]];
          // Keep manual bar counts participating in the same grid alignment so confirming
          // an already-displayed count never shifts neighbouring sections; followCountedBars
          // applies any explicit drummer count change right after. Only lyric-free boundaries
          // stay locked during the DP; explicit vocal entries are overlaid after the solve.
          const lockedBoundary = !curr.lines.length;

          if (!lockedBoundary) {
            const leftSnap = snapBarCount(rawBars[i - 1]);
            const rightSnap = snapBarCount(rawBars[i]);
            const bothCleanMult4 =
              leftSnap?.snappedToMultipleOf4 &&
              leftSnap.confident &&
              rightSnap?.snappedToMultipleOf4 &&
              rightSnap.confident;
            // Never shrink or warp an already-clean 4-bar spotted Intro.
            const cleanIntro =
              i === 1 &&
              prev.role === 'intro' &&
              prev.lines.length === 0 &&
              leftSnap?.snappedToMultipleOf4 &&
              leftSnap.confident;
            const bothShortExact =
              Math.abs(rawBars[i - 1] - Math.round(rawBars[i - 1])) < 0.08 &&
              Math.abs(rawBars[i] - Math.round(rawBars[i])) < 0.08 &&
              (rawBars[i - 1] < 7.5 || rawBars[i] < 6.5);

            if (!bothCleanMult4 && !cleanIntro && !bothShortExact) {
              // Add both consensus bar-grid phase points and direct 4-bar downbeat points
              // relative to T[i-1] (covers songs with only 2-3 sections where phase is noisy).
              const rawOpts: number[] = [];
              const kCenter = Math.round((T[i] - phi) / barSec);
              for (let dk = -2; dk <= 1; dk++) rawOpts.push(phi + (kCenter + dk) * barSec);
              const ceil4 = Math.ceil(rawBars[i - 1] / 4) * 4;
              const floor4 = Math.floor(rawBars[i - 1] / 4) * 4;
              if (ceil4 > 0) rawOpts.push(T[i - 1] + ceil4 * barSec);
              if (floor4 >= 4) rawOpts.push(T[i - 1] + floor4 * barSec);

              const minShift = prev.lines.length ? -1.85 : -0.85;
              for (const t of rawOpts) {
                const shiftBars = (t - T[i]) / barSec;
                if (shiftBars < minShift || shiftBars > 0.85) continue;
                if (lastLines[i - 1] !== null && t < lastLines[i - 1]!) continue;
                if (t <= T[i - 1] + 0.8 * barSec || t >= T[i + 1] - 0.8 * barSec) continue;
                if (!opts.some((o) => Math.abs(o - t) < 0.05 * barSec)) opts.push(t);
              }
            }
          }
          cands.push(opts);
        }
        cands.push([T[M]]);

        const dp: number[][] = cands.map((c) => new Array<number>(c.length).fill(Infinity));
        const back: number[][] = cands.map((c) => new Array<number>(c.length).fill(0));
        dp[0][0] = 0;

        const segCost = (t0: number, t1: number, bookend: boolean) => {
          const raw = (t1 - t0) / barSec;
          if (raw < 0.8) return 100;
          const snap = snapBarCount(raw);
          if (!snap) return 100;
          const intErr = Math.abs(raw - Math.round(raw));
          let pen = snap.errorBars * 2.2;
          if (snap.bars % 4 === 0) pen += 0;
          else if (snap.bars % 2 === 0) pen += bookend ? 0.35 : 0.75;
          else pen += bookend ? 0.7 : 1.45;
          if (intErr > 0.25) pen += 0.6;
          return pen;
        };

        for (let i = 1; i <= M; i++) {
          for (let c = 0; c < cands[i].length; c++) {
            const t1 = cands[i][c];
            const shiftBars = Math.abs(t1 - T[i]) / barSec;
            const shiftCost = c === 0 ? 0 : 0.22 + (t1 > T[i] ? 0.55 : 0.32) * shiftBars;
            for (let p = 0; p < cands[i - 1].length; p++) {
              const t0 = cands[i - 1][p];
              if (t1 <= t0 + 0.5 * barSec) continue;
              const cost = dp[i - 1][p] + segCost(t0, t1, i === 1 || i === M) + shiftCost;
              if (cost < dp[i][c]) {
                dp[i][c] = cost;
                back[i][c] = p;
              }
            }
          }
        }

        const solved = new Array<number>(M + 1);
        let cur = 0;
        for (let i = M; i >= 0; i--) {
          solved[i] = cands[i][cur];
          cur = back[i][cur];
        }
        // Overlay explicit drummer vocal entries and lyric-free gap boundaries onto their
        // own boundaries only.
        const fixed = new Array<boolean>(M + 1).fill(false);
        for (let i = 0; i < M; i++) {
          if (hasExplicitVocalEntry(runSecs[i]) || !runSecs[i].lines.length) {
            solved[i] = actualT[i];
            fixed[i] = true;
          }
        }
        solved[M] = actualT[M];
        fixed[M] = true;
        let validOverlay = true;
        for (let k = 0; k < M; k++) {
          if (solved[k + 1] <= solved[k]) {
            if (!fixed[k + 1]) solved[k + 1] = actualT[k + 1];
            if (solved[k + 1] <= solved[k] && !fixed[k]) solved[k] = actualT[k];
            if (solved[k + 1] <= solved[k]) {
              validOverlay = false;
              break;
            }
          }
        }
        if (validOverlay) {
          for (let k = 0; k < M; k++) {
            spans.set(runSecs[k].id, { start: solved[k], end: solved[k + 1] });
          }
        }
      }
    }
    runStart = runEnd;
  }
}

/** How far a counted section may move the boundary after it. A bigger gap
 * means the drummer counts differently from the recording, not a late downbeat. */
const MAX_COUNT_SHIFT_BARS = 4;
/** How far past the next section's first lyric its downbeat may move: a short pickup. */
const MAX_PICKUP_BEATS = 2;

/** A bar count the drummer gave fixes where the next section starts, so the
 * next one takes up the difference: a chorus counted at 10 rather than an
 * estimated 11 gives the instrumental after it the bar. The boundary moves by
 * the whole bars between the count and the estimate shown, so the bars add up
 * as the drummer reads them. It never moves past the next section's first
 * lyric by more than a pickup: that bar came from the start, not the end. A
 * section with no lyrics (a spotted instrumental) only needs a bar left over.
 * Runs in order, so one counted section after another carries the boundary on.
 * Only the bars move: the next section still ends where its own evidence says. */
function followCountedBars(
  visible: readonly Section[],
  timings: ReadonlyMap<string, SectionTiming>,
  spans: Map<string, SectionSpan>,
  firstLyric: (section: Section) => number | undefined,
) {
  for (let i = 0; i + 1 < visible.length; i++) {
    const section = visible[i],
      next = visible[i + 1];
    const count = sectionBars(section);
    if (!count || section.barsAuto) continue;
    // An early or late vocal entry the drummer gave already places that downbeat.
    if (next.pickupBeats !== undefined || next.vocalDelayBeats !== undefined) continue;
    const left = spans.get(section.id),
      right = spans.get(next.id);
    if (!left || !right || left.end !== right.start) continue;
    const runs = timings.get(section.id)!.runs,
      after = timings.get(next.id)!.runs;
    if (!runs[0].bpm || !after[0].bpm) continue;
    const counted = barsInSeconds(runs, left.end - left.start);
    const shown = snapBarCount(counted)?.bars ?? Math.round(counted);
    const shift = count - shown;
    if (!shift || Math.abs(shift) > MAX_COUNT_SHIFT_BARS) continue;
    const boundary = left.start + secondsInBars(runs, counted + shift);
    const lyric = firstLyric(next);
    if (
      boundary >= right.end ||
      (lyric !== undefined && boundary - lyric > MAX_PICKUP_BEATS * writtenBeatSeconds(after[0])) ||
      barsInSeconds(after, right.end - boundary) < 1
    )
      continue;
    spans.set(section.id, { ...left, end: boundary });
    spans.set(next.id, { start: boundary, end: right.end });
  }
}

export type TimingSpan = { id: string; start: number; end: number };
export type TimingWindow = {
  /** The section's first sung line. */
  lyric: { time: number; text: string };
  /** Seconds per written beat at the section's downbeat. */
  beat: number;
  current: TimingSpan;
  previous?: TimingSpan;
  next?: TimingSpan;
};

/** Where a section and its neighbours sit against its first lyric, for the
 * Timing page. Null without a tempo or a timed first line. */
export function timingWindow(
  sections: readonly Section[],
  source: LyricSource,
  options: SongTiming,
  sectionId: string,
): TimingWindow | null {
  if (!hasValidLyricTiming(source)) return null;
  const visible = visibleStructuralSections(sections);
  const index = visible.findIndex((section) => section.id === sectionId);
  const section = visible[index];
  const range = section && resolveRange(section, source);
  if (!range || range.end <= range.start) return null;
  const tempo = sectionTimings(sections, options.bpm, options.meter, options.unit).get(sectionId)
    ?.runs[0];
  const spans = computeSectionSpans(sections, source, options);
  const span = (other?: Section) => {
    const found = other && spans.get(other.id);
    return found && other ? { id: other.id, start: found.start, end: found.end } : undefined;
  };
  const current = span(section);
  if (!tempo?.bpm || !current) return null;
  const line = source.lines[range.start];
  return {
    lyric: { time: line.time!, text: line.text },
    beat: writtenBeatSeconds(tempo),
    current,
    previous: span(visible[index - 1]),
    next: span(visible[index + 1]),
  };
}

/**
 * Build estimation runs for a section's span without depending on its previously stored bar count.
 * When an `'end'` ramp is interrupted by a later tempo or metre change, its slope depends on the
 * section length `n`, so search for the whole bar count `n` whose exact duration matches `seconds`.
 */
function estimationRuns(start: Tempo, changes: Section['changes'], seconds: number): Run[] {
  const hasInterruptedEndRamp = changes.some(
    (c) =>
      isGradualChange(c) &&
      c.toBar === 'end' &&
      changes.some((other) => other.bar > c.bar && (other.bpm || other.meter || other.tempoUnit)),
  );
  if (!hasInterruptedEndRamp || seconds <= 0) {
    return buildSectionRuns(start, changes, null).runs;
  }
  const lastChangeBar = Math.max(...changes.map((c) => c.bar));
  const maxN = Math.min(256, Math.max(32, lastChangeBar + 16, Math.ceil(seconds / 0.25) + 4));
  let bestN = 1;
  let bestDiff = Infinity;
  let bestRuns = buildSectionRuns(start, changes, 1).runs;
  for (let n = 1; n <= maxN; n++) {
    const candidate = buildSectionRuns(start, changes, n).runs;
    const dur = secondsInBars(candidate, n);
    const diff = Math.abs(dur - seconds);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestN = n;
      bestRuns = candidate;
    }
    if (n > lastChangeBar && dur > seconds && diff > bestDiff) break;
  }
  void bestN;
  return bestRuns;
}

/**
 * Compute bar-count suggestions for every section with reliable timestamps and BPM.
 */
export function computeSectionBarSuggestions(
  sections: readonly Section[],
  source: LyricSource,
  options: {
    bpm: number | null;
    meter?: string;
    unit?: TempoUnit;
    duration?: number | null;
    trimmedEndTimes?: ReadonlyMap<string, number>;
    spottedSpans?: ReadonlyMap<string, { start: number; end: number }>;
  },
): SectionBarSuggestion[] {
  if (options.bpm !== null && (!Number.isFinite(options.bpm) || options.bpm <= 0)) return [];
  const spans = computeSectionSpanDetails(sections, source, options);
  const timings = sectionTimings(sections, options.bpm, options.meter, options.unit);
  const results: SectionBarSuggestion[] = [];
  for (const section of visibleStructuralSections(sections)) {
    const span = spans.get(section.id);
    const timing = timings.get(section.id);
    if (!span || !timing?.runs[0].bpm) continue;
    const spanSeconds = span.end - span.start;
    const runs = section.changes.length
      ? estimationRuns(timing.start, section.changes, spanSeconds)
      : timing.runs;
    const raw = barsInSeconds(runs, spanSeconds);
    const snap = snapBarCount(raw);
    if (!snap) continue;
    const rawSpanSeconds = span.rawEnd - span.rawStart;
    const unalignedRuns = section.changes.length
      ? estimationRuns(timing.start, section.changes, rawSpanSeconds)
      : timing.runs;
    const unalignedRaw = barsInSeconds(unalignedRuns, rawSpanSeconds);
    const confident = snap.confident && Math.abs(snap.bars - unalignedRaw) <= INT_CONFIDENT_ERROR;
    results.push({
      sectionId: section.id,
      startSeconds: span.start,
      endSeconds: span.end,
      rawStartSeconds: span.rawStart,
      rawEndSeconds: span.rawEnd,
      snap: confident === snap.confident ? snap : { ...snap, confident },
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
  return chartTempoFit(chart, duration)?.suggestion ?? null;
}

function chartTempoFit(chart: Chart, duration?: number | null) {
  const bpm = chart.content.bpm;
  if (!bpm || !hasValidLyricTiming(chart.source)) return null;
  if (
    chart.content.sections.some(
      (s) => !s.candidate && (s.bpm || s.meter || s.changes.some((c) => c.bpm || c.meter)),
    )
  )
    return null;
  const spans = computeSectionSpans(chart.content.sections, chart.source, {
    ...timingOptions(chart.content, duration),
    alignGrid: false,
  });
  const durations = [...spans.values()].map((span) => span.end - span.start);
  if (durations.length < 2) return null;
  const { meter, tempoUnit } = chart.content;
  const beats = tempoBeats(meter, tempoUnit);
  const suggestion = suggestTempoAdjustment(durations, bpm, beats, tempoUnit);
  // A preference for regular phrases alone is too weak to change the song.
  const confident = durations.filter((seconds) => {
    const raw = calculateRawBars(seconds, suggestion.suggestedBpm, beats);
    return raw && snapBarCount(raw)?.confident;
  }).length;
  return {
    suggestion,
    strong:
      confident >= 4 &&
      confident / durations.length >= 0.8 &&
      suggestion.baseScore - suggestion.suggestedScore >= 0.8,
  };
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
  if (!chart || !hasValidLyricTiming(source)) return null;
  const bpm = chart.content.bpm;
  const range = resolveRange(section, source);
  if (!range || range.end <= range.start) return null;

  const sections = [...chart.content.sections];
  const index = sections.findIndex((s) => s.id === section.id);
  if (index >= 0) sections[index] = section;
  else {
    const next = sections.findIndex((s) => (resolveRange(s, source)?.start ?? -1) >= range.start);
    sections.splice(next < 0 ? sections.length : next, 0, section);
  }
  const options = timingOptions(chart.content, fallbackDuration);
  const span = computeSectionSpanDetails(sections, source, options).get(section.id);
  const timings = sectionTimings(sections, bpm, options.meter, options.unit);
  const timing = timings.get(section.id);
  if (!timing?.runs[0].bpm) return null;
  const vocalStart = vocalStarts(sections, source, timings);
  const start = span?.start ?? vocalStart(range.start);
  // Cut asks before it has inserted both halves of an unassigned range.
  // The next existing heading can therefore be later than this draft's end.
  const next = sections.slice(sections.indexOf(section) + 1).find((s) => !s.candidate && !s.cue);
  const contiguous = next && resolveRange(next, source)?.start === range.end;
  const end =
    range.end < source.lines.length && !contiguous
      ? vocalStart(range.end)
      : (span?.end ??
        (range.end < source.lines.length
          ? vocalStart(range.end)
          : resolveDuration(source, fallbackDuration)));
  const snap = end === null ? null : snapBarCount(barsInSeconds(timing.runs, end - start));
  if (!snap || !span) return snap;
  const rawEnd =
    range.end < source.lines.length && !contiguous ? vocalStart(range.end) : span.rawEnd;
  const unalignedRaw = barsInSeconds(timing.runs, rawEnd - span.rawStart);
  const confident = snap.confident && Math.abs(snap.bars - unalignedRaw) <= INT_CONFIDENT_ERROR;
  return confident === snap.confident ? snap : { ...snap, confident };
}

/**
 * Apply automatic gap spotting (Intro/Instrumental/Outro) and bar-count determination to a chart.
 * - Never overwrites user-edited bars (`barsAuto === false`, manual bars, or expressions).
 * - Never re-inserts spotted sections recorded in `chart.content.dismissedSpots`.
 * - Skip untimed rows. A section can supply a tempo even when the song has none.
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
  if (!hasValidLyricTiming(chart.source)) {
    return {
      applied: false,
      bpm: baseBpm,
      tempoSuggestion: null,
      spotsAdded: [],
      barSuggestions: [],
    };
  }

  const fit = chartTempoFit(chart, options.duration);
  const tempoSuggestion = fit?.suggestion ?? null;
  let effectiveBpm = baseBpm;
  if (
    options.allowTempoAdjustment &&
    chart.content.bpmAuto === true &&
    tempoSuggestion &&
    tempoSuggestion.adjustment !== 'none' &&
    fit?.strong &&
    !chart.content.sections.some(
      (s) =>
        !s.candidate && !s.cue && (!canAutoUpdateBars(s) || s.pickupBeats || s.vocalDelayBeats),
    )
  ) {
    effectiveBpm = tempoSuggestion.suggestedBpm;
    chart.content.bpm = effectiveBpm;
  }

  // Gaps are spotted between sections; a lyrics-only song has none and gains no Intro or Outro.
  const sectioned = chart.content.sections.some((section) => !section.candidate && !section.cue);
  const spotting =
    effectiveBpm && options.spotGaps !== false && sectioned
      ? spotTimingGapsInSections(chart.content.sections, chart.source, {
          ...timingOptions(chart.content, options.duration),
          bpm: effectiveBpm,
          dismissedSpots: chart.content.dismissedSpots,
          pinnedLines: chart.content.pinnedLines,
        })
      : { trimmedEndTimes: new Map(), spottedSpans: new Map(), spotsAdded: [] };

  const barSuggestions = computeSectionBarSuggestions(chart.content.sections, chart.source, {
    ...timingOptions(chart.content, options.duration),
    bpm: effectiveBpm,
    trimmedEndTimes: spotting.trimmedEndTimes,
    spottedSpans: spotting.spottedSpans,
  });

  const byId = new Map(barSuggestions.map((item) => [item.sectionId, item]));
  const finalTimings = sectionTimings(
    chart.content.sections,
    effectiveBpm,
    chart.content.meter,
    chart.content.tempoUnit,
  );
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
      const was = sectionBars(section);
      section.bars = suggestion.snap.bars;
      section.barsAuto = true;
      section.barsConfident = suggestion.snap.confident;
      followCount(section, was);
      applied = true;
    }
    if (section.provenance === 'lyric-timing' && section.spotKey) {
      const tempo = finalTimings.get(section.id)?.runs[0];
      const tempoDesc = tempo?.bpm ? tempoWords(tempo) : '';
      const spanDesc = `${suggestion.startSeconds.toFixed(1)}–${suggestion.endSeconds.toFixed(1)}s`;
      if (section.spotKey === 'intro') {
        section.evidence = `${spanDesc} before the first vocal line (~${suggestion.snap.bars} bars${tempoDesc ? ` at ${tempoDesc}` : ''}).`;
      } else if (section.spotKey === 'outro') {
        section.evidence = `${spanDesc} after the final vocal line (~${suggestion.snap.bars} bars${tempoDesc ? ` at ${tempoDesc}` : ''}).`;
      } else if (section.spotKey.startsWith('instrumental:')) {
        section.evidence = `${spanDesc} instrumental gap (~${suggestion.snap.bars} bars${tempoDesc ? ` at ${tempoDesc}` : ''}).`;
      }
      const spot = spotting.spotsAdded.find((s) => s.spotKey === section.spotKey);
      if (spot) {
        spot.startSeconds = suggestion.startSeconds;
        spot.endSeconds = suggestion.endSeconds;
        spot.snap = suggestion.snap;
      }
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
