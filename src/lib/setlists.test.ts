import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { createDemo } from './demo';
import {
  deleteChart,
  duplicateChart,
  emptyLibrary,
  newChart,
  newSong,
  now,
  uid,
  type ChartVersion,
  type Library,
  type Setlist,
  type Song,
} from './model';
import { parseLyrics } from './sectioning';
import { STAND } from './print/look';
import { createBackup, mergeBackup, parseBackup, validateLibrary } from './storage';
import {
  MAX_SETLIST_SONGS,
  SWIPE_EDGE_MARGIN,
  addChartsToSetlist,
  availableSongViews,
  gigHref,
  gigSongView,
  isEdgeSwipeStart,
  dragOffset,
  pageTurn,
  removeSetlistEntry,
  reorderSetlist,
  resolveSetlistEntry,
  resolveSetlistEntryView,
  setChartGigPinnedView,
  setSetlistEntryLastView,
  setSetlistEntryPinnedView,
  setlistCoverSongs,
  setlistsWashSongs,
  coverWashSongs,
  restoreSetlistEntry,
  setlistDocument,
  setlistEntrySong,
  standaloneGigHref,
  swipeDirection,
  type SetlistEntry,
} from './setlists';

function fixture() {
  const { song, chart } = createDemo();
  const library = emptyLibrary();
  const version: ChartVersion = {
    id: uid(),
    chartId: chart.id,
    song: structuredClone(song),
    number: 1,
    createdAt: now(),
    content: structuredClone(chart.content),
    lyricsPermitted: true,
    attribution: '',
    sourceWarnings: [],
    source: structuredClone(chart.source),
  };
  const entry: SetlistEntry = {
    id: uid(),
    chartId: chart.id,
    versionId: version.id,
    note: 'Straight in',
  };
  const setlist = { id: uid(), name: 'Friday', notes: '', updatedAt: now(), entries: [entry] };
  library.songs.push(song);
  library.charts.push(chart);
  library.versions.push(version);
  library.setlists.push(setlist);
  return { library, chart, song, version, entry, setlist };
}

