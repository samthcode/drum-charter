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
      if (section.bars !== null && change.bar > section.bars) break;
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
