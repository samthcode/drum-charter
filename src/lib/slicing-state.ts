import { contentHash, sourceAnalysisKey, type Chart, type Section } from './model-core';

/** Legacy/unreviewed does not necessarily mean untouched. Only initialize a raw bootstrap. */
export function isUntouchedLyricStart(chart: Chart): boolean {
  const [section] = chart.content.sections;
  return (
    chart.content.sections.length === 1 &&
    !!section &&
    section.role === 'unknown' &&
    !section.locked &&
    !section.boundaryLocked &&
    !section.candidate &&
    section.name === 'Section A' &&
    section.titleMode !== 'custom' &&
    section.bars === null &&
    !section.expression &&
    section.bpm === null &&
    !section.meter &&
    !section.pickup &&
    section.pickupBeats === undefined &&
    section.vocalDelayBeats === undefined &&
    !section.notes &&
    !section.changes.length &&
    !section.cueIds.length &&
    !section.sheets?.length &&
    !chart.content.pinnedLines?.length &&
    !chart.content.cueLines?.length &&
    !chart.content.lyricCues?.length &&
    section.lyricMode === 'inherit' &&
    JSON.stringify(section.lines) === JSON.stringify(chart.source.lines)
  );
}

/**
 * Detection pins the first lyric of each section (`analyzeStructure`). Make those pins the
 * chart's pinned lines, replacing any older ones.
 */
export function pinDetectedLines(chart: Chart): void {
  const byId = new Map(chart.source.lines.map((line, index) => [line.id, index]));
  const pinned = new Set<number>();
  for (const section of chart.content.sections) {
    if (section.candidate || section.cue) continue;
    for (const id of section.cueIds) {
      const idx = byId.get(id);
      if (idx !== undefined) pinned.add(idx);
    }
  }
  if (pinned.size > 0) chart.content.pinnedLines = [...pinned].sort((a, b) => a - b);
  else delete chart.content.pinnedLines;
  delete chart.content.cueLines;
}

/** Capture the original result once; never replace a known baseline with a later run. */
export function captureAnalysis(
  chart: Chart,
  sections: Section[],
  sourceKey: string,
  initialContentHash: string,
  initialize = true,
): boolean {
  if (sourceAnalysisKey(chart.source) !== sourceKey) return false;
  if (chart.analysisBaseline?.sourceKey !== sourceKey)
    chart.analysisBaseline = { sourceKey, sections: structuredClone(sections) };
  if (
    !initialize ||
    chart.reviewed ||
    chart.workspace ||
    !isUntouchedLyricStart(chart) ||
    contentHash(chart.content.sections) !== initialContentHash
  )
    return false;
  chart.content.sections = structuredClone(chart.analysisBaseline.sections);
  pinDetectedLines(chart);
  chart.reviewed = true;
  return true;
}

export function hasAnalysisBaseline(chart: Chart): boolean {
  return chart.analysisBaseline?.sourceKey === sourceAnalysisKey(chart.source);
}
