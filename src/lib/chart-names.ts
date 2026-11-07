import { chartsForSong, newChart, type Chart, type ExportProfile, type LyricSource } from './model';
export { chartsForSong } from './model';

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
