/**
 * What a BPM counts. Absent means the metre's written beat, which is how every chart made before
 * the unit was stored reads: crotchets in 4/4, quavers in 6/8.
 */
export type TempoUnit = 'dotted-quarter' | 'quarter' | 'eighth' | 'half';
export type Tempo = { bpm: number; meter: string; unit?: TempoUnit };

/** Each unit as a fraction of a semibreve. */
const LENGTH: Record<TempoUnit, number> = {
  half: 1 / 2,
  'dotted-quarter': 3 / 8,
  quarter: 1 / 4,
  eighth: 1 / 8,
};
const SYMBOL: Record<TempoUnit, string> = {
  half: 'minim',
  'dotted-quarter': '♩.',
  quarter: '♩',
  eighth: '♪',
};
const NAME: Record<TempoUnit, string> = {
  half: 'minim',
  'dotted-quarter': 'dotted crotchet',
  quarter: 'crotchet',
  eighth: 'quaver',
};

function parts(meter?: string) {
  const match = meter?.trim().match(/^(\d{1,2})\/(\d{1,2})$/);
  return match ? { top: Number(match[1]), bottom: Number(match[2]) } : { top: 4, bottom: 4 };
}

/** Written beats in a bar of "4/4", "3/4", "6/8". Falls back to 4. */
export function beatsPerBar(meter?: string): number {
  const { top } = parts(meter);
  return top < 1 || top > 16 ? 4 : top;
}

/** 6/8, 9/8 and 12/8 are felt in dotted crotchets. 3/8 is not: it goes in quavers or in one. */
export function isCompound(meter?: string) {
  const { top, bottom } = parts(meter);
  return bottom === 8 && top > 3 && top % 3 === 0;
}

/** The metre's own beat, as an unmarked tempo counts it. Undefined for beats like 4/16. */
export function writtenUnit(meter?: string): TempoUnit | undefined {
  return ({ 2: 'half', 4: 'quarter', 8: 'eighth' } as const)[parts(meter).bottom as 2];
}

/** The unit a new tempo takes, or undefined where the written beat already is the pulse. */
export function defaultTempoUnit(meter?: string): TempoUnit | undefined {
  return isCompound(meter) ? 'dotted-quarter' : undefined;
}

/** The units a drummer would count this metre in, the usual one first. */
export function tempoUnitChoices(meter?: string): TempoUnit[] {
  if (isCompound(meter)) return ['dotted-quarter', 'eighth'];
  const { bottom } = parts(meter);
  if (bottom === 8) return ['eighth', 'quarter'];
  if (bottom === 2) return ['half', 'quarter'];
  return bottom === 4 ? ['quarter'] : [];
}

/** Tempo beats in one bar. Not always whole: 7/8 is three and a half crotchets. */
export function tempoBeats(meter?: string, unit?: TempoUnit) {
  const written = writtenUnit(meter);
  if (!unit || !written || unit === written) return beatsPerBar(meter);
  return (beatsPerBar(meter) * LENGTH[written]) / LENGTH[unit];
}

/**
 * Clicks in one bar. A compound metre clicks its dotted crotchets once a chart says so;
 * otherwise every written beat clicks, as it always has.
 */
export function clicksPerBar(meter?: string, unit?: TempoUnit) {
  const beats = beatsPerBar(meter);
  return isCompound(meter) && unit && unit !== 'eighth' ? beats / 3 : beats;
}

/** Seconds between clicks. */
export function clickSeconds({ bpm, meter, unit }: Tempo) {
  return (60 * tempoBeats(meter, unit)) / bpm / clicksPerBar(meter, unit);
}

/** Seconds in one written beat, which is what pickups and late vocals are measured in. */
export function writtenBeatSeconds({ bpm, meter, unit }: Tempo) {
  return (60 * tempoBeats(meter, unit)) / bpm / beatsPerBar(meter);
}

/** A section that states a metre but no unit takes the number on in that metre's own beat. */
function carriedUnit(unit: TempoUnit | undefined, meter: string) {
  if (!unit) return undefined;
  return unit === 'quarter' || tempoUnitChoices(meter).includes(unit) ? unit : undefined;
}

type Stated = { bpm?: number | null; meter?: string; tempoUnit?: TempoUnit };

/** The tempo after a section or a change inside one states what it changes. */
export function nextTempo(previous: Tempo, stated: Stated): Tempo {
  const meter = stated.meter || previous.meter;
  const unit =
    stated.tempoUnit ??
    (meter === previous.meter ? previous.unit : carriedUnit(previous.unit, meter));
  return { bpm: stated.bpm || previous.bpm, meter, ...(unit && { unit }) };
}