describe('live setlists', () => {
  it('follows edits to the chosen arrangement for performance and print, keeping its fallback immutable', () => {
    const { library, chart, entry, version } = fixture();
    const snapshot = structuredClone(version);
    const alternative = {
      ...structuredClone(chart),
      id: uid(),
      updatedAt: '2099-01-01T00:00:00.000Z',
    };
    library.charts.unshift(alternative);
    chart.content.sections.find((section) => !section.candidate)!.notes = 'New ending';
    chart.source = parseLyrics('New words\nChanged lyrics', 'manual');
    expect(resolveSetlistEntry(library, entry)?.chart.source.raw).toContain('Changed lyrics');
    expect(setlistDocument(library, entry)?.sections[0].notes).toBe('New ending');
    expect(resolveSetlistEntry(library, entry)?.chart.id).toBe(chart.id);
    expect(version).toEqual(snapshot);
  });
  it('migrates legacy pinned lines on read for immutable frozen setlist snapshots', () => {
    const { library, chart, entry, version } = fixture();
    // Simulate a pre-consolidation frozen version with legacy cueLines and empty section.cueIds.
    delete version.content.pinnedLines;
    version.content.cueLines = [1];
    version.content.sections.forEach((section) => {
      section.cueIds = [];
    });
    const frozenBeforeRead = structuredClone(version);
    deleteChart(library, chart.id);

    const resolved = resolveSetlistEntry(library, entry)!;
    expect(resolved.archived).toBe(true);
    expect(resolved.chart.content.pinnedLines).toEqual([1]);
    expect(resolved.chart.content.cueLines).toBeUndefined();
    expect(resolved.chart.content.sections[0].cueIds).toEqual([chart.source.lines[1].id]);
    // Reading must never mutate the stored immutable ChartVersion record.
    expect(version).toEqual(frozenBeforeRead);

    // Printing pinned lines also reads the migrated pinned line cleanly.
    const doc = setlistDocument(library, entry, { ...STAND, lyrics: 'pinned' })!;
    expect(doc.sections[0].lyrics).toEqual([chart.source.lines[1].text]);
  });
  it('opens a legacy version-only v1 backup and follows its original arrangement', () => {
    const { library, entry, chart } = fixture();
    delete (entry as { chartId?: string }).chartId;
    delete library.versions[0].source;
    const backup = parseBackup(JSON.stringify(createBackup(library)));
    expect(backup.library.setlists[0].entries[0].chartId).toBeUndefined();
    expect(
      resolveSetlistEntry(backup.library, backup.library.setlists[0].entries[0])?.chart.id,
    ).toBe(chart.id);
  });
  it('uses the saved copy after deletion rather than a different arrangement', () => {
    const { library, chart, entry, version } = fixture();
    library.charts.push({ ...structuredClone(chart), id: uid() });
    deleteChart(library, chart.id);
    const result = resolveSetlistEntry(library, entry)!;
    expect(result.archived).toBe(true);
    expect(result.chart.content).toEqual(version.content);
    expect(result.chart.source.raw).toEqual(version.source?.raw);
    expect(validateLibrary(library)).toEqual(library);
  });
  it('prints lyrics-only arrangements and preserves their source in fallback backups', () => {
    const { library, chart, version, entry, setlist } = fixture();
    chart.content.sections = [];
    chart.view = 'lyrics';
    version.content = structuredClone(chart.content);
    version.source = structuredClone(chart.source);
    expect(setlistDocument(library, entry)?.sections[0].lyrics.length).toBeGreaterThan(10);
    chart.source.permitted = false;
    expect(setlistDocument(library, entry)?.sections[0].lyrics).toEqual([]);
    deleteChart(library, chart.id);
    const restored = mergeBackup(
      emptyLibrary(),
      parseBackup(JSON.stringify(createBackup(library, undefined, setlist.id))),
    );
    const result = resolveSetlistEntry(restored, restored.setlists[0].entries[0])!;
    expect(result.archived).toBe(true);
    expect(gigSongView(result.chart)).toBe('lyrics');
    expect(result.chart.source.raw).toBe(version.source.raw);
  });
  it('exports the explicit live target even when it differs from the fallback chart', () => {
    const { library, chart, entry, setlist } = fixture();
    const alternate = { ...structuredClone(chart), id: uid() };
    library.charts.push(alternate);
    entry.chartId = alternate.id;
    const project = createBackup(library, undefined, setlist.id);
    expect(project.library.charts.map((item) => item.id)).toContain(alternate.id);
  });
  it('remaps live links together with conflicting chart IDs during import', () => {
    const { library, entry, chart } = fixture();
    const incoming = structuredClone(library);
    incoming.charts[0].content.notes = 'Imported arrangement';
    incoming.setlists[0].name = 'Imported gig';
    const merged = mergeBackup(library, createBackup(incoming));
    const imported = merged.setlists.find((set) => set.name === 'Imported gig')!.entries[0];
    expect(imported.chartId).not.toBe(chart.id);
    expect(resolveSetlistEntry(merged, imported)?.chart.content.notes).toBe('Imported arrangement');
    expect(resolveSetlistEntry(merged, entry)?.chart.content.notes).toBe(chart.content.notes);
  });
  it('never binds an imported deleted chart to an unrelated colliding working chart', () => {
    const { library, chart, setlist } = fixture();
    const backup = createBackup(library);
    backup.library = structuredClone(backup.library);
    deleteChart(backup.library, chart.id);
    const current = emptyLibrary();
    const other = newSong('Other song');
    current.songs.push(other);
    current.charts.push({ ...newChart(other.id), id: chart.id });
    const restored = mergeBackup(current, backup);
    const imported = restored.setlists.find((set) => set.id === setlist.id)!.entries[0];
    expect(resolveSetlistEntry(restored, imported)?.archived).toBe(true);
    expect(resolveSetlistEntry(restored, imported)?.song.title).toBe('Northbound');
  });
  it('keeps entry identities and notes attached through reorder and backup restore', () => {
    const { library, setlist, entry } = fixture();
    const second = { ...entry, id: uid(), note: 'Encore' };
    setlist.entries.push(second);
    reorderSetlist(setlist, second.id, entry.id);
    const restored = parseBackup(JSON.stringify(createBackup(library))).library.setlists[0];
    expect(restored.entries.map((item) => [item.id, item.note])).toEqual([
      [second.id, 'Encore'],
      [entry.id, 'Straight in'],
    ]);
    reorderSetlist(setlist, 'missing', entry.id);
    expect(setlist.entries).toEqual(restored.entries);
  });

  it('turns the page on a long drag or a flick, and lets either be taken back', () => {
    expect(pageTurn(-80, 0)).toBe(1);
    expect(pageTurn(80, 0)).toBe(-1);
    expect(pageTurn(-60, 0)).toBe(0);
    expect(pageTurn(-40, -0.6)).toBe(1);
    expect(pageTurn(-10, -0.9)).toBe(0);
    // Dragged a long way, then flicked back.
    expect(pageTurn(-200, 0.6)).toBe(0);
    expect(dragOffset(-150, true)).toBe(-150);
    expect(Math.abs(dragOffset(-150, false))).toBeLessThan(48);
    expect(dragOffset(300, false)).toBeGreaterThan(dragOffset(150, false));
  });

  it('puts a removed song back in its place with its note, pin and saved copy', () => {
    const { library, setlist, entry } = fixture();
    setlist.entries = ['a', 'b', 'c', 'd'].map((id) => ({
      ...entry,
      id,
      note: `Note ${id}`,
      pinnedView: 'lyrics' as const,
    }));
    const before = structuredClone(setlist.entries);
    const versions = structuredClone(library.versions);
    const removed = removeSetlistEntry(library, setlist.id, 'c')!;
    expect(setlist.entries.map((item) => item.id)).toEqual(['a', 'b', 'd']);
    // Its saved copy can be pruned with the arrangement while the Undo is still on offer.
    library.versions = [];
    expect(restoreSetlistEntry(library, removed)).toBe(true);
    expect(setlist.entries).toEqual(before);
    expect(library.versions).toEqual(versions);
    // A second Undo never adds it twice.
    expect(restoreSetlistEntry(library, removed)).toBe(false);
    expect(setlist.entries).toHaveLength(4);
  });

  it('returns a removed song beside the one it followed when the order has changed', () => {
    const { library, setlist, entry } = fixture();
    setlist.entries = ['a', 'b', 'c', 'd'].map((id) => ({ ...entry, id }));
    const removed = removeSetlistEntry(library, setlist.id, 'b')!;
    reorderSetlist(setlist, 'a', 'd');
    restoreSetlistEntry(library, removed);
    expect(setlist.entries.map((item) => item.id)).toEqual(['c', 'd', 'a', 'b']);
    const first = removeSetlistEntry(library, setlist.id, 'c')!;
    restoreSetlistEntry(library, first);
    expect(setlist.entries[0].id).toBe('c');
    expect(removeSetlistEntry(library, setlist.id, 'gone')).toBeUndefined();
    library.setlists = [];
    expect(restoreSetlistEntry(library, first)).toBe(false);
  });
});

