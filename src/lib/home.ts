import { mainChart, recentSongs } from './chart-names';
import type { Chart, Song } from './model-core';
import type { Preferences } from './preferences-core';

/** The most recent song leads the Home header; the rest fill the grid without repeating it. */
export function homeRecents(songs: readonly Song[], charts: readonly Chart[], limit: number) {
  const [latest, ...rest] = recentSongs(songs, charts, limit);
  return { latest: latest ?? null, rest };
}

/** The main arrangement when `homeSongTarget` asks for it; null means "open the latest edit". */
export function homeMainChart(
  charts: readonly Chart[],
  song: Song,
  target: Preferences['homeSongTarget'],
): Chart | null {
  return target === 'main' ? (mainChart(charts, song) ?? null) : null;
}

/** Setlists lead only when chosen and when there is one; an empty invitation never leads. */
export function homeSetlistsFirst(order: Preferences['homeOrder'], setlistCount: number) {
  return order === 'setlists-first' && setlistCount > 0;
}

/** BPM and section count for chips; a chart with lyrics but no sections reads as "Lyrics". */
export function chartStats(chart: Chart) {
  const sections = chart.content.sections.filter((section) => !section.candidate).length;
  const lyricsOnly =
    sections === 0 &&
    (chart.view === 'lyrics' ||
      chart.source.raw.trim().length > 0 ||
      chart.source.lines.length > 0);
  return { bpm: chart.content.bpm || null, sections, lyricsOnly };
}
