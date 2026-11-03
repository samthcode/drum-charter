import { contentHash, sourceAnalysisKey, type Chart, type Section } from './model';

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
    section.bpm === null &&
    !section.meter &&
    !section.pickup &&
    !section.notes &&
    !section.changes.length &&
    !section.cueIds.length &&
    section.lyricMode === 'inherit' &&
    JSON.stringify(section.lines) === JSON.stringify(chart.source.lines)
  );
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
  chart.reviewed = true;
  return true;
}

export function hasAnalysisBaseline(chart: Chart): boolean {
  return chart.analysisBaseline?.sourceKey === sourceAnalysisKey(chart.source);
}

/** Caller records the entire operation as one chart-history entry. */
export function revertToAnalysis(chart: Chart): boolean {
  if (!hasAnalysisBaseline(chart)) return false;
  chart.content.sections = structuredClone(chart.analysisBaseline!.sections);
  chart.reviewed = true;
  return true;
}

export function applySlicingDraft(chart: Chart): boolean {
  if (!chart.workspace || chart.workspace.baseHash !== contentHash(chart.content.sections))
    return false;
  chart.content.sections = chart.workspace.sections
    .filter((section) => !section.candidate)
    .map((section) => ({ ...structuredClone(section), boundaryLocked: true }));
  chart.workspace = null;
  chart.reviewed = true;
  return true;
}
