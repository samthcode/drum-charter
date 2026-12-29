import type { ChartContent } from './model-core';
import { isGradualChange, sectionTimings } from './section-tempo';
import {
  convertBpm,
  defaultTempoUnit,
  isCompound,
  tempoBeats,
  tempoUnitChoices,
  writtenUnit,
  type Tempo,
  type TempoUnit,
} from './tempo-unit';

type SongTempo = Pick<ChartContent, 'bpm' | 'meter' | 'tempoUnit' | 'bpmAuto'>;

/** The tempo the song starts at, with 0 for an unknown BPM. */
export function songTempo({ bpm, meter, tempoUnit }: SongTempo): Tempo {
  return { bpm: bpm ?? 0, meter: meter || '4/4', ...(tempoUnit && { unit: tempoUnit }) };
}

/** What the bar maths needs from a chart. Everything that estimates or plays bars takes these. */
export function timingOptions(content: SongTempo, duration?: number | null) {
  return {
    bpm: content.bpm,
    meter: content.meter,
    unit: content.tempoUnit,
    duration,
  };
}

/**
 * Give a chart its song tempo. A first tempo in 6/8, 9/8 or 12/8 counts dotted crotchets; a chart
 * that already has a tempo keeps the unit it was written in.
 */
export function setSongBpm(content: ChartContent, bpm: number | null) {
  const untouched =
    content.bpm === null &&
    !content.sections.some((s) => s.bpm || s.changes.some((change) => change.bpm));
  if (bpm !== null && untouched && !content.tempoUnit) applyUnit(content, content.meter);
  content.bpm = bpm;
}

/** Move the song to another metre. The number stays; what it counts follows the metre. */
export function setSongMeter(content: ChartContent, meter: string) {
  if (isCompound(meter) && isCompound(content.meter) && content.bpm !== null) {
    content.meter = meter;
    return;
  }
  if (meter !== content.meter) applyUnit(content, meter);
  content.meter = meter;
}

function applyUnit(content: ChartContent, meter: string) {
  const unit = defaultTempoUnit(meter);
  if (unit) content.tempoUnit = unit;
  else delete content.tempoUnit;
}

/** Tempos a beat tracker or database is likely to give for a dotted-crotchet pulse. */
const DOTTED_RANGE = { min: 33, max: 150 };
export const dottedInRange = (bpm: number) => bpm >= DOTTED_RANGE.min && bpm <= DOTTED_RANGE.max;

/**
 * A looked-up number, read in the unit this chart counts. Sources report whichever pulse they
 * tracked: in a compound metre a number too fast for dotted crotchets counted the quavers.
 */
export function lookedUpBpm(content: SongTempo, bpm: number) {
  if (content.tempoUnit !== 'dotted-quarter' || !isCompound(content.meter)) return bpm;
  return bpm > DOTTED_RANGE.max ? roundBpm(bpm / 3) : bpm;
}

const roundBpm = (bpm: number) => Math.round(bpm * 10) / 10;

/** Fill in a tempo from a lookup. */
export function setLookedUpBpm(content: ChartContent, bpm: number) {
  setSongBpm(content, bpm);
  content.bpm = lookedUpBpm(content, bpm);
  content.bpmAuto = true;
}

/** Other ways to read a looked-up number in this chart's unit: it may have counted the quavers,
 * or crotchets across the dotted beat. */
export function otherReadings(content: SongTempo, found: number) {
  if (content.tempoUnit !== 'dotted-quarter' || !isCompound(content.meter)) return [];
  return (
    [
      ['dotted-quarter', found],
      ['quarter', (found * 2) / 3],
      ['eighth', found / 3],
    ] as [TempoUnit, number][]
  )
    .map(([unit, bpm]) => ({ unit, bpm: roundBpm(bpm) }))
    .filter(({ bpm }) => dottedInRange(bpm) && Math.abs(bpm - (content.bpm ?? 0)) > 1);
}

/**
 * Count the song in another unit without changing how fast anything goes. Sections that state a
 * tempo, or would read the new number differently, are rewritten to the speed they had.
 */
