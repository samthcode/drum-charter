import {
  barLength,
  barsInSeconds,
  secondsInBars,
  sectionTimings,
  type SectionTiming,
  type Tempo,
} from './section-tempo';
import { beatsPerBar } from './count-in';
import { normalizeLine, passageSimilarity } from './sectioning';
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
    const bpm = timings.get(section.id)!.runs[0].bpm;
    // Late singing puts the downbeat before the timestamp. Both neighbours use this boundary.
    const beats = section.vocalDelayBeats ? -section.vocalDelayBeats : (section.pickupBeats ?? 0);
    const offset = bpm ? (beats * 60) / bpm : 0;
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

  const timings = sectionTimings(sections, options.bpm, options.meter);
  const vocalStart = vocalStarts(sections, source, timings);
  const songTempo = { bpm: options.bpm, meter: options.meter || '4/4' };
  const dismissed = new Set(options.dismissedSpots ?? []);
  const duration = resolveDuration(source, options.duration);
  const { lines } = source;
  const { positive, median: songMedian } = computeSongMedianGap(lines);

  // 1. Intro: 0:00 to first timestamped line, skipped if under ~1 bar.
  const firstTime = vocalStart(0);
  const introRaw = firstTime / barLength(songTempo);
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
      // Check if an existing lyric-free section (previously spotted or manual) already occupies this gap.
      const nextVisible = visible[ownerIdx + 1];
      const alreadyOccupied =
        at === ownerRange.end &&
        nextVisible &&
        nextVisible.lines.length === 0 &&
        (nextVisible.spotKey === spotKey ||
          ['instrumental', 'solo', 'breakdown'].includes(nextVisible.role));

      // Splitting would reassign authored timing to just the first half.
      if (
        at !== ownerRange.end &&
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
      const instRaw = barsInSeconds(runs, instEnd - estimatedInstStart);
      if (!alreadyOccupied && instRaw < MIN_INSTRUMENTAL_RAW_BARS) continue;
      const snap = snapBarCount(instRaw);
      if (!snap) continue;
      const instStart = Math.max(lines[i].time!, instEnd - secondsInBars(runs, snap.bars));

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
        `${instStart.toFixed(1)}–${instEnd.toFixed(1)}s instrumental gap (~${snap.bars} bars at ${runs[0].bpm} BPM).`,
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
      const outroSnap = outroRaw >= MIN_INTRO_OUTRO_RAW_BARS ? snapBarCount(outroRaw) : null;
      const outroStart = outroSnap
        ? Math.max(lastLineTime, duration - secondsInBars(runs, outroSnap.bars))
        : estimatedOutroStart;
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
          `${outroStart.toFixed(1)}–${duration.toFixed(1)}s after the final vocal line (~${outroSnap.bars} bars at ${runs[0].bpm} BPM).`,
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

type SectionSpan = { start: number; end: number; inferredVocalDelayBeats?: number };

/** Only compare unbroken, source-aligned passages. A local copy may still share
 * some IDs with the source even after its words or order have changed. */
function timedPassage(section: Section, source: LyricSource) {
  const range = resolveRange(section, source);
  if (
    !range ||
    range.end - range.start !== section.lines.length ||
    section.lines.length < 3 ||
    (section.provenance === 'lyric-repeat' && section.boundaryConfidence === 'low') ||
    section.lines.some((line, i) => {
      const original = source.lines[range.start + i];
      return line.id !== original.id || line.text !== original.text;
    })
  )
    return null;
  const times = source.lines.slice(range.start, range.end).map((line) => line.time!);
  const gaps = times.slice(1).map((time, i) => time - times[i]);
  return gaps.every((gap) => gap > 0) ? { range, times, gaps } : null;
}

/** The first line can arrive late on its own, or the whole vocal can move
 * together. A gradual speed-up or a missing beat in the middle is neither. */
function samePhrasing(gaps: number[], reference: number[]) {
  // Consistent compression across every line suggests a shorter arrangement.
  if (gaps.every((gap, i) => gap < reference[i] * 0.95)) return false;
  let drift = 0;
  return gaps.every((gap, i) => {
    let difference = reference[i] - gap;
    if (i === 0 && difference > 0.5) difference -= 1;
    drift += difference;
    return Math.abs(difference) <= 0.5 && Math.abs(drift) <= 0.75;
  });
}

/** Compare original onsets before moving any boundaries, so an inference
 * cannot become evidence for a second one. Odd counts alone are never enough. */
function inferLateChoruses(
  visible: Section[],
  source: LyricSource,
  timings: ReadonlyMap<string, SectionTiming>,
  spans: Map<string, SectionSpan>,
) {
  const choruses = visible.flatMap((section, index) => {
    if (
      section.role !== 'chorus' ||
      section.lines.length > 16 || // Bound the cost of pairwise passage alignment.
      section.pickup.trim() ||
      section.pickupBeats !== undefined ||
      section.vocalDelayBeats !== undefined ||
      section.changes.length
    )
      return [];
    const span = spans.get(section.id);
    const tempo = timings.get(section.id)!.runs[0];
    const passage = timedPassage(section, source);
    if (!span || !tempo.bpm || !passage) return [];
    const { range, times, gaps } = passage;
    if (
      span.start !== times[0] ||
      (range.end < source.lines.length && span.end !== source.lines[range.end].time) ||
      new Set(section.lines.map((line) => normalizeLine(line.text))).size < 2
    )
      return [];
    const bar = barLength(tempo);
    const raw = (span.end - span.start) / bar;
    const bars = Math.round(raw);
    const error = Math.abs(raw - bars);
    // Allow a little timestamp jitter only with corroboration from multiple repeats.
    if (bars < 3 || error > 0.375 || section.expression) return [];
    // Leave enough time to sing the final line, even in a shortened repeat.
    if ((span.end - times.at(-1)!) / bar < bars / section.lines.length / 2) return [];
    return [
      { section, index, span, tempo, bars, error, range, gaps: gaps.map((gap) => gap / bar) },
    ];
  });

  for (const { section, index, span, tempo, bars, error, range, gaps } of choruses) {
    if (bars % 2 === 0 || !index) continue;
    // A confirmed estimate still supports the same boundary. An incompatible
    // manual count or an explicit blank on either side rules it out.
    if (!canAutoUpdateBars(section) && section.bars !== bars + 1) continue;
    const prev = visible[index - 1];
    const left = spans.get(prev.id);
    const before = timings.get(prev.id)!.runs[0];
    if (
      !left ||
      left.end !== span.start ||
      prev.role === 'chorus' ||
      prev.expression ||
      prev.changes.length ||
      before.bpm !== tempo.bpm ||
      before.meter !== tempo.meter
    )
      continue;
    const prior = timedPassage(prev, source);
    if (!prior || prior.range.end !== range.start) continue;
    const bar = barLength(tempo);
    const boundary = span.start - bar;
    const corrected = (boundary - left.start) / bar;
    const phrase = Math.round(corrected / 2) * 2;
    if (phrase < 4 || Math.abs(corrected - phrase) > INT_CONFIDENT_ERROR) continue;
    if (!canAutoUpdateBars(prev) && prev.bars !== phrase) continue;
    const tail = boundary - prior.times.at(-1)!;
    const cadenceError = Math.abs(tail - lowerMedian(prior.gaps)) / bar;
    if (tail < bar / 2 || cadenceError > 0.5) continue;

    const repeats = choruses.filter(
      (other) =>
        other.section !== section &&
        other.tempo.meter === tempo.meter &&
        other.tempo.bpm === tempo.bpm &&
        other.gaps.length === gaps.length &&
        (canAutoUpdateBars(other.section) || other.section.bars === other.bars) &&
        (other.range.end <= range.start || other.range.start >= range.end) &&
        passageSimilarity(section.lines, other.section.lines) >= 0.85,
    );
    const matches = repeats.filter(
      (other) => other.bars === bars + 1 && samePhrasing(gaps, other.gaps),
    );
    // A lone reference needs a particularly clean fit to the preceding line.
    if (
      matches.length <= repeats.length / 2 ||
      (matches.length === 1 &&
        Math.max(cadenceError, error, matches[0].error) > INT_CONFIDENT_ERROR)
    )
      continue;
    spans.set(prev.id, { ...left, end: boundary });
    spans.set(section.id, {
      ...span,
      start: boundary,
      inferredVocalDelayBeats: beatsPerBar(tempo.meter),
    });
  }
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
): Map<string, SectionSpan> {
  const spans = new Map<string, SectionSpan>();
  if (!hasValidLyricTiming(source)) return spans;

  const visible = visibleStructuralSections(sections);
  const duration = resolveDuration(source, options.duration);
  const { median: songMedian } = computeSongMedianGap(source.lines);
  const timings = sectionTimings(sections, options.bpm ?? null, options.meter);
  const vocalStart = vocalStarts(sections, source, timings);

  const trimmedEndTimes = new Map<string, number>(options.trimmedEndTimes ?? []);
  const spottedSpans = new Map<string, { start: number; end: number }>(options.spottedSpans ?? []);

  // Reconstruct spans for existing timing-spotted lyric-free sections when not supplied directly.
  for (let i = 0; i < visible.length; i++) {
    const section = visible[i];
    if (spottedSpans.has(section.id) || section.lines.length > 0 || !section.spotKey) continue;
    if (section.spotKey === 'intro' && i === 0) {
      spottedSpans.set(section.id, { start: 0, end: vocalStart(0) });
      continue;
    }
    const prev = visible[i - 1];
    const range = prev && resolveRange(prev, source);
    if (!range || range.end <= range.start) continue;
    const end =
      section.spotKey === 'outro'
        ? duration
        : section.spotKey === `instrumental:${range.end}` && range.end < source.lines.length
          ? vocalStart(range.end)
          : null;
    if (end === null) continue;
    const runs = timings.get(section.id)!.runs;
    const lastTime = source.lines[range.end - 1].time!;
    const prevTempo = timings.get(prev.id)!.runs.at(-1)!;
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
    const start = snap ? Math.max(lastTime, end - secondsInBars(runs, snap.bars)) : estimate;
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

  // A short phrase followed by an equally long excess can indicate an early vocal.
  // Move their shared boundary only when both sides support the same downbeat.
  for (let i = 1; i < visible.length; i++) {
    const prev = visible[i - 1],
      current = visible[i];
    const left = spans.get(prev.id),
      right = spans.get(current.id);
    if (
      !left ||
      !right ||
      left.end !== right.start ||
      current.pickupBeats !== undefined ||
      current.vocalDelayBeats !== undefined ||
      !current.lines.length ||
      !prev.lines.length
    )
      continue;
    const before = timings.get(prev.id)!.runs,
      after = timings.get(current.id)!.runs;
    if (!before[0].bpm || !after[0].bpm) continue;
    const raw = barsInSeconds(before, left.end - left.start);
    const target = prev.bars && !prev.barsAuto ? prev.bars : Math.ceil(raw / 4) * 4;
    if (target - raw < 0.12 || target - raw > 0.75) continue;
    const boundary = left.start + secondsInBars(before, target);
    const remaining = barsInSeconds(after, right.end - boundary);
    const expected =
      current.bars && !current.barsAuto ? current.bars : Math.round(remaining / 4) * 4;
    if (expected > 0 && Math.abs(remaining - expected) < 0.09) {
      spans.set(prev.id, { start: left.start, end: boundary });
      spans.set(current.id, { start: boundary, end: right.end });
    }
  }
  inferLateChoruses(visible, source, timings, spans);
  followCountedBars(visible, timings, spans);
  return spans;
}

/** How far a counted section may move the boundary after it. A bigger gap
 * means the drummer counts differently from the recording, not a late downbeat. */
const MAX_COUNT_SHIFT_BARS = 4;

/** A bar count the drummer gave fixes where the next section starts, so the
 * next one takes up the difference: a chorus counted at 10 rather than an
 * estimated 11 gives the instrumental after it the bar. Runs in order, so one
 * counted section after another carries the boundary on. Only the bars move:
 * the next section still ends where its own evidence says. */
function followCountedBars(
  visible: readonly Section[],
  timings: ReadonlyMap<string, SectionTiming>,
  spans: Map<string, SectionSpan>,
) {
  for (let i = 0; i + 1 < visible.length; i++) {
    const section = visible[i],
      next = visible[i + 1];
    if (!section.bars || section.barsAuto || section.expression) continue;
    // An early or late vocal entry the drummer gave already places that downbeat.
    if (next.pickupBeats !== undefined || next.vocalDelayBeats !== undefined) continue;
    const left = spans.get(section.id),
      right = spans.get(next.id);
    if (!left || !right || left.end !== right.start) continue;
    const runs = timings.get(section.id)!.runs,
      after = timings.get(next.id)!.runs;
    if (!runs[0].bpm || !after[0].bpm) continue;
    const boundary = left.start + secondsInBars(runs, section.bars);
    if (Math.abs(boundary - left.end) < 1e-6) continue;
    const counted = barsInSeconds(runs, left.end - left.start);
    if (
      Math.abs(counted - section.bars) > MAX_COUNT_SHIFT_BARS ||
      boundary >= right.end ||
      barsInSeconds(after, right.end - boundary) < 1
    )
      continue;
    spans.set(section.id, { ...left, end: boundary });
    // An inferred late entry described the old boundary; the count replaces it.
    spans.set(next.id, { start: boundary, end: right.end });
  }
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
    duration?: number | null;
    trimmedEndTimes?: ReadonlyMap<string, number>;
    spottedSpans?: ReadonlyMap<string, { start: number; end: number }>;
  },
): SectionBarSuggestion[] {
  if (options.bpm !== null && (!Number.isFinite(options.bpm) || options.bpm <= 0)) return [];
  const spans = computeSectionSpans(sections, source, options);
  const timings = sectionTimings(sections, options.bpm, options.meter);
  const results: SectionBarSuggestion[] = [];
  for (const section of visibleStructuralSections(sections)) {
    const span = spans.get(section.id);
    if (!span || !timings.get(section.id)?.runs[0].bpm) continue;
    const raw = barsInSeconds(timings.get(section.id)!.runs, span.end - span.start);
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
    bpm,
    meter: chart.content.meter,
    duration,
  });
  const durations = [...spans.values()].map((span) => span.end - span.start);
  if (durations.length < 2) return null;
  const suggestion = suggestTempoAdjustment(durations, bpm, chart.content.meter);
  // A preference for regular phrases alone is too weak to change the song.
  const confident = durations.filter((seconds) => {
    const raw = calculateRawBars(seconds, suggestion.suggestedBpm, chart.content.meter);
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
  const options = { bpm, meter: chart.content.meter, duration: fallbackDuration };
  const span = computeSectionSpans(sections, source, options).get(section.id);
  const timings = sectionTimings(sections, bpm, options.meter);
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
  return end === null ? null : snapBarCount(barsInSeconds(timing.runs, end - start));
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
