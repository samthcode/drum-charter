import type {
  Chart,
  ChartContent,
  Library,
  Section,
  Setlist,
  SetlistEntryRecord,
} from './model-core';
import { buildSectionTimeline } from './play-follow';
import { barText, isUncertainBars, sheetLines } from './sheet';
import { availableSongViews, resolveSetlistEntry } from './setlists';

/** Things a drummer may be happy to leave as they are, remembered on the setlist entry. */
export type GigAllowance = NonNullable<SetlistEntryRecord['gigOkay']>[number];

export type GigIssue =
  /** Only the saved copy is left. `deletedId` can bring the arrangement back. */
  | { kind: 'copy'; deletedId?: string }
  /** No sections and no lyrics. */
  | { kind: 'empty' }
  | { kind: 'tempo' }
  | { kind: 'estimates'; sections: Section[] }
  /** Some sections have a bar count and these don't. A chart that uses none is left alone. */
  | { kind: 'bars'; sections: Section[] }
  /** A fermata's pinned next-section timestamp is now at or before the previous section's end. */
  | { kind: 'fermata'; sections: Section[] };

export type GigCheck = {
  entry: SetlistEntryRecord;
  title: string;
  /** The live arrangement, when there is one to open. */
  chart?: Chart;
  issues: GigIssue[];
};

function deletedItemFor(library: Library, chartId: string) {
  return library.deleted?.find(
    (item) =>
      (item.kind === 'chart' || item.kind === 'song') &&
      item.charts.some((chart) => chart.id === chartId),
  )?.id;
}

function chartIssues(chart: Chart): GigIssue[] {
  const views = availableSongViews(chart);
  const sections = sheetLines(chart.content.sections).filter((section) => !section.cue);
  if (!sections.length && !views.lyrics) return [{ kind: 'empty' }];
  const issues: GigIssue[] = [];
  if (!chart.content.bpm && !sections.some((section) => section.bpm))
    issues.push({ kind: 'tempo' });
  const estimates = sections.filter(isUncertainBars);
  if (estimates.length) issues.push({ kind: 'estimates', sections: estimates });
  const counted = sections.filter((section) => !section.fermata);
  const blank = counted.filter((section) => !barText(section));
  if (blank.length && blank.length < counted.length) issues.push({ kind: 'bars', sections: blank });
  if (sections.some((section) => section.fermata && section.fermataUntil !== undefined)) {
    const timeline = buildSectionTimeline(chart.content.sections, {
      bpm: chart.content.bpm,
      meter: chart.content.meter,
      unit: chart.content.tempoUnit,
      source: chart.source,
    });
    const overlappingIds = new Set(
      (timeline?.segments ?? []).filter((seg) => seg.fermataOverlap).map((seg) => seg.id),
    );
    const overlapping = sections.filter((section) => overlappingIds.has(section.id));
    if (overlapping.length) issues.push({ kind: 'fermata', sections: overlapping });
  }
  return issues;
}

/** Everything unsure or missing in one entry, counting what it was told is fine. */
function checkEntry(library: Library, entry: SetlistEntryRecord) {
  const resolved = resolveSetlistEntry(library, entry);
  // Never on a stored library: one whose entry has no saved copy is refused.
  if (!resolved) return null;
  const { chart, song, archived } = resolved;
  const issues = chartIssues(chart).filter(
    // A saved copy can't be edited, so its own gaps are not something to act on.
    (issue) => !archived || issue.kind === 'empty',
  );
  if (archived) issues.unshift({ kind: 'copy', deletedId: deletedItemFor(library, chart.id) });
  return {
    entry,
    title: song.title,
    chartId: chart.id,
    chart: archived ? undefined : chart,
    issues,
  };
}

const isAllowed = (entry: SetlistEntryRecord, kind: GigIssue['kind']) =>
  Boolean((entry.gigOkay as readonly string[] | undefined)?.includes(kind));

/**
 * What is unsure or missing in each song of a setlist, in running order. Songs with nothing to
 * check are left out, so an empty list means the set is ready. An arrangement that appears twice
 * is reported at its first place, since one fix covers both.
 */
