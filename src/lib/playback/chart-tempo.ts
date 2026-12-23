import { allSheets, type DrumSheet } from '../drums';
import type { Chart, Section } from '../model-core';
import { sectionTimings, type Tempo } from '../section-tempo';
import { resolvedSheetLines } from '../sheet';
import { quarterTempo } from './settings';

/** The tempo a chart gives a score that sits in one of its sections, in quarter notes a minute.
 * Nothing if the chart has no tempo there. */
export function scoreTempo(
  { bpm, meter }: { bpm: number | null; meter: string },
  sections: readonly Section[],
  sectionId?: string,
): number | undefined {
  const timings = sectionTimings(sections, bpm, meter || '4/4');
  const at: Tempo = timings.get(sectionId ?? '')?.runs[0] ?? { bpm: bpm ?? 0, meter };
  return at.bpm ? quarterTempo(at.bpm, at.meter || '4/4') : undefined;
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