describe('gig navigation', () => {
  it('retains focus in gig links and offers lyric copies without a main source', () => {
    const { chart } = fixture();
    expect(gigHref('set', 'entry', 'lyrics', true)).toBe('/setlists/set/play/entry/lyrics?focus=1');
    expect(gigHref('set', 'entry', 'chart')).toBe('/setlists/set/play/entry/chart');
    expect(gigHref('set', 'entry', 'lyrics', true, 26)).toBe(
      '/setlists/set/play/entry/lyrics?focus=1&lyricSize=26',
    );
    expect(gigHref('set', 'entry', 'lyrics', false, 999)).toBe('/setlists/set/play/entry/lyrics');
    expect(gigHref('set', 'entry', 'chart', false, 26, 20)).toBe(
      '/setlists/set/play/entry/chart?lyricSize=26&chartSize=20',
    );
    expect(standaloneGigHref('chart-1')).toBe('/charts/chart-1/play');
    expect(standaloneGigHref('chart-1', 'lyrics', true, 24, 20)).toBe(
      '/charts/chart-1/play/lyrics?focus=1&lyricSize=24&chartSize=20',
    );
    expect(standaloneGigHref('chart-1', 'chart', false, 999, 5)).toBe('/charts/chart-1/play/chart');
    chart.source = parseLyrics('');
    expect(availableSongViews(chart).lyrics).toBe(true);
  });
  it('preserves supported views and falls back to the only available view', () => {
    const { chart } = fixture();
    expect(gigSongView(chart, 'lyrics')).toBe('lyrics');
    chart.content.sections = [];
    expect(availableSongViews(chart)).toEqual({ chart: false, lyrics: true });
    expect(gigSongView(chart, 'chart')).toBe('lyrics');
    chart.source = parseLyrics('', 'manual');
    expect(availableSongViews(chart)).toEqual({ chart: true, lyrics: false });
    expect(gigSongView(chart, 'lyrics')).toBe('chart');
  });
  it('requires clear horizontal intent, recognises both directions, and ignores edge swipes', () => {
    expect(swipeDirection(-120, 10)).toBe(1);
    expect(swipeDirection(120, 10)).toBe(-1);
    expect(swipeDirection(25, 0)).toBe(0);
    expect(swipeDirection(90, 120)).toBe(0);
    // Edge-ignore rule protects iOS Safari back/forward edge navigation.
    expect(isEdgeSwipeStart(0, 390)).toBe(true);
    expect(isEdgeSwipeStart(SWIPE_EDGE_MARGIN, 390)).toBe(true);
    expect(isEdgeSwipeStart(390 - SWIPE_EDGE_MARGIN, 390)).toBe(true);
    expect(isEdgeSwipeStart(389, 390)).toBe(true);
    expect(isEdgeSwipeStart(SWIPE_EDGE_MARGIN + 1, 390)).toBe(false);
    expect(isEdgeSwipeStart(195, 390)).toBe(false);
    expect(swipeDirection(-120, 5, { startX: 10, viewportWidth: 390 })).toBe(0);
    expect(swipeDirection(120, 5, { startX: 380, viewportWidth: 390 })).toBe(0);
    expect(swipeDirection(-120, 5, { startX: 195, viewportWidth: 390 })).toBe(1);
    expect(swipeDirection(120, 5, { startX: 195, viewportWidth: 390 })).toBe(-1);
  });
});