export function checkSetlist(library: Library, setlist: Setlist): GigCheck[] {
  const seen = new Set<string>();
  return setlist.entries.flatMap((entry) => {
    const found = checkEntry(library, entry);
    if (!found || seen.has(found.chartId)) return [];
    seen.add(found.chartId);
    const issues = found.issues.filter((issue) => !isAllowed(entry, issue.kind));
    return issues.length ? [{ entry, title: found.title, chart: found.chart, issues }] : [];
  });
}

/** Something settled from the check: a fix, or a gap called fine as it is. */
export type GigFix = {
  entryId: string;
  kind: GigIssue['kind'];
  allowed?: boolean;
  /** The sections whose counts were confirmed. */
  sectionIds?: string[];
};

/** What a fix amounts to now. */
export type GigResult =
  | { kind: 'allowed'; issue: GigIssue }
  | { kind: 'copy' }
  | { kind: 'tempo' }
  | { kind: 'estimates'; sections: Section[] };

/**
 * What a fix has left true of the library as it is now, or null when it no longer holds: undone,
 * overtaken by a later change, or changed in another tab. Never worked out from what was done.
 */
export function gigFixNow(
  library: Library,
  setlist: Setlist,
  fix: GigFix,
): { title: string; chart?: Chart; result: GigResult } | null {
  const entry = setlist.entries.find((item) => item.id === fix.entryId);
  const found = entry && checkEntry(library, entry);
  if (!found) return null;
  const { title, chart, issues } = found;
  const issue = issues.find((item) => item.kind === fix.kind);
  const answer = (result: GigResult) => ({ title, chart, result });
  if (fix.allowed)
    return issue && isAllowed(entry, fix.kind) ? answer({ kind: 'allowed', issue }) : null;
  if (!chart) return null;
  if (fix.kind === 'copy') return answer({ kind: 'copy' });
  if (fix.kind === 'tempo') return chart.content.bpm ? answer({ kind: 'tempo' }) : null;
  if (fix.kind !== 'estimates') return null;
  const sections = chart.content.sections.filter(
    (section) =>
      fix.sectionIds?.includes(section.id) && barText(section) && !isUncertainBars(section),
  );
  return sections.length ? answer({ kind: 'estimates', sections }) : null;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Put back the values of `before` that differ in `after`. */
function putBack<T extends object>(
  target: T,
  before: T,
  after: T,
  skip?: (key: keyof T) => boolean,
) {
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)]) as Set<keyof T>) {
    if (same(before[key], after[key]) || skip?.(key)) continue;
    if (key in before) target[key] = structuredClone(before[key]);
    else delete target[key];
  }
}

/**
 * Take back one fix and nothing else, so fixes and edits made after it stay. A count that has
 * been typed over since is left alone. A confirmation of a count the fix gave goes with the count.
 */
export function undoContentFix(content: ChartContent, before: ChartContent, after: ChartContent) {
  putBack(content, before, after, (key) => key === 'sections' || !same(content[key], after[key]));
  const was = new Map(before.sections.map((section) => [section.id, section]));
  const became = new Map(after.sections.map((section) => [section.id, section]));
  content.sections = content.sections.filter((section) => {
    const fixed = became.get(section.id);
    if (!fixed || barText(section) !== barText(fixed)) return true;
    const original = was.get(section.id);
    // A section the fix added.
    if (!original) return false;
    putBack(section, original, fixed);
    return true;
  });
}

/** Remember, or forget, that an entry is fine as it is. */
export function allowInGig(
  library: Library,
  setlistId: string,
  entryId: string,
  kind: GigAllowance,
  on: boolean,
) {
  const entry = library.setlists
    .find((setlist) => setlist.id === setlistId)
    ?.entries.find((item) => item.id === entryId);
  if (!entry) return;
  const rest = (entry.gigOkay ?? []).filter((item) => item !== kind);
  if (on) entry.gigOkay = [...rest, kind];
  else if (rest.length) entry.gigOkay = rest;
  else delete entry.gigOkay;
}
