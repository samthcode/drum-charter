import { z } from 'zod';
import { describe, expect, it } from 'vitest';
import {
  emptyLibrary,
  LibrarySchema,
  newChart,
  newSection,
  newSong,
  now,
  uid,
  type Chart,
  type Library,
} from './model';
import { applyAutoTimingToChart } from './bar-detection';
import { checkLibraryIntegrity } from './library-store';
import { allowInGig, checkSetlist, gigFixNow, undoContentFix, type GigFix } from './pre-gig';
import { moveToDeleted, restoreDeleted } from './recently-deleted';
import { parseLyrics } from './sectioning';
import { applyBarText, barText, confirmAllUncertainBars } from './sheet';
import { setSongBpm } from './song-tempo';
import { reorderSetlist } from './setlists';

function set(count = 1) {
  const library = emptyLibrary();
  const setlist = { id: uid(), name: 'Tonight', notes: '', updatedAt: now(), entries: [] };
  library.setlists.push(setlist);
  const charts = Array.from({ length: count }, (_, i) => add(library, `Song ${i + 1}`));
  return { library, setlist: library.setlists[0], charts };
}

function add(library: Library, title: string): Chart {
  const song = newSong(title, 'The Fixtures');
  const chart = newChart(song.id);
  chart.content.bpm = 120;
  chart.content.sections = [
    { ...newSection('Verse 1', 'verse'), bars: 8 },
    { ...newSection('Chorus 1', 'chorus'), bars: 16 },
  ];
  const versionId = uid();
  library.songs.push(song);
  library.charts.push(chart);
  library.versions.push({
    id: versionId,
    chartId: chart.id,
    song: structuredClone(song),
    number: 1,
    createdAt: now(),
    content: structuredClone(chart.content),
    lyricsPermitted: true,
    attribution: '',
    sourceWarnings: [],
  });
  library.setlists[0].entries.push({ id: uid(), chartId: chart.id, versionId, note: '' });
  return chart;
}

const kinds = (library: Library) =>
  checkSetlist(library, library.setlists[0]).map(({ title, issues }) => [
    title,
    ...issues.map((issue) => issue.kind),
  ]);

describe('pre-gig check', () => {
  it('lists only the songs with something unsure or missing, in running order', () => {
    const { library, setlist, charts } = set(4);
    expect(kinds(library)).toEqual([]);
    Object.assign(charts[1].content.sections[1], { barsAuto: true, barsConfident: false });
    charts[1].content.bpm = null;
    charts[2].content.sections = [];
    charts[3].content.sections[0].bars = null;
    expect(kinds(library)).toEqual([
      ['Song 2', 'tempo', 'estimates'],
      ['Song 3', 'empty'],
      ['Song 4', 'bars'],
    ]);
    reorderSetlist(setlist, setlist.entries[3].id, setlist.entries[0].id);
    expect(kinds(library)[0]).toEqual(['Song 4', 'bars']);
    confirmAllUncertainBars(charts[1].content.sections);
    expect(kinds(library)).toContainEqual(['Song 2', 'tempo']);
  });

  it('leaves alone lyrics-only songs, charts without any bar counts and section tempos', () => {
    const { library, charts } = set(3);
    charts[0].content.sections = [];
    charts[0].source.raw = 'A line of our own';
    for (const section of charts[1].content.sections) section.bars = null;
    charts[2].content.bpm = null;
    charts[2].content.sections[0].bpm = 96;
    expect(kinds(library)).toEqual([]);
  });

  it('offers a deleted arrangement back, and restoring clears it', () => {
    const { library, charts } = set(1);
    const id = moveToDeleted(library, 'chart', charts[0].id)!;
    const [check] = checkSetlist(library, library.setlists[0]);
    expect(check.issues).toEqual([{ kind: 'copy', deletedId: id }]);
    expect(check.chart).toBeUndefined();
    restoreDeleted(library, id);
    expect(kinds(library)).toEqual([]);
  });

  it('has no missing saved copy to report, since such a library is refused', () => {
    const { library } = set(1);
    library.versions = [];
    expect(() => checkLibraryIntegrity(library)).toThrow('missing chart version');
  });

  it('reports a repeated arrangement once and remembers what is fine as it is', () => {
    const { library, setlist, charts } = set(1);
    charts[0].content.bpm = null;
    setlist.entries.push({ ...setlist.entries[0], id: uid() });
    expect(kinds(library)).toEqual([['Song 1', 'tempo']]);
    allowInGig(library, setlist.id, setlist.entries[0].id, 'tempo', true);
    expect(kinds(library)).toEqual([]);
    expect(LibrarySchema.parse(library).setlists[0].entries[0].gigOkay).toEqual(['tempo']);
    allowInGig(library, setlist.id, setlist.entries[0].id, 'tempo', false);
    expect(kinds(library)).toEqual([['Song 1', 'tempo']]);
    expect(setlist.entries[0]).not.toHaveProperty('gigOkay');
  });

  it('still opens in the version of the app from before the check', () => {
    const { library, setlist } = set(1);
    for (const kind of ['copy', 'empty', 'tempo', 'bars'] as const)
      allowInGig(library, setlist.id, setlist.entries[0].id, kind, true);
    // The entry as that version reads it. A field it does not know is dropped, never refused.
    const view = z.enum(['chart', 'lyrics']).optional();
    const Before = z.object({
      id: z.string().min(1).max(120),
      versionId: z.string().min(1).max(120),
      chartId: z.string().min(1).max(120).optional(),
      note: z.string().max(5000),
      pinnedView: view,
      lastView: view,
    });
    const { gigOkay, ...rest } = LibrarySchema.parse(library).setlists[0].entries[0];
    expect(gigOkay).toHaveLength(4);
    expect(Before.parse({ gigOkay, ...rest })).toEqual(rest);
  });
});

