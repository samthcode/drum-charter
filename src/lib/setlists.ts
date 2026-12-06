import { migrateChartPinnedLines } from './cut';
import {
  newSection,
  type Chart,
  type ChartVersion,
  type Library,
  type Setlist,
} from './model-core';
import { parseLyrics } from './sectioning';
import { preferredView } from './sheet';
import { buildRenderDocument } from './render';

export type SongView = 'chart' | 'lyrics';
export type SetlistEntry = Setlist['entries'][number];

/** A saved version is the recovery copy, never a replacement for the chosen arrangement. */
export function resolveSetlistEntry(library: Library, entry: SetlistEntry) {
  const version = library.versions.find((item) => item.id === entry.versionId);
  const chart = library.charts.find((item) => item.id === (entry.chartId ?? version?.chartId));
  const song = library.songs.find((item) => item.id === chart?.songId);
  if (chart && song) return { chart, song, archived: false };
  if (!version) return undefined;
  return { chart: chartFromVersion(version), song: version.song, archived: true };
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
    updatedAt: version.createdAt,
    content: structuredClone(version.content),
    reviewed: true,
    workspace: null,
  };
  // Saved ChartVersions are immutable in storage; migrate legacy pins when reading snapshots.
  migrateChartPinnedLines(chart);
  return chart;
}

export function setlistDocument(library: Library, entry: SetlistEntry) {
  const resolved = resolveSetlistEntry(library, entry);
  if (!resolved) return undefined;
  const { chart, song } = resolved;
  // A lyrics-only arrangement still needs readable content in its printed setlist.
  const lines = chart.source.lines.length
    ? chart.source.lines
    : parseLyrics(chart.source.raw, 'manual').lines;
  const content =
    !chart.content.sections.some((section) => !section.candidate) && lines.length
      ? {
          ...chart.content,
          sections: [
            {
              ...newSection('Lyrics', 'custom', lines),
              titleMode: 'custom' as const,
              lyricMode: 'all' as const,
            },
          ],
        }
      : chart.content;
  return buildRenderDocument(
    song,
    content,
    chart.source.permitted,
    chart.source.attribution,
    chart.source.warnings,
  );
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

export function gigSongView(chart: Chart, requested?: SongView): SongView {
  const available = availableSongViews(chart);
  const view = requested ?? preferredView(chart);
  return available[view] ? view : available.chart ? 'chart' : 'lyrics';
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

export function reorderSetlist(setlist: Setlist, entryId: string, targetId: string) {
  const from = setlist.entries.findIndex((entry) => entry.id === entryId);
  const to = setlist.entries.findIndex((entry) => entry.id === targetId);
  if (from < 0 || to < 0 || from === to) return;
  const [entry] = setlist.entries.splice(from, 1);
  setlist.entries.splice(to, 0, entry);
}

/** A strong horizontal gesture; a vertical scroll cannot turn into a late song swipe. */
export function swipeDirection(dx: number, dy: number): -1 | 0 | 1 {
  return Math.abs(dx) >= 72 && Math.abs(dx) > Math.abs(dy) * 1.8 ? (dx < 0 ? 1 : -1) : 0;
}
