import { allSheets, type DrumSheet } from '../drums';
import type { Chart, Section } from '../model-core';
import { sectionStart } from '../section-tempo';
import { resolvedSheetLines } from '../sheet';
import { songTempo } from '../song-tempo';
import type { Tempo } from '../tempo-unit';
import { quarterTempo } from './settings';

/** Quarter notes a minute at one of a chart's tempos. Nothing if no tempo is set. */
export const playedTempo = ({ bpm, meter, unit }: Tempo): number | undefined =>
  bpm ? quarterTempo(bpm, meter || '4/4', unit) : undefined;

/** The tempo a chart gives a score that sits in one of its sections, in quarter notes a minute.
 * Nothing if the chart has no tempo there. */
export function scoreTempo(
  content: Parameters<typeof songTempo>[0],
  sections: readonly Section[],
  sectionId = '',
): number | undefined {
  return playedTempo(sectionStart(sections, sectionId, songTempo(content)));
}

/** One of a chart's scores with the tempo it has there. */
export function scoreInChart(
  chart: Chart,
  id: string,
): { sheet: DrumSheet; tempo?: number } | null {
  const sheet = allSheets(chart.content).find((s) => s.id === id);
  if (!sheet) return null;
  const has = ({ sheets }: { sheets?: DrumSheet[] }) => sheets?.some((s) => s.id === id);
  const sections = resolvedSheetLines(chart.content.sections);
  const cue = chart.content.lyricCues?.find(has);
  const line = cue && chart.source.lines[cue.line]?.id;
  const owner =
    sections.find(has) ?? sections.find((s) => line && s.lines.some((l) => l.id === line));
  return { sheet, tempo: scoreTempo(chart.content, sections, owner?.id) };
}
