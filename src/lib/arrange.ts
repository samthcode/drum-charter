import {
  canAutoUpdateBars,
  computeSectionBarSuggestions,
  computeSectionSpans,
  recordDismissedSpot,
  sectionLyricLines,
} from './bar-detection';
import { sectionBars } from './bar-count';
import { cutSections, migrateChartPinnedLines, sectionLineRange, syncChartRanges } from './cut';
import { copySheets, uid, type Chart, type Section } from './model-core';
import { mergeScores, splitScores } from './score-placement';
import { sectionStart, sectionTimings, secondsInBars } from './section-tempo';
import { barText, insertSheetLine, sheetLines } from './sheet';
import { songTempo, timingOptions } from './song-tempo';
import { sameTempo, type Tempo } from './tempo-unit';

/**
 * Whole-section edits from the section sheet, shared by Chart and Cut. Words stay where they are
 * sung: a section takes its details with it, and only `removeSection` leaves lyrics out of the
 * chart. Nothing here re-estimates a section it did not touch.
 */

const find = (chart: Chart, id: string) => chart.content.sections.find((s) => s.id === id);
const sings = (section: Section) => section.lines.length > 0;

/** Lyric-free sections sit on the seam between their neighbours' words. */
function settle(chart: Chart) {
  let end = 0;
  for (const section of cutSections(chart.content.sections)) {
    if (sings(section)) end = section.lyricRange?.end ?? end;
    else if (section.lyricRange) section.lyricRange = { start: end, end };
  }
  syncChartRanges(chart);
}

/** Restate the tempo a later section had, if an edit above it took that tempo away. */
export function keepTempo(chart: Chart, id: string | undefined, before: Tempo | undefined) {
  const section = id && find(chart, id);
  if (!section || !before) return;
  const now = sectionStart(chart.content.sections, section.id, songTempo(chart.content));
  if (now.meter !== before.meter) section.meter = before.meter;
  if (now.bpm !== before.bpm && before.bpm) section.bpm = before.bpm;
  if (now.meter !== before.meter || !sameTempo(now, before)) {
    if (before.unit) section.tempoUnit = before.unit;
    else delete section.tempoUnit;
  }
}

/** Fresh estimates for these sections only, where they are still automatic. */
function estimate(chart: Chart, ids: string[], duration?: number | null) {
  const { sections } = chart.content;
  for (const { sectionId, snap } of computeSectionBarSuggestions(
    sections,
    chart.source,
    timingOptions(chart.content, duration),
  )) {
    const section = ids.includes(sectionId) && find(chart, sectionId);
    if (!section || !canAutoUpdateBars(section)) continue;
    section.bars = snap.bars;
    section.barsAuto = true;
    section.barsConfident = snap.confident;
  }
}

export function addSection(chart: Chart, beside: string, position: 'above' | 'below') {
  return insertSheetLine(chart.content.sections, beside, position)?.id ?? null;
}

/** The same details again, straight after. Its words belong to the first one. */
export function duplicateSection(chart: Chart, id: string): string | null {
  const { sections } = chart.content;
  const original = find(chart, id);
  if (!original || sections.length >= 300) return null;
  const copy: Section = {
    ...structuredClone(original),
    id: uid(),
    lines: [],
    cueIds: [],
    changes: original.changes.map((change) => ({ ...structuredClone(change), id: uid() })),
    locked: true,
    boundaryLocked: true,
    provenance: 'manual',
    evidence: '',
  };
  if (original.sheets?.length) copy.sheets = copySheets(original.sheets);
  if (!copy.cue) copy.barsAuto = false;
  copy.barsConfident = undefined;
  delete copy.lyricRange;
  delete copy.spotKey;
  delete copy.pickupBeats;
  delete copy.vocalDelayBeats;
  sections.splice(sections.indexOf(original) + 1, 0, copy);
  return copy.id;
}

/** Whether a row has a neighbour to change places with. */
export function canMoveSection(sections: readonly Section[], id: string) {
  const rows = sheetLines(sections);
  const at = rows.findIndex((row) => row.id === id);
  return { up: at > 0, down: at >= 0 && at < rows.length - 1 };
}

