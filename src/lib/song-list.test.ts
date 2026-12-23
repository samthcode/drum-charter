import { describe, expect, it } from 'vitest';
import type { SongSort } from './collection-sort';
import { emptyLibrary, newChart, newSection, newSong, type Library } from './model';
import {
  filterOptions,
  filterSongs,
  liveFilters,
  songDetail,
  songList,
  sortSongs,
  toggleFilter,
  type SongFilters,
} from './song-list';

type Spec = {
  title: string;
  artist?: string;
  bpm?: number;
  meter?: string;
  edited?: string;
  empty?: boolean;
  sectionMeter?: string;
  uncertain?: boolean;
};

function library(...specs: Spec[]): Library {
  const lib = emptyLibrary();
  for (const spec of specs) {
    const song = newSong(spec.title, spec.artist ?? '');
    const chart = newChart(song.id);
    chart.updatedAt = spec.edited ?? '2026-01-01T12:00:00.000Z';
    chart.content.bpm = spec.bpm ?? null;
    chart.content.meter = spec.meter ?? '4/4';
    if (!spec.empty) {
      const section = newSection('Verse 1', 'verse');
      section.bars = 8;
      section.meter = spec.sectionMeter ?? '';
      if (spec.uncertain) Object.assign(section, { barsAuto: true, barsConfident: false });
      chart.content.sections = [section];
    }
    lib.songs.push(song);
    lib.charts.unshift(chart);
  }
  return lib;
}

const titles = (songs: readonly { song: { title: string } }[]) =>
  songs.map(({ song }) => song.title);

describe('the Songs list', () => {
  it('says the tempo, metres, last edit and what to check', () => {
    const today = new Date('2026-06-10T12:00:00');
    const [plain, mixed, blank] = songList(
      library(
        { title: 'A', bpm: 117, edited: '2026-06-10T09:00:00' },
        { title: 'B', bpm: 90, sectionMeter: '3/4', uncertain: true, edited: '2026-05-03T09:00' },
        { title: 'C', empty: true, meter: '', edited: '2025-05-03T09:00' },
      ),
    );
    expect(songDetail(plain, today)).toBe('117 BPM · 4/4 · Edited today');
    expect(songDetail(mixed, today)).toBe(
      '90 BPM · 4/4, 3/4 · Edited 3 May · 1 bar count to check',
    );
    expect(songDetail(blank, today)).toBe('Empty chart · No tempo · Edited 3 May 2025');
  });

  it('reads tempo from the main arrangement and the last edit from any', () => {
    const lib = library({ title: 'A', bpm: 100, edited: '2026-01-01T00:00:00.000Z' });
    const song = lib.songs[0];
    const live = { ...structuredClone(lib.charts[0]), id: 'live' };
    live.content.bpm = 140;
    live.updatedAt = '2026-02-01T00:00:00.000Z';
    lib.charts.unshift(live);
    song.mainChartId = lib.charts[1].id;
    const [facts] = songList(lib);
    expect(facts).toMatchObject({ bpm: 100, editedAt: live.updatedAt, main: lib.charts[1] });
    expect(facts.charts.map((chart) => chart.id)).toEqual([lib.charts[1].id, 'live']);
  });

  it('leaves out songs with no arrangement', () => {
    const lib = library({ title: 'A' });
    lib.charts = [];
    expect(songList(lib)).toEqual([]);
  });

  it('sorts both ways with missing values always last', () => {
    const songs = songList(
      library(
        { title: 'Track 10', artist: 'Zed', bpm: 90, edited: '2026-01-03T00:00:00.000Z' },
        { title: 'track 2', bpm: 120, edited: '2026-01-01T00:00:00.000Z' },
        { title: 'Aria', artist: 'abel', edited: '2026-01-02T00:00:00.000Z' },
      ),
    );
    const sorted = (order: SongSort) => titles(sortSongs(songs, order));
    expect(sorted('name-asc')).toEqual(['Aria', 'track 2', 'Track 10']);
    expect(sorted('name-desc')).toEqual(['Track 10', 'track 2', 'Aria']);
    expect(sorted('tempo-asc')).toEqual(['Track 10', 'track 2', 'Aria']);
    expect(sorted('tempo-desc')).toEqual(['track 2', 'Track 10', 'Aria']);
    expect(sorted('artist-asc')).toEqual(['Aria', 'Track 10', 'track 2']);
    expect(sorted('artist-desc')).toEqual(['Track 10', 'Aria', 'track 2']);
    expect(sorted('edited-desc')).toEqual(['Track 10', 'Aria', 'track 2']);
  });
});

describe('song filters', () => {
  const songs = songList(
    library(
      { title: 'Slow', artist: 'Mira', bpm: 79 },
      { title: 'Eighty', artist: 'mira ', bpm: 80, sectionMeter: '6/8' },
      { title: 'Fast', artist: 'Otto', bpm: 180, meter: '6/8', uncertain: true },
      { title: 'Unknown' },
    ),
  );
  const shown = (filters: SongFilters) => titles(filterSongs(songs, filters));

  it('widens within a filter and narrows across filters', () => {
    expect(shown({})).toHaveLength(4);
    expect(shown({ tempo: ['0'] })).toEqual(['Slow']);
    expect(shown({ tempo: ['0', '80'] })).toEqual(['Slow', 'Eighty']);
    expect(shown({ metre: ['6/8'] })).toEqual(['Eighty', 'Fast']);
    expect(shown({ metre: ['6/8'], artist: ['mira'] })).toEqual(['Eighty']);
    expect(shown({ check: ['check'] })).toEqual(['Fast', 'Unknown']);
  });

  it('counts what each choice would show, given the other filters', () => {
    const count = (filters: SongFilters, key: 'tempo' | 'artist' | 'metre') =>
      filterOptions(songs, filters, key).map((option) => [option.label, option.count]);
    expect(count({}, 'tempo')).toEqual([
      ['Under 80', 1],
      ['80–99', 1],
      ['140 and over', 1],
      ['No tempo', 1],
    ]);
    expect(count({}, 'artist')).toEqual([
      ['Mira', 2],
      ['Otto', 1],
      ['No artist', 1],
    ]);
    expect(count({ artist: ['otto'] }, 'artist')).toEqual(count({}, 'artist'));
    expect(count({ artist: ['otto'] }, 'tempo')).toEqual([
      ['Under 80', 0],
      ['80–99', 0],
      ['140 and over', 1],
      ['No tempo', 0],
    ]);
  });

  it('toggles choices and drops those no song has any more', () => {
    const one = toggleFilter({}, 'artist', 'mira');
    expect(one).toEqual({ artist: ['mira'] });
    expect(toggleFilter(one, 'artist', 'mira')).toEqual({});
    expect(liveFilters(songs, { artist: ['mira', 'gone'], metre: ['5/4'] })).toEqual({
      artist: ['mira'],
    });
  });
});
