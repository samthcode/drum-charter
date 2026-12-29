import { sectionBars } from './bar-count';
import {
  applyAutoTimingToChart,
  recordDismissedSpot,
  suggestBarsForSection,
} from './bar-detection';
import type { DrumSheet } from './drums';
import { isLrclibSource, isSameRecord, keptPastLines, leavingLrclibLines } from './lrclib-source';
import { toggleLyricCue } from './lyric-links';
import {
  MUSIC_CUE_TEXT,
  contentHash,
  contentSheetIds,
  copySheets,
  ensureUniqueSheetIds,
  mergeSheetLists,
  newSection,
  sourceAnalysisKey,
  uid,
  type Chart,
  type LyricCue,
  type LyricLine,
  type LyricRange,
  type LyricSource,
  type Role,
  type Section,
} from './model-core';
import { normalizeLine, suggestSectionRoles } from './sectioning';
import { carryPlace, cutScores, mergeScores, moveScores, shiftPlaces } from './score-moves';
import { barMeters } from './section-tempo';
import {
  captureAnalysis,
  hasAnalysisBaseline,
  isUntouchedLyricStart,
  pinDetectedLines,
} from './slicing-state';

export const DEFAULT_CUT_BARS = 8;

export type BarCountSuggester = (
  section: Section,
  source: LyricSource,
  chart?: Chart,
) => number | null;

export const defaultBarCountSuggester: BarCountSuggester = (section, source, chart) =>
  suggestBarsForSection(section, source, chart)?.bars ?? DEFAULT_CUT_BARS;

export type SectionMetadataClipboard = {
  bpm?: Section['bpm'];
  bpmScope?: Section['bpmScope'];
  meter?: Section['meter'];
  meterScope?: Section['meterScope'];
  changeScope?: Section['changeScope'];
  tempoUnit?: Section['tempoUnit'];
  changes?: Section['changes'];
  pickupBeats?: Section['pickupBeats'];
  vocalDelayBeats?: Section['vocalDelayBeats'];
  fermata?: Section['fermata'];
  fermataCountIn?: Section['fermataCountIn'];
  role: Role;
  name: string;
  titleMode?: 'auto' | 'custom';
  bars: number | null;
  barsAuto?: boolean;
  expression?: string;
  notes: string;
  /** Deep copies; pasting mints fresh IDs and replaces the target's sheets. */
  sheets?: DrumSheet[];
  fromLabel: string;
};

export type CutSegment =
  | { kind: 'unassigned'; start: number; end: number }
  | { kind: 'section'; section: Section; index: number; start: number; end: number }
  | { kind: 'cue'; section: Section; index: number };

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isCutSection(section: Section): boolean {
  return !section.candidate && !section.cue;
}

/** Return the visible non-cue, non-candidate sections participating in lyric ranges. */
export function cutSections(sections: readonly Section[]): Section[] {
  return sections.filter(isCutSection);
}

