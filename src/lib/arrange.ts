import {
  canAutoUpdateBars,
  computeSectionBarSuggestions,
  computeSectionSpans,
  recordDismissedSpot,
  sectionLyricLines,
} from './bar-detection';
import { parseBarCount, sectionBars } from './bar-count';
import { cutSections, migrateChartPinnedLines, sectionLineRange, syncChartRanges } from './cut';
import type { DrumSheet } from './drums';
import { copySheets, uid, type Chart, type LyricSource, type Section } from './model-core';
import { followCount, LAST_BAR, mergeScores, splitScores, type ScoreSplit } from './score-moves';
import { scoreLength } from './score-placement';
import {
  barMeters,
  sectionTimings,
  secondsInBars,
  tempoPieces,
  type SectionTiming,
} from './section-tempo';
import { barText, insertSheetLine, sheetLines } from './sheet';
import { timingOptions } from './song-tempo';
import { writtenUnit, type Tempo } from './tempo-unit';

/**
 * Whole-section edits from the section sheet, shared by Chart and Cut. Words stay where they are
 * sung: a section takes its details with it, and only `removeSection` leaves lyrics out of the
 * chart. Nothing here re-estimates a section it did not touch.
 */

const find = (chart: Chart, id: string) => chart.content.sections.find((s) => s.id === id);
const sings = (section: Section) => section.lines.length > 0;

/** The song's lines a section holds word for word. Its own edited copy has none. */
function sungRange(section: Section, source: LyricSource) {
  const range = sings(section) ? sectionLineRange(section, source) : null;
  if (!range || section.lyricRange) return range;
  return section.lines.every((line, i) => line.text === source.lines[range.start + i].text)
    ? range
    : null;
}

/** Lyric-free sections sit on the seam between their neighbours' words. */
function settle(chart: Chart) {
  let end = 0;
  for (const section of cutSections(chart.content.sections)) {
    if (sings(section)) end = sectionLineRange(section, chart.source)?.end ?? end;
    else if (section.lyricRange) section.lyricRange = { start: end, end };
  }
  syncChartRanges(chart);
}

type Runs = SectionTiming['runs'];
/** The tempo and metre at every bar of every section, by section. */
export type SectionRuns = Map<string, Runs>;

const timingsOf = ({ content }: Chart) =>
  sectionTimings(content.sections, content.bpm, content.meter || '4/4', content.tempoUnit);
export function sectionRuns(chart: Chart): SectionRuns {
  return new Map([...timingsOf(chart)].map(([id, { runs }]) => [id, runs]));
}
/** The tempo in force after so many bars of a section. */
const runAt = (runs: Runs, offset: number) => runs.findLast((run) => run.offset <= offset)!;
/** What a tempo counts. No unit changes the speed of a metre in semiquavers. */
const counts = ({ meter, unit }: Tempo) => writtenUnit(meter) && (unit ?? writtenUnit(meter));
const lastBar = (sheet: DrumSheet) => (sheet.playsFrom?.bar ?? 0) + scoreLength(sheet);
const matches = (a: Tempo, b: Tempo) =>
  a.bpm === b.bpm && a.meter === b.meter && counts(a) === counts(b);

/**
 * Give sections back the tempo and metre they had before an edit around them, bar for bar, writing
 * down only what they would otherwise have lost. Sections missing from `wanted` are left alone.
 */
export function keepTempos(chart: Chart, wanted: SectionRuns) {
  let runs = sectionRuns(chart);
  for (const section of chart.content.sections) {
    const want = wanted.get(section.id);
    if (!want || !runs.has(section.id)) continue;
    const restate = (at: Pick<Section, 'bpm' | 'meter' | 'tempoUnit'>, offset: number) => {
      const before = want.find((run) => run.offset === offset);
      if (!before || (offset > 0 && before.rampContinue)) return;
      const read = () => runAt(runs.get(section.id)!, offset);
      if (matches(read(), before)) return;
      if (read().meter !== before.meter) at.meter = before.meter;
      if (offset > 0 && read().bpm !== before.bpm && before.bpm) at.bpm = before.bpm;
      runs = sectionRuns(chart);
      if (counts(read()) !== counts(before)) {
        const unit = before.unit ?? writtenUnit(before.meter);
        if (unit) at.tempoUnit = unit;
        else delete at.tempoUnit;
        runs = sectionRuns(chart);
      }
      if (offset === 0 && before.bpm && !matches(read(), before)) {
        at.bpm = before.bpm;
        if (before.unit) at.tempoUnit = before.unit;
        runs = sectionRuns(chart);
      }
    };
    restate(section, 0);
    const bars = sectionBars(section) ?? Infinity;
    for (const change of [...section.changes].sort((a, b) => a.bar - b.bar))
      if (change.bar <= bars && change.toBar === undefined) restate(change, change.bar - 1);
  }
}

