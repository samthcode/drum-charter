import { sectionBars } from './bar-count';
import type { Section } from './model-core';
import {
  beatsPerBar,
  clicksPerBar,
  isCompound,
  nextTempo,
  relatedUnit,
  tempoBeats,
  writtenUnit,
  type Tempo,
  type TempoUnit,
} from './tempo-unit';

export type { Tempo } from './tempo-unit';
type Run = Tempo & { offset: number };
export type SectionTiming = { runs: Run[]; following: Tempo };

/**
 * Zero represents an unknown song BPM until a row supplies one. Cues carry changes too. A
 * section's tempo, its metre and the changes inside it each carry on unless they are for that
 * section only.
 */
export function sectionTimings(
  sections: readonly Section[],
  bpm: number | null,
  meter = '4/4',
  unit?: TempoUnit,
) {
  let previous: Tempo = { bpm: bpm ?? 0, meter, ...(unit && { unit }) };
  const result = new Map<string, SectionTiming>();
  for (const section of sections) {
    if (section.candidate) continue;
    let current = nextTempo(previous, section);
    const runs = [{ ...current, offset: 0 }];
    for (const change of [...section.changes].sort((a, b) => a.bar - b.bar)) {
      if (change.bar > (sectionBars(section) ?? Infinity)) break;
      current = nextTempo(current, change);
      const offset = change.bar - 1;
      if (runs.at(-1)!.offset === offset) runs.pop();
      runs.push({ ...current, offset });
    }
    const inside = section.changeScope !== 'section';
    if (!inside) current = nextTempo(previous, section);
    const { meter: back } = previous;
    const metreCarries = section.meterScope !== 'section' || current.meter === back;
    const tempoStated = section.bpm || (inside && section.changes.some((change) => change.bpm));
    if (section.bpmScope === 'section' || (!metreCarries && !tempoStated)) {
      // Only the metre carries on, at the speed there was before this section.
      if (metreCarries && current.meter !== back)
        previous = nextTempo(previous, {
          meter: current.meter,
          tempoUnit: current.unit && (previous.unit ?? writtenUnit(back)),
        });
    } else
      previous = metreCarries
        ? current
        : nextTempo(current, { meter: back, tempoUnit: relatedUnit(current, back) });
    result.set(section.id, { runs, following: previous });
  }
  return result;
}

/** The tempo and metre in force where a section starts, for its label and its written music. */
export function sectionStart(
  sections: readonly Section[],
  id: string,
  { bpm, meter, unit }: { bpm?: number | null; meter?: string; unit?: TempoUnit },
): Tempo {
  const song = { bpm: bpm ?? 0, meter: meter || '4/4', ...(unit && { unit }) };
  return sectionTimings(sections, song.bpm, song.meter, unit).get(id)?.runs[0] ?? song;
}

/** The metre of every bar in a section, or null if its length is unknown. */
export function barMeters(
  sections: readonly Section[],
  id: string,
  { bpm, meter, unit }: { bpm?: number | null; meter?: string; unit?: TempoUnit },
): string[] | null {
  const section = sections.find((s) => s.id === id);
  const bars = section && sectionBars(section);
  const runs = sectionTimings(sections, bpm ?? 0, meter || '4/4', unit).get(id)?.runs;
  if (!bars || !runs) return null;
  return tempoPieces(runs, bars).flatMap((piece) => Array<string>(piece.bars).fill(piece.meter));
}

export function barLength(tempo: Tempo) {
  return (60 * tempoBeats(tempo.meter, tempo.unit)) / tempo.bpm;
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
      ? [
          {
            bars: count,
            secondsPerBar: barLength(run),
            beats: clicksPerBar(run.meter, run.unit),
            meter: run.meter,
          },
        ]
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

/**
 * `2-beat pickup`, `vocal on the 1`, `1-bar delay`: whole bars read as bars. Offsets are stored in
 * written beats, so where the pulse is a dotted crotchet the ones between read as quavers.
 */
export function vocalEntryText(offset: number, meter?: string, unit?: TempoUnit) {
  if (!offset) return 'vocal on the 1';
  const beats = Math.abs(offset);
  const bar = beatsPerBar(meter);
  const quavers = isCompound(meter) && clicksPerBar(meter, unit) !== bar;
  const amount =
    beats % bar === 0
      ? `${beats / bar}-bar`
      : !quavers
        ? `${beats}-beat`
        : beats % 3
          ? `${beats}-quaver`
          : `${beats / 3}-beat`;
  return `${amount} ${offset > 0 ? 'delay' : 'pickup'}`;
}

/** The same, starting a line: `Vocal on the 1`. */
export function vocalEntryLabel(offset: number, meter?: string, unit?: TempoUnit) {
  const text = vocalEntryText(offset, meter, unit);
  return text[0].toUpperCase() + text.slice(1);
}
