import type { Chart, Library, Section, Setlist, SetlistEntryRecord } from './model-core';
import { barText, isUncertainBars, sheetLines } from './sheet';
import { availableSongViews, resolveSetlistEntry } from './setlists';

/** Things a drummer may be happy to leave as they are, remembered on the setlist entry. */
export type GigAllowance = NonNullable<SetlistEntryRecord['gigOkay']>[number];

export type GigIssue =
  /** Neither the arrangement nor its saved copy is here: there is nothing to play. */
  | { kind: 'gone' }
  /** Only the saved copy is left. `deletedId` can bring the arrangement back. */
  | { kind: 'copy'; deletedId?: string }
  /** No sections and no lyrics. */
  | { kind: 'empty' }
  | { kind: 'tempo' }
  | { kind: 'estimates'; sections: Section[] }
  /** Some sections have a bar count and these don't. A chart that uses none is left alone. */
  | { kind: 'bars'; sections: Section[] }
  /** The arrangement is here, but not the copy that would stand in if it were deleted. */
  | { kind: 'backup' };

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
  const blank = sections.filter((section) => !barText(section));
  if (blank.length && blank.length < sections.length)
    issues.push({ kind: 'bars', sections: blank });
  return issues;
}

/**
 * What is unsure or missing in each song of a setlist, in running order. Songs with nothing to
 * check are left out, so an empty list means the set is ready. An arrangement that appears twice
 * is reported at its first place, since one fix covers both.
 */
export function checkSetlist(library: Library, setlist: Setlist): GigCheck[] {
  const seen = new Set<string>();
  return setlist.entries.flatMap((entry) => {
    const resolved = resolveSetlistEntry(library, entry);
    if (!resolved) return [{ entry, title: 'Missing song', issues: [{ kind: 'gone' as const }] }];
    const { chart, song, archived } = resolved;
    if (seen.has(chart.id)) return [];
    seen.add(chart.id);
    const found = chartIssues(chart).filter(
      // A saved copy can't be edited, so its own gaps are not something to act on.
      (issue) => !archived || issue.kind === 'empty',
    );
    if (archived) found.unshift({ kind: 'copy', deletedId: deletedItemFor(library, chart.id) });
    else if (!library.versions.some((version) => version.id === entry.versionId))
      found.push({ kind: 'backup' });
    const issues = found.filter(
      (issue) => !(entry.gigOkay as readonly string[] | undefined)?.includes(issue.kind),
    );
    if (!issues.length) return [];
    return [{ entry, title: song.title, ...(archived ? {} : { chart }), issues }];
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
