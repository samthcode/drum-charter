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
import { allowInGig, checkSetlist } from './pre-gig';
import { moveToDeleted, restoreDeleted } from './recently-deleted';
import { confirmAllUncertainBars } from './sheet';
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
    const { library, setlist, charts } = set(5);
    expect(kinds(library)).toEqual([]);
    Object.assign(charts[1].content.sections[1], { barsAuto: true, barsConfident: false });
    charts[1].content.bpm = null;
    charts[2].content.sections = [];
    charts[3].content.sections[0].bars = null;
    library.versions = library.versions.filter((version) => version.chartId !== charts[4].id);
    expect(kinds(library)).toEqual([
      ['Song 2', 'tempo', 'estimates'],
      ['Song 3', 'empty'],
      ['Song 4', 'bars'],
      ['Song 5', 'backup'],
    ]);
    reorderSetlist(setlist, setlist.entries[4].id, setlist.entries[0].id);
    expect(kinds(library)[0]).toEqual(['Song 5', 'backup']);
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

  it('tells a deleted arrangement from a song with nothing left, and restoring clears it', () => {
    const { library, charts } = set(2);
    const id = moveToDeleted(library, 'chart', charts[0].id)!;
    library.charts = library.charts.filter((chart) => chart.id !== charts[1].id);
    library.versions = library.versions.filter((version) => version.chartId !== charts[1].id);
    const checks = checkSetlist(library, library.setlists[0]);
    expect(checks[0].issues).toEqual([{ kind: 'copy', deletedId: id }]);
    expect(checks[0].chart).toBeUndefined();
    expect(checks[1].issues).toEqual([{ kind: 'gone' }]);
    restoreDeleted(library, id);
    expect(kinds(library)).toEqual([['Missing song', 'gone']]);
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
});
