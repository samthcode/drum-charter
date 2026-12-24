import { migrateChartPinnedLines } from './cut';
import {
  newVersion,
  now,
  uid,
  type Chart,
  type ChartVersion,
  type Library,
  type Setlist,
  type Song,
} from './model-core';
import { preferredView } from './sheet';
import { chartDocument } from './export';
import type { ChartLook } from './print/look';
import type { SetlistCover } from './print/layout';
import type { RenderDocument } from './render';

export type SongView = 'chart' | 'lyrics';
export type SetlistEntry = Setlist['entries'][number];

function liveEntry(library: Library, entry: SetlistEntry) {
  const version = library.versions.find((item) => item.id === entry.versionId);
  const chart = library.charts.find((item) => item.id === (entry.chartId ?? version?.chartId));
  const song = library.songs.find((item) => item.id === chart?.songId);
  return { version, chart, song };
}

/** A saved version is the recovery copy, never a replacement for the chosen arrangement. */
export function resolveSetlistEntry(library: Library, entry: SetlistEntry) {
  const { version, chart, song } = liveEntry(library, entry);
  if (chart && song) return { chart, song, archived: false };
  if (!version) return undefined;
  return { chart: chartFromVersion(version), song: version.song, archived: true };
}

/** The song an entry plays, without rebuilding a saved copy's chart. */
export function setlistEntrySong(library: Library, entry: SetlistEntry): Song | undefined {
  const { version, chart, song } = liveEntry(library, entry);
  return chart && song ? song : version?.song;
}

function albumKey(song: Song) {
  const album = song.album.trim().toLowerCase();
  if (album) return `album:${song.artist.trim().toLowerCase()}\u0000${album}`;
  if (song.artworkUrl) return `art:${song.artworkUrl}`;
  return `song:${song.id}`;
}

/**
 * Songs whose covers make a setlist's stack icon: setlist order, one per distinct album
 * (artist + album; else artwork URL; else the song itself) and one per song, at most `max`. Unresolvable entries are skipped.
 */
export function setlistCoverSongs(library: Library, setlist: Setlist, max = 3): Song[] {
  const seen = new Set<string>();
  const songs: Song[] = [];
  for (const entry of setlist.entries) {
    if (songs.length >= max) break;
    const song = setlistEntrySong(library, entry);
    if (!song) continue;
    // A saved copy can carry older album details than the live song, so check the id too.
    const key = albumKey(song);
    const id = `id:${song.id}`;
    if (seen.has(key) || seen.has(id)) continue;
    seen.add(key);
    seen.add(id);
    songs.push(song);
  }
  return songs;
}

/**
 * Songs whose covers blend into a page's cover wash: the first distinct albums in the order
 * given, at most `max`. Real artwork wins; only when nothing has art does the first song's
 * monogram stand in, as it does on Home.
 */
export function coverWashSongs(songs: Iterable<Song>, max = 3): Song[] {
  const seen = new Set<string>();
  const picked: Song[] = [];
  let fallback: Song | undefined;
  for (const song of songs) {
    fallback ??= song;
    if (!song.artworkUrl) continue;
    const key = albumKey(song);
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(song);
    if (picked.length >= max) break;
  }
  return picked.length ? picked : fallback ? [fallback] : [];
}

/** The Setlists page wash: the front covers of the first setlists, then the covers behind them. */
export function setlistsWashSongs(library: Library, setlists: readonly Setlist[]): Song[] {
  const stacks = setlists.slice(0, 6).map((setlist) => setlistCoverSongs(library, setlist));
  const ordered = [0, 1, 2].flatMap((depth) => stacks.flatMap((stack) => stack[depth] ?? []));
  return coverWashSongs(ordered);
}

