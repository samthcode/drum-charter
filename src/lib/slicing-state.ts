import {
  contentHash,
  enableLegacyAutomaticTitles,
  partitionHash,
  sourceAnalysisKey,
  type Chart,
  type Section,
} from './model';

import { suggestionFields, type RoleSuggestion } from './sectioning';

/** Accept only still-unassigned targets in this exact partition; caller records one history edit. */
export function applyTypeSuggestions(
  chart: Chart,
  hash: string,
  items: RoleSuggestion[],
  sectionId?: string,
): void {
  if (partitionHash(chart.content.sections) !== hash) return;
  const byId = new Map(
    items
      .filter((item) => item.role !== 'unknown' && (!sectionId || item.sectionId === sectionId))
      .map((item) => [item.sectionId, item]),
  );
  enableLegacyAutomaticTitles(chart.content.sections);
  chart.content.sections = chart.content.sections.map((section) => {
    const suggestion = byId.get(section.id);
    if (!suggestion || section.role !== 'unknown' || section.candidate) return section;
    return {
      ...section,
      ...suggestionFields(suggestion),
      name: section.titleMode === 'auto' ? suggestion.name : section.name,
      locked: true,
    };
  });
}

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
