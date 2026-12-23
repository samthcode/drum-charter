import { describe, expect, it } from 'vitest';
import {
  duplicateChart,
  emptyLibrary,
  newChart,
  newSong,
  uid,
  type Library,
  type Setlist,
} from './model';
import { addChartsToSetlist } from './setlists';
import { fold, searchLibrary, songMatches } from './search';

function add(library: Library, title: string, artist = '') {
  const song = newSong(title, artist);
  const chart = newChart(song.id);
  chart.updatedAt = `2020-01-01T00:00:${String(library.charts.length).padStart(2, '0')}.000Z`;
  library.songs.push(song);
  library.charts.unshift(chart);
  return { song, chart };
}

function setlist(library: Library, name: string, chartIds: string[] = []): Setlist {
  const set: Setlist = { id: uid(), name, notes: '', updatedAt: '2020-01-01', entries: [] };
  library.setlists.push(set);
  addChartsToSetlist(library, set.id, chartIds);
  return set;
}

/** Search fresh each time: an index lasts as long as its library object. */
const search = (library: Library, query: string, preferSetlists?: boolean) =>
  searchLibrary({ ...library }, query, preferSetlists);

describe('library search', () => {
  it('reads words the way they are typed', () => {
    expect(fold('  Hey  Ya! ')).toBe('hey ya');
    const song = newSong("Don't Stop", 'Beyoncé');
    for (const query of ['dont stop', 'don’t', 'beyonce', 'beyonce dont', 'STOP'])
      expect(songMatches(song, query)).toBe(true);
    expect(songMatches(song, 'dont start')).toBe(false);
    expect(songMatches(song, '  ')).toBe(false);
  });

  it('opens the song searched for, not a setlist that contains it', () => {
    const library = emptyLibrary();
    const { song, chart } = add(library, 'Lantern Road', 'Mira Vale');
    const set = setlist(library, 'Friday covers', [chart.id]);
    for (const prefer of [false, true]) {
      const found = search(library, 'lantern', prefer);
      expect(found.best).toMatchObject({ kind: 'song', song: { id: song.id } });
      expect(found.setlists).toEqual([]);
      expect(found.contents).toMatchObject([{ setlist: { id: set.id }, song: { id: song.id } }]);
    }
  });

  it('never offers Enter a setlist found only by its contents or notes', () => {
    const library = emptyLibrary();
    const { chart, song } = add(library, 'Lantern Road');
    const set = setlist(library, 'Friday covers', [chart.id]);
    library.songs = library.songs.filter((item) => item !== song);
    library.charts = [];
    set.notes = 'Bring the brushes';
    for (const query of ['lantern', 'brushes']) {
      const found = search(library, query);
      expect(found.contents).toHaveLength(1);
      expect(found.best).toBeNull();
    }
  });

  it('puts the closest name first and prefers a setlist only on a tie where asked', () => {
    const library = emptyLibrary();
    const { song } = add(library, 'One');
    add(library, 'One Drop');
    add(library, 'Someone Else');
    add(library, 'Fields', 'Day One');
    const set = setlist(library, 'One');
    const found = search(library, 'one');
    expect(found.songs.map((hit) => hit.song.title)).toEqual([
      'One',
      'One Drop',
      'Fields',
      'Someone Else',
    ]);
    expect(found.best).toMatchObject({ kind: 'song', song: { id: song.id } });
    expect(search(library, 'one', true).best).toMatchObject({ setlist: { id: set.id } });
    // A closer setlist name wins outright.
    set.name = 'Drop';
    expect(search(library, 'drop').best).toMatchObject({ setlist: { id: set.id } });
  });

  it('opens the main arrangement, or the one whose name was typed', () => {
    const library = emptyLibrary();
    const { song, chart } = add(library, 'Lantern Road');
    const brushes = duplicateChart(chart, 'Brushes');
    library.charts.unshift(brushes);
    song.mainChartId = chart.id;
    expect(search(library, 'lantern').songs).toMatchObject([{ chartId: chart.id }]);
    expect(search(library, 'lantern brushes').songs).toMatchObject([
      { chartId: brushes.id, arrangement: 'Brushes' },
    ]);
    // Names the app gives out would match every song.
    expect(search(library, 'main chart').songs).toEqual([]);
  });

  it('leaves out songs with no arrangement left', () => {
    const library = emptyLibrary();
    library.songs.push(newSong('Uncharted'));
    expect(search(library, 'uncharted').songs).toEqual([]);
  });
});