/** Change places with the row above or below. Two sung sections leave their words in song order. */
export function moveSection(
  chart: Chart,
  id: string,
  direction: 'up' | 'down',
  duration?: number | null,
): boolean {
  migrateChartPinnedLines(chart);
  const { sections } = chart.content;
  const rows = sheetLines(sections);
  const at = rows.findIndex((row) => row.id === id);
  const row = rows[at];
  const other = rows[at + (direction === 'up' ? -1 : 1)];
  if (!row || !other) return false;
  const [a, b] = [sections.indexOf(row), sections.indexOf(other)];
  sections[a] = other;
  sections[b] = row;
  if (!row.cue && !other.cue && sings(row) && sings(other)) {
    const words = ({ lines, cueIds, lyricRange }: Section) => ({ lines, cueIds, lyricRange });
    const own = words(row);
    Object.assign(row, words(other));
    Object.assign(other, own);
    if (canAutoUpdateBars(row) && canAutoUpdateBars(other)) {
      const count = ({ bars, barsConfident }: Section) => ({ bars, barsConfident });
      const mine = count(row);
      Object.assign(row, count(other));
      Object.assign(other, mine);
    }
    settle(chart);
    estimate(chart, [row.id, other.id], duration);
  } else settle(chart);
  return true;
}

/** How many of a section's lines fall in its first `bars` bars. */
export function linesBefore(chart: Chart, id: string, bars: number, duration?: number | null) {
  const section = find(chart, id);
  const total = section && sectionBars(section);
  if (!section || !total) return 0;
  const lines = sectionLyricLines(section, chart.source);
  const { sections, bpm, meter, tempoUnit } = chart.content;
  const span = computeSectionSpans(
    sections,
    chart.source,
    timingOptions(chart.content, duration),
  ).get(id);
  const runs = sectionTimings(sections, bpm, meter || '4/4', tempoUnit).get(id)!.runs;
  if (span && runs[0].bpm && lines.every((line) => line.time != null)) {
    // A line sung just ahead of the new downbeat is its pickup.
    const seam = span.start + secondsInBars(runs, bars) - 30 / runs[0].bpm;
    const after = lines.findIndex((line) => line.time! >= seam);
    return after < 0 ? lines.length : after;
  }
  return Math.round((lines.length * bars) / total);
}

/** Make two sections of one, the first `bars` long. Returns the second. */
export function splitSection(
  chart: Chart,
  id: string,
  bars: number,
  duration?: number | null,
): string | null {
  const { sections } = chart.content;
  const first = find(chart, id);
  const total = first && sectionBars(first);
  if (!first || first.cue || !total || bars < 1 || bars >= total || sections.length >= 300)
    return null;
  migrateChartPinnedLines(chart);
  const words = linesBefore(chart, id, bars, duration);
  const range = sectionLineRange(first, chart.source);
  const { runs } = sectionTimings(
    sections,
    chart.content.bpm,
    chart.content.meter || '4/4',
    chart.content.tempoUnit,
  ).get(id)!;
  const at = runs.findLast((run) => run.offset <= bars)!;
  const second: Section = {
    ...structuredClone(first),
    id: uid(),
    notes: '',
    bpm: null,
    meter: '',
    lines: first.lines.slice(words),
    cueIds: first.cueIds.filter((cue) => first.lines.slice(words).some((l) => l.id === cue)),
    changes: first.changes
      .filter((change) => change.bar > bars + 1)
      .map((change) => ({ ...change, bar: change.bar - bars })),
    boundaryLocked: true,
    evidence: '',
  };
  for (const key of [
    'sheets',
    'spotKey',
    'pickupBeats',
    'vocalDelayBeats',
    'bpmScope',
    'meterScope',
    'tempoUnit',
    'expression',
  ] as const)
    delete second[key];
  // A tempo or metre for this section only covers both halves; one that carries on still does.
  if (first.bpmScope === 'section') Object.assign(second, { bpm: at.bpm, bpmScope: 'section' });
  if (first.meterScope === 'section')
    Object.assign(second, { meter: at.meter, meterScope: 'section' });
  const seam = first.changes.find((change) => change.bar === bars + 1);
  if (seam) {
    second.notes = seam.note;
    second.bpm ??= seam.bpm;
    second.meter ||= seam.meter;
  }
  if ((second.bpm || second.meter) && at.unit) second.tempoUnit = at.unit;
  first.changes = first.changes.filter((change) => change.bar <= bars);
  Object.assign(first, { bars, barsAuto: false, boundaryLocked: true });
  Object.assign(second, { bars: total - bars, barsAuto: false });
  for (const half of [first, second]) half.barsConfident = undefined;
  delete first.expression;
  if (first.sheets) {
    const scores = splitScores(first.sheets, bars);
    if (scores.first.length) first.sheets = scores.first;
    else delete first.sheets;
    if (scores.second.length) second.sheets = scores.second;
  }
  first.lines = first.lines.slice(0, words);
  first.cueIds = first.cueIds.filter((cue) => !second.cueIds.includes(cue));
  if (range) {
    first.lyricRange = { start: range.start, end: range.start + words };
    second.lyricRange = { start: range.start + words, end: range.end };
  }
  sections.splice(sections.indexOf(first) + 1, 0, second);
  settle(chart);
  return second.id;
}