function chartFromVersion(version: ChartVersion): Chart {
  const lines = version.content.sections.flatMap((section) => section.lines);
  const chart: Chart = {
    id: version.chartId,
    songId: version.song.id,
    source: {
      ...(version.source
        ? structuredClone(version.source)
        : {
            raw: lines.map((line) => line.text).join('\n'),
            lines: structuredClone(lines),
            markers: [],
            provider: 'manual' as const,
            attribution: version.attribution,
            url: '',
            permitted: version.lyricsPermitted,
            warnings: version.sourceWarnings,
          }),
      permitted: version.lyricsPermitted,
      attribution: version.attribution,
      warnings: version.sourceWarnings,
    },
    ...(version.pastLyrics && { pastLyrics: structuredClone(version.pastLyrics) }),
    updatedAt: version.createdAt,
    content: structuredClone(version.content),
    reviewed: true,
    workspace: null,
  };
  // Saved ChartVersions are immutable in storage; migrate legacy pins when reading snapshots.
  migrateChartPinnedLines(chart);
  return chart;
}

/** A setlist entry's document. Section exceptions come from the live arrangement only. */
export function setlistDocument(library: Library, entry: SetlistEntry, look?: ChartLook) {
  const resolved = resolveSetlistEntry(library, entry);
  if (!resolved) return undefined;
  const exceptions = resolved.archived ? undefined : resolved.chart.exportLook?.sections;
  return chartDocument(resolved.chart, resolved.song, look, exceptions);
}

/** Everything a setlist export prints: the running-order cover and each song's document.
 * An entry whose chart and saved copy are both gone makes the export `missing`. */
export function setlistExport(library: Library, setlist: Setlist, look?: ChartLook) {
  const cover: SetlistCover = { name: setlist.name, notes: setlist.notes, entries: [] };
  const entries: { document: RenderDocument; note: string }[] = [];
  let missing = false;
  for (const entry of setlist.entries) {
    const document = setlistDocument(library, entry, look);
    if (!document) {
      missing = true;
      cover.entries.push({
        title: 'Missing song',
        detail: '',
        tempo: '',
        bars: '',
        note: entry.note,
      });
      continue;
    }
    entries.push({ document, note: entry.note });
    cover.entries.push({
      title: document.title,
      detail: [document.artist, document.arrangement].filter(Boolean).join(' · '),
      tempo: document.bpm
        ? document.bpmUnit === 'BPM'
          ? `${document.bpm} BPM`
          : `${document.bpmUnit} = ${document.bpm}`
        : '',
      bars: document.totalBars ? `${document.totalBars} bars` : '',
      note: entry.note,
    });
  }
  return { cover, entries, missing };
}

export function availableSongViews(chart: Chart) {
  const chartAvailable = chart.content.sections.some((section) => !section.candidate);
  const lyricsAvailable = Boolean(
    chart.source.raw.trim() ||
    chart.source.lines.length ||
    chart.content.sections.some((section) => !section.candidate && section.lines.length),
  );
  return { chart: chartAvailable || !lyricsAvailable, lyrics: lyricsAvailable };
}

export function gigSongView(
  chart: Chart,
  requested?: SongView,
  options?: { defaultView?: 'smart' | 'chart' | 'lyrics' },
): SongView {
  const available = availableSongViews(chart);
  for (const candidate of [requested, chart.gigPinnedView, preferredView(chart, options)]) {
    if (candidate && available[candidate]) return candidate;
  }
  return available.chart ? 'chart' : 'lyrics';
}

/** Pin or clear the standalone gig-mode opening view on a chart without touching chart.view or timestamps. */
export function setChartGigPinnedView(
  library: Library,
  chartId: string,
  view: SongView | undefined,
): boolean {
  const chart = library.charts.find((item) => item.id === chartId);
  if (!chart) return false;
  if (view === undefined) {
    if (chart.gigPinnedView === undefined) return false;
    delete chart.gigPinnedView;
    return true;
  }
  if (chart.gigPinnedView === view) return false;
  chart.gigPinnedView = view;
  return true;
}

/**
 * Resolve the view for a setlist entry, independent of chart.view and per-chart localStorage.
 * Precedence: explicit URL view -> pinnedView -> lastView -> available content default.
 */
