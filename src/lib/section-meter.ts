import {
  beatUnitFor,
  hasTwoReadings,
  nextTempo,
  noteUnitFrom,
  relatedUnit,
  shownTempo,
  writtenUnit,
  type Tempo,
  type TempoUnit,
} from './tempo-unit';

/** The metres drummers meet most, the usual ones first. Anything else is typed. */
export const COMMON_METERS = [
  '4/4',
  '3/4',
  '6/8',
  '2/4',
  '12/8',
  '5/4',
  '7/4',
  '7/8',
  '5/8',
  '9/8',
  '6/4',
  '10/8',
  '3/8',
  '2/2',
] as const;

/** How a new metre relates to the tempo before it: the beat holds (♩ = ♩.) or the notes do. */
export type MeterRelation = 'beat' | 'notes';

/** Which relation a stored unit stands for. Undefined where a metre can be read only one way. */
export function meterRelation(
  before: Tempo,
  meter: string,
  unit = relatedUnit(before, meter),
): MeterRelation | undefined {
  if (!meter || !hasTwoReadings(before.meter, meter)) return undefined;
  return unit === beatUnitFor(meter) ? 'beat' : 'notes';
}

/** The unit to store with a metre a section or change states. */
function relationUnit(before: Tempo, meter: string, relation?: MeterRelation) {
  if (!meter || meter === before.meter) return undefined;
  if (!relation || !hasTwoReadings(before.meter, meter)) return relatedUnit(before, meter);
  return relation === 'beat' ? beatUnitFor(meter) : noteUnitFrom(before);
}

/**
 * What a section or a change stores for a metre and a BPM typed against it, and the tempo a
 * drummer reads there. A typed BPM counts the beat shown beside it.
 */
export function stateTempo(
  before: Tempo,
  { meter, bpm, relation }: { meter: string; bpm: number | null; relation?: MeterRelation },
): { tempoUnit?: TempoUnit; inherited: Tempo } {
  const unit = relationUnit(before, meter, relation);
  const carried = nextTempo(before, { meter, tempoUnit: unit });
  const shown = shownTempo(carried);
  const own = carried.unit ?? writtenUnit(carried.meter);
  const tempoUnit = bpm && shown.unit !== own ? shown.unit : unit;
  return {
    ...(tempoUnit && { tempoUnit }),
    inherited: {
      bpm: shown.bpm,
      meter: carried.meter,
      ...(shown.unit !== own ? { unit: shown.unit } : carried.unit && { unit: carried.unit }),
    },
  };
}
