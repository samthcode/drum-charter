import {
  generatedScoreName,
  musicCopy,
  sameScore,
  uniqueGeneratedScoreName,
  type DrumSheet,
} from '../drums';
import { withoutLyrics } from '../lyric-hydration';
import {
  emptyLibrary,
  newVersion,
  now,
  uid,
  type Chart,
  type Library,
  type LyricCue,
  type Song,
} from '../model-core';
import { mergeBackupWithIds } from '../storage';
import type { SharedItem } from './codec';

/** A chart ready to read, with any written cues whose lyric lines are not in it. */
export type ReadyChart = { chart: Chart; leftOver: readonly LyricCue[] };
/** Charts by their place in the item, once their lyrics have been looked for. */
export type HydratedCharts = ReadonlyMap<number, ReadyChart>;
export type SharedCharts = Exclude<SharedItem, { kind: 'score' }>;

/** A shared chart as it can be read now: with its lyrics if they have come, and without if not. */
function readyChart({ charts }: SharedCharts, at: number, hydrated: HydratedCharts): ReadyChart {
  const { chart, lyrics } = charts[at];
  const ready = hydrated.get(at);
  if (ready) return ready;
  if (!lyrics) return { chart, leftOver: [] };
  const bare = withoutLyrics(chart);
  return { chart: bare.chart, leftOver: bare.changes.droppedCues };
}

/**
 * A library holding only what was shared, for the reading pages to show. IDs come from the link,
 * so it is the same library each time the link is opened. When `previous` is passed, charts whose
 * hydration entry has not changed keep their object identity so active playback does not reset.
 */
export function sharedLibrary(
  item: SharedCharts,
  hydrated: HydratedCharts = new Map(),
  previous?: { hydrated: HydratedCharts; charts: readonly Chart[] },
): Library {
  const library = emptyLibrary();
  library.songs = [...new Map(item.charts.map(({ song }) => [song.id, song])).values()];
  library.charts = item.charts.map((_, i) => {
    if (previous && previous.hydrated.get(i) === hydrated.get(i) && previous.charts[i])
      return previous.charts[i];
    return structuredClone(readyChart(item, i, hydrated).chart);
  });
  if (item.kind !== 'setlist') return library;
  const versionByPlace = new Map<number, NonNullable<ReturnType<typeof newVersion>>>();
  const versionOf = (place: number) => {
    let base = versionByPlace.get(place);
    if (!base) {
      base = newVersion(library, library.charts[place].id)!;
      versionByPlace.set(place, base);
    }
    return base;
  };
  const entries = item.entries.map(({ chart: place, note, pinnedView }, i) => {
    const chart = library.charts[place];
    const version = { ...versionOf(place), id: `${item.id}-version-${i}` };
    library.versions.push(version);
    return {
      id: `${item.id}-entry-${i}`,
      chartId: chart.id,
      versionId: version.id,
      note,
      ...(pinnedView && { pinnedView }),
    };
  });
  library.setlists = [
    { id: item.id, name: item.name, notes: item.notes, updatedAt: now(), entries },
  ];
  return library;
}

export type SavedShare = {
  href: string;
  /** For the toast. */
  message: string;
};

const chartHref = (id: string) => `/charts/${encodeURIComponent(id)}/edit`;
const setlistHref = (id: string) => `/setlists/${encodeURIComponent(id)}`;

/** Where the library already keeps this very item, if it does. */
export function savedPlace(library: Library, item: SharedItem): string | null {
  if (item.kind === 'score')
    return library.sheetMusic?.some(
      (sheet) => sheet.id === item.sheet.id || sameNamedScore(sheet, item.sheet),
    )
      ? '/sheet-music'
      : null;
  if (item.kind === 'setlist')
    return library.setlists.some(({ id }) => id === item.id) ? setlistHref(item.id) : null;
  const { id } = item.charts[0].chart;
  return library.charts.some((chart) => chart.id === id) ? chartHref(id) : null;
}
const sameNamedScore = (a: DrumSheet, b: DrumSheet) =>
  sameScore(a, b) && (a.name ?? '') === (b.name ?? '');