/** Resolve a section's half-open [start, end) range into chart.source.lines, if representable. */
export function sectionLineRange(section: Section, source: LyricSource): LyricRange | null {
  const max = source.lines.length;
  if (section.lyricRange) {
    const start = clamp(section.lyricRange.start, 0, max);
    const end = clamp(section.lyricRange.end, start, max);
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

/** Derive lines from lyricRange when set, falling back to legacy section.lines copies. */
export function resolveSectionLines(section: Section, source: LyricSource): LyricLine[] {
  if (section.lyricRange) {
    const max = source.lines.length;
    const start = clamp(section.lyricRange.start, 0, max);
    const end = clamp(section.lyricRange.end, start, max);
    return source.lines.slice(start, end);
  }
  return section.lines;
}

function collectSectionPinIndices(chart: Chart, indices: Set<number>): void {
  const sourceLines = chart.source.lines;
  const max = sourceLines.length;
  if (!max) return;
  const byId = new Map(sourceLines.map((line, index) => [line.id, index]));
  const normIndices = new Map<string, number[]>();
  for (let i = 0; i < max; i++) {
    const norm = normalizeLine(sourceLines[i].text);
    if (!norm) continue;
    const list = normIndices.get(norm);
    if (list) list.push(i);
    else normIndices.set(norm, [i]);
  }

  for (const section of chart.content.sections) {
    if (!isCutSection(section) || !section.cueIds.length) continue;
    const localById = new Map(section.lines.map((line) => [line.id, line]));
    const range = section.lyricRange
      ? {
          start: clamp(section.lyricRange.start, 0, max),
          end: clamp(section.lyricRange.end, 0, max),
        }
      : null;

    for (const id of section.cueIds) {
      const direct = byId.get(id);
      if (direct !== undefined) {
        indices.add(direct);
        continue;
      }
      // Fallback for pre-migration pins whose ID is only in section.lines: match text to source.
      const localLine = localById.get(id);
      if (!localLine) continue;
      const norm = normalizeLine(localLine.text);
      if (!norm) continue;
      if (range) {
        for (let i = range.start; i < range.end; i++) {
          if (normalizeLine(sourceLines[i].text) === norm) {
            indices.add(i);
            break;
          }
        }
      } else {
        const matches = normIndices.get(norm);
        if (matches && matches.length === 1) indices.add(matches[0]);
      }
    }
  }
}

/** Collect all pinned line indices into chart.source.lines, deduplicated and sorted. */
export function extractPinnedLines(chart: Chart): number[] {
  const max = chart.source.lines.length;
  const indices = new Set<number>();
  if (chart.content.pinnedLines) {
    for (const index of chart.content.pinnedLines) {
      if (index >= 0 && index < max) indices.add(index);
    }
  }
  if (chart.content.cueLines) {
    for (const index of chart.content.cueLines) {
      if (index >= 0 && index < max) indices.add(index);
    }
  }
  if (chart.content.pinnedLines === undefined) {
    collectSectionPinIndices(chart, indices);
  }
  return [...indices].sort((a, b) => a - b);
}

/**
 * Migrate pre-consolidation charts (legacy content.cueLines and/or section.cueIds) onto the
 * single chart-level content.pinnedLines store while preserving local-copy-only pins.
 */
export function migrateChartPinnedLines(chart: Chart): void {
  const hadLegacyCueLines = chart.content.cueLines !== undefined;
  const hasSectionPins = chart.content.sections.some(
    (section) => isCutSection(section) && section.cueIds.length > 0,
  );
  if (chart.content.pinnedLines === undefined && !hadLegacyCueLines && !hasSectionPins) return;

  const pinned = extractPinnedLines(chart);
  const pinnedSet = new Set(pinned);
  if (chart.content.pinnedLines !== undefined || hadLegacyCueLines || pinned.length > 0) {
    chart.content.pinnedLines = pinned;
  }
  delete chart.content.cueLines;

  const source = chart.source;
  const max = source.lines.length;
  const byId = new Map(source.lines.map((line, index) => [line.id, index]));

  for (const section of chart.content.sections) {
    if (!isCutSection(section)) continue;
    if (section.lyricRange) {
      const start = clamp(section.lyricRange.start, 0, max);
      const end = clamp(section.lyricRange.end, start, max);
      const next: string[] = [];
      for (let i = start; i < end; i++) {
        if (pinnedSet.has(i)) next.push(source.lines[i].id);
      }
      section.cueIds = next;
    } else if (hadLegacyCueLines && pinnedSet.size > 0) {
      const existing = new Set(section.cueIds);
      for (const line of section.lines) {
        const idx = byId.get(line.id);
        if (idx !== undefined && pinnedSet.has(idx) && !existing.has(line.id)) {
          section.cueIds.push(line.id);
          existing.add(line.id);
        }
      }
    }
  }
}

/**
 * Sync derived section.lines and section.cueIds from lyricRange + content.pinnedLines so
 * reading views, print rendering, and frozen setlist versions share one source of truth.
 */
export function syncChartRanges(chart: Chart): void {
  const source = chart.source;
  const max = source.lines.length;
  const pinnedSet = new Set(extractPinnedLines(chart));

  for (const section of chart.content.sections) {
    if (!isCutSection(section) || !section.lyricRange) continue;
    const start = clamp(section.lyricRange.start, 0, max);
    const end = clamp(section.lyricRange.end, start, max);
    section.lyricRange = { start, end };
    section.lines = structuredClone(source.lines.slice(start, end));
    const sectionPins: string[] = [];
    for (let i = start; i < end; i++) {
      if (pinnedSet.has(i)) sectionPins.push(source.lines[i].id);
    }
    section.cueIds = sectionPins;
  }
}

/**
 * Toggle a pinned line from any reading/editing surface, keeping content.pinnedLines
 * (single source of truth for source lines) and derived section.cueIds in sync.
 */
export function toggleChartPinnedLine(chart: Chart, sectionId: string, lineId: string): void {
  const section = chart.content.sections.find((item) => item.id === sectionId);
  if (!section || !section.lines.some((line) => line.id === lineId)) return;

  migrateChartPinnedLines(chart);
  toggleLyricCue(section, lineId);

  const lineIndex = chart.source.lines.findIndex((line) => line.id === lineId);
  if (lineIndex < 0) return;
  settlePinnedLines(chart, [lineIndex]);
  if (section.lyricRange) syncChartRanges(chart);
}

/**
 * Store whether each source line is pinned. The range-backed section holding a line decides
 * (ranges never overlap); a line no range holds is pinned while any section copy pins it. A copy
 * therefore never pins a line inside another section's range, where that section could not
 * unpin it.
 */
function settlePinnedLines(chart: Chart, indices: Iterable<number>): void {
  const lines = chart.source.lines;
  const max = lines.length;
  const sections = cutSections(chart.content.sections);
  const next = new Set(extractPinnedLines(chart));
  for (const index of indices) {
    const id = lines[index]?.id;
    if (id === undefined) continue;
    const owner = sections.find((section) => {
      if (!section.lyricRange) return false;
      const start = clamp(section.lyricRange.start, 0, max);
      return start <= index && index < clamp(section.lyricRange.end, start, max);
    });
    const pinned = owner
      ? owner.cueIds.includes(id)
      : sections.some((section) => !section.lyricRange && section.cueIds.includes(id));
    if (pinned) next.add(index);
    else next.delete(index);
  }
  chart.content.pinnedLines = [...next].sort((a, b) => a - b);
  delete chart.content.cueLines;
}

/**
 * Apply an edited section lyric copy from SectionLyricEditor while keeping content.pinnedLines
 * in sync and preserving local-copy-only lines/pins when the copy diverges from chart.source.
 */
export function applySectionLyricsCopy(
  chart: Chart,
  sectionId: string,
  copy: Pick<Section, 'lines' | 'cueIds'>,
): void {
  const section = chart.content.sections.find((item) => item.id === sectionId);
  if (!section) throw new Error('This section is no longer available.');

  migrateChartPinnedLines(chart);
  const sourceLines = chart.source.lines;
  const byId = new Map(sourceLines.map((line, index) => [line.id, index]));

  const previousIndices = new Set<number>();
  if (section.lyricRange) {
    const start = clamp(section.lyricRange.start, 0, sourceLines.length);
    const end = clamp(section.lyricRange.end, start, sourceLines.length);
    for (let i = start; i < end; i++) previousIndices.add(i);
  } else {
    for (const line of section.lines) {
      const idx = byId.get(line.id);
      if (idx !== undefined) previousIndices.add(idx);
    }
  }

  section.lines = structuredClone(copy.lines);
  section.cueIds = [...copy.cueIds];
  section.boundaryLocked = true;

  // Keep lyricRange only when the copy still matches a contiguous slice of chart.source.lines
  // verbatim, in order between its neighbours' ranges: lines another section follows too make an
  // independent copy, so an edit to the song never trims either.
  if (section.lyricRange) {
    const exactMatch = exactSourceSlice(copy.lines, sourceLines);
    if (exactMatch && fitsBetweenRanges(chart, section, exactMatch))
      section.lyricRange = exactMatch;
    else delete section.lyricRange;
  }

  // Every line the section now holds, as well as those it held, is settled: a range that grows
  // over a line a copy pinned takes the range's own choice.
  const touched = new Set(previousIndices);
  if (section.lyricRange) {
    for (let i = section.lyricRange.start; i < section.lyricRange.end; i++) touched.add(i);
  }
  for (const id of copy.cueIds) {
    const idx = byId.get(id);
    if (idx !== undefined) touched.add(idx);
  }
  settlePinnedLines(chart, touched);
  if (section.lyricRange) syncChartRanges(chart);
}

function fitsBetweenRanges(chart: Chart, section: Section, range: LyricRange): boolean {
  const ranged = cutSections(chart.content.sections).filter(
    (item) => item === section || item.lyricRange,
  );
  const at = ranged.indexOf(section);
  const before = ranged[at - 1]?.lyricRange;
  const after = ranged[at + 1]?.lyricRange;
  return (!before || before.end <= range.start) && (!after || range.end <= after.start);
}

function exactSourceSlice(
  lines: readonly LyricLine[],
  sourceLines: readonly LyricLine[],
): LyricRange | null {
  if (!lines.length) return null;
  const start = sourceLines.findIndex(
    (line) => line.id === lines[0].id && line.text === lines[0].text,
  );
  if (start < 0 || start + lines.length > sourceLines.length) return null;
  for (let offset = 0; offset < lines.length; offset++) {
    const src = sourceLines[start + offset];
    if (src.id !== lines[offset].id || src.text !== lines[offset].text) return null;
  }
  return { start, end: start + lines.length };
}

/**
 * Normalize a chart's sections onto half-open lyricRanges and chart-level pinnedLines.
 * Preserves existing section order, metadata, lyric-free sections, and all pinned lines.
 */
export function ensureCutRanges(chart: Chart): void {
  const source = chart.source;
  const max = source.lines.length;
  const pinned = extractPinnedLines(chart);
  chart.content.pinnedLines = pinned;
  delete chart.content.cueLines;

  const visible = cutSections(chart.content.sections);
  const byId = new Map(source.lines.map((line, index) => [line.id, index]));
  let cursor = 0;

  for (const section of visible) {
    const inferred = sectionLineRange(section, source);
    if (inferred) {
      const start = Math.max(cursor, inferred.start);
      const end = Math.max(start, inferred.end);
      section.lyricRange = { start, end };
      cursor = end;
    } else if (!section.lines.length) {
      section.lyricRange = { start: cursor, end: cursor };
    } else if (section.lines.some((line) => byId.has(line.id))) {
      // A copy with lines added or taken out still covers the song's lines it was made from.
      const known = section.lines.flatMap((line) => byId.get(line.id) ?? []);
      const start = Math.max(cursor, Math.min(...known));
      const end = Math.max(start, Math.max(...known) + 1);
      section.lyricRange = { start, end };
      cursor = end;
    } else {
      // Legacy section whose lines didn't align cleanly by ID: match first/last by normalized text.
      const firstText = normalizeLine(section.lines[0].text);
      const foundStart = source.lines.findIndex(
        (line, idx) => idx >= cursor && normalizeLine(line.text) === firstText,
      );
      if (foundStart >= 0) {
        const end = clamp(foundStart + section.lines.length, foundStart, max);
        section.lyricRange = { start: foundStart, end };
        cursor = end;
      } else {
        section.lyricRange = { start: cursor, end: cursor };
      }
    }
  }

  syncChartRanges(chart);
}

/** Whether a section holds words of its own, rather than a stretch of the song's lines. */
export function hasOwnWords(section: Section, source: LyricSource): boolean {
  return (
    !section.lyricRange &&
    section.lines.length > 0 &&
    !exactSourceSlice(section.lines, source.lines)
  );
}

/**
 * Run an edit that works in ranges of the song's lines, then give each section that had words of
 * its own those words back. A line that changed sections takes its own wording with it.
 */
export function keepOwnWords<T>(chart: Chart, edit: () => T): T {
  const { lines: source } = chart.source;
  const own = cutSections(chart.content.sections)
    .filter((s) => hasOwnWords(s, chart.source))
    .map(({ id, lines, cueIds }) => structuredClone({ id, lines, cueIds }));
  if (!own.length) return edit();
  // Where each copy sits among the song's lines, which is all the edit will know about it.
  const placed = structuredClone(chart);
  ensureCutRanges(placed);
  const find = (from: Chart, id: string) =>
    from.content.sections.find((section) => section.id === id);
  const result = edit();

  const pins = new Set(own.flatMap((copy) => copy.cueIds));
  /** What stands in for each line of the song, and anything after it. Row -1 comes first of all. */
  const wording = new Map<number, LyricLine[]>();
  /** Words that match none of the song's lines, and so stay with their section. */
  const unmatched = new Map<string, LyricLine[]>();
  for (const { id, lines } of own) {
    const { start, end } = find(placed, id)!.lyricRange!;
    const section = find(chart, id);
    // Still a copy: the edit was not one that works in ranges.
    if (section && !section.lyricRange) continue;
    if (section && start === end) {
      unmatched.set(id, lines);
      continue;
    }
    for (let row = start; row < end; row++) wording.set(row, []);
    let at = start < end ? start : start - 1;
    for (const line of lines) {
      const row = source.findIndex((item) => item.id === line.id);
      if (row > at && row < end) at = row;
      if (!wording.has(at)) wording.set(at, at < 0 ? [] : [structuredClone(source[at])]);
      wording.get(at)!.push(line);
    }
  }
  const held = new Set(
    chart.content.sections.flatMap(({ lyricRange }) =>
      lyricRange
        ? Array.from({ length: lyricRange.end - lyricRange.start }, (_, i) => lyricRange.start + i)
        : [],
    ),
  );
  let first = true;
  for (const section of cutSections(chart.content.sections)) {
    if (!section.lyricRange) continue;
    const { start, end } = section.lyricRange;
    const rows = Array.from({ length: end - start }, (_, i) => start + i);
    if (first) rows.unshift(-1);
    first = false;
    const spare = unmatched.get(section.id);
    // A line pushed out of every section leaves behind the ones written after it.
    const was = own.some(({ id }) => id === section.id) && find(placed, section.id)?.lyricRange;
    if (was) for (let row = start - 1; row >= was.start && !held.has(row); row--) rows.unshift(row);
    if (!spare && !rows.some((row) => wording.has(row))) continue;
    section.lines = [
      ...rows.flatMap((row) =>
        row < 0 || held.has(row)
          ? (wording.get(row) ?? structuredClone(source[row]) ?? [])
          : (wording.get(row) ?? []).filter((line) => line.id !== source[row].id),
      ),
      ...(spare ?? []),
    ];
    const pinned = new Set([...section.cueIds, ...pins]);
    section.cueIds = section.lines.map((line) => line.id).filter((id) => pinned.has(id));
    delete section.lyricRange;
  }
  return result;
}

/** Build ordered segments (sections, standalone cues, and unassigned lyric spans) covering 0..source.lines.length. */
export function buildCutSegments(sections: readonly Section[], source: LyricSource): CutSegment[] {
  const max = source.lines.length;
  const visibleRows = sections.filter((section) => !section.candidate);
  const segments: CutSegment[] = [];
  let cursor = 0;
  let sectionIndex = 0;

  for (const row of visibleRows) {
    if (row.cue) {
      segments.push({ kind: 'cue', section: row, index: sectionIndex });
      continue;
    }
    const range = sectionLineRange(row, source) ?? { start: cursor, end: cursor };
    const start = clamp(range.start, cursor, max);
    const end = clamp(range.end, start, max);
    if (start > cursor) {
      segments.push({ kind: 'unassigned', start: cursor, end: start });
    }
    segments.push({ kind: 'section', section: row, index: sectionIndex++, start, end });
    cursor = end;
  }

  if (cursor < max) {
    segments.push({ kind: 'unassigned', start: cursor, end: max });
  }

  return segments;
}

function makeCutSection(
  source: LyricSource,
  start: number,
  end: number,
  barSuggester: BarCountSuggester = defaultBarCountSuggester,
  chart?: Chart,
): Section {
  const section = newSection('', 'unknown', structuredClone(source.lines.slice(start, end)));
  section.lyricRange = { start, end };
  section.titleMode = 'auto';
  section.locked = false;
  section.boundaryLocked = true;
  section.evidence = '';
  const suggestedBars = barSuggester(section, source, chart);
  section.bars = suggestedBars;
  section.barsAuto = suggestedBars !== null;
  if (barSuggester === defaultBarCountSuggester) {
    const snap = suggestBarsForSection(section, source, chart);
    if (snap) section.barsConfident = snap.confident;
  }
  return section;
}

function applySuggestedRoles(chart: Chart, targetIds: Set<string>): void {
  if (!targetIds.size) return;
  syncChartRanges(chart);
  const visible = cutSections(chart.content.sections);
  if (!visible.length) return;
  try {
    const suggestions = suggestSectionRoles(visible);
    const byId = new Map(suggestions.map((item) => [item.sectionId, item]));
    for (const section of visible) {
      if (!targetIds.has(section.id) || section.locked) continue;
      const suggestion = byId.get(section.id);
      if (suggestion && suggestion.role !== 'unknown') {
        section.role = suggestion.role;
        section.confidence = suggestion.confidence;
        section.family = suggestion.family;
        section.evidence = suggestion.evidence;
      }
    }
  } catch {
    // Fallback cleanly to manual 'unknown' when analysis limits are exceeded.
  }
}

function setSheets(section: Section, sheets: DrumSheet[] | undefined) {
  if (sheets?.length) section.sheets = sheets;
  else delete section.sheets;
}
/** A section's length and scores, to work from once new counts have moved them. */
const musicOf = (section: Section) => ({ bars: sectionBars(section), sheets: section.sheets });

/** Join a heading's scores with those of the section that has taken its words. The count has to
 * have grown to take in the heading's bars too, or there is nowhere to place them. */
function joinScores(
  chart: Chart,
  receiver: Section,
  own: ReturnType<typeof musicOf>,
  heading: ReturnType<typeof musicOf>,
  headingFirst: boolean,
) {
  const now = sectionBars(receiver);
  if (now === null || now <= (own.bars ?? 0)) {
    const silent = shiftPlaces(heading.sheets ?? [], null);
    setSheets(
      receiver,
      headingFirst ? mergeSheetLists(silent, own.sheets) : mergeSheetLists(own.sheets, silent),
    );
    return;
  }
  const [first, second] = headingFirst ? [heading, own] : [own, heading];
  // Rounding can leave the new count a bar out, so the second part is placed from the end.
  const shift = second.bars === null ? first.bars : Math.max(0, now - second.bars);
  const meters = barMeters(chart.content.sections, receiver.id, chart.content) ?? [];
  setSheets(
    receiver,
    mergeScores(first.sheets, second.sheets, { bars: first.bars, shift, meters }),
  );
}

/** Scores go with the bars that a heading's move has taken from one section to the other. */
function carryScores(
  upper: { section: Section; was: ReturnType<typeof musicOf> } | null,
  lower: { section: Section; was: ReturnType<typeof musicOf> },
) {
  const now = sectionBars(lower.section);
  const { bars } = lower.was;
  if (!bars || !now || bars === now) return;
  const moved = moveScores(
    upper?.was.sheets ?? [],
    lower.was.sheets ?? [],
    { upper: upper?.was.bars ?? 0, lower: bars },
    { upper: (upper?.was.bars && sectionBars(upper.section)) || 0, lower: now },
  );
  if (upper) setSheets(upper.section, moved.upper);
  setSheets(lower.section, moved.lower);
}

/**
 * Cut the lyrics at `lineIndex` (0..source.lines.length - 1) to start a new section.
 * - Inside an existing section: splits it into [start, lineIndex) and [lineIndex, end).
 * - Inside an unassigned region: creates [gapStart, lineIndex) (when gapStart < lineIndex)
 *   and [lineIndex, gapEnd).
 * Existing section metadata and all line-indexed cues are preserved untouched.
 */
export function cutAtLine(
  chart: Chart,
  lineIndex: number,
  options?: { barSuggester?: BarCountSuggester },
): string | null {
  return keepOwnWords(chart, () => cutAtLineInRanges(chart, lineIndex, options));
}
function cutAtLineInRanges(
  chart: Chart,
  lineIndex: number,
  options?: { barSuggester?: BarCountSuggester },
): string | null {
  const max = chart.source.lines.length;
  if (max === 0 || lineIndex < 0 || lineIndex >= max) return null;
  if (chart.content.sections.length >= 300) return null;

  ensureCutRanges(chart);
  const suggester = options?.barSuggester ?? defaultBarCountSuggester;
  const visible = cutSections(chart.content.sections);

  // Case 1: lineIndex falls strictly inside an existing section.
  for (const section of visible) {
    const range = section.lyricRange!;
    if (range.start < lineIndex && lineIndex < range.end) {
      const oldEnd = range.end;
      const bars = sectionBars(section) ?? 0;
      const { sheets } = section;
      range.end = lineIndex;
      section.boundaryLocked = true;
      const created = makeCutSection(chart.source, lineIndex, oldEnd, suggester, chart);
      const rawIndex = chart.content.sections.indexOf(section);
      chart.content.sections.splice(rawIndex + 1, 0, created);
      applySuggestedRoles(chart, new Set([created.id]));
      syncChartRanges(chart);
      if (!options?.barSuggester) applyAutoTimingToChart(chart, { spotGaps: false });
      // A shorter count has given its last bars to the new section, and their scores go too.
      const left = sectionBars(section);
      if (sheets && left && left < bars) {
        const { first, second } = cutScores(sheets, left);
        const count = sectionBars(created);
        setSheets(section, first);
        setSheets(
          created,
          second.map((s) => ({ ...s, playsFrom: carryPlace(s, bars - left, count) })),
        );
      }
      return created.id;
    }
  }

  // Case 2: lineIndex falls inside an unassigned gap.
  const segments = buildCutSegments(chart.content.sections, chart.source);
  const gap = segments.find(
    (seg): seg is { kind: 'unassigned'; start: number; end: number } =>
      seg.kind === 'unassigned' && lineIndex >= seg.start && lineIndex < seg.end,
  );
  if (!gap) return null;

  // Find where in chart.content.sections to insert (just before the first section whose start >= gap.end).
  const nextSection = visible.find((sec) => sec.lyricRange!.start >= gap.end);
  const insertAt = nextSection
    ? chart.content.sections.indexOf(nextSection)
    : chart.content.sections.length;

  const createdIds = new Set<string>();
  const toInsert: Section[] = [];

  if (lineIndex > gap.start) {
    if (chart.content.sections.length + 2 > 300) return null;
    const upper = makeCutSection(chart.source, gap.start, lineIndex, suggester, chart);
    const lower = makeCutSection(chart.source, lineIndex, gap.end, suggester, chart);
    toInsert.push(upper, lower);
    createdIds.add(upper.id);
    createdIds.add(lower.id);
  } else {
    const single = makeCutSection(chart.source, gap.start, gap.end, suggester, chart);
    toInsert.push(single);
    createdIds.add(single.id);
  }

  chart.content.sections.splice(insertAt, 0, ...toInsert);
  applySuggestedRoles(chart, createdIds);
  syncChartRanges(chart);
  if (!options?.barSuggester) applyAutoTimingToChart(chart, { spotGaps: false });
  return toInsert.at(-1)!.id;
}

/**
 * Remove a section heading and merge its lyrics into the neighbouring section without
 * creating unassigned lyrics or disturbing the receiving section's metadata or cues.
 * - For index > 0: folds lyrics up into the section above.
 * - For index === 0: folds lyrics into the next section (or deletes if lyric-free).
 * Drum sheets move with the lyrics; a cue row or a lone lyric-free section has no recipient,
 * so its sheets go with it (compare `contentSheetIds` to warn and offer Undo).
 */
export function removeSectionHeading(chart: Chart, sectionId: string): boolean {
  return keepOwnWords(chart, () => removeSectionHeadingInRanges(chart, sectionId));
}
function removeSectionHeadingInRanges(chart: Chart, sectionId: string): boolean {
  const direct = chart.content.sections.find((section) => section.id === sectionId);
  if (!direct || direct.candidate) return false;
  if (direct.cue) {
    const rawIdx = chart.content.sections.indexOf(direct);
    if (rawIdx >= 0) chart.content.sections.splice(rawIdx, 1);
    return true;
  }

  ensureCutRanges(chart);
  const visible = cutSections(chart.content.sections);
  const index = visible.findIndex((section) => section.id === sectionId);
  if (index < 0) return false;

  const target = visible[index];
  const tRange = target.lyricRange!;
  const hasLyrics = tRange.end > tRange.start;
  const receiver = visible[index > 0 ? index - 1 : 1];
  const own = receiver && musicOf(receiver);

  if (index > 0) {
    const upper = receiver;
    const uRange = upper.lyricRange!;
    if (hasLyrics) {
      upper.lyricRange =
        uRange.start === uRange.end
          ? { start: tRange.start, end: tRange.end }
          : {
              start: Math.min(uRange.start, tRange.start),
              end: Math.max(uRange.end, tRange.end),
            };
    }
    upper.boundaryLocked = true;
  } else if (visible.length > 1) {
    const next = receiver;
    const nRange = next.lyricRange!;
    if (hasLyrics) {
      next.lyricRange =
        nRange.start === nRange.end
          ? { start: tRange.start, end: tRange.end }
          : {
              start: Math.min(tRange.start, nRange.start),
              end: Math.max(tRange.end, nRange.end),
            };
    }
    next.boundaryLocked = true;
  } else if (hasLyrics) {
    // Sole lyric-bearing section has no neighbour to merge into.
    return false;
  }

  recordDismissedSpot(chart, target);
  const rawIndex = chart.content.sections.indexOf(target);
  if (rawIndex >= 0) chart.content.sections.splice(rawIndex, 1);
  syncChartRanges(chart);
  applyAutoTimingToChart(chart, { spotGaps: false });
  // The section absorbing the lyrics takes the heading's music too, in reading order.
  if (receiver) joinScores(chart, receiver, own, musicOf(target), index === 0);
  return true;
}

/** Check whether a section's header/top boundary (or cue/lyric-free row) can move up or down. */
export function canMoveBoundary(
  sections: readonly Section[],
  source: LyricSource,
  sectionId: string,
): { up: boolean; down: boolean } {
  const allVisible = sections.filter((section) => !section.candidate);
  const rowIndex = allVisible.findIndex((section) => section.id === sectionId);
  if (rowIndex < 0) return { up: false, down: false };
  const row = allVisible[rowIndex];
  if (row.cue) {
    return { up: rowIndex > 0, down: rowIndex < allVisible.length - 1 };
  }

  const visible = cutSections(sections);
  const index = visible.findIndex((section) => section.id === sectionId);
  if (index < 0) return { up: false, down: false };

  const current = visible[index];
  const upper = index > 0 ? visible[index - 1] : undefined;
  const lower = index < visible.length - 1 ? visible[index + 1] : undefined;
  const curRange = sectionLineRange(current, source) ?? { start: 0, end: 0 };
  const upperRange = upper ? (sectionLineRange(upper, source) ?? { start: 0, end: 0 }) : null;
  const lowerRange = lower ? (sectionLineRange(lower, source) ?? { start: 0, end: 0 }) : null;

  const curEmpty = curRange.end <= curRange.start;
  const upperEmpty = Boolean(upper && upperRange && upperRange.end <= upperRange.start);
  const lowerEmpty = Boolean(lower && lowerRange && lowerRange.end <= lowerRange.start);

  const prevEnd = upperRange ? upperRange.end : 0;
  const hasGapAbove = curRange.start > prevEnd;
  const upperHasLines = Boolean(upperRange && upperRange.end > upperRange.start);
  const up = hasGapAbove || upperHasLines || (curEmpty && upperEmpty);
  const down = Boolean(upper && !curEmpty) || (curEmpty && lowerEmpty);

  return { up, down };
}

/**
 * Move a section's header/top boundary up or down by one lyric line without disturbing metadata or cues.
 * - For cue rows or adjacent lyric-free sections: swaps their order cleanly.
 * - 'up': moves the header up one line (pulling the line above into `sectionId`).
 * - 'down': moves the header down one line (leaving `sectionId`'s first line in the section above).
 */
export function moveBoundary(chart: Chart, sectionId: string, direction: 'up' | 'down'): boolean {
  return keepOwnWords(chart, () => moveBoundaryInRanges(chart, sectionId, direction));
}
function moveBoundaryInRanges(chart: Chart, sectionId: string, direction: 'up' | 'down'): boolean {
  const allVisible = chart.content.sections.filter((section) => !section.candidate);
  const rowIndex = allVisible.findIndex((section) => section.id === sectionId);
  if (rowIndex < 0) return false;
  const targetRow = allVisible[rowIndex];
  if (targetRow.cue) {
    const swapIdx = direction === 'up' ? rowIndex - 1 : rowIndex + 1;
    const neighbor = allVisible[swapIdx];
    if (!neighbor) return false;
    const rawA = chart.content.sections.indexOf(targetRow);
    const rawB = chart.content.sections.indexOf(neighbor);
    chart.content.sections[rawA] = neighbor;
    chart.content.sections[rawB] = targetRow;
    return true;
  }

  ensureCutRanges(chart);
  const visible = cutSections(chart.content.sections);
  const index = visible.findIndex((section) => section.id === sectionId);
  if (index < 0) return false;

  const current = visible[index];
  const upper = index > 0 ? visible[index - 1] : undefined;
  const lower = index < visible.length - 1 ? visible[index + 1] : undefined;
  const curRange = current.lyricRange!;
  const curEmpty = curRange.end <= curRange.start;
  const before = {
    upper: upper ? { section: upper, was: musicOf(upper) } : null,
    lower: { section: current, was: musicOf(current) },
  };

  if (direction === 'down') {
    if (curEmpty && lower && lower.lyricRange!.end <= lower.lyricRange!.start) {
      const rawA = chart.content.sections.indexOf(current);
      const rawB = chart.content.sections.indexOf(lower);
      chart.content.sections[rawA] = lower;
      chart.content.sections[rawB] = current;
      return true;
    }
    if (!upper || curEmpty) return false;
    const uRange = upper.lyricRange!;
    const movedLine = curRange.start;
    curRange.start = movedLine + 1;
    if (uRange.end === movedLine) {
      if (uRange.start === uRange.end) {
        uRange.start = movedLine;
        uRange.end = movedLine + 1;
      } else {
        uRange.end = movedLine + 1;
      }
    }
    upper.boundaryLocked = true;
    current.boundaryLocked = true;
    syncChartRanges(chart);
    applyAutoTimingToChart(chart, { spotGaps: false });
    carryScores(before.upper, before.lower);
    return true;
  }

  // direction === 'up'
  const uRange = upper?.lyricRange;
  if (curEmpty && upper && uRange && uRange.end <= uRange.start && curRange.start <= uRange.end) {
    const rawA = chart.content.sections.indexOf(current);
    const rawB = chart.content.sections.indexOf(upper);
    chart.content.sections[rawA] = upper;
    chart.content.sections[rawB] = current;
    return true;
  }
  const prevEnd = uRange ? uRange.end : 0;
  if (curRange.start > prevEnd) {
    const pulled = curRange.start - 1;
    if (curRange.start === curRange.end) {
      curRange.start = pulled;
      curRange.end = pulled + 1;
    } else {
      curRange.start = pulled;
    }
    current.boundaryLocked = true;
    syncChartRanges(chart);
    applyAutoTimingToChart(chart, { spotGaps: false });
    carryScores(before.upper, before.lower);
    return true;
  }

  if (!upper || !uRange || uRange.end <= uRange.start) return false;
  const pulled = uRange.end - 1;
  uRange.end = pulled;
  if (curRange.start === curRange.end) {
    curRange.start = pulled;
    curRange.end = pulled + 1;
  } else {
    curRange.start = pulled;
  }
  upper.boundaryLocked = true;
  current.boundaryLocked = true;
  syncChartRanges(chart);
  applyAutoTimingToChart(chart, { spotGaps: false });
  carryScores(before.upper, before.lower);
  return true;
}

/** Insert a lyric-free section (e.g. Intro, Instrumental, Solo, Outro) or standalone cue at the given index. */
export function insertEmptyCutSection(
  chart: Chart,
  options?: { atIndex?: number; role?: Role; bars?: number | null; cue?: boolean; note?: string },
): string | null {
  return keepOwnWords(chart, () => insertEmptyCutSectionInRanges(chart, options));
}
function insertEmptyCutSectionInRanges(
  chart: Chart,
  options?: { atIndex?: number; role?: Role; bars?: number | null; cue?: boolean; note?: string },
): string | null {
  if (chart.content.sections.length >= 300) return null;
  ensureCutRanges(chart);
  const allVisible = chart.content.sections.filter((section) => !section.candidate);
  const targetVisibleIdx = clamp(options?.atIndex ?? allVisible.length, 0, allVisible.length);
  const nextVisible =
    targetVisibleIdx < allVisible.length ? allVisible[targetVisibleIdx] : undefined;
  const insertRaw = nextVisible
    ? chart.content.sections.indexOf(nextVisible)
    : chart.content.sections.length;

  if (options?.cue) {
    const section = newSection('', 'unknown', []);
    section.cue = true;
    section.bars = null;
    section.expression = options.note?.trim() || undefined;
    section.locked = true;
    section.boundaryLocked = true;
    section.evidence = '';
    chart.content.sections.splice(insertRaw, 0, section);
    return section.id;
  }

  // Determine lyric range anchor from neighbouring non-cue sections around insertRaw.
  const beforeSections = chart.content.sections.slice(0, insertRaw).filter(isCutSection);
  const afterSections = chart.content.sections.slice(insertRaw).filter(isCutSection);
  const prev = beforeSections.at(-1);
  const next = afterSections[0];
  const anchor = prev ? prev.lyricRange!.end : next ? next.lyricRange!.start : 0;

  const role = options?.role ?? 'instrumental';
  const section = newSection('', role, []);
  section.lyricRange = { start: anchor, end: anchor };
  section.titleMode = 'auto';
  section.locked = true;
  section.boundaryLocked = true;
  section.evidence = '';
  const bars = options?.bars === undefined ? DEFAULT_CUT_BARS : options.bars;
  section.bars = bars;
  section.barsAuto = options?.bars === undefined;

  chart.content.sections.splice(insertRaw, 0, section);
  syncChartRanges(chart);
  return section.id;
}

const CUE_PLACEMENT_ORDER: Record<LyricCue['placement'], number> = {
  before: 0,
  end: 1,
  after: 2,
};

/** Canonicalize a cue's slot so gaps between lines always use `(prevLine, 'after')`, reserving `'before'` for line 0. */
export function canonicalCueSlot(
  line: number,
  placement: LyricCue['placement'],
): { line: number; placement: LyricCue['placement'] } {
  if (placement === 'before' && line > 0) {
    return { line: line - 1, placement: 'after' };
  }
  return { line, placement };
}

/**
 * Normalize, deduplicate, and sort written lyric cues against the current source line count.
 * Cues meeting in one slot join their text and keep both sheet lists in order; a music-only
 * cue keeps its sheets under the fallback caption.
 */
export function normalizeLyricCues(
  cues: readonly LyricCue[] | undefined,
  lineCount: number,
): LyricCue[] {
  if (!cues?.length || lineCount <= 0) return [];
  const bySlot = new Map<string, LyricCue>();
  for (const raw of cues) {
    const sheets = raw.sheets?.length ? raw.sheets : undefined;
    const text = raw.text.trim() || (sheets ? MUSIC_CUE_TEXT : '');
    if (!text || raw.line < 0 || raw.line >= lineCount) continue;
    const slot = canonicalCueSlot(raw.line, raw.placement);
    if (slot.line < 0 || slot.line >= lineCount) continue;
    const key = `${slot.line}:${slot.placement}`;
    const existing = bySlot.get(key);
    if (!existing) {
      const cue: LyricCue = {
        line: slot.line,
        placement: slot.placement,
        text: text.slice(0, 300),
      };
      if (sheets) cue.sheets = [...sheets];
      bySlot.set(key, cue);
      continue;
    }
    if (existing.text !== text) existing.text = `${existing.text} · ${text}`.slice(0, 300);
    if (sheets) existing.sheets = mergeSheetLists(existing.sheets, sheets);
  }
  return [...bySlot.values()].sort(
    (a, b) =>
      a.line - b.line || CUE_PLACEMENT_ORDER[a.placement] - CUE_PLACEMENT_ORDER[b.placement],
  );
}

/**
 * Insert or update a written lyric cue on `chart.content.lyricCues`. Omitted `sheets` keep the
 * slot's music and `[]` removes it. Empty text deletes the slot only when no music remains;
 * otherwise the cue keeps the fallback caption.
 */
export function upsertLyricCue(chart: Chart, cue: LyricCue): void {
  const lineCount = chart.source.lines.length;
  if (lineCount <= 0 || cue.line < 0 || cue.line >= lineCount) return;
  const slot = canonicalCueSlot(cue.line, cue.placement);
  const inSlot = (item: LyricCue) => {
    const itemSlot = canonicalCueSlot(item.line, item.placement);
    return itemSlot.line === slot.line && itemSlot.placement === slot.placement;
  };
  const current = chart.content.lyricCues ?? [];
  const existing = current.filter((item) => !inSlot(item));
  const sheets =
    cue.sheets ??
    current
      .filter(inSlot)
      .reduce<DrumSheet[] | undefined>(
        (list, item) => mergeSheetLists(list, item.sheets),
        undefined,
      );
  const trimmed = cue.text.trim().slice(0, 300) || (sheets?.length ? MUSIC_CUE_TEXT : '');
  if (trimmed) {
    const next: LyricCue = { line: slot.line, placement: slot.placement, text: trimmed };
    if (sheets?.length) {
      next.sheets = structuredClone(sheets);
      // A sheet already owned elsewhere in the chart takes a fresh ID here.
      ensureUniqueSheetIds(
        { sections: [], lyricCues: [next] },
        contentSheetIds({ sections: chart.content.sections, lyricCues: existing }),
      );
    }
    existing.push(next);
  }
  const normalized = normalizeLyricCues(existing, lineCount);
  if (normalized.length) chart.content.lyricCues = normalized;
  else delete chart.content.lyricCues;
}

/** Remove a written lyric cue, and any music on it, at the given line and placement slot. */
export function removeLyricCue(chart: Chart, line: number, placement: LyricCue['placement']): void {
  if (!chart.content.lyricCues?.length) return;
  const slot = canonicalCueSlot(line, placement);
  const remaining = chart.content.lyricCues.filter((item) => {
    const itemSlot = canonicalCueSlot(item.line, item.placement);
    return !(itemSlot.line === slot.line && itemSlot.placement === slot.placement);
  });
  const normalized = normalizeLyricCues(remaining, chart.source.lines.length);
  if (normalized.length) chart.content.lyricCues = normalized;
  else delete chart.content.lyricCues;
}

/**
 * Resolve written lyric cues attached to source lines belonging to `section`.
 * When `pinnedOnly` is true (chart view), only cues whose associated lyric line is
 * pinned on `section` are included.
 */
export function lyricCuesForSection(
  cues: readonly LyricCue[] | undefined,
  section: Section,
  source: LyricSource,
  options?: { pinnedOnly?: boolean },
): LyricCue[] {
  if (!cues?.length || section.cue || section.candidate || !source.lines.length) return [];
  const pinnedOnly = Boolean(options?.pinnedOnly);
  const pinnedIds = pinnedOnly ? new Set(section.cueIds) : null;
  if (pinnedOnly && !pinnedIds?.size) return [];

  const lineIndices = new Set<number>();
  const range = sectionLineRange(section, source);
  if (range) {
    for (let i = range.start; i < range.end; i++) {
      if (!pinnedIds || pinnedIds.has(source.lines[i].id)) lineIndices.add(i);
    }
  } else if (section.lines.length) {
    const byId = new Map(source.lines.map((line, index) => [line.id, index]));
    for (const line of section.lines) {
      if (pinnedIds && !pinnedIds.has(line.id)) continue;
      const idx = byId.get(line.id);
      if (idx !== undefined) lineIndices.add(idx);
    }
  }
  if (!lineIndices.size) return [];
  return normalizeLyricCues(
    cues.filter((cue) => {
      const slot = canonicalCueSlot(cue.line, cue.placement);
      return lineIndices.has(slot.line);
    }),
    source.lines.length,
  );
}

/** Clear all cuts, pinned lines, and lyric cues on the chart so the user can start again cleanly. */
export function clearAllCuts(chart: Chart): void {
  chart.content.pinnedLines = [];
  delete chart.content.cueLines;
  delete chart.content.lyricCues;
  chart.content.sections = [];
  chart.reviewed = true;
}

/** Unpin every lyric line, in the whole song and in section copies. Written cues stay. */
export function unpinAllLyrics(chart: Chart): void {
  chart.content.pinnedLines = [];
  delete chart.content.cueLines;
  for (const section of chart.content.sections) section.cueIds = [];
}

/**
 * Replace chart sections with a fresh structure detection, clearing stale pinned lines and lyric
 * cues. Each new section's first lyric is pinned, as detection leaves it. `keepCues` is for a
 * first detection (the Find sections chip): written cues made on the lyrics beforehand still point
 * at the same source lines, so they stay.
 */
export function applyRedetectedSections(
  chart: Chart,
  sections: Section[],
  sourceKey: string,
  { keepCues = false }: { keepCues?: boolean } = {},
): void {
  const lyricCues = keepCues ? chart.content.lyricCues : undefined;
  chart.analysisBaseline = { sourceKey, sections: structuredClone(sections) };
  chart.content.sections = structuredClone(sections);
  pinDetectedLines(chart);
  chart.content.pinnedLines ??= [];
  delete chart.content.lyricCues;
  chart.content.dismissedSpots = undefined;
  chart.reviewed = true;
  chart.view = 'chart';
  if (lyricCues?.length) chart.content.lyricCues = lyricCues;
}

/**
 * The first detection on opening a chart under Find sections: Automatically. An untouched
 * bootstrap takes the analysis as its baseline; a chart with no sections is detected as the
 * Find sections chip does, keeping written cues but no older pins. Returns false, changing
 * nothing, when the chart no longer waits for a detection of `sourceKey`.
 */
export function applyDetectionOnOpen(
  chart: Chart,
  sections: Section[],
  sourceKey: string,
): boolean {
  if (
    chart.view === 'lyrics' ||
    chart.workspace ||
    sourceAnalysisKey(chart.source) !== sourceKey ||
    hasAnalysisBaseline(chart)
  )
    return false;
  if (!chart.reviewed) {
    const empty = chart.content.sections.length === 0;
    if (empty)
      chart.content.sections = [
        newSection('Section A', 'unknown', structuredClone(chart.source.lines)),
      ];
    if (isUntouchedLyricStart(chart)) {
      captureAnalysis(chart, sections, sourceKey, contentHash(chart.content.sections));
      chart.view = 'chart';
      return true;
    }
    if (empty) chart.content.sections = [];
  }
  if (
    !chart.content.sections.every((section) => section.candidate) &&
    !isUntouchedLyricStart(chart)
  )
    return false;
  applyRedetectedSections(chart, sections, sourceKey, { keepCues: true });
  return true;
}

/**
 * Find lyrics. With `sections` (a detection of the new words) on a sectioned chart, they replace
 * its sections, which no longer fit, with their pins and written cues; the new lines take fresh
 * IDs, as positional parser IDs could belong to other words in an open editor. Otherwise pins and
 * written cues follow their lines into the new words, and `sections` are the chart's first
 * detection. Either way the written cues that are gone are returned so the UI can say so.
 */
export function applyFoundLyrics(
  chart: Chart,
  source: LyricSource,
  sections: Section[] | null,
): { droppedCues: LyricCue[] } {
  const original = chart.originalSource;
  const leaving = leavingLrclibLines(chart);
  const replace = sections !== null && chart.content.sections.length > 0;
  let droppedCues: LyricCue[];
  let lines: LyricLine[];
  if (replace) {
    droppedCues = structuredClone(chart.content.lyricCues ?? []);
    lines = source.lines.map((line) => ({ ...line, id: `lyric-${uid()}` }));
  } else {
    // An edition with no words (an instrumental) leaves every section holding its own words.
    if (!source.lines.length) {
      for (const section of chart.content.sections) delete section.lyricRange;
    }
    droppedCues = remapLyricsAndCues(chart, source).droppedCues;
    lines = chart.source.lines;
  }
  chart.source = { ...source, lines };
  if (sections) {
    const ids = new Map(source.lines.map((line, i) => [line.id, lines[i].id]));
    chart.content.sections = structuredClone(sections).map((section) => ({
      ...section,
      lines: section.lines.map((line) => ({ ...line, id: ids.get(line.id) ?? line.id })),
      cueIds: section.cueIds.map((id) => ids.get(id) ?? id),
    }));
    delete chart.content.pinnedLines;
    delete chart.content.cueLines;
    if (replace) delete chart.content.lyricCues;
    migrateChartPinnedLines(chart);
    chart.content.dismissedSpots = undefined;
    chart.analysisBaseline = {
      sourceKey: sourceAnalysisKey(chart.source),
      sections: structuredClone(chart.content.sections),
    };
    chart.workspace = null;
    chart.reviewed = true;
    // New sections show in the chart; with none added, the reader stays where it was.
    if (chart.view !== 'lyrics') chart.view = 'chart';
  }
  chart.originalSource = original ?? structuredClone(chart.source);
  chart.pastLyrics = keptPastLines(chart, leaving);
  // A chart's first lyrics have no past.
  if (!original && !chart.pastLyrics.length) delete chart.pastLyrics;
  return { droppedCues };
}

/** Copy a section's metadata (type, bars, timing, notes and music) for pasting into another section. */
export function copySectionMetadata(section: Section, fromLabel: string): SectionMetadataClipboard {
  return {
    role: section.role,
    name: section.name,
    titleMode: section.titleMode,
    bars: section.bars,
    barsAuto: section.barsAuto,
    expression: section.expression,
    notes: section.notes,
    sheets: structuredClone(section.sheets ?? []),
    bpm: section.bpm,
    bpmScope: section.bpmScope,
    meter: section.meter,
    meterScope: section.meterScope,
    changeScope: section.changeScope,
    tempoUnit: section.tempoUnit,
    changes: structuredClone(section.changes),
    pickupBeats: section.pickupBeats,
    vocalDelayBeats: section.vocalDelayBeats,
    fermata: section.fermata,
    fermataCountIn: section.fermataCountIn,
    fromLabel,
  };
}

/**
 * Paste copied metadata into a target section without modifying its lyric range or cues.
 * Copied music replaces the target's sheets under fresh IDs, keeping any links to Sheet Music.
 * `editChart` then drops a link whose score has changed since the copy.
 */
export function pasteSectionMetadata(target: Section, clipboard: SectionMetadataClipboard): void {
  target.role = clipboard.role;
  target.titleMode = clipboard.titleMode ?? 'auto';
  target.name = clipboard.titleMode === 'custom' ? clipboard.name : '';
  target.bars = clipboard.fermata ? null : clipboard.bars;
  target.barsAuto = false;
  target.barsConfident = undefined;
  target.expression = clipboard.fermata ? undefined : clipboard.expression;
  if (clipboard.fermata) {
    target.fermata = true;
    if (clipboard.fermataCountIn) target.fermataCountIn = true;
    else delete target.fermataCountIn;
    delete target.fermataUntil;
  } else {
    delete target.fermata;
    delete target.fermataUntil;
    delete target.fermataCountIn;
  }
  target.notes = clipboard.notes;
  if (clipboard.bpm !== undefined) {
    target.bpm = clipboard.bpm;
    target.bpmScope = clipboard.bpmScope;
    target.pickupBeats = clipboard.pickupBeats;
    target.vocalDelayBeats = clipboard.vocalDelayBeats;
  }
  if (clipboard.meter !== undefined) {
    target.meter = clipboard.meter;
    target.meterScope = clipboard.meterScope;
    target.tempoUnit = clipboard.tempoUnit;
  }
  if (clipboard.changes) {
    target.changes = clipboard.changes.map((change) => ({ ...change, id: uid() }));
    target.changeScope = clipboard.changeScope;
  }
  if (clipboard.sheets?.length) target.sheets = copySheets(clipboard.sheets);
  else if (clipboard.sheets) delete target.sheets;
  target.locked = true;
}

/**
 * Stamp a pre-created Quick Input section onto the Cut page at `lineIndex` (or as lyric-free
 * when `lineIndex === null`), preserving its metadata verbatim.
 */
export function stampQuickSection(
  chart: Chart,
  template: Section,
  lineIndex: number | null,
): string | null {
  return keepOwnWords(chart, () => stampQuickSectionInRanges(chart, template, lineIndex));
}
function stampQuickSectionInRanges(
  chart: Chart,
  template: Section,
  lineIndex: number | null,
): string | null {
  if (chart.content.sections.length >= 300) return null;
  ensureCutRanges(chart);
  const placed = structuredClone(template);
  placed.boundaryLocked = true;
  placed.locked = true;
  if (placed.bars === null && !placed.expression) {
    placed.bars = DEFAULT_CUT_BARS;
    placed.barsAuto = true;
  }

  const visible = cutSections(chart.content.sections);

  if (lineIndex === null) {
    const last = visible.at(-1);
    const anchor = last ? last.lyricRange!.end : 0;
    placed.lyricRange = { start: anchor, end: anchor };
    chart.content.sections.push(placed);
    syncChartRanges(chart);
    return placed.id;
  }

  const max = chart.source.lines.length;
  if (lineIndex < 0 || lineIndex >= max) return null;

  // Splitting an existing placed section.
  for (const section of visible) {
    const range = section.lyricRange!;
    if (range.start < lineIndex && lineIndex < range.end) {
      const oldEnd = range.end;
      range.end = lineIndex;
      placed.lyricRange = { start: lineIndex, end: oldEnd };
      const rawIndex = chart.content.sections.indexOf(section);
      chart.content.sections.splice(rawIndex + 1, 0, placed);
      syncChartRanges(chart);
      return placed.id;
    }
  }

  // Placing inside an unassigned span.
  const segments = buildCutSegments(chart.content.sections, chart.source);
  const gap = segments.find(
    (seg): seg is { kind: 'unassigned'; start: number; end: number } =>
      seg.kind === 'unassigned' && lineIndex >= seg.start && lineIndex < seg.end,
  );
  if (!gap) return null;

  const nextSection = visible.find((sec) => sec.lyricRange!.start >= gap.end);
  const insertAt = nextSection
    ? chart.content.sections.indexOf(nextSection)
    : chart.content.sections.length;
  placed.lyricRange = { start: lineIndex, end: gap.end };
  chart.content.sections.splice(insertAt, 0, placed);
  syncChartRanges(chart);
  return placed.id;
}

// Pure symbols such as ♪ still identify a line, even without searchable words.
const matchText = (line: LyricLine) => normalizeLine(line.text) || line.text.trim();

function diceSimilarity(x: string, y: string): number {
  if (!x || !y) return 0;
  if (x === y) return 1;
  const xWords = x.split(' ').filter(Boolean);
  const yWords = y.split(' ').filter(Boolean);
  // Count each word only as often as both lines hold it, so "hey" does not match "hey hey hey".
  const yCount = new Map<string, number>();
  for (const word of yWords) yCount.set(word, (yCount.get(word) ?? 0) + 1);
  let commonWords = 0;
  for (const word of xWords) {
    const count = yCount.get(word) ?? 0;
    if (count > 0) {
      commonWords++;
      yCount.set(word, count - 1);
    }
  }
  const wordScore = (2 * commonWords) / (xWords.length + yWords.length);
  if (wordScore >= 0.5) return wordScore;
  // Character bigram Dice handles typo fixes on short 1-2 word lines.
  const bigrams = (text: string) => {
    const list: string[] = [];
    for (let i = 0; i < text.length - 1; i++) list.push(text.slice(i, i + 2));
    return list;
  };
  const bx = bigrams(x);
  const by = bigrams(y);
  if (!bx.length || !by.length) return wordScore;
  const byCount = new Map<string, number>();
  for (const gram of by) byCount.set(gram, (byCount.get(gram) ?? 0) + 1);
  let shared = 0;
  for (const gram of bx) {
    const count = byCount.get(gram) ?? 0;
    if (count > 0) {
      shared++;
      byCount.set(gram, count - 1);
    }
  }
  return Math.max(wordScore, (2 * shared) / (bx.length + by.length));
}

/**
 * Match old lyric lines to new lyric lines using exact LCS anchors plus fuzzy similarity
 * within each gap. Returns oldIndex -> newIndex (or null when removed with no close match).
 */
export function matchLyricLineIndices(
  before: readonly LyricLine[],
  after: readonly LyricLine[],
): (number | null)[] {
  const beforeNorm = before.map(matchText);
  const afterNorm = after.map(matchText);

  const beforeCount = new Map<string, number>();
  const afterCount = new Map<string, number>();
  beforeNorm.forEach((text) => beforeCount.set(text, (beforeCount.get(text) ?? 0) + 1));
  afterNorm.forEach((text) => afterCount.set(text, (afterCount.get(text) ?? 0) + 1));
  const uncertainRepeat = (text: string) =>
    Math.max(beforeCount.get(text) ?? 0, afterCount.get(text) ?? 0) > 1 &&
    beforeCount.get(text) !== afterCount.get(text);

  const width = after.length + 1;
  const table = new Uint16Array((before.length + 1) * width);
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      table[i * width + j] =
        beforeNorm[i] && beforeNorm[i] === afterNorm[j] && !uncertainRepeat(beforeNorm[i])
          ? 1 + table[(i + 1) * width + j + 1]
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }

  const anchors: [number, number][] = [[-1, -1]];
  let i = 0;
  let j = 0;
  while (i < before.length && j < after.length) {
    if (beforeNorm[i] && beforeNorm[i] === afterNorm[j] && !uncertainRepeat(beforeNorm[i])) {
      anchors.push([i++, j++]);
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
      i++;
    } else {
      j++;
    }
  }
  anchors.push([before.length, after.length]);

  const mapping: (number | null)[] = Array(before.length).fill(null);
  for (let at = 1; at < anchors.length; at++) {
    const [leftOld, leftNew] = anchors[at - 1];
    const [rightOld, rightNew] = anchors[at];
    if (rightOld < before.length) mapping[rightOld] = rightNew;

    // Align the entire gap. A greedy exact match can steal the next
    // repetition when only the first occurrence was edited. Each accepted
    // pair is worth more than every possible similarity tie-break combined.
    const rows = rightOld - leftOld - 1;
    const columns = rightNew - leftNew - 1;
    if (!rows || !columns) continue;
    const bonus = Math.min(rows, columns) + 1;
    const directions = new Uint8Array(rows * columns);
    const match = 1,
      skipNew = 2,
      skipOld = 3;
    const scores = new Float64Array(columns + 1);
    for (let row = rows - 1; row >= 0; row--) {
      let diagonal = 0;
      const original = beforeNorm[leftOld + 1 + row];
      for (let col = columns - 1; col >= 0; col--) {
        const next = afterNorm[leftNew + 1 + col];
        const below = scores[col];
        const across = scores[col + 1];
        const similarity = diceSimilarity(original, next);
        const pair =
          similarity >= 0.55 ? bonus + diagonal + (original === next ? 1 : similarity * 0.99) : -1;
        const best = Math.max(pair, below, across);
        directions[row * columns + col] =
          best === pair ? match : best === across ? skipNew : skipOld;
        scores[col] = best;
        diagonal = below;
      }
    }
    let row = 0,
      col = 0;
    while (row < rows && col < columns) {
      const action = directions[row * columns + col];
      if (action === match) mapping[leftOld + 1 + row] = leftNew + 1 + col;
      if (action !== skipNew) row++;
      if (action !== skipOld) col++;
    }
  }

  return mapping;
}

/**
 * Carry sections' ranges, in order and never overlapping, onto new lines through a mapping of the
 * old ones. A range runs from its first surviving line to its last; one with none left is empty.
 * An empty one stays in front of the line that followed it, or at the end of the song.
 */
export function remapRanges(
  ranges: readonly LyricRange[],
  oldToNew: readonly (number | null)[],
  newCount: number,
): LyricRange[] {
  let cursor = 0;
  return ranges.map(({ start, end }) => {
    const kept = oldToNew.slice(start, end).filter((index) => index !== null);
    if (kept.length) {
      const from = clamp(kept[0], cursor, newCount);
      cursor = clamp(kept.at(-1)! + 1, from, newCount);
      return { start: from, end: cursor };
    }
    if (start === end) {
      const following =
        start < oldToNew.length ? oldToNew.slice(start).find((index) => index !== null) : newCount;
      cursor = clamp(following ?? cursor, cursor, newCount);
    }
    return { start: cursor, end: cursor };
  });
}

/**
 * Update chart.source with edited lyrics while remapping pinned lines, written lyric cues,
 * and every range-backed section's lyricRange. Any other section keeps its own copy of the
 * words: editing the whole song never refreshes it. A pin or cue is dropped only when its
 * line is removed with no close match. Returns any dropped written lyric cues so the UI can notify.
 */
export function remapLyricsAndCues(chart: Chart, parsed: LyricSource): { droppedCues: LyricCue[] } {
  migrateChartPinnedLines(chart);
  // Ranges are remapped in order, so a range that runs back into an earlier one (saved before
  // overlaps were refused) becomes an independent copy of the words it holds, rather than be
  // trimmed.
  const ranged: Section[] = [];
  for (const section of cutSections(chart.content.sections)) {
    if (!section.lyricRange) continue;
    const range = sectionLineRange(section, chart.source)!;
    const previous = ranged.at(-1);
    if (previous && range.start < sectionLineRange(previous, chart.source)!.end) {
      delete section.lyricRange;
      continue;
    }
    ranged.push(section);
  }
  const hasRanges = ranged.length > 0;

  const oldSource = chart.source;
  const oldLines = oldSource.lines;
  const newLines = parsed.lines;
  const oldToNew = matchLyricLineIndices(oldLines, newLines);

  // An unchanged line keeps its ID. A reworded one is matched for its pins and cues but takes a
  // new ID, so a section copy still holding the old words never picks up a cue on the new ones.
  const newIdByIndex = new Map<number, string>();
  oldToNew.forEach((newIndex, oldIndex) => {
    if (
      newIndex !== null &&
      !newIdByIndex.has(newIndex) &&
      oldLines[oldIndex].text === newLines[newIndex].text
    ) {
      newIdByIndex.set(newIndex, oldLines[oldIndex].id);
    }
  });
  // Parsed lines number their IDs by position, so an unmatched line (say, one inserted above)
  // could take the ID of a line that stays, or of a removed one a section copy still holds:
  // it takes an ID never used before.
  const taken = new Set<string>();
  const remappedLines: LyricLine[] = newLines.map((line, index) => {
    let id = newIdByIndex.get(index);
    if (id === undefined || taken.has(id)) id = `lyric-${uid()}`;
    taken.add(id);
    return { ...line, id };
  });

  // The remapped pins are always stored, even none: with no store, a local-only pin on a
  // section copy would be matched by its text to a line that only now appears in the source.
  const oldPins = extractPinnedLines(chart);
  const nextPins = new Set<number>();
  for (const oldIdx of oldPins) {
    const mapped = oldToNew[oldIdx];
    if (mapped !== null && mapped !== undefined) nextPins.add(mapped);
  }
  chart.content.pinnedLines = [...nextPins].sort((a, b) => a - b);
  delete chart.content.cueLines;

  // Remap written lyric cues and collect any whose line was removed with no close match.
  const droppedCues: LyricCue[] = [];
  if (chart.content.lyricCues?.length) {
    const surviving: LyricCue[] = [];
    // Imported after/before pairs share one gap. Move the same combined cue
    // the reader displays, even if a new line is inserted in that gap.
    for (const cue of normalizeLyricCues(chart.content.lyricCues, oldLines.length)) {
      const mapped = oldToNew[cue.line];
      if (mapped === null || mapped === undefined) {
        droppedCues.push(structuredClone(cue));
      } else {
        surviving.push({ ...cue, line: mapped });
      }
    }
    const normalized = normalizeLyricCues(surviving, remappedLines.length);
    if (normalized.length) chart.content.lyricCues = normalized;
    else delete chart.content.lyricCues;
  }

  if (hasRanges) {
    const oldRanges = ranged.map((section) => sectionLineRange(section, oldSource)!);
    remapRanges(oldRanges, oldToNew, remappedLines.length).forEach((range, index) => {
      ranged[index].lyricRange = range;
    });
  }

  // Past the first edition, the untouched record is nowhere else: once a line is edited out of the
  // song, only this tells a copy's words from typed ones.
  const leaving =
    chart.originalSource &&
    isLrclibSource(oldSource) &&
    !isSameRecord(chart.originalSource, oldSource)
      ? leavingLrclibLines(chart)
      : null;
  chart.originalSource ??= structuredClone(oldSource);
  chart.source = {
    ...parsed,
    lines: remappedLines,
    permitted: oldSource.permitted || parsed.permitted,
    // Edited words are still that record's words: the ID stays with the attribution.
    ...(oldSource.lrclibId !== undefined && { lrclibId: oldSource.lrclibId }),
    attribution: oldSource.attribution || parsed.attribution,
    url: oldSource.url || parsed.url,
  };
  if (hasRanges) syncChartRanges(chart);
  if (leaving) chart.pastLyrics = keptPastLines(chart, leaving);
  return { droppedCues };
}

/**
 * Quiet, non-forcing signal that automatic sectioning may have struggled, so the Cut page
 * entry point can be offered more prominently without forcing it (songs like Bohemian Rhapsody
 * legitimately have many unlabelled sections).
 */
export function shouldOfferCutPrompt(chart: Chart): boolean {
  const lineCount = chart.source.lines.length;
  if (lineCount < 8) return false;
  if (isUntouchedLyricStart(chart)) return true;

  const visible = cutSections(chart.content.sections);
  if (visible.length === 0) return true;
  if (visible.length === 1 && lineCount >= 12) return true;

  const fallback = visible.some((section) =>
    section.evidence.toLowerCase().includes('too many competing repeat patterns'),
  );
  if (fallback) return true;

  const withLyrics = visible.filter(
    (section) => resolveSectionLines(section, chart.source).length > 0,
  );
  if (!withLyrics.length) return false;

  const unlabelledLow = withLyrics.filter(
    (section) => !section.locked && section.role === 'unknown' && section.confidence === 'low',
  );
  return withLyrics.length >= 2 && unlabelledLow.length / withLyrics.length >= 0.7;
}
