import type { Section } from '../model-core';
import { sectionTimings, type Tempo } from '../section-tempo';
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
