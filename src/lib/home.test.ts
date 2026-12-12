import { describe, expect, it } from 'vitest';
import { emptyLibrary, newChart, newSection, newSong, uid, type Library } from './model';
import { parseLyrics } from './sectioning';
import {
  chartStats,
  homeMainChart,
  homePinnedSetlist,
  homeRecentCount,
  homeRecents,
  homeSetlistsFirst,
} from './home';

function addSong(library: Library, title: string) {
  const song = newSong(title, 'Band');
  const chart = newChart(song.id);
  library.songs.push(song);
  library.charts.push(chart);
  return { song, chart };
}

describe('home recents', () => {
  it('makes the most recently edited song Latest and keeps it out of the grid', () => {
    const library = emptyLibrary();
    const a = addSong(library, 'A');
    const b = addSong(library, 'B');
    const c = addSong(library, 'C');
    a.chart.updatedAt = '2026-12-01T00:00:00.000Z';
    b.chart.updatedAt = '2026-12-03T00:00:00.000Z';
    c.chart.updatedAt = '2026-12-02T00:00:00.000Z';
    const { latest, rest } = homeRecents(library.songs, library.charts, 5);
    expect(latest?.song.id).toBe(b.song.id);
    expect(rest.map((item) => item.song.id)).toEqual([c.song.id, a.song.id]);
  });

  it('counts Latest within the recent limit', () => {
    const library = emptyLibrary();
    for (let i = 0; i < 10; i++) addSong(library, `Song ${i}`);
    const { latest, rest } = homeRecents(library.songs, library.charts, 8);
    expect(latest).not.toBeNull();
    expect(rest).toHaveLength(7);
  });

  it('has no Latest song in an empty library', () => {
    expect(homeRecents([], [], 5)).toEqual({ latest: null, rest: [] });
  });

  it('opens the main arrangement only when the preference asks for it', () => {
    const library = emptyLibrary();
    const { song, chart } = addSong(library, 'A');
    const main = newChart(song.id);
    library.charts.push(main);
    // The main arrangement is the older one, so the fallback (latest edit) is distinguishable.
    chart.updatedAt = '2026-12-02T00:00:00.000Z';
    main.updatedAt = '2026-12-01T00:00:00.000Z';
    song.mainChartId = main.id;
    expect(homeMainChart(library.charts, song, 'latest')).toBeNull();
    expect(homeMainChart(library.charts, song, 'main')?.id).toBe(main.id);
    song.mainChartId = 'deleted';
    expect(homeMainChart(library.charts, song, 'main')?.id).toBe(chart.id);
  });

  it('puts setlists first only when chosen and at least one exists', () => {
    expect(homeSetlistsFirst('setlists-first', 2)).toBe(true);
    expect(homeSetlistsFirst('setlists-first', 0)).toBe(false);
    expect(homeSetlistsFirst('songs-first', 2)).toBe(false);
    expect(homeSetlistsFirst('pinned-first', 2)).toBe(false);
  });
});

describe('chart stats', () => {
  it('counts confirmed sections and reports BPM', () => {
    const chart = newChart(uid());
    chart.content.bpm = 120;
    chart.content.sections = [newSection('Verse'), { ...newSection('Chorus'), candidate: true }];
    expect(chartStats(chart)).toEqual({ bpm: 120, sections: 1, lyricsOnly: false });
  });

  it('treats a chart with lyrics and no sections as lyrics only, and omits a missing BPM', () => {
    const chart = newChart(uid(), parseLyrics('One line\nAnother line'));
    chart.content.sections = [];
    expect(chartStats(chart)).toEqual({ bpm: null, sections: 0, lyricsOnly: true });
  });
});

describe('home recent count', () => {
  it('fills whole rows, leaving one cell of the grid for All songs', () => {
    // Latest sits above the grid, so the count is Latest plus columns × rows − 1 covers.
    expect(homeRecentCount(3, 2)).toBe(6);
    expect(homeRecentCount(3, 4)).toBe(12);
    expect(homeRecentCount(6, 3)).toBe(18);
    expect(homeRecentCount(0, 2)).toBe(2);
  });
});

describe('home pinned setlist', () => {
  const setlists = [
    { id: 'a', updatedAt: '2026-12-01T00:00:00.000Z' },
    { id: 'b', updatedAt: '2026-12-03T00:00:00.000Z' },
    { id: 'c', updatedAt: '2026-12-02T00:00:00.000Z' },
  ];

  it('pins only when Home order asks for it', () => {
    expect(
      homePinnedSetlist(setlists, { homeOrder: 'setlists-first', pinnedSetlistId: 'a' }),
    ).toBeNull();
  });

  it('pins the chosen setlist, else the latest edited', () => {
    expect(
      homePinnedSetlist(setlists, { homeOrder: 'pinned-first', pinnedSetlistId: 'a' })?.id,
    ).toBe('a');
    expect(
      homePinnedSetlist(setlists, { homeOrder: 'pinned-first', pinnedSetlistId: null })?.id,
    ).toBe('b');
    expect(
      homePinnedSetlist(setlists, { homeOrder: 'pinned-first', pinnedSetlistId: 'gone' })?.id,
    ).toBe('b');
    expect(homePinnedSetlist([], { homeOrder: 'pinned-first', pinnedSetlistId: null })).toBeNull();
  });
});
