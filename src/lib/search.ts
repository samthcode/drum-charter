import { chartDisplayNames, isAppGivenName, mainChart } from './chart-names';
import type { Chart, ChartVersion, Library, Setlist, Song } from './model-core';

/** Lower is closer. A null rank is no match. */
export const RANK = { exact: 0, start: 1, words: 2, mixed: 3, loose: 4 } as const;
export type Rank = (typeof RANK)[keyof typeof RANK];

/** Compare text as people type it: no case, accents or punctuation. */
export function fold(text: string): string {
  const lower = text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
  const words = lower
    .replace(/['’‘`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return words || lower.trim();
}

const startsWords = (words: readonly string[], text: string) =>
  words.every((word) => ` ${text}`.includes(` ${word}`));

/** How closely folded text matches a folded query: `name` is what people call the item. */
function rankText(name: string, everything: string, query: string): Rank | null {
  if (!query) return null;
  if (name === query) return RANK.exact;
  if (name.startsWith(query)) return RANK.start;
  const words = query.split(' ');
  if (startsWords(words, name)) return RANK.words;
  if (startsWords(words, everything)) return RANK.mixed;
  return words.every((word) => everything.includes(word)) ? RANK.loose : null;
}

const songText = new WeakMap<Song, { title: string; all: string }>();
function foldedSong(song: Song) {
  let text = songText.get(song);
  if (!text) {
    text = {
      title: fold(song.title),
      all: fold(`${song.title} ${song.artist} ${song.album} ${song.version}`),
    };
    songText.set(song, text);
  }
  return text;
}

export function songRank(song: Song, query: string): Rank | null {
  const { title, all } = foldedSong(song);
  return rankText(title, all, fold(query));
}

export const songMatches = (song: Song, query: string) => songRank(song, query) !== null;

export type SongHit = {
  kind: 'song';
  key: string;
  song: Song;
  rank: Rank;
  /** What the hit opens: the main arrangement, or the one whose name was searched for. */
  chartId: string;
  /** Set when the arrangement's own name is what matched. */
  arrangement?: string;
};
export type SetlistHit = { kind: 'setlist'; key: string; setlist: Setlist; rank: Rank };
/** A setlist found by a song in it, or by its notes, rather than by its own name. */
export type ContentsHit = { kind: 'contents'; key: string; setlist: Setlist; song?: Song };

type Entry = { song: Song; main: Chart; charts: Chart[]; editedAt: string };
type Index = {
  entries: Entry[];
  names: Map<string, string>;
  charts: Map<string, Chart>;
  songs: Map<string, Song>;
  versions: Map<string, ChartVersion>;
};

// A library object never changes once published, so its index lasts as long as it does.
const indexes = new WeakMap<Library, Index>();
function indexOf(library: Library): Index {
  let index = indexes.get(library);
  if (!index) {
    const bySong = new Map<string, Chart[]>();
    for (const chart of library.charts) {
      const group = bySong.get(chart.songId);
      if (group) group.push(chart);
      else bySong.set(chart.songId, [chart]);
    }
    index = {
      entries: library.songs.flatMap((song) => {
        const charts = bySong.get(song.id);
        const main = charts && mainChart(charts, song);
        if (!main) return [];
        const editedAt = charts.reduce(
          (latest, chart) => (chart.updatedAt > latest ? chart.updatedAt : latest),
          '',
        );
        return [{ song, main, charts, editedAt }];
      }),
      names: chartDisplayNames(library.charts),
      charts: new Map(library.charts.map((chart) => [chart.id, chart])),
      songs: new Map(library.songs.map((song) => [song.id, song])),
      versions: new Map(library.versions.map((version) => [version.id, version])),
    };
    indexes.set(library, index);
  }
  return index;
}

export type LibraryMatches = {
  songs: SongHit[];
  /** Setlists whose own name matches. */
  setlists: SetlistHit[];
  contents: ContentsHit[];
  /** The one hit Enter opens: the closest name, never a setlist that merely contains a match. */
  best: SongHit | SetlistHit | null;
};

/** Search the saved library. `preferSetlists` settles a tie between a song and a setlist. */
export function searchLibrary(
  library: Library,
  rawQuery: string,
  preferSetlists = false,
): LibraryMatches {
  const query = fold(rawQuery);
  if (!query) return { songs: [], setlists: [], contents: [], best: null };
  const { entries, names, charts, songs, versions } = indexOf(library);

  const songHits: (SongHit & { editedAt: string })[] = [];
  for (const { song, main, charts: arrangements, editedAt } of entries) {
    const { title, all } = foldedSong(song);
    const rank = rankText(title, all, query);
    if (rank !== null) {
      songHits.push({
        kind: 'song',
        key: `song-${song.id}`,
        song,
        rank,
        chartId: main.id,
        editedAt,
      });
      continue;
    }
    for (const chart of arrangements) {
      if (isAppGivenName(chart.content.name)) continue;
      const name = names.get(chart.id) ?? chart.content.name;
      if (rankText(title, `${all} ${fold(name)}`, query) === null) continue;
      songHits.push({
        kind: 'song',
        key: `chart-${chart.id}`,
        song,
        rank: RANK.mixed,
        chartId: chart.id,
        arrangement: name,
        editedAt: chart.updatedAt,
      });
    }
  }
  songHits.sort((a, b) => a.rank - b.rank || b.editedAt.localeCompare(a.editedAt));

  const setlistHits: SetlistHit[] = [];
  const contents: ContentsHit[] = [];
  const byEdit = [...library.setlists].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  for (const setlist of byEdit) {
    const name = fold(setlist.name);
    const rank = rankText(name, name, query);
    if (rank !== null) {
      setlistHits.push({ kind: 'setlist', key: `setlist-${setlist.id}`, setlist, rank });
      continue;
    }
    let found: Song | undefined;
    for (const entry of setlist.entries) {
      const version = versions.get(entry.versionId);
      const chart = charts.get(entry.chartId ?? version?.chartId ?? '');
      const song = (chart && songs.get(chart.songId)) ?? version?.song;
      if (!song) continue;
      const played = chart ?? version!;
      const arrangement = !isAppGivenName(played.content.name) ? fold(played.content.name) : '';
      const { title, all } = foldedSong(song);
      if (rankText(title, `${all} ${arrangement}`, query) === null) continue;
      found = song;
      break;
    }
    if (found || rankText('', fold(setlist.notes), query) !== null)
      contents.push({ kind: 'contents', key: `contents-${setlist.id}`, setlist, song: found });
  }
  setlistHits.sort((a, b) => a.rank - b.rank);

  const song = songHits[0];
  const setlist = setlistHits[0];
  const setlistLeads =
    setlist &&
    (!song || setlist.rank < song.rank || (preferSetlists && setlist.rank === song.rank));
  return {
    songs: songHits,
    setlists: setlistHits,
    contents,
    best: (setlistLeads ? setlist : song) ?? null,
  };
}