/** The section a merge would take in: the next one, with no cue between. */
export function mergeTarget(sections: readonly Section[], id: string): Section | undefined {
  const rows = sheetLines(sections);
  const at = rows.findIndex((row) => row.id === id);
  const next = rows[at + 1];
  return at < 0 || rows[at].cue || next?.cue ? undefined : next;
}

/** Join the next section on to this one: bars, words, notes, music and any change of tempo. */
export function mergeWithNext(chart: Chart, id: string): boolean {
  const { sections, bpm, meter, tempoUnit } = chart.content;
  const first = find(chart, id);
  const second = mergeTarget(sections, id);
  if (!first || !second) return false;
  migrateChartPinnedLines(chart);
  const rows = sheetLines(sections);
  const after = rows[rows.indexOf(second) + 1];
  const timings = sectionTimings(sections, bpm, meter || '4/4', tempoUnit);
  const tempoAfter = after && timings.get(after.id)?.runs[0];
  const end = timings.get(first.id)!.runs.at(-1)!;
  const start = timings.get(second.id)!.runs[0];
  const bars = sectionBars(first);
  const total = sectionBars(second);

  if (bars !== null) {
    const change = {
      id: uid(),
      bar: bars + 1,
      bpm: sameTempo(start, end) || !start.bpm ? null : start.bpm,
      meter: start.meter === end.meter ? '' : start.meter,
      note: '',
      ...(start.unit && { tempoUnit: start.unit }),
    };
    if (change.bpm || change.meter) first.changes.push(change);
    first.changes.push(...second.changes.map((item) => ({ ...item, bar: item.bar + bars })));
  }
  const written = first.expression || second.expression || bars === null || total === null;
  if (barText(first) || barText(second)) {
    first.expression = written
      ? `${barText(first) || '?'} + ${barText(second) || '?'}`.slice(0, 400)
      : undefined;
    first.bars = bars !== null && total !== null ? bars + total : null;
  }
  const automatic = !written && canAutoUpdateBars(first) && canAutoUpdateBars(second);
  first.barsConfident =
    automatic && (first.barsConfident === false || second.barsConfident === false)
      ? false
      : undefined;
  first.barsAuto = automatic;

  if (first.role === 'unknown' && first.titleMode === 'auto') {
    const { role, name, titleMode } = second;
    Object.assign(first, { role, name, titleMode });
  }
  first.notes = [first.notes.trim(), second.notes.trim()]
    .filter((note, i, all) => note && all.indexOf(note) === i)
    .join('\n');
  first.sheets = mergeScores(first.sheets, second.sheets, bars);
  if (!first.sheets) delete first.sheets;
  first.highlight ??= second.highlight;

  const [a, b] = [first, second].map((s) => (sings(s) ? sectionLineRange(s, chart.source) : null));
  const joined = a && b ? (a.end === b.start ? { start: a.start, end: b.end } : null) : (a ?? b);
  if (joined && (a || !sings(first)) && (b || !sings(second))) first.lyricRange = joined;
  else if (sings(first) || sings(second)) delete first.lyricRange;
  first.lines = [...first.lines, ...second.lines];
  first.cueIds = [...first.cueIds, ...second.cueIds];
  first.boundaryLocked = true;
  sections.splice(sections.indexOf(second), 1);
  settle(chart);
  keepTempo(chart, after?.id, tempoAfter);
  return true;
}

/** Take a row out. Its words stay in the lyrics, outside any section. */
export function removeSection(chart: Chart, id: string): boolean {
  const { sections } = chart.content;
  const row = find(chart, id);
  if (!row) return false;
  migrateChartPinnedLines(chart);
  const rows = sheetLines(sections);
  const after = rows[rows.indexOf(row) + 1];
  const tempo = after && sectionStart(sections, after.id, songTempo(chart.content));
  recordDismissedSpot(chart, row);
  sections.splice(sections.indexOf(row), 1);
  settle(chart);
  keepTempo(chart, after?.id, tempo);
  return true;
}
