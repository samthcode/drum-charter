import { sectionBars } from './bar-count';
import { beatsPerBar } from './count-in';
import type { Section } from './model-core';

export type Tempo = { bpm: number; meter: string };
type Run = Tempo & { offset: number };
export type SectionTiming = { runs: Run[]; following: Tempo };

/** Zero represents an unknown song BPM until a row supplies one. Cues carry changes too. */
export function sectionTimings(sections: readonly Section[], bpm: number | null, meter = '4/4') {
  let previous: Tempo = { bpm: bpm ?? 0, meter };
  const result = new Map<string, SectionTiming>();
  for (const section of sections) {
    if (section.candidate) continue;
    let current = { bpm: section.bpm || previous.bpm, meter: section.meter || previous.meter };
    const runs = [{ ...current, offset: 0 }];
    for (const change of [...section.changes].sort((a, b) => a.bar - b.bar)) {
      if (change.bar > (sectionBars(section) ?? Infinity)) break;
      current = { bpm: change.bpm || current.bpm, meter: change.meter || current.meter };
      const offset = change.bar - 1;
      if (runs.at(-1)!.offset === offset) runs.pop();
      runs.push({ ...current, offset });
    }
    previous = section.bpmScope === 'section' ? { ...current, bpm: previous.bpm } : current;
    result.set(section.id, { runs, following: previous });
  }
  return result;
}

export function barLength(tempo: Tempo) {
  return (60 * beatsPerBar(tempo.meter)) / tempo.bpm;
}

/** Integrate the same piecewise grid in either direction, including partial final bars. */
export function barsInSeconds(runs: readonly Run[], seconds: number) {
  for (let i = 0; i < runs.length; i++) {
    const run = runs[i];
    const length = barLength(run);
    const available = (runs[i + 1]?.offset ?? Infinity) - run.offset;
    if (seconds <= available * length) return run.offset + seconds / length;
    seconds -= available * length;
  }
  return 0;
}

export function tempoPieces(runs: readonly Run[], bars: number) {
  return runs.flatMap((run, i) => {
    const count = Math.min(bars, runs[i + 1]?.offset ?? Infinity) - run.offset;
    return count > 0
      ? [{ bars: count, secondsPerBar: barLength(run), beats: beatsPerBar(run.meter) }]
      : [];
  });
}

export function secondsInBars(runs: readonly Run[], bars: number) {
  return tempoPieces(runs, bars).reduce((sum, p) => sum + p.bars * p.secondsPerBar, 0);
}

/** Where the vocal comes in against the section's downbeat, in beats: negative
 * before the 1 (a pickup), positive after it, 0 on it, undefined automatic. */
export function vocalOffset(
  section: Pick<Section, 'pickupBeats' | 'vocalDelayBeats'>,
): number | undefined {
  if (section.vocalDelayBeats) return section.vocalDelayBeats;
  return section.pickupBeats === undefined ? undefined : -section.pickupBeats || 0;
}

export function withVocalOffset(
  offset: number | undefined,
): Pick<Section, 'pickupBeats' | 'vocalDelayBeats'> {
  if (offset === undefined) return { pickupBeats: undefined, vocalDelayBeats: undefined };
  return offset > 0
    ? { pickupBeats: undefined, vocalDelayBeats: offset }
    : { pickupBeats: -offset || 0, vocalDelayBeats: undefined };
}

/** `2-beat pickup`, `vocal on the 1`, `1-bar delay`: whole bars read as bars. */
export function vocalEntryText(offset: number, meter?: string) {
  if (!offset) return 'vocal on the 1';
  const beats = Math.abs(offset);
  const bar = beatsPerBar(meter);
  const amount = beats % bar === 0 ? `${beats / bar}-bar` : `${beats}-beat`;
  return `${amount} ${offset > 0 ? 'delay' : 'pickup'}`;
}

/** The same, starting a line: `Vocal on the 1`. */
export function vocalEntryLabel(offset: number, meter?: string) {
  const text = vocalEntryText(offset, meter);
  return text[0].toUpperCase() + text.slice(1);
}