const said = (text: string) => text.trim().toLocaleLowerCase();
/** The same recording, or a song by the same name where one of the two was typed in. */
function sameSong(a: Song, b: Song): boolean {
  if (a.providerId && b.providerId)
    return a.provider === b.provider && a.providerId === b.providerId;
  return !!said(a.title) && said(a.title) === said(b.title) && said(a.artist) === said(b.artist);
}

/** Whether Recently deleted still holds something made from this link. */
function wasDeleted(library: Library, item: SharedItem): boolean {
  return (library.deleted ?? []).some((gone) => {
    if (gone.kind === 'score') return gone.score.id.startsWith(item.id);
    if (gone.kind === 'folder')
      return gone.scores.some(({ score }) => score.id.startsWith(item.id));
    if (gone.kind === 'setlist') return gone.setlist.id === item.id;
    return gone.charts.some((chart) => chart.id.startsWith(item.id));
  });
}

/**
 * The library with a shared item in it, added as a backup is: nothing already there changes. A
 * song the library knows gains an arrangement, and scores on cues that have lost their line go to
 * Sheet Music. Throws when it does not fit.
 */
export function saveShared(
  current: Library,
  item: SharedItem,
  hydrated: HydratedCharts = new Map(),
): { library: Library; saved: SavedShare } {
  // Something deleted and then saved again is a second copy, so that both can be kept.
  const prefix = wasDeleted(current, item) ? `shared-${uid()}` : item.id;
  const renamed = <T>(value: T): T =>
    prefix === item.id ? value : JSON.parse(JSON.stringify(value).replaceAll(item.id, prefix));

  if (item.kind === 'score') {
    const library = structuredClone(current);
    (library.sheetMusic ??= []).unshift(musicCopy(item.sheet, renamed(item.sheet.id)));
    return { library, saved: { href: '/sheet-music', message: 'Score saved to Sheet Music' } };
  }

  const incoming = renamed(sharedLibrary(item, hydrated));
  const songs = new Map(
    incoming.songs.map((song) => [
      song.id,
      current.songs.find((other) => sameSong(other, song)) ?? song,
    ]),
  );
  incoming.songs = [...new Map([...songs.values()].map((song) => [song.id, song])).values()];
  for (const chart of incoming.charts) {
    chart.songId = songs.get(chart.songId)!.id;
    const profile = current.looks?.defaultProfile;
    if (profile) chart.content.profile = structuredClone(profile);
  }
  for (const version of incoming.versions)
    version.song = structuredClone(songs.get(version.song.id)!);
  const { library, setlistIds } = mergeBackupWithIds(current, {
    format: 'drumcharter-project',
    schemaVersion: 1,
    exportedAt: now(),
    library: incoming,
  });
  item.charts.forEach(({ song }, i) => {
    for (const score of readyChart(item, i, hydrated).leftOver.flatMap((cue) => cue.sheets ?? [])) {
      const kept = (library.sheetMusic ??= []);
      if (kept.some((sheet) => sameScore(sheet, score))) continue;
      const names = kept.map((sheet) => sheet.name ?? '');
      const name =
        score.name?.trim() ||
        uniqueGeneratedScoreName(generatedScoreName(song.title, 'Lyric cue'), names);
      kept.unshift({ ...musicCopy(score), name });
    }
  });
  if (item.kind === 'setlist') {
    const id = setlistIds.get(incoming.setlists[0].id)!;
    return {
      library,
      saved: { href: setlistHref(id), message: 'Setlist saved to your library' },
    };
  }
  return {
    library,
    saved: { href: chartHref(incoming.charts[0].id), message: 'Chart saved to your library' },
  };
}
