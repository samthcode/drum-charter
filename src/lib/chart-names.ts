import {
  chartsForSong,
  newChart,
  type Chart,
  type ExportProfile,
  type Library,
  type LyricSource,
  type Song,
} from './model-core';
import { isUntouchedLyricStart } from './slicing-state';
import { setLookedUpBpm } from './song-tempo';
export { chartsForSong } from './model-core';

export function songHubHref(songId: string, currentChartId?: string) {
  return `/songs/${encodeURIComponent(songId)}${currentChartId ? `?current=${encodeURIComponent(currentChartId)}` : ''}`;
}

/** The latest edit, used by Recents. */
export function primaryChart(charts: readonly Chart[], songId: string): Chart | undefined {
  let best: Chart | undefined;
  for (const chart of charts) {
    if (chart.songId !== songId) continue;
    if (!best || chart.updatedAt > best.updatedAt) best = chart;
  }
  return best;
}

/** How much there is to play from: sections, then lyrics alone, then an empty chart. */
export function chartSubstance(chart: Chart) {
  if (!isUntouchedLyricStart(chart) && chart.content.sections.some((item) => !item.candidate))
    return 2;
  return chart.source.lines.length || chart.source.raw.trim() ? 1 : 0;
}

/**
 * The arrangement a song opens. With no stored choice it is the latest edit among the fullest
 * arrangements, so an empty one never stands in for a finished one.
 */
export function mainChart(charts: readonly Chart[], song: Song): Chart | undefined {
  let best: Chart | undefined;
  for (const chart of charts) {
    if (chart.songId !== song.id) continue;
    if (chart.id === song.mainChartId) return chart;
    const lead = best ? chartSubstance(chart) - chartSubstance(best) : 1;
    if (lead > 0 || (lead === 0 && chart.updatedAt > best!.updatedAt)) best = chart;
  }
  return best;
}

/**
 * Store the main arrangement of every song that has a choice of them, so that editing, adding or
 * importing another never moves it. `before` is the library ahead of the change: whatever was
 * main there stays main.
 */
export function settleMainCharts(library: Library, before?: Library): void {
  const bySong = new Map<string, Chart[]>();
  for (const chart of library.charts) {
    const group = bySong.get(chart.songId);
    if (group) group.push(chart);
    else bySong.set(chart.songId, [chart]);
  }
  for (const song of library.songs) {
    const charts = bySong.get(song.id) ?? [];
    if (charts.length < 2 || charts.some((chart) => chart.id === song.mainChartId)) continue;
    const earlier = before?.songs.find((item) => item.id === song.id);
    const kept = earlier && mainChart(before!.charts, earlier)?.id;
    song.mainChartId = (charts.find((chart) => chart.id === kept) ?? mainChart(charts, song))!.id;
  }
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

/** Names the app gave out ("Main chart", "Arrangement 2") say nothing about the music. */
export const isAppGivenName = (name: string) => /^(?:Main chart|Arrangement \d+|)$/.test(name);

/** Additional blank/imported arrangements get their own musical name without renaming existing work. */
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

/** An empty arrangement that keeps what the song already knows: its tempo and time signature. */
export function blankArrangement(library: Library, song: Song, lookUpTiming: boolean): Chart {
  const chart = newChartForSong(
    song.id,
    library.charts,
    undefined,
    library.looks?.defaultProfile ?? undefined,
  );
  const main = mainChart(library.charts, song);
  if (main) {
    const { bpm, bpmAuto, beatUnit, meter, tempoUnit } = main.content;
    Object.assign(
      chart.content,
      { bpm, beatUnit, meter },
      bpmAuto === undefined ? {} : { bpmAuto },
      tempoUnit && { tempoUnit },
    );
  } else if (song.bpm != null) {
    setLookedUpBpm(chart.content, song.bpm);
  }
  if (lookUpTiming && chart.content.bpm == null) chart.initialTimingPending = true;
  return chart;
}