/** Sections that play differently from `wanted`, such as one with no tempo that has taken one. */
export function changedTempos(chart: Chart, wanted: SectionRuns) {
  const runs = sectionRuns(chart);
  return chart.content.sections.filter((section) => {
    const now = runs.get(section.id);
    // A count estimated afresh can bring a change into the section or leave it out.
    return wanted.get(section.id)?.some((before) => {
      const run = now?.find(({ offset }) => offset === before.offset);
      return run && !matches(run, before);
    });
  });
}

/** Say how far a section's timing reaches, so that what came after it still does. */
export function carryOn(chart: Chart, section: Section, following: Tempo) {
  const { bpmScope, meterScope, changeScope } = section;
  const only = {
    bpmScope: section.bpm ? ('section' as const) : undefined,
    meterScope: section.meter ? ('section' as const) : undefined,
  };
  for (const scopes of [
    { bpmScope, meterScope, changeScope },
    { bpmScope, meterScope, changeScope: 'section' as const },
    { ...only, changeScope: 'section' as const },
    { bpmScope: section.bpm ? ('following' as const) : undefined },
    { bpmScope, meterScope, changeScope },
  ]) {
    for (const key of ['bpmScope', 'meterScope', 'changeScope'] as const) delete section[key];
    Object.assign(section, scopes);
    for (const key of ['bpmScope', 'meterScope', 'changeScope'] as const)
      if (!section[key]) delete section[key];
    if (matches(timingsOf(chart).get(section.id)!.following, following)) return;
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
    const was = sectionBars(section);
    section.bars = snap.bars;
    section.barsAuto = true;
    section.barsConfident = snap.confident;
    followCount(section, was);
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
  delete copy.fermataUntil;
  const runs = sectionRuns(chart);
  sections.splice(sections.indexOf(original) + 1, 0, copy);
  keepTempos(chart, runs.set(copy.id, runs.get(id) ?? []));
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
  const runs = sectionRuns(chart);
  const [a, b] = [sections.indexOf(row), sections.indexOf(other)];
  sections[a] = other;
  sections[b] = row;
  keepTempos(chart, runs);
  if (!row.cue && !other.cue && sings(row) && sings(other)) {
    const words = ({ lines, cueIds, lyricRange }: Section) => ({ lines, cueIds, lyricRange });
    const own = words(row);
    Object.assign(row, words(other));
    Object.assign(other, own);
    if (canAutoUpdateBars(row) && canAutoUpdateBars(other)) {
      const count = ({ bars, barsConfident }: Section) => ({ bars, barsConfident });
      const mine = count(row);
      const [was, wasOther] = [row, other].map(sectionBars);
      Object.assign(row, count(other));
      Object.assign(other, mine);
      followCount(row, was);
      followCount(other, wasOther);
    }
    settle(chart);
    estimate(chart, [row.id, other.id], duration);
    keepTempos(chart, runs);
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

/** The runs from one bar up to another, counted from the first of them. */
function runsWithin(runs: Runs, from: number, to: number): Runs {
  const first = runAt(runs, from);
  let startBpm = first.bpm;
  if (first.endBpm !== undefined && first.endOffset !== undefined && from > first.offset) {
    const span = first.endOffset - first.offset;
    if (span > 0) {
      const frac = Math.min(1, (from - first.offset) / span);
      startBpm = Math.round((first.bpm + (first.endBpm - first.bpm) * frac) * 10) / 10;
    }
  }
  const head = { ...first, bpm: startBpm, offset: 0 };
  if (head.endOffset !== undefined)
    head.endOffset = Math.max(0, Math.min(to, head.endOffset) - from);
  return [
    head,
    ...runs
      .filter((run) => run.offset > from && run.offset < to)
      .map((run) => ({
        ...run,
        offset: run.offset - from,
        ...(run.endOffset !== undefined && {
          endOffset: Math.max(0, Math.min(to, run.endOffset) - from),
        }),
      })),
  ];
}

/** What a split would give each half of a section's scores. */
export function splitMusic(chart: Chart, id: string, bars: number): ScoreSplit | null {
  const meters = barMeters(chart.content.sections, id, chart.content);
  const sheets = find(chart, id)?.sheets;
  return sheets && meters ? splitScores(sheets, bars, meters) : null;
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
  const range = sungRange(first, chart.source);
  const wanted = sectionRuns(chart);
  const { runs, following } = timingsOf(chart).get(id)!;
  const at = runAt(runs, bars);
  const scores = splitMusic(chart, id, bars);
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
      .map((change) => ({
        ...change,
        bar: change.bar - bars,
        ...(typeof change.toBar === 'number' && { toBar: Math.max(2, change.toBar - bars) }),
      })),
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
    if (seam.toBar !== undefined) {
      second.changes.unshift({
        ...structuredClone(seam),
        bar: 1,
        toBar: seam.toBar === 'end' ? 'end' : Math.max(2, seam.toBar - bars),
      });
    } else {
      second.notes = seam.note;
      second.bpm ??= seam.bpm;
      second.meter ||= seam.meter;
    }
  }
  if ((second.bpm || second.meter) && at.unit) second.tempoUnit = at.unit;
  // Split any ramp in `first` that crossed the split seam so tempo stays continuous across both halves.
  const firstChanges: Section['changes'] = [];
  for (const change of first.changes.filter((item) => item.bar <= bars)) {
    if (change.toBar !== undefined && change.bpm) {
      const startOff = change.bar - 1;
      const startIdx = runs.findIndex((run) => run.offset === startOff && run.endBpm !== undefined);
      if (startIdx >= 0) {
        // Follow any metre-split continuation runs to find the ramp's real resolved end.
        let lastIdx = startIdx;
        while (runs[lastIdx + 1]?.rampContinue) lastIdx++;
        const finalRun = runs[lastIdx];
        const endOff = finalRun.endOffset ?? total;
        if (endOff > bars) {
          // Interpolate within the specific run covering the split seam.
          let coverIdx = startIdx;
          while (coverIdx < lastIdx && (runs[coverIdx].endOffset ?? total) <= bars) coverIdx++;
          const cover = runs[coverIdx];
          const coverEnd = cover.endOffset ?? total;
          const coverSpan = Math.max(1, coverEnd - cover.offset);
          const frac = (bars - cover.offset) / coverSpan;
          const midBpm = Math.round((cover.bpm + (cover.endBpm! - cover.bpm) * frac) * 10) / 10;
          // Project the linear slope in `cover`'s unit to `endOff` so any later metre/unit change
          // in `second` re-units the continuation identically to the unsplit section.
          const targetInCoverUnit =
            cover.bpm + ((cover.endBpm! - cover.bpm) * (endOff - cover.offset)) / coverSpan;
          firstChanges.push({ ...change, bpm: midBpm, toBar: 'end' });
          const nextChange: Section['changes'][number] = {
            ...structuredClone(change),
            id: uid(),
            bar: 1,
            bpm: Math.round(targetInCoverUnit * 10) / 10,
            toBar:
              change.toBar === 'end' && endOff === total ? 'end' : Math.max(2, endOff - bars + 1),
            meter: '',
            note: '',
          };
          if (cover.unit) nextChange.tempoUnit = cover.unit;
          else delete nextChange.tempoUnit;
          second.changes.unshift(nextChange);
          continue;
        }
        if (endOff === bars) {
          firstChanges.push({
            ...change,
            bpm: Math.round(finalRun.endBpm! * 10) / 10,
            toBar: 'end',
          });
          continue;
        }
        // If a later change truncated this ramp before the split, pin its resolved arrival so
        // shortening `first` to `bars` doesn't change the ramp's slope before that truncation.
        if (
          change.toBar === 'end' ||
          (typeof change.toBar === 'number' && change.toBar - 1 > endOff)
        ) {
          firstChanges.push({
            ...change,
            bpm: Math.round(finalRun.endBpm! * 10) / 10,
            toBar: endOff + 1,
          });
          continue;
        }
      }
    }
    firstChanges.push(change);
  }
  first.changes = firstChanges;
  Object.assign(first, { bars, barsAuto: false, boundaryLocked: true });
  Object.assign(second, { bars: total - bars, barsAuto: false });
  for (const half of [first, second]) half.barsConfident = undefined;
  delete first.expression;
  if (scores) {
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
  wanted.set(first.id, runsWithin(runs, 0, bars)).set(second.id, runsWithin(runs, bars, total));
  keepTempos(chart, new Map([first.id, second.id].map((half) => [half, wanted.get(half)!])));
  carryOn(chart, second, following);
  keepTempos(chart, wanted);
  return second.id;
}

/** The section a merge would take in: the next one, with no cue or fermata between. */
export function mergeTarget(sections: readonly Section[], id: string): Section | undefined {
  const rows = sheetLines(sections);
  const at = rows.findIndex((row) => row.id === id);
  const next = rows[at + 1];
  return at < 0 || rows[at].cue || rows[at].fermata || next?.cue || next?.fermata
    ? undefined
    : next;
}

/** Two counts written as one, which comes to their sum, or to nothing if either is unknown. */
function joinCounts(a: string, b: string) {
  const [x, y] = [a, b].map(parseBarCount);
  if (x === null || y === null) return `${a || '?'} + ${b || '?'}`;
  const plain = `${a} + ${b}`;
  // Beside a plus, "4 x 2" could repeat the whole line, so its sign is closed up.
  const tight = plain.replace(/(?<=[\d)])\s*[x×*]\s*(?=[\d(])/gi, 'x');
  return [plain, tight].find((text) => parseBarCount(text) === x + y) ?? `${x} + ${y}`;
}

/** Changes that fall inside a section, in order. One past the end of its bars plays nowhere. */
const playedChanges = (section: Section) =>
  section.changes
    .filter((change) => change.bar <= (sectionBars(section) ?? Infinity))
    .sort((a, b) => a.bar - b.bar);

/**
 * The tempo a merge has nowhere to put: with no count for the first section, nothing says which
 * bar the second one starts on.
 */
export function unplacedTempo(chart: Chart, id: string): Tempo | null {
  const first = find(chart, id);
  const second = mergeTarget(chart.content.sections, id);
  if (!first || !second || sectionBars(first) !== null) return null;
  const runs = sectionRuns(chart);
  const end = runs.get(first.id)!.at(-1)!;
  return runs.get(second.id)!.find((run) => !matches(run, end)) ?? null;
}

/** Everything written in a section, with nothing left out that the merged one has no place for. */
function joinNotes(first: Section, second: Section) {
  const placed = new Set([...playedChanges(first), ...playedChanges(second)]);
  const spare = (section: Section, lost: boolean) =>
    section.changes.filter((change) => lost || !placed.has(change)).map((change) => change.note);
  return [
    first.notes,
    ...spare(first, false),
    second.notes,
    ...spare(second, sectionBars(first) === null),
  ]
    .map((note) => note.trim())
    .filter((note, i, all) => note && all.indexOf(note) === i)
    .join('\n');
}

/** Whether two sections fit in one. Nothing is cut short to make them. */
export const canMerge = (first: Section, second: Section) =>
  (sectionBars(first) ?? 0) + (sectionBars(second) ?? 0) <= LAST_BAR &&
  first.changes.length + second.changes.length < 100 &&
  first.lines.length + second.lines.length <= 800 &&
  joinNotes(first, second).length <= 10_000;

/** Join the next section on to this one: bars, words, notes, music and any change of tempo. */
export function mergeWithNext(chart: Chart, id: string): boolean {
  const { sections } = chart.content;
  const first = find(chart, id);
  const second = mergeTarget(sections, id);
  if (!first || !second || !canMerge(first, second)) return false;
  const bars = sectionBars(first);
  const total = sectionBars(second);
  const changes = [playedChanges(first), playedChanges(second)];
  const notes = joinNotes(first, second);
  migrateChartPinnedLines(chart);
  const wanted = sectionRuns(chart);
  const { following } = timingsOf(chart).get(second.id)!;
  const [own, taken] = [wanted.get(first.id)!, wanted.get(second.id)!];

  first.changes = changes[0].map((item) => {
    if (bars === null || item.toBar === undefined) return item;
    if (item.toBar === 'end' || (typeof item.toBar === 'number' && item.toBar > bars + 1)) {
      return { ...item, toBar: Math.min(LAST_BAR, bars + 1) };
    }
    return item;
  });
  if (bars !== null) {
    const lastOwn = own.at(-1)!;
    const end: Tempo = { ...lastOwn, bpm: lastOwn.endBpm ?? lastOwn.bpm };
    const start = taken[0];
    if (!matches(end, start))
      first.changes.push({
        id: uid(),
        bar: Math.min(LAST_BAR, bars + 1),
        bpm: start.bpm && start.bpm !== end.bpm ? start.bpm : null,
        meter: start.meter === end.meter ? '' : start.meter,
        note: '',
        ...(start.unit && { tempoUnit: start.unit }),
      });
    first.changes.push(
      ...changes[1].map((item) => ({
        ...item,
        bar: Math.min(LAST_BAR, item.bar + bars),
        ...(typeof item.toBar === 'number' && { toBar: Math.min(LAST_BAR, item.toBar + bars) }),
      })),
    );
    wanted.set(first.id, [...own, ...taken.map((run) => ({ ...run, offset: run.offset + bars }))]);
  }
  const written = first.expression || second.expression || bars === null || total === null;
  if (barText(first) || barText(second)) {
    const text = joinCounts(barText(first), barText(second));
    first.expression = !written
      ? undefined
      : text.length <= 400
        ? text
        : bars !== null && total !== null
          ? `${bars} + ${total}`
          : `${bars ?? '?'} + ${total ?? '?'}`;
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
  first.notes = notes;
  // With no count for the second section, its metres go as far as its scores do.
  const reach = total ?? Math.max(1, ...(second.sheets ?? []).map(lastBar));
  const metres = (runs: Runs, count: number) =>
    tempoPieces(runs, count).flatMap((run) => Array<string>(run.bars).fill(run.meter));
  first.sheets = mergeScores(first.sheets, second.sheets, {
    bars,
    meters: [...metres(own, bars ?? 0), ...metres(taken, reach)],
  });
  if (!first.sheets) delete first.sheets;
  first.highlight ??= second.highlight;

  const [a, b] = [first, second].map((section) => sungRange(section, chart.source));
  const joined = a && b ? (a.end === b.start ? { start: a.start, end: b.end } : null) : (a ?? b);
  if (joined && (a || !sings(first)) && (b || !sings(second))) first.lyricRange = joined;
  else if (sings(first) || sings(second)) delete first.lyricRange;
  first.lines = [...first.lines, ...second.lines];
  first.cueIds = [...first.cueIds, ...second.cueIds];
  first.boundaryLocked = true;
  sections.splice(sections.indexOf(second), 1);
  settle(chart);
  keepTempos(chart, new Map([[first.id, wanted.get(first.id)!]]));
  carryOn(chart, first, following);
  keepTempos(chart, wanted);
  return true;
}

/** Take a row out. Its words stay in the lyrics, outside any section. */
export function removeSection(chart: Chart, id: string): boolean {
  const { sections } = chart.content;
  const row = find(chart, id);
  if (!row) return false;
  migrateChartPinnedLines(chart);
  const wanted = sectionRuns(chart);
  recordDismissedSpot(chart, row);
  sections.splice(sections.indexOf(row), 1);
  settle(chart);
  keepTempos(chart, wanted);
  return true;
}