export function resolveSetlistEntryView(
  chart: Chart,
  entry: Pick<SetlistEntry, 'pinnedView' | 'lastView'>,
  requested?: SongView,
): SongView {
  const available = availableSongViews(chart);
  for (const candidate of [requested, entry.pinnedView, entry.lastView]) {
    if (candidate && available[candidate]) return candidate;
  }
  return available.chart ? 'chart' : 'lyrics';
}

/** Record the last-opened view on a setlist entry without touching charts, versions, or timestamps. */
export function setSetlistEntryLastView(
  library: Library,
  setlistId: string,
  entryId: string,
  view: SongView,
): boolean {
  const setlist = library.setlists.find((item) => item.id === setlistId);
  const entry = setlist?.entries.find((item) => item.id === entryId);
  if (!entry || entry.lastView === view) return false;
  entry.lastView = view;
  return true;
}

/** Pin or clear the opening view on a setlist entry without touching charts or versions. */
export function setSetlistEntryPinnedView(
  library: Library,
  setlistId: string,
  entryId: string,
  view: SongView | undefined,
): boolean {
  const setlist = library.setlists.find((item) => item.id === setlistId);
  const entry = setlist?.entries.find((item) => item.id === entryId);
  if (!entry) return false;
  if (view === undefined) {
    if (entry.pinnedView === undefined) return false;
    delete entry.pinnedView;
    return true;
  }
  if (entry.pinnedView === view) return false;
  entry.pinnedView = view;
  return true;
}

function gigQuery(focused = false, lyricSize?: number | null, chartSize?: number | null) {
  const query = new URLSearchParams();
  if (focused) query.set('focus', '1');
  if (lyricSize != null && Number.isInteger(lyricSize) && lyricSize >= 14 && lyricSize <= 30)
    query.set('lyricSize', String(lyricSize));
  if (chartSize != null && Number.isInteger(chartSize) && chartSize >= 14 && chartSize <= 30)
    query.set('chartSize', String(chartSize));
  return query.size ? `?${query}` : '';
}

export function gigHref(
  setlistId: string,
  entryId: string,
  view?: SongView,
  focused = false,
  lyricSize?: number | null,
  chartSize?: number | null,
) {
  return `/setlists/${encodeURIComponent(setlistId)}/play/${encodeURIComponent(entryId)}${view ? `/${view}` : ''}${gigQuery(focused, lyricSize, chartSize)}`;
}

export function standaloneGigHref(
  chartId: string,
  view?: SongView,
  focused = false,
  lyricSize?: number | null,
  chartSize?: number | null,
) {
  return `/charts/${encodeURIComponent(chartId)}/play${view ? `/${view}` : ''}${gigQuery(focused, lyricSize, chartSize)}`;
}

export const MAX_SETLISTS = 500;
export const MAX_SETLIST_SONGS = 300;

/**
 * Put arrangements at the end of a setlist, in the order given, each with its saved copy.
 * Returns how many went in: anything past the song limit stays out.
 */
export function addChartsToSetlist(
  library: Library,
  setlistId: string,
  chartIds: readonly string[],
): number {
  const setlist = library.setlists.find((item) => item.id === setlistId);
  if (!setlist) return 0;
  let added = 0;
  for (const chartId of chartIds) {
    if (setlist.entries.length >= MAX_SETLIST_SONGS) break;
    const version = newVersion(library, chartId);
    if (!version) continue;
    library.versions.push(version);
    setlist.entries.push({ id: uid(), chartId, versionId: version.id, note: '' });
    added++;
  }
  if (added) setlist.updatedAt = now();
  return added;
}

export function reorderSetlist(setlist: Setlist, entryId: string, targetId: string) {
  const from = setlist.entries.findIndex((entry) => entry.id === entryId);
  const to = setlist.entries.findIndex((entry) => entry.id === targetId);
  if (from < 0 || to < 0 || from === to) return;
  const [entry] = setlist.entries.splice(from, 1);
  setlist.entries.splice(to, 0, entry);
}

