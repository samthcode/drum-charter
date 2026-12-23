import type { Section } from '../model-core';
import { sectionStart } from '../section-tempo';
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
