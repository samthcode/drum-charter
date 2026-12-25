import { changedTempos, keepTempos, sectionRuns } from '../arrange';
import { sectionBars } from '../bar-count';
import { canAutoUpdateBars, hasValidLyricTiming } from '../bar-detection';
import {
  newSection,
  resolveSectionTitles,
  roleLabel,
  type Chart,
  type LyricSource,
  type Section,
} from '../model-core';
import { buildSectionTimeline, isFollowSection } from '../play-follow';
import { followCount, LAST_BAR } from '../score-moves';
import { barLength, barsInSeconds, sectionTimings, type Tempo } from '../section-tempo';
import { sheetLabel } from '../sheet';
import { lookedUpBpm, setSongBpm, setSongMeter, songTempo } from '../song-tempo';
import { defaultTempoUnit } from '../tempo-unit';
import type { Analysis, AudioSection, LyricHint } from './analysis';

/*
 * Non-destructive bridges between on-device audio analysis and a DrumCharter chart.
 * Nothing here runs automatically behind the drummer's back: every function is triggered by an
 * explicit button press and wrapped in the chart's single-step Undo history.
 */

/** Extract numeric-only lyric timestamps so no lyric text ever needs to enter the audio worker. */
export function extractLyricHints(source: LyricSource): LyricHint[] {
  if (!hasValidLyricTiming(source)) return [];
  return source.lines
    .filter(
      (line): line is typeof line & { time: number } =>
        line.time !== null && Number.isFinite(line.time),
    )
    .map((line) => ({ time: line.time, stanza: line.stanza }));
}

export type BuildFromAudioResult = {
  added: number;
  bpmApplied: number | null;
  meterApplied: string | null;
};

/** Derives a bar count from an audio section's duration using the chart's actual tempo & metre. */
function barsForTempo(
  seg: AudioSection,
  tempo: Tempo,
): { bars: number; confident: boolean } | null {
  if (!tempo.bpm || tempo.bpm <= 0) return null;
  const secPerBar = barLength(tempo);
  if (!Number.isFinite(secPerBar) || secPerBar <= 0) return null;
  const raw = (seg.end - seg.start) / secPerBar;
  const rounded = Math.round(raw);
  if (rounded < 1 || rounded > LAST_BAR) return null;
  const err = Math.abs(raw - rounded);
  return { bars: rounded, confident: err <= 0.2 };
}

/**
 * Populate an empty chart's sections from audio-detected structure. Refuses if the chart already
 * has any non-candidate sections so hand-built charts are never overwritten. Bar counts always
 * reflect the chart's resulting BPM and metre (e.g. half-time 60 BPM or 3/4).
 */
export function buildSectionsFromAudio(
  chart: Chart,
  analysis: Analysis,
  options: { applyTempo?: boolean; applyMeter?: boolean } = {},
): BuildFromAudioResult {
  const existing = chart.content.sections.filter(isFollowSection);
  const detected = analysis.sections ?? [];
  if (existing.length > 0 || detected.length === 0) {
    return { added: 0, bpmApplied: null, meterApplied: null };
  }

  let meterApplied: string | null = null;
  const detectedMeter = analysis.tempo?.meter;
  if (
    options.applyMeter !== false &&
    detectedMeter &&
    detectedMeter.confidence >= 0.45 &&
    (!chart.content.meter || chart.content.meter === '4/4') &&
    detectedMeter.meter !== chart.content.meter
  ) {
    setSongMeter(chart.content, detectedMeter.meter);
    meterApplied = detectedMeter.meter;
  }

  let bpmApplied: number | null = null;
  if (
    options.applyTempo !== false &&
    chart.content.bpm === null &&
    analysis.tempo &&
    analysis.tempo.confidence >= 0.35
  ) {
    const unit = chart.content.tempoUnit ?? defaultTempoUnit(chart.content.meter);
    if (unit && !chart.content.tempoUnit) chart.content.tempoUnit = unit;
    const bpm = lookedUpBpm(chart.content, analysis.tempo.bpm);
    setSongBpm(chart.content, bpm);
    chart.content.bpmAuto = true;
    bpmApplied = bpm;
  }

  const chartTempo = songTempo(chart.content);
  const created: Section[] = detected.map((seg) => {
    const computed = chartTempo.bpm > 0 ? barsForTempo(seg, chartTempo) : null;
    const bars = computed ? computed.bars : seg.bars;
    const barsConfident =
      bars !== null
        ? computed
          ? computed.confident && seg.confidence === 'high'
          : seg.confidence === 'high'
        : undefined;
    return {
      ...newSection(roleLabel(seg.role), seg.role),
      bars,
      barsAuto: bars !== null,
      barsConfident,
      family: seg.family,
      confidence: seg.confidence,
      boundaryConfidence: seg.confidence,
      evidence: seg.reason,
      provenance: 'template',
    };
  });

  chart.content.sections = resolveSectionTitles([...chart.content.sections, ...created]);
  return { added: created.length, bpmApplied, meterApplied };
}