describe('per-setlist-entry view preferences', () => {
  it('resolves pinnedView over lastView, falls back when unavailable, and ignores chart.view', () => {
    const { library, chart, setlist, entry } = fixture();
    // Standalone chart.view must not dictate a setlist entry's view.
    chart.view = 'lyrics';
    expect(resolveSetlistEntryView(chart, entry)).toBe('chart');

    // Recording lastView changes the default for this entry.
    expect(setSetlistEntryLastView(library, setlist.id, entry.id, 'lyrics')).toBe(true);
    expect(setSetlistEntryLastView(library, setlist.id, entry.id, 'lyrics')).toBe(false);
    expect(resolveSetlistEntryView(chart, entry)).toBe('lyrics');

    // A pin overrides lastView until cleared.
    expect(setSetlistEntryPinnedView(library, setlist.id, entry.id, 'chart')).toBe(true);
    expect(resolveSetlistEntryView(chart, entry)).toBe('chart');
    // Explicit URL request overrides temporarily without clearing the pin.
    expect(resolveSetlistEntryView(chart, entry, 'lyrics')).toBe('lyrics');
    expect(entry.pinnedView).toBe('chart');

    // Clearing the pin falls back to lastView.
    expect(setSetlistEntryPinnedView(library, setlist.id, entry.id, undefined)).toBe(true);
    expect(entry.pinnedView).toBeUndefined();
    expect(resolveSetlistEntryView(chart, entry)).toBe('lyrics');

    // Falls back cleanly when a pinned or last view becomes unavailable.
    setSetlistEntryPinnedView(library, setlist.id, entry.id, 'lyrics');
    chart.source = parseLyrics('', 'manual');
    chart.content.sections.forEach((section) => {
      section.lines = [];
    });
    expect(availableSongViews(chart)).toEqual({ chart: true, lyrics: false });
    expect(resolveSetlistEntryView(chart, entry)).toBe('chart');

    // Lyrics-only chart falls back to lyrics even if chart is pinned.
    chart.source = parseLyrics('Only words here', 'manual');
    chart.content.sections = [];
    setSetlistEntryPinnedView(library, setlist.id, entry.id, 'chart');
    expect(availableSongViews(chart)).toEqual({ chart: false, lyrics: true });
    expect(resolveSetlistEntryView(chart, entry)).toBe('lyrics');
  });

  it('keeps the same song independent across different setlists and repeated entries, and round-trips v1 backups', () => {
    const { library, chart, version, setlist: setlistA, entry: entryA } = fixture();
    const chartBefore = structuredClone(chart);
    const versionBefore = structuredClone(version);
    const repeatInA: SetlistEntry = {
      id: uid(),
      chartId: chart.id,
      versionId: version.id,
      note: 'Encore',
    };
    setlistA.entries.push(repeatInA);
    const entryB: SetlistEntry = {
      id: uid(),
      chartId: chart.id,
      versionId: version.id,
      note: '',
    };
    const setlistB = {
      id: uid(),
      name: 'Saturday',
      notes: '',
      updatedAt: now(),
      entries: [entryB],
    };
    library.setlists.push(setlistB);

    setSetlistEntryLastView(library, setlistA.id, entryA.id, 'lyrics');
    setSetlistEntryPinnedView(library, setlistA.id, repeatInA.id, 'lyrics');

    expect(resolveSetlistEntryView(chart, entryA)).toBe('lyrics');
    expect(resolveSetlistEntryView(chart, repeatInA)).toBe('lyrics');
    expect(resolveSetlistEntryView(chart, entryB)).toBe('chart');

    // Changing lastView on repeatInA never overrides its pin; chart and frozen version stay untouched.
    setSetlistEntryLastView(library, setlistA.id, repeatInA.id, 'chart');
    expect(resolveSetlistEntryView(chart, repeatInA)).toBe('lyrics');
    expect(chart).toEqual(chartBefore);
    expect(version).toEqual(versionBefore);

    // Schema v1 backup preserves pinnedView and lastView cleanly.
    const backup = parseBackup(JSON.stringify(createBackup(library)));
    expect(backup.schemaVersion).toBe(1);
    const restoredA = backup.library.setlists.find((item) => item.id === setlistA.id)!;
    const restoredB = backup.library.setlists.find((item) => item.id === setlistB.id)!;
    expect(restoredA.entries[0].lastView).toBe('lyrics');
    expect(restoredA.entries[0].pinnedView).toBeUndefined();
    expect(restoredA.entries[1].pinnedView).toBe('lyrics');
    expect(restoredA.entries[1].lastView).toBe('chart');
    expect(restoredB.entries[0].lastView).toBeUndefined();
    expect(restoredB.entries[0].pinnedView).toBeUndefined();
  });

  it('pins and clears standalone gig-mode view on a chart without affecting setlist entries or timestamps', () => {
    const { library, chart, entry } = fixture();
    const updatedBefore = chart.updatedAt;
    chart.view = 'chart';

    // Pinning lyrics for standalone gig mode overrides chart.view and Settings default.
    expect(setChartGigPinnedView(library, chart.id, 'lyrics')).toBe(true);
    expect(setChartGigPinnedView(library, chart.id, 'lyrics')).toBe(false);
    expect(chart.updatedAt).toBe(updatedBefore);
    expect(chart.view).toBe('chart');
    expect(gigSongView(chart, undefined, { defaultView: 'chart' })).toBe('lyrics');
    // Explicit URL request overrides temporarily without clearing the pin.
    expect(gigSongView(chart, 'chart')).toBe('chart');
    expect(chart.gigPinnedView).toBe('lyrics');
    // Setlist entries remain independent of chart.gigPinnedView.
    expect(resolveSetlistEntryView(chart, entry)).toBe('chart');

    // Schema v1 backup preserves gigPinnedView cleanly.
    const backup = parseBackup(JSON.stringify(createBackup(library)));
    expect(backup.library.charts[0].gigPinnedView).toBe('lyrics');

    // Falls back cleanly when the pinned view becomes unavailable.
    chart.source = parseLyrics('', 'manual');
    chart.content.sections.forEach((section) => {
      section.lines = [];
    });
    expect(gigSongView(chart)).toBe('chart');

    // Clearing the pin removes the optional field and restores default resolution.
    expect(setChartGigPinnedView(library, chart.id, undefined)).toBe(true);
    expect(chart.gigPinnedView).toBeUndefined();
    expect(setChartGigPinnedView(library, chart.id, undefined)).toBe(false);
  });
});