describe('fixes in the pre-gig check', () => {
  /** A song with timed lyrics and no tempo, so setting one fills in its bar counts. */
  function timed() {
    const made = set(1);
    const chart = made.charts[0];
    chart.source = parseLyrics(
      '[00:08.00]One for the road\n[00:16.00]Two for the bend\n[00:24.50]Three for the river\n[00:33.00]Four for the end',
    );
    chart.content.bpm = null;
    chart.content.sections = [
      { ...newSection('Verse 1', 'verse'), lines: chart.source.lines.slice(0, 2) },
      { ...newSection('Chorus 1', 'chorus'), lines: chart.source.lines.slice(2) },
    ];
    return { ...made, chart, entryId: made.setlist.entries[0].id };
  }

  function change(chart: Chart, run: () => void) {
    const before = structuredClone(chart.content);
    run();
    const after = structuredClone(chart.content);
    return () => undoContentFix(chart.content, before, after);
  }

  const setTempo = (chart: Chart) =>
    change(chart, () => {
      setSongBpm(chart.content, 117);
      chart.content.bpmAuto = false;
      applyAutoTimingToChart(chart, { duration: 48, allowTempoAdjustment: false });
      // What matters here is that they are estimates, not how sure the estimate is.
      for (const section of chart.content.sections)
        if (section.barsAuto) section.barsConfident = false;
    });

  it('says counts are confirmed only while the chart has them', () => {
    const { library, setlist, chart, entryId } = timed();
    const untouched = structuredClone(chart.content);
    const undoTempo = setTempo(chart);
    const estimates = chart.content.sections.filter((section) => barText(section));
    expect(estimates.length).toBeGreaterThan(1);

    const confirmed: GigFix = {
      entryId,
      kind: 'estimates',
      sectionIds: estimates.map((section) => section.id),
    };
    expect(gigFixNow(library, setlist, confirmed)).toBeNull();
    const undoConfirm = change(chart, () => confirmAllUncertainBars(chart.content.sections));
    expect(gigFixNow(library, setlist, confirmed)?.result).toMatchObject({
      sections: estimates.map(({ id }) => ({ id })),
    });

    // Taking back the tempo takes its counts, and with them what was said about them.
    undoTempo();
    expect(chart.content).toEqual(untouched);
    expect(gigFixNow(library, setlist, confirmed)).toBeNull();
    expect(gigFixNow(library, setlist, { entryId, kind: 'tempo' })).toBeNull();
    // Its own late Undo brings neither back.
    undoConfirm();
    expect(chart.content).toEqual(untouched);
  });

  it('takes back one fix and keeps what came after it', () => {
    const { library, setlist, charts } = set(1);
    const [chart] = charts;
    const [verse, chorus] = chart.content.sections;
    for (const section of [verse, chorus])
      Object.assign(section, { barsAuto: true, barsConfident: false });
    chart.content.bpm = null;
    const undoConfirm = change(chart, () => confirmAllUncertainBars(chart.content.sections));
    chart.content.bpm = 96;
    applyBarText(chorus, '12');
    const fix: GigFix = {
      entryId: setlist.entries[0].id,
      kind: 'estimates',
      sectionIds: [verse.id, chorus.id],
    };
    undoConfirm();
    expect(chart.content.bpm).toBe(96);
    expect(barText(chorus)).toBe('12');
    expect(kinds(library)).toEqual([['Song 1', 'estimates']]);
    // One of the two still stands, because it was typed.
    expect(gigFixNow(library, setlist, fix)?.result).toMatchObject({ sections: [chorus] });
  });

  it('drops “fine as it is” once the gap itself has gone', () => {
    const { library, setlist, charts } = set(1);
    const entryId = setlist.entries[0].id;
    charts[0].content.sections[0].bars = null;
    allowInGig(library, setlist.id, entryId, 'bars', true);
    const fix: GigFix = { entryId, kind: 'bars', allowed: true };
    expect(gigFixNow(library, setlist, fix)?.result).toMatchObject({ kind: 'allowed' });
    charts[0].content.sections[0].bars = 8;
    expect(gigFixNow(library, setlist, fix)).toBeNull();
  });
});