/** Whether a change between these metres can be read two ways: the beat or the quaver holds. */
export function hasTwoReadings(from: string, to: string) {
  return isCompound(from) !== isCompound(to) && !!writtenUnit(from) && !!writtenUnit(to);
}

/** The unit that keeps the beat steady into another metre (♩ = ♩.). */
export function beatUnitFor(meter: string): TempoUnit | undefined {
  return tempoUnitChoices(meter)[0];
}

/** The unit that keeps the written notes steady into another metre (♪ = ♪). */
export function noteUnitFrom(from: Tempo): TempoUnit | undefined {
  return from.unit ?? writtenUnit(from.meter);
}

/**
 * The unit a tempo takes on into another metre when nothing says otherwise. Notes keep their
 * length, as in print, except between 4/4 and 12/8, which swap one beat for another.
 */
export function relatedUnit(from: Tempo, meter: string): TempoUnit | undefined {
  const pair = [from.meter, meter].sort().join();
  return pair === '12/8,4/4' ? beatUnitFor(meter) : noteUnitFrom(from);
}

const tidy = (bpm: number) => {
  const whole = Math.round(bpm);
  return Math.abs(bpm - whole) < 0.15 ? whole : Math.round(bpm * 10) / 10;
};

/** The same speed counted in another unit. */
export function convertBpm({ bpm, meter, unit }: Tempo, to: TempoUnit | undefined) {
  if ((unit ?? writtenUnit(meter)) === (to ?? writtenUnit(meter))) return bpm;
  return tidy((bpm * tempoBeats(meter, to)) / tempoBeats(meter, unit));
}

/** How a drummer reads this tempo in its own metre: a 6/8 passage in a crotchet song reads in
 * dotted crotchets, whatever unit the number was written in. */
export function shownTempo(tempo: Tempo): { bpm: number; unit: TempoUnit | undefined } {
  const choices = tempoUnitChoices(tempo.meter);
  const own = tempo.unit ?? writtenUnit(tempo.meter);
  if (!own || !choices.length || choices.includes(own)) return { bpm: tempo.bpm, unit: own };
  return { bpm: convertBpm(tempo, choices[0]), unit: choices[0] };
}

/**
 * How fast the beat a drummer feels goes by, whatever unit the number was written in: dotted
 * crotchets in 6/8, minims in 2/2, crotchets elsewhere. Songs are compared by this.
 */
export function pulseBpm(tempo: Tempo) {
  const { bottom } = parts(tempo.meter);
  return convertBpm(
    tempo,
    isCompound(tempo.meter) ? 'dotted-quarter' : bottom === 2 ? 'half' : 'quarter',
  );
}

/** Whether a bare BPM would leave its unit in doubt. */
function saysUnit(meter?: string, unit?: TempoUnit) {
  const written = writtenUnit(meter);
  return written === 'eighth' || (!!unit && unit !== written);
}

/** `120 BPM`, or `♩. = 60` where a plain number would be read two ways. */
export function tempoText(tempo: Tempo) {
  const { bpm, unit } = shownTempo(tempo);
  return unit && saysUnit(tempo.meter, unit) ? `${SYMBOL[unit]} = ${bpm}` : `${bpm} BPM`;
}

/** The same in words, for paper (no print face has a crotchet) and screen readers. */
export function tempoWords(tempo: Tempo) {
  const { bpm, unit } = shownTempo(tempo);
  return unit && saysUnit(tempo.meter, unit) ? `${NAME[unit]} = ${bpm}` : `${bpm} BPM`;
}

/** What to call the number beside a tempo: `BPM`, or the unit it counts when that is in doubt. */
export function tempoUnitText(meter?: string, unit?: TempoUnit, words = false) {
  const own = unit ?? writtenUnit(meter);
  if (!own || !saysUnit(meter, own)) return 'BPM';
  return words ? NAME[own] : SYMBOL[own];
}

export const unitSymbol = (unit: TempoUnit) => SYMBOL[unit];
export const unitName = (unit: TempoUnit) => NAME[unit];

/** Whether two tempos read the same on the page. */
export function sameTempo(a: Tempo, b: Tempo) {
  const [x, y] = [shownTempo(a), shownTempo(b)];
  return x.bpm === y.bpm && (x.unit ?? '') === (y.unit ?? '');
}