/** A song taken out of a running order, with what it takes to put it back exactly. */
export type RemovedEntry = {
  setlistId: string;
  entry: SetlistEntry;
  index: number;
  /** The entry it followed, so it returns beside that song if the order changes meanwhile. */
  after?: string;
  /** Its saved copy, which goes too if the arrangement is deleted before the Undo. */
  version?: ChartVersion;
};

export function removeSetlistEntry(
  library: Library,
  setlistId: string,
  entryId: string,
): RemovedEntry | undefined {
  const setlist = library.setlists.find((item) => item.id === setlistId);
  const index = setlist?.entries.findIndex((entry) => entry.id === entryId) ?? -1;
  if (!setlist || index < 0) return undefined;
  const [entry] = setlist.entries.splice(index, 1);
  setlist.updatedAt = now();
  return {
    setlistId,
    entry,
    index,
    after: setlist.entries[index - 1]?.id,
    version: library.versions.find((version) => version.id === entry.versionId),
  };
}

/** Put a removed song back in its place, with its note, view pin and saved copy. */
export function restoreSetlistEntry(library: Library, removed: RemovedEntry): boolean {
  const { entry, version, after } = removed;
  const setlist = library.setlists.find((item) => item.id === removed.setlistId);
  if (!setlist || setlist.entries.some((item) => item.id === entry.id)) return false;
  const previous = after ? setlist.entries.findIndex((item) => item.id === after) : -1;
  setlist.entries.splice(previous < 0 ? removed.index : previous + 1, 0, entry);
  if (version && !library.versions.some((item) => item.id === version.id))
    library.versions.push(version);
  setlist.updatedAt = now();
  return true;
}

/**
 * Horizontal inset (px) ignored at both viewport edges so iOS Safari's
 * back/forward edge-swipe navigation is never hijacked.
 */
export const SWIPE_EDGE_MARGIN = 24;

/** True when a horizontal gesture begins within `edgeMargin` px of either viewport edge. */
export function isEdgeSwipeStart(
  startX: number,
  viewportWidth: number,
  edgeMargin = SWIPE_EDGE_MARGIN,
): boolean {
  if (viewportWidth <= 0) return false;
  return startX <= edgeMargin || startX >= viewportWidth - edgeMargin;
}

/** How far a song moves with the finger. With no song beyond it, it gives a little and holds. */
export function dragOffset(dx: number, hasSong: boolean): number {
  return hasSong ? dx : Math.sign(dx) * 48 * (1 - Math.exp(-Math.abs(dx) / 160));
}

/** Whether letting go turns the page: 1 for the next song, -1 for the previous, 0 to go back.
 * `velocity` is in px/ms. A flick decides by its own direction, so a drag can be taken back. */
export function pageTurn(dx: number, velocity: number): -1 | 0 | 1 {
  const direction = dx < 0 ? 1 : -1;
  if (Math.abs(velocity) >= 0.35)
    return Math.abs(dx) >= 24 && Math.sign(velocity) === Math.sign(dx) ? direction : 0;
  return Math.abs(dx) >= 72 ? direction : 0;
}

/**
 * A strong horizontal gesture; a vertical scroll cannot turn into a late swipe.
 * When `bounds` is passed, swipes starting inside the viewport edge margin are ignored
 * to avoid conflicting with iOS Safari's back/forward edge navigation.
 */
export function swipeDirection(
  dx: number,
  dy: number,
  bounds?: { startX: number; viewportWidth: number; edgeMargin?: number },
): -1 | 0 | 1 {
  if (bounds && isEdgeSwipeStart(bounds.startX, bounds.viewportWidth, bounds.edgeMargin)) {
    return 0;
  }
  return Math.abs(dx) >= 72 && Math.abs(dx) > Math.abs(dy) * 1.8 ? (dx < 0 ? 1 : -1) : 0;
}
