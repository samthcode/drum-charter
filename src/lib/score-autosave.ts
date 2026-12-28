import { canonicalCueSlot, removeLyricCue, upsertLyricCue } from './cut';
import {
  allSheets,
  mapSheets,
  placeMusic,
  sameScore,
  unlinkedMusic,
  type DrumSheet,
} from './drums';
import { MUSIC_CUE_TEXT, now, type Library, type LyricCue } from './model-core';

/** Where in a chart a newly written score is inserted. */
export type ChartScoreTarget =
  | { kind: 'section'; chartId: string; sectionId: string }
  | {
      kind: 'cue';
      chartId: string;
      line: number;
      placement: LyricCue['placement'];
      /** Text to use if creating a lyric cue for this score. */
      cueText?: string;
    };

function findCue(library: Library, target: Extract<ChartScoreTarget, { kind: 'cue' }>) {
  const chart = library.charts.find((c) => c.id === target.chartId);
  if (!chart) return undefined;
  const slot = canonicalCueSlot(target.line, target.placement);
  const cue = chart.content.lyricCues?.find((item) => {
    const itemSlot = canonicalCueSlot(item.line, item.placement);
    return itemSlot.line === slot.line && itemSlot.placement === slot.placement;
  });
  return { chart, cue };
}

/** Insert (or refresh) a placement directly inside its chart section or lyric cue. */
export function insertChartScore(
  library: Library,
  target: ChartScoreTarget,
  placement: DrumSheet,
): { inserted: boolean; createdCue: boolean; cueText?: string } {
  if (target.kind === 'section') {
    const chart = library.charts.find((c) => c.id === target.chartId);
    const section = chart?.content.sections.find((s) => s.id === target.sectionId);
    if (!chart || !section) return { inserted: false, createdCue: false };
    const existing = section.sheets?.findIndex((s) => s.id === placement.id) ?? -1;
    if (existing >= 0 && section.sheets) {
      const music = placement.sourceId ? placement : unlinkedMusic(placement);
      section.sheets[existing] = placeMusic(section.sheets[existing], music, placement.sourceId);
    } else {
      section.sheets = [...(section.sheets ?? []), structuredClone(placement)];
    }
    chart.updatedAt = now();
    return { inserted: true, createdCue: false };
  }

  const found = findCue(library, target);
  if (!found) return { inserted: false, createdCue: false };
  const { chart, cue } = found;
  if (target.line < 0 || target.line >= chart.source.lines.length) {
    return { inserted: false, createdCue: false };
  }
  if (cue) {
    const existing = cue.sheets?.findIndex((s) => s.id === placement.id) ?? -1;
    if (existing >= 0 && cue.sheets) {
      const music = placement.sourceId ? placement : unlinkedMusic(placement);
      cue.sheets[existing] = placeMusic(cue.sheets[existing], music, placement.sourceId);
    } else {
      cue.sheets = [...(cue.sheets ?? []), structuredClone(placement)];
    }
    chart.updatedAt = now();
    return { inserted: true, createdCue: false };
  }
  const cueText = target.cueText?.trim() || MUSIC_CUE_TEXT;
  upsertLyricCue(chart, {
    line: target.line,
    placement: target.placement,
    text: cueText,
    sheets: [structuredClone(placement)],
  });
  chart.updatedAt = now();
  return { inserted: true, createdCue: true, cueText };
}

/** Remove a placement from its chart section or lyric cue. Optionally removes a cue that was
 * created solely for this score when no other sheets remain. */
export function removeChartScore(
  library: Library,
  target: ChartScoreTarget,
  placementId: string,
  removeEmptyCue = false,
): { removed?: DrumSheet; removedCue: boolean } {
  if (target.kind === 'section') {
    const chart = library.charts.find((c) => c.id === target.chartId);
    const section = chart?.content.sections.find((s) => s.id === target.sectionId);
    const removed = section?.sheets?.find((s) => s.id === placementId);
    if (!chart || !section || !removed) return { removedCue: false };
    const remaining = section.sheets!.filter((s) => s.id !== placementId);
    if (remaining.length) section.sheets = remaining;
    else delete section.sheets;
    chart.updatedAt = now();
    return { removed, removedCue: false };
  }

  const found = findCue(library, target);
  const removed = found?.cue?.sheets?.find((s) => s.id === placementId);
  if (!found?.cue || !removed) return { removedCue: false };
  const { chart, cue } = found;
  const remaining = cue.sheets!.filter((s) => s.id !== placementId);
  if (remaining.length) cue.sheets = remaining;
  else delete cue.sheets;
  let removedCue = false;
  if (removeEmptyCue && !cue.sheets?.length) {
    removeLyricCue(chart, cue.line, cue.placement);
    removedCue = true;
  }
  chart.updatedAt = now();
  return { removed, removedCue };
}

/** Update a single chart placement's music in place, keeping its visibility, scale and playsFrom.
 * Pass `sourceId = null` to explicitly detach the placement from Sheet Music. */
export function updateChartPlacement(
  library: Library,
  chartId: string,
  placementId: string,
  nextSheet: DrumSheet,
  sourceId: string | null,
): boolean {
  const chart = library.charts.find((c) => c.id === chartId);
  if (!chart || !allSheets(chart.content).some((s) => s.id === placementId)) return false;
  const music = sourceId === null ? unlinkedMusic(nextSheet) : nextSheet;
  mapSheets(chart.content, (sheet) =>
    sheet.id === placementId ? placeMusic(sheet, music, sourceId ?? undefined) : sheet,
  );
  chart.updatedAt = now();
  return true;
}

/** Update a placement's `playsFrom` on disk (used when recalculating default placement as a new
 * score grows or changes metre during creation). */
export function setChartPlacementPlaysFrom(
  library: Library,
  chartId: string,
  placementId: string,
  playsFrom: DrumSheet['playsFrom'],
): boolean {
  const chart = library.charts.find((c) => c.id === chartId);
  if (!chart || !allSheets(chart.content).some((s) => s.id === placementId)) return false;
  mapSheets(chart.content, (sheet) => {
    if (sheet.id !== placementId) return sheet;
    const next = { ...sheet };
    if (playsFrom) next.playsFrom = playsFrom;
    else delete next.playsFrom;
    return next;
  });
  chart.updatedAt = now();
  return true;
}

/** Permanently drop a library score only if it still matches `expected` (when given), so another
 * tab's edits are never clobbered. Used for empty autosaves and temporary linked shadow copies. */
export function removeLibraryScoreIfUnchanged(
  library: Library,
  scoreId: string,
  expected?: DrumSheet,
): boolean {
  const scores = library.sheetMusic;
  if (!scores) return false;
  const index = scores.findIndex((s) => s.id === scoreId);
  if (index < 0) return false;
  if (expected && !sameScore(scores[index], expected)) return false;
  scores.splice(index, 1);
  if (!scores.length) delete library.sheetMusic;
  if (library.scoreMixes && scoreId in library.scoreMixes) {
    delete library.scoreMixes[scoreId];
    if (!Object.keys(library.scoreMixes).length) delete library.scoreMixes;
  }
  return true;
}
