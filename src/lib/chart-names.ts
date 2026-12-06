import {
  chartsForSong,
  newChart,
  type Chart,
  type ExportProfile,
  type LyricSource,
  type Song,
} from './model-core';
export { chartsForSong } from './model-core';

export function songHubHref(songId: string, currentChartId?: string) {
  return `/songs/${encodeURIComponent(songId)}${currentChartId ? `?current=${encodeURIComponent(currentChartId)}` : ''}`;
}

/** The latest edit, used by Recents and unpinned song shortcuts. */
export function primaryChart(charts: readonly Chart[], songId: string): Chart | undefined {
  let best: Chart | undefined;
  for (const chart of charts) {
    if (chart.songId !== songId) continue;
    if (!best || chart.updatedAt > best.updatedAt) best = chart;
  }
  return best;
}

/** Songs may pin a preferred chart; missing/deleted preferences use the recent chart. */
export function mainChart(charts: readonly Chart[], song: Song): Chart | undefined {
  return (
    charts.find((chart) => chart.id === song.mainChartId && chart.songId === song.id) ??
    primaryChart(charts, song.id)
  );
}

/** Songs ordered by their latest chart edit. Songs with no chart are omitted. */
export function recentSongs(songs: readonly Song[], charts: readonly Chart[], limit = 8) {
  const songById = new Map(songs.map((song) => [song.id, song]));
  const latest = new Map<string, Chart>();
  for (const chart of charts) {
    if (!songById.has(chart.songId)) continue;
    const current = latest.get(chart.songId);
    if (!current || chart.updatedAt > current.updatedAt) latest.set(chart.songId, chart);
  }
  return [...latest.values()]
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))
    .slice(0, limit)
    .map((chart) => ({ song: songById.get(chart.songId)!, chart }));
}

export function songMatches(song: Song, query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return false;
  return `${song.title} ${song.artist} ${song.album} ${song.version}`.toLowerCase().includes(q);
}

/** Number each duplicate-name group in creation order, independent of other chart names. */
export function chartDisplayNames(charts: readonly Chart[]): Map<string, string> {
  const counts = new Map<string, number>();
  for (const chart of charts) {
    const key = JSON.stringify([chart.songId, chart.content.name || 'Untitled chart']);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const positions = new Map<string, number>();
  const labels = new Map<string, string>();
  for (const chart of [...charts].reverse()) {
    const name = chart.content.name || 'Untitled chart';
    const key = JSON.stringify([chart.songId, name]);
    const position = (positions.get(key) ?? 0) + 1;
    positions.set(key, position);
    labels.set(chart.id, counts.get(key)! > 1 ? `${name} · Chart ${position}` : name);
  }
  return labels;
}

/** Additional blank/imported variants get their own musical name without renaming existing work. */
export function newChartForSong(
  songId: string,
  charts: readonly Chart[],
  source?: LyricSource,
  profile?: ExportProfile,
): Chart {
  const chart = newChart(songId, source, profile);
  const siblings = chartsForSong(charts, songId);
  chart.automaticName = siblings.length ? 'arrangement' : 'main';
  if (siblings.length) {
    chart.content.name = `Arrangement ${siblings.length + 1}`;
  }
  return chart;
}