function addCoverSong(
  library: Library,
  title: string,
  album = '',
  artworkUrl?: string,
  artist = 'Band',
) {
  const song: Song = { ...newSong(title, artist), album, ...(artworkUrl ? { artworkUrl } : {}) };
  const chart = newChart(song.id);
  library.songs.push(song);
  library.charts.push(chart);
  return { song, chart };
}

function coverSetlist(...charts: { id: string }[]): Setlist {
  return {
    id: uid(),
    name: 'Friday',
    notes: '',
    updatedAt: '2026-12-01T00:00:00.000Z',
    entries: charts.map((chart) => ({ id: uid(), chartId: chart.id, versionId: uid(), note: '' })),
  };
}

describe('setlist cover stack', () => {
  it('has no covers for an empty setlist', () => {
    expect(setlistCoverSongs(emptyLibrary(), coverSetlist())).toEqual([]);
  });

  it('takes covers in setlist order, one per album, at most three', () => {
    const library = emptyLibrary();
    const a1 = addCoverSong(library, 'A1', 'Album A');
    const a2 = addCoverSong(library, 'A2', 'album a ');
    const b = addCoverSong(library, 'B', 'Album B');
    const c = addCoverSong(library, 'C', 'Album C');
    const d = addCoverSong(library, 'D', 'Album D');
    const picked = setlistCoverSongs(
      library,
      coverSetlist(a1.chart, a2.chart, b.chart, c.chart, d.chart),
    );
    expect(picked.map((song) => song.title)).toEqual(['A1', 'B', 'C']);
  });

  it('keeps one, two or three covers when that many albums are distinct', () => {
    const library = emptyLibrary();
    const a = addCoverSong(library, 'A', 'Album A');
    const b = addCoverSong(library, 'B', 'Album B');
    const c = addCoverSong(library, 'C', 'Album C');
    expect(setlistCoverSongs(library, coverSetlist(a.chart, a.chart))).toHaveLength(1);
    expect(setlistCoverSongs(library, coverSetlist(a.chart, b.chart))).toHaveLength(2);
    expect(setlistCoverSongs(library, coverSetlist(a.chart, b.chart, c.chart))).toHaveLength(3);
  });

  it('treats the same album name by different artists as different albums', () => {
    const library = emptyLibrary();
    const a = addCoverSong(library, 'A', 'Greatest Hits', undefined, 'One');
    const b = addCoverSong(library, 'B', 'Greatest Hits', undefined, 'Two');
    expect(setlistCoverSongs(library, coverSetlist(a.chart, b.chart))).toHaveLength(2);
  });

  it('dedupes by artwork when the album is unknown, and keeps songs with neither', () => {
    const library = emptyLibrary();
    const art = 'https://is1-ssl.mzstatic.com/image/thumb/x/100x100bb.jpg';
    const a = addCoverSong(library, 'A', '', art);
    const b = addCoverSong(library, 'B', '', art);
    const plain1 = addCoverSong(library, 'Plain 1');
    const plain2 = addCoverSong(library, 'Plain 2');
    const picked = setlistCoverSongs(
      library,
      coverSetlist(a.chart, b.chart, plain1.chart, plain2.chart),
    );
    expect(picked.map((song) => song.title)).toEqual(['A', 'Plain 1', 'Plain 2']);
  });

  it('uses the saved copy of a deleted arrangement and skips entries that cannot resolve', () => {
    const library = emptyLibrary();
    const live = addCoverSong(library, 'Live', 'Album L');
    const archivedSong = { ...newSong('Archived'), album: 'Album X' };
    const version: ChartVersion = {
      id: uid(),
      chartId: uid(),
      song: archivedSong,
      number: 1,
      createdAt: '2026-12-01T00:00:00.000Z',
      content: newChart(archivedSong.id).content,
      lyricsPermitted: true,
      attribution: '',
      sourceWarnings: [],
    };
    library.versions.push(version);
    const setlist = coverSetlist(live.chart, { id: 'missing' });
    setlist.entries.push({ id: uid(), versionId: version.id, note: '' });
    expect(setlistCoverSongs(library, setlist).map((song) => song.title)).toEqual([
      'Live',
      'Archived',
    ]);
  });

  it('shows a song once when a saved copy carries its old album details', () => {
    const library = emptyLibrary();
    const live = addCoverSong(library, 'Song', 'New album');
    const oldCopy = { ...live.song, album: 'Old album' };
    const version: ChartVersion = {
      id: uid(),
      chartId: uid(),
      song: oldCopy,
      number: 1,
      createdAt: '2026-12-01T00:00:00.000Z',
      content: newChart(oldCopy.id).content,
      lyricsPermitted: true,
      attribution: '',
      sourceWarnings: [],
    };
    library.versions.push(version);
    const setlist = coverSetlist(live.chart);
    setlist.entries.push({ id: uid(), versionId: version.id, note: '' });
    expect(setlistCoverSongs(library, setlist).map((song) => song.id)).toEqual([live.song.id]);
  });

  it('reads the live song first and the saved copy only when the arrangement is gone', () => {
    const { library, entry, song, chart } = fixture();
    expect(setlistEntrySong(library, entry)).toBe(song);
    deleteChart(library, chart.id);
    expect(setlistEntrySong(library, entry)).not.toBe(song);
    expect(setlistEntrySong(library, entry)?.title).toBe(song.title);
    expect(
      setlistEntrySong(library, { ...entry, chartId: 'gone', versionId: 'gone' }),
    ).toBeUndefined();
  });
});

