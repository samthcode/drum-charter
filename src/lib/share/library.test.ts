import { describe, expect, it } from 'vitest';
import { newDrumSheet } from '../drums';
import { emptyLibrary, newChart, newSection, newSong } from '../model';
import { parseLyrics } from '../sectioning';
import { moveToDeleted } from '../recently-deleted';
import { decodeShare, encodeShare, type Sharing } from './codec';
import { savedPlace, saveShared, sharedLibrary } from './library';

const groove = (tick = 0) => {
  const sheet = newDrumSheet('4/4');
  sheet.bars[0][0].hits.push({ tick, drum: 'snare' });
  return sheet;
};
function charted(title = 'Porchlight') {
  const song = newSong(title, 'The Fixtures');
  const chart = newChart(song.id, parseLyrics('One more for the road\nLeave the lantern on'));
  chart.content.sections = [
    { ...newSection('', 'verse'), bars: 8, lyricRange: { start: 0, end: 2 }, sheets: [groove()] },
  ];
  return { song, chart };
}
const send = async (item: Sharing) =>
  decodeShare(await encodeShare(item, { lyrics: true, artwork: true }));
const set = () =>
  send({
    kind: 'setlist',
    name: 'Friday',
    notes: 'Doors at seven',
    entries: [
      { ...charted(), note: 'Straight in', pinnedView: 'lyrics' },
      { ...charted('Second'), note: '' },
    ],
  });

describe('saving something shared', () => {
  it('adds a chart with its song, lyrics and scores', async () => {
    const item = await send({ kind: 'chart', ...charted() });
    expect(savedPlace(emptyLibrary(), item)).toBeNull();
    const { library, saved } = saveShared(emptyLibrary(), item);
    expect(library.songs.map((song) => song.title)).toEqual(['Porchlight']);
    expect(library.charts[0].source.lines).toHaveLength(2);
    expect(library.sheetMusic).toHaveLength(1);
    expect(saved.href).toBe(`/charts/${library.charts[0].id}/edit`);
    expect(savedPlace(library, item)).toBe(saved.href);
  });

  it('adds a setlist in order, with a saved copy for each song', async () => {
    const { library, saved } = saveShared(emptyLibrary(), await set());
    const [setlist] = library.setlists;
    expect(saved.href).toBe(`/setlists/${setlist.id}`);
    expect(setlist).toMatchObject({ name: 'Friday', notes: 'Doors at seven' });
    expect(setlist.entries.map((entry) => [entry.note, entry.pinnedView])).toEqual([
      ['Straight in', 'lyrics'],
      ['', undefined],
    ]);
    expect(new Set(library.versions.map((v) => v.id)).size).toBe(2);
  });

  it('gives a song already here another arrangement, and leaves its own alone', async () => {
    const own = charted();
    own.song.album = 'Mine';
    const library = { ...emptyLibrary(), songs: [own.song], charts: [own.chart] };
    const before = structuredClone(library);
    const { library: after } = saveShared(library, await send({ kind: 'chart', ...charted() }));
    expect(after.songs).toHaveLength(1);
    expect(after.songs[0]).toMatchObject({ id: own.song.id, album: 'Mine' });
    expect(after.charts).toHaveLength(2);
    expect(after.charts.every((chart) => chart.songId === own.song.id)).toBe(true);
    expect(library).toEqual(before);
  });

  it('keeps two recordings of one title apart', async () => {
    const recording = (providerId: string) => {
      const { song, chart } = charted();
      return { song: { ...song, provider: 'itunes' as const, providerId }, chart };
    };
    const own = recording('1');
    const library = { ...emptyLibrary(), songs: [own.song], charts: [own.chart] };
    const shared = await send({ kind: 'chart', ...recording('2') });
    expect(saveShared(library, shared).library.songs).toHaveLength(2);
    const same = await send({ kind: 'chart', ...recording('1') });
    expect(saveShared(library, same).library.songs).toHaveLength(1);
  });

  it('knows a score that is already in Sheet Music', async () => {
    const sheet = { ...groove(), name: 'Shuffle' };
    const item = await send({ kind: 'score', sheet });
    const { library } = saveShared(emptyLibrary(), item);
    expect(library.sheetMusic).toHaveLength(1);
    expect(savedPlace(library, item)).toBe('/sheet-music');
    expect(savedPlace({ ...emptyLibrary(), sheetMusic: [sheet] }, item)).toBe('/sheet-music');
  });

  it('saves again beside something it left in Recently deleted', async () => {
    const item = await set();
    const { library } = saveShared(emptyLibrary(), item);
    const gone = structuredClone(library);
    moveToDeleted(gone, 'setlist', library.setlists[0].id);
    expect(savedPlace(gone, item)).toBeNull();
    const again = saveShared(gone, item).library;
    expect(again.setlists).toHaveLength(1);
    expect(again.setlists[0].id).not.toBe(library.setlists[0].id);
  });

  it('keeps the scores of cues whose lyrics were not found', async () => {
    const item = await send({ kind: 'chart', ...charted() });
    if (item.kind !== 'chart') throw new Error(item.kind);
    const { chart } = item.charts[0];
    const leftOver = [
      { line: 0, placement: 'end' as const, text: 'Fill', sheets: [groove(24)] },
      { line: 1, placement: 'end' as const, text: 'Words only' },
    ];
    const { library } = saveShared(emptyLibrary(), item, new Map([[0, { chart, leftOver }]]));
    expect(library.sheetMusic!.map((sheet) => sheet.name)).toContain('Porchlight — Lyric cue');
    expect(library.sheetMusic).toHaveLength(2);
  });

  it('keeps unchanged chart identities across hydration updates', async () => {
    const item = await set();
    if (item.kind !== 'setlist') throw new Error(item.kind);
    const firstHydrated = new Map<
      number,
      { chart: (typeof item.charts)[0]['chart']; leftOver: [] }
    >();
    const first = sharedLibrary(item, firstHydrated);
    const updatedChart = structuredClone(item.charts[1].chart);
    updatedChart.content.notes = 'Hydrated';
    const nextHydrated = new Map([[1, { chart: updatedChart, leftOver: [] }]]);
    const second = sharedLibrary(item, nextHydrated, {
      hydrated: firstHydrated,
      charts: first.charts,
    });
    expect(second.charts[0]).toBe(first.charts[0]);
    expect(second.charts[1]).not.toBe(first.charts[1]);
    expect(second.charts[1].content.notes).toBe('Hydrated');
  });

  it('reuses one version snapshot per chart across repeated setlist entries', async () => {
    const one = charted('Repeated');
    const item = await send({
      kind: 'setlist',
      name: 'Marathon',
      notes: '',
      entries: Array.from({ length: 100 }, (_, i) => ({ ...one, note: `Pass ${i}` })),
    });
    if (item.kind !== 'setlist') throw new Error(item.kind);
    const lib = sharedLibrary(item);
    expect(lib.versions).toHaveLength(100);
    expect(new Set(lib.versions.map((v) => v.id)).size).toBe(100);
    expect(lib.versions[0].content).toBe(lib.versions[99].content);
  });

  it('shows the same library each time', async () => {
    const item = await set();
    if (item.kind === 'score') throw new Error(item.kind);
    const ids = () => {
      const { songs, charts, versions, setlists } = sharedLibrary(item);
      return [songs, charts, versions, setlists, setlists[0].entries].map((list) =>
        list.map(({ id }) => id),
      );
    };
    expect(ids()).toEqual(ids());
  });
});