export type AudioBarFit = {
  sectionId: string;
  label: string;
  before: number | null;
  after: number;
  confident: boolean;
};

/**
 * Computes which existing auto/unset sections can have their bar count refined from audio
 * structure without ever touching manually entered bar counts (`barsAuto: false`) or notes.
 * Matches sections by time overlap (or exact section-count alignment when bar counts aren't yet
 * placed) and converts durations using each section's own tempo and metre.
 */
export function planAudioBarFits(chart: Chart, analysis: Analysis, offset = 0): AudioBarFit[] {
  const detected = analysis.sections ?? [];
  const structural = chart.content.sections.filter(isFollowSection);
  if (!structural.length || !detected.length) return [];

  const baseTempo = songTempo(chart.content);
  const timings = sectionTimings(
    chart.content.sections,
    chart.content.bpm,
    chart.content.meter || '4/4',
    chart.content.tempoUnit,
  );
  const timeline = buildSectionTimeline(chart.content.sections, {
    bpm: chart.content.bpm,
    meter: chart.content.meter || '4/4',
    unit: chart.content.tempoUnit,
    source: chart.source,
    duration: analysis.duration,
  });

  // Match each chart section to an audio section:
  // 1) When counts match exactly, pair 1-to-1 (handles partially unset charts cleanly).
  // 2) Otherwise require ≥ 50% time-overlap against the chart's timeline so an extra Intro
  //    never shifts every later section onto the wrong audio segment.
  const exactCount = structural.length === detected.length;
  const pairs: { section: Section; audioSec: AudioSection }[] = [];
  if (exactCount) {
    for (let i = 0; i < structural.length; i++) {
      pairs.push({ section: structural[i], audioSec: detected[i] });
    }
  } else if (timeline) {
    const used = new Set<string>();
    for (const section of structural) {
      const seg = timeline.segments.find((s) => s.id === section.id);
      if (!seg || seg.assumed) continue;
      const sStart = seg.start + offset;
      const sEnd = sStart + seg.duration;
      let best: AudioSection | null = null;
      let bestOverlap = 0;
      for (const audioSec of detected) {
        if (used.has(audioSec.id)) continue;
        const overlap = Math.min(sEnd, audioSec.end) - Math.max(sStart, audioSec.start);
        const minLen = Math.min(sEnd - sStart, audioSec.end - audioSec.start);
        if (minLen > 0 && overlap / minLen >= 0.5 && overlap > bestOverlap) {
          bestOverlap = overlap;
          best = audioSec;
        }
      }
      if (best) {
        used.add(best.id);
        pairs.push({ section, audioSec: best });
      }
    }
  }

  const fits: AudioBarFit[] = [];
  for (const { section, audioSec } of pairs) {
    // Strict invariant: NEVER touch a drummer's manual bar count or custom bar expression.
    if (section.expression) continue;
    if (!canAutoUpdateBars(section) && sectionBars(section) !== null) continue;

    const secRuns = timings.get(section.id)?.runs ?? [{ ...baseTempo, offset: 0 }];
    let targetBars: number | null = null;
    let confident = false;
    if (secRuns.length > 0 && secRuns.every((run) => run.bpm > 0)) {
      const span = audioSec.end - audioSec.start;
      if (span <= 0) continue;
      const rawBars = barsInSeconds(secRuns, span);
      const rounded = Math.max(1, Math.min(LAST_BAR, Math.round(rawBars)));
      const err = Math.abs(rawBars - rounded);
      // Withhold the fit if the audio span isn't reasonably close to a whole bar across all tempo runs.
      if (err > Math.max(0.28, rounded * 0.06)) continue;
      targetBars = rounded;
      confident = err <= 0.12;
    } else if (audioSec.bars !== null && audioSec.bars >= 1) {
      targetBars = audioSec.bars;
      confident = audioSec.confidence === 'high';
    }
    if (targetBars === null) continue;

    const before = sectionBars(section);
    if (before === targetBars) continue;
    fits.push({
      sectionId: section.id,
      label: sheetLabel(section, chart.content.sections) ?? section.name,
      before,
      after: targetBars,
      confident,
    });
  }
  return fits;
}

/**
 * Applies planned audio bar-count fits to auto/unset sections only, preserving later sections'
 * tempos via `keepTempos`. Returns count updated and any sections whose tempo still changed.
 */
export function applyAudioBarFits(
  chart: Chart,
  analysis: Analysis,
  offset = 0,
): { updated: number; tempoChanged: number } {
  const fits = planAudioBarFits(chart, analysis, offset);
  if (!fits.length) return { updated: 0, tempoChanged: 0 };
  const beforeRuns = sectionRuns(chart);
  for (const fit of fits) {
    const section = chart.content.sections.find((s) => s.id === fit.sectionId);
    if (!section) continue;
    const was = sectionBars(section);
    section.bars = fit.after;
    section.barsAuto = true;
    section.barsConfident = fit.confident;
    followCount(section, was);
  }
  keepTempos(chart, beforeRuns);
  return { updated: fits.length, tempoChanged: changedTempos(chart, beforeRuns).length };
}