describe('cover wash', () => {
  const art = (name: string) => `https://is1-ssl.mzstatic.com/image/thumb/${name}/100x100bb.jpg`;

  it('blends the first three distinct albums with artwork, in listed order', () => {
    const library = emptyLibrary();
    const a1 = addCoverSong(library, 'A1', 'Album A', art('a1')).song;
    const a2 = addCoverSong(library, 'A2', 'Album A', art('a2')).song;
    const plain = addCoverSong(library, 'Plain').song;
    const b = addCoverSong(library, 'B', 'Album B', art('b')).song;
    const c = addCoverSong(library, 'C', 'Album C', art('c')).song;
    const d = addCoverSong(library, 'D', 'Album D', art('d')).song;
    expect(coverWashSongs([a1, a2, plain, b, c, d]).map((song) => song.title)).toEqual([
      'A1',
      'B',
      'C',
    ]);
  });

  it('falls back to the first song when nothing has artwork, and to nothing when empty', () => {
    const library = emptyLibrary();
    const first = addCoverSong(library, 'First').song;
    const second = addCoverSong(library, 'Second').song;
    expect(coverWashSongs([first, second]).map((song) => song.title)).toEqual(['First']);
    expect(coverWashSongs([])).toEqual([]);
  });

  it("leads the Setlists wash with each setlist's front cover", () => {
    const library = emptyLibrary();
    const a = addCoverSong(library, 'A', 'Album A', art('a'));
    const b = addCoverSong(library, 'B', 'Album B', art('b'));
    const c = addCoverSong(library, 'C', 'Album C', art('c'));
    const d = addCoverSong(library, 'D', 'Album D', art('d'));
    const first = coverSetlist(a.chart, b.chart);
    const second = coverSetlist(c.chart, d.chart);
    expect(setlistsWashSongs(library, [first, second]).map((song) => song.title)).toEqual([
      'A',
      'C',
      'B',
    ]);
    expect(setlistsWashSongs(library, [])).toEqual([]);
  });
});

describe('adding songs to a setlist', () => {
  it('keeps the order given, saves a copy of each and stops at the limit', () => {
    const { library, chart, setlist } = fixture();
    const second = duplicateChart(chart, 'Live');
    library.charts.push(second);
    const start = setlist.entries.length;
    expect(addChartsToSetlist(library, setlist.id, [second.id, 'gone', chart.id])).toBe(2);
    const added = setlist.entries.slice(start);
    expect(added.map((entry) => entry.chartId)).toEqual([second.id, chart.id]);
    for (const entry of added)
      expect(library.versions.find((version) => version.id === entry.versionId)?.chartId).toBe(
        entry.chartId,
      );
    const many = Array.from({ length: MAX_SETLIST_SONGS }, () => chart.id);
    addChartsToSetlist(library, setlist.id, many);
    expect(setlist.entries).toHaveLength(MAX_SETLIST_SONGS);
  });
});
