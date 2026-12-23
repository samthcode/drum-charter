import { describe, expect, it } from 'vitest';
import {
  chartsForSong,
  deleteChart,
  emptyLibrary,
  newChart,
  newSection,
  newSong,
  renumberChartNames,
  type Library,
} from './model';
import { moveToDeleted, restoreDeleted, undoDelete } from './recently-deleted';
import { parseLyrics } from './sectioning';
import {
  blankArrangement,
  chartDisplayNames,
  mainChart,
  newChartForSong,
  primaryChart,
  recentSongs,
  settleMainCharts,
} from './chart-names';
import { createBackup, mergeBackup } from './storage';

describe('chart names', () => {
  it('keeps the first chart as Main chart and gives additional charts distinct arrangement names', () => {
    const song = newSong();
    const other = newChart(newSong().id);
    const first = newChartForSong(song.id, [other]);
    expect(first.content.name).toBe('Main chart');
    const second = newChartForSong(song.id, [other, first]);
    expect(second.content.name).toBe('Arrangement 2');
    const source = parseLyrics('Original material');
    const third = newChartForSong(song.id, [second, other, first], source);
    expect(third.content.name).toBe('Arrangement 3');
    expect(third.source).toEqual(source);
    expect(first.content.name).toBe('Main chart');
  });

  it('closes gaps after deletion while keeping custom names and other songs unchanged', () => {
    const library = emptyLibrary();
    const first = newChartForSong(newSong().id, []);
    const second = newChartForSong(first.songId, [first]);
    const third = newChartForSong(first.songId, [second, first]);
    const custom = newChart(first.songId);
    custom.content.name = 'Arrangement 42';
    custom.automaticName = 'custom';
    const other = newChartForSong(newSong().id, []);
    library.charts = [custom, other, third, second, first];
    deleteChart(library, second.id);
    expect(third.content.name).toBe('Arrangement 2');
    expect(custom.content.name).toBe('Arrangement 42');
    expect(other.content.name).toBe('Main chart');
    expect(newChartForSong(first.songId, library.charts).content.name).toBe('Arrangement 4');
  });

  it('normalizes legacy generated names on load without changing custom names or IDs', () => {
    const first = newChart(newSong().id);
    const legacy = newChart(first.songId);
    legacy.content.name = 'Arrangement 7';
    const custom = newChart(first.songId);
    custom.content.name = 'Acoustic set';
    renumberChartNames([custom, legacy, first]);
    expect(legacy.content.name).toBe('Arrangement 2');
    expect(legacy.automaticName).toBe('arrangement');
    expect(custom.content.name).toBe('Acoustic set');
  });

  it('restores an older backup without duplicating charts just because their automatic numbers changed', () => {
    const library = emptyLibrary();
    const song = newSong();
    library.songs.push(song);
    const first = newChartForSong(song.id, []);
    const second = newChartForSong(song.id, [first]);
    const third = newChartForSong(song.id, [second, first]);
    library.charts = [third, second, first];
    const backup = createBackup(library);
    deleteChart(library, second.id);
    expect(third.content.name).toBe('Arrangement 2');
    const restored = mergeBackup(library, backup);
    expect(restored.charts).toHaveLength(3);
    expect(new Set(restored.charts.map((chart) => chart.id))).toEqual(
      new Set([first.id, second.id, third.id]),
    );
    expect(restored.charts.find((chart) => chart.id === third.id)?.content.name).toBe(
      'Arrangement 2',
    );
    expect(mergeBackup(restored, backup).charts).toHaveLength(3);
  });

  it('disambiguates duplicate names per song in canonical order without modifying chart content', () => {
    const song = newSong();
    const first = newChart(song.id);
    const second = newChart(song.id);
    const unique = newChart(song.id);
    unique.content.name = 'Acoustic set';
    const other = newChart(newSong().id);
    const charts = [second, other, unique, first];
    const labels = chartDisplayNames(charts);
    expect(labels.get(second.id)).toBe('Main chart · Chart 2');
    expect(labels.get(first.id)).toBe('Main chart · Chart 1');
    expect(labels.get(other.id)).toBe('Main chart');
    expect(labels.get(unique.id)).toBe('Acoustic set');
    const third = newChart(song.id);
    charts.unshift(third);
    expect(chartDisplayNames(charts).get(third.id)).toBe('Main chart · Chart 3');
    expect(chartDisplayNames(charts.filter((chart) => chart.id !== second.id)).get(third.id)).toBe(
      'Main chart · Chart 2',
    );
    charts.shift();
    expect(chartDisplayNames([first]).get(first.id)).toBe('Main chart');
    first.content.name = '';
    second.content.name = '';
    expect(chartDisplayNames(charts).get(second.id)).toBe('Untitled chart · Chart 2');
    expect(first.content.name).toBe('');
  });

  it('treats the most recently edited chart as the song primary', () => {
    const song = newSong('Northbound');
    const older = newChartForSong(song.id, []);
    older.updatedAt = '2020-01-01T00:00:00.000Z';
    const newer = newChartForSong(song.id, [older]);
    newer.updatedAt = '2024-01-01T00:00:00.000Z';
    expect(primaryChart([older, newer], song.id)?.id).toBe(newer.id);
    expect(primaryChart([newer, older], song.id)?.id).toBe(newer.id);
    const recent = recentSongs([song], [older, newer], 1);
    expect(recent[0]?.chart.id).toBe(newer.id);
  });

  it('keeps an explicit Songs preference separate from the most recently edited chart', () => {
    const song = newSong('Northbound');
    const older = newChartForSong(song.id, []);
    older.updatedAt = '2020-01-01T00:00:00.000Z';
    const newer = newChartForSong(song.id, [older]);
    newer.updatedAt = '2024-01-01T00:00:00.000Z';
    song.mainChartId = older.id;
    expect(mainChart([newer, older], song)?.id).toBe(older.id);
    expect(primaryChart([newer, older], song.id)?.id).toBe(newer.id);
    expect(recentSongs([song], [newer, older])[0]?.chart.id).toBe(newer.id);
    newer.updatedAt = '2025-01-01T00:00:00.000Z';
    expect(mainChart([newer, older], song)?.id).toBe(older.id);
  });

  it('falls back safely for legacy, missing and wrong-song main preferences', () => {
    const song = newSong('Northbound');
    const chart = newChartForSong(song.id, []);
    const unrelated = newChartForSong(newSong().id, []);
    expect(mainChart([chart], song)?.id).toBe(chart.id);
    song.mainChartId = 'missing';
    expect(mainChart([chart], song)?.id).toBe(chart.id);
    song.mainChartId = unrelated.id;
    expect(mainChart([unrelated, chart], song)?.id).toBe(chart.id);
    expect(mainChart([], song)).toBeUndefined();
  });

  function library(...names: string[]) {
    const lib = emptyLibrary();
    const song = newSong('Northbound');
    lib.songs.push(song);
    const charts = names.map((name, index) => {
      const chart = newChartForSong(song.id, lib.charts);
      chart.content.name = name;
      chart.updatedAt = `2020-01-0${index + 1}T00:00:00.000Z`;
      lib.charts.unshift(chart);
      return chart;
    });
    return { lib, song, charts };
  }

  it('never lets an empty arrangement stand in for a fuller one', () => {
    const { lib, song, charts } = library('Finished', 'Lyrics', 'Empty');
    const [finished, lyrics] = charts;
    finished.content.sections = [newSection('Verse 1', 'verse')];
    lyrics.source.raw = 'We drive into the morning';
    expect(mainChart(lib.charts, song)?.id).toBe(finished.id);
    lib.charts = lib.charts.filter((chart) => chart !== finished);
    expect(mainChart(lib.charts, song)?.id).toBe(lyrics.id);
  });

  it('keeps the first arrangement as main when more are added and edited', () => {
    const { lib, song, charts } = library('First');
    const before = structuredClone(lib);
    settleMainCharts(lib);
    expect(song.mainChartId).toBeUndefined();
    const second = newChartForSong(song.id, lib.charts);
    second.content.sections = [newSection('Verse 1', 'verse')];
    second.updatedAt = '2030-01-01T00:00:00.000Z';
    lib.charts.unshift(second);
    settleMainCharts(lib, before);
    expect(song.mainChartId).toBe(charts[0].id);
    second.updatedAt = '2031-01-01T00:00:00.000Z';
    settleMainCharts(lib, structuredClone(lib));
    expect(mainChart(lib.charts, song)?.id).toBe(charts[0].id);
  });

  it('settles an older library once, and again only when the main arrangement goes', () => {
    const { lib, song, charts } = library('Studio', 'Live', 'Empty');
    for (const chart of charts.slice(0, 2))
      chart.content.sections = [newSection('Verse 1', 'verse')];
    settleMainCharts(lib);
    expect(song.mainChartId).toBe(charts[1].id);
    charts[0].updatedAt = '2030-01-01T00:00:00.000Z';
    settleMainCharts(lib);
    expect(song.mainChartId).toBe(charts[1].id);

    const before = structuredClone(lib);
    const deleted = moveToDeleted(lib, 'chart', charts[1].id)!;
    settleMainCharts(lib, before);
    expect(song.mainChartId).toBe(charts[0].id);
    undoDelete(lib, [deleted]);
    expect(song.mainChartId).toBe(charts[1].id);
    expect(lib.deleted).toBeUndefined();
  });

  /** As the app changes a library: in place, then named and settled. */
  function change(lib: Library, edit: () => void) {
    const before = structuredClone(lib);
    edit();
    renumberChartNames(lib.charts);
    settleMainCharts(lib, before);
  }
  const addArrangement = (lib: Library, songId: string) =>
    change(lib, () => lib.charts.unshift(newChartForSong(songId, lib.charts)));
  const ofSong = (lib: Library, songId: string) =>
    chartsForSong(lib.charts, songId).map((chart) => [chart.id, chart.content.name]);

  it.each([0, 1, 2])(
    'puts arrangement %i back in order, under its own name and as main, after others are added',
    (deleting) => {
      const { lib, song } = library('Studio');
      const mainId = lib.charts[0].id;
      addArrangement(lib, song.id);
      addArrangement(lib, song.id);
      const before = ofSong(lib, song.id);
      let deleted = '';
      change(lib, () => {
        deleted = moveToDeleted(lib, 'chart', before[deleting][0])!;
      });
      addArrangement(lib, song.id);
      const other = newSong('Unrelated');
      change(lib, () => {
        lib.songs.unshift(other);
        lib.charts.unshift(newChartForSong(other.id, lib.charts));
      });
      change(lib, () => undoDelete(lib, [deleted]));
      expect(ofSong(lib, song.id).slice(0, 3)).toEqual(before);
      expect(ofSong(lib, song.id)[3][1]).toBe('Arrangement 4');
      expect(song.mainChartId).toBe(mainId);
    },
  );

  it('makes a song’s only arrangement main again on Undo, though another took its place', () => {
    const { lib, song, charts } = library('Studio');
    let deleted = '';
    change(lib, () => {
      deleted = moveToDeleted(lib, 'chart', charts[0].id)!;
    });
    addArrangement(lib, song.id);
    change(lib, () => undoDelete(lib, [deleted]));
    expect(ofSong(lib, song.id)[0]).toEqual([charts[0].id, 'Studio']);
    expect(mainChart(lib.charts, song)?.id).toBe(charts[0].id);
  });

  it('puts several deleted arrangements back in order, whichever returns first', () => {
    for (const first of [0, 1]) {
      const { lib, song, charts } = library('Studio', 'Live', 'Acoustic');
      renumberChartNames(lib.charts);
      const before = ofSong(lib, song.id);
      const deleted = [charts[0], charts[1]].map((chart) => moveToDeleted(lib, 'chart', chart.id)!);
      restoreDeleted(lib, deleted[first]);
      restoreDeleted(lib, deleted[1 - first]);
      expect(ofSong(lib, song.id)).toEqual(before);
    }
  });

  it('leaves a lone arrangement main when an older main one is restored', () => {
    const { lib, song, charts } = library('Studio', 'Live');
    song.mainChartId = charts[0].id;
    let deleted = '';
    change(lib, () => {
      deleted = moveToDeleted(lib, 'chart', charts[0].id)!;
    });
    expect(mainChart(lib.charts, song)?.id).toBe(charts[1].id);
    change(lib, () => restoreDeleted(lib, deleted));
    expect(mainChart(lib.charts, song)?.id).toBe(charts[1].id);
  });

  it('leaves a lone arrangement main when a backup brings one marked main', () => {
    const { lib, song, charts } = library('Studio');
    const other = structuredClone(lib);
    addArrangement(other, song.id);
    other.songs[0].mainChartId = other.charts[0].id;
    const merged = mergeBackup(lib, createBackup(other));
    expect(merged.charts).toHaveLength(2);
    expect(mainChart(merged.charts, merged.songs[0])?.id).toBe(charts[0].id);
  });

  it('starts a blank arrangement at the tempo and time signature the song already has', () => {
    const { lib, song, charts } = library('Studio');
    Object.assign(charts[0].content, {
      bpm: 92,
      bpmAuto: true,
      meter: '6/8',
      tempoUnit: 'dotted-quarter',
      notes: 'Brushes',
    });
    charts[0].content.sections = [newSection('Verse 1', 'verse')];
    const blank = blankArrangement(lib, song, true);
    expect(blank.content).toMatchObject({
      bpm: 92,
      bpmAuto: true,
      meter: '6/8',
      tempoUnit: 'dotted-quarter',
      notes: '',
    });
    expect(blank.content.sections).toEqual([]);
    expect(blank.initialTimingPending).toBeUndefined();

    charts[0].content.tempoUnit = 'eighth';
    expect(blankArrangement(lib, song, true).content.tempoUnit).toBe('eighth');

    charts[0].content.bpm = null;
    expect(blankArrangement(lib, song, true).initialTimingPending).toBe(true);
    expect(blankArrangement(lib, song, false).initialTimingPending).toBeUndefined();
  });

  it('undoes a deletion without leaving the scores it saved behind', () => {
    const { lib, charts } = library('Studio', 'Live');
    lib.sheetMusic = [];
    const before = structuredClone(lib);
    const deleted = moveToDeleted(lib, 'chart', charts[1].id)!;
    lib.sheetMusic = [{ id: 'kept', bars: [] } as never];
    undoDelete(lib, [deleted], ['kept']);
    expect(lib.sheetMusic).toEqual([]);
    expect(lib.charts.map((chart) => chart.id)).toEqual(before.charts.map((chart) => chart.id));
  });
});