export function convertTempoUnit(content: ChartContent, unit: TempoUnit) {
  const speed = (tempo: Tempo) => tempo.bpm / tempoBeats(tempo.meter, tempo.unit);
  const before = sectionTimings(
    content.sections,
    content.bpm,
    content.meter || '4/4',
    content.tempoUnit,
  );
  if (content.bpm !== null) content.bpm = convertBpm(songTempo(content), unit);
  content.tempoUnit = unit;
  const near = (a: number, b: number) => Math.abs(a - b) <= b * 0.01;
  const timingOf = (id: string) =>
    sectionTimings(content.sections, content.bpm, content.meter || '4/4', content.tempoUnit).get(
      id,
    )!;
  for (const section of content.sections) {
    const oldTiming = before.get(section.id);
    if (!oldTiming) continue;
    const old = oldTiming.runs;
    const start = timingOf(section.id).start;
    if (oldTiming.start.bpm && !near(speed(start), speed(oldTiming.start))) {
      section.bpm = convertBpm(oldTiming.start, start.unit);
      // A bare restatement keeps the reach the tempo had: whatever was in force carried on.
      section.bpmScope ??= 'following';
    }
    for (const change of section.changes) {
      const wasIdx = old.findIndex((run) => run.offset === change.bar - 1);
      const was = wasIdx >= 0 ? old[wasIdx] : undefined;
      const now = timingOf(section.id).runs.find((run) => run.offset === change.bar - 1);
      if (!was || !now || was.rampContinue) continue;
      if (isGradualChange(change)) {
        const wasAuthored: Tempo = { ...was, bpm: change.bpm };
        const nowAuthored: Tempo = { ...now, bpm: change.bpm };
        if (!near(speed(nowAuthored), speed(wasAuthored))) {
          // A metre-only change inside this ramp may carry its own stored unit; pin the ramp's
          // original unit instead of rewriting its numbers so both halves stay in sync.
          if (old[wasIdx + 1]?.rampContinue) {
            const unit = was.unit ?? writtenUnit(was.meter);
            if (unit) change.tempoUnit = unit;
          } else {
            change.bpm = convertBpm(wasAuthored, now.unit);
          }
        }
      } else if (was.bpm && !near(speed(now), speed(was))) {
        change.bpm = convertBpm(was, now.unit);
      }
    }
  }
}

export type TempoReading = {
  unit: TempoUnit;
  bpm: number;
  /** The same speed in another unit, or the number read as a different speed. */
  sameSpeed: boolean;
};

/**
 * Other ways to write or read this chart's tempo. A chart from before units were stored may hold a
 * dotted-crotchet number that has been counted as quavers, so both are offered: say the same speed
 * in dotted crotchets, or keep the number and let it count them.
 */
export function tempoReadings(content: SongTempo): TempoReading[] {
  const { bpm, meter } = content;
  if (!bpm) return [];
  const own = content.tempoUnit ?? writtenUnit(meter);
  const readings: TempoReading[] = tempoUnitChoices(meter)
    .filter((unit) => unit !== own)
    .map((unit) => ({ unit, bpm: convertBpm(songTempo(content), unit), sameSpeed: true }))
    .filter(({ unit, bpm }) => unit !== 'dotted-quarter' || dottedInRange(bpm));
  if (own === 'eighth' && isCompound(meter) && dottedInRange(bpm))
    readings.push({ unit: 'dotted-quarter', bpm, sameSpeed: false });
  if (content.bpmAuto)
    for (const { bpm: other } of otherReadings(content, bpm))
      readings.push({ unit: 'dotted-quarter', bpm: other, sameSpeed: false });
  return readings;
}

/** Take one of `tempoReadings`. Counts follow only when the speed changes. */
export function applyTempoReading(content: ChartContent, { unit, bpm, sameSpeed }: TempoReading) {
  if (sameSpeed) {
    convertTempoUnit(content, unit);
    return;
  }
  content.tempoUnit = unit;
  content.bpm = bpm;
  content.bpmAuto = false;
}
