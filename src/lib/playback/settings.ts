/** Names and stored settings for score playback. This is part of the first page load, so it must
 * not import the kits themselves. */

export const KIT_IDS = [
  'studio',
  'heavy',
  'jazz',
  'vintage',
  'brushes',
  'modelled',
  'machine',
] as const;
export type KitId = (typeof KIT_IDS)[number];
export const KIT_NAMES: Record<KitId, string> = {
  studio: 'Studio',
  heavy: 'Heavy',
  jazz: 'Jazz',
  vintage: 'Vintage',
  brushes: 'Brushes',
  modelled: 'Modelled',
  machine: 'Drum machine',
};

/** Groups of instruments with their own level, mute and kit. */
export const PARTS = ['kick', 'snare', 'hat', 'toms', 'ride', 'cymbals', 'cowbell'] as const;
export type Part = (typeof PARTS)[number];
export const PART_NAMES: Record<Part, string> = {
  kick: 'Kick',
  snare: 'Snare',
  hat: 'Hi-hat',
  toms: 'Toms',
  ride: 'Ride',
  cymbals: 'Cymbals',
  cowbell: 'Cowbell',
};
export const LEVEL_RANGE = [-12, 6] as const;

/** How scores sound on this device. */
export type PlaybackSettings = {
  kit: KitId;
  /** Parts played by another kit. */
  parts: Partial<Record<Part, KitId>>;
  /** Decibels up or down for each part. */
  levels: Partial<Record<Part, number>>;
  /** Percentages. */
  volume: number;
  room: number;
  humanise: number;
  clickVolume: number;
  /** The first note's share of a swung pair, as a percentage: 50 is straight, 67 a triplet. */
  swing: number;
  /** Hear each drum as it is written in the editor. */
  audition: boolean;
  /** Sound even when an iPhone is switched to silent. */
  throughSilent: boolean;
  /** Play attached scores under a chart's Play. */
  grooves: boolean;
};
/** The player as it was last left. */
export type PlayerMemory = {
  tempo: number;
  loop: boolean;
  click: boolean;
  clickHalves: boolean;
  countIn: 'none' | 'call' | '1bar' | '2bars';
  /** How a full-screen score follows the music: line by line, or one line sliding past. */
  follow: 'lines' | 'slide';
  /** How large it is drawn, as a percentage of the engraver's own units. 0 suits the screen. */
  size: number;
};

export const DEFAULT_PLAYBACK: PlaybackSettings = {
  kit: 'studio',
  parts: {},
  levels: {},
  volume: 80,
  room: 40,
  humanise: 40,
  clickVolume: 60,
  swing: 67,
  audition: true,
  throughSilent: true,
  grooves: false,
};
export const DEFAULT_PLAYER: PlayerMemory = {
  tempo: 100,
  loop: false,
  click: false,
  clickHalves: false,
  countIn: '1bar',
  follow: 'lines',
  size: 0,
};
export const SIZE_LIMITS = [70, 500] as const;
/** Quarter notes a minute the player can be set to. */
export const TEMPO_LIMITS = [20, 400] as const;

type Raw = Record<string, unknown>;
const record = (value: unknown): Raw =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : {};
const flag = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback);
const whole = (value: unknown, min: number, max: number, fallback: number) =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= max
    ? (value as number)
    : fallback;
/** Keep the entries of a stored part map that still make sense, in a steady order. */
function byPart<T>(value: unknown, valid: (item: unknown) => item is T): Partial<Record<Part, T>> {
  const raw = record(value);
  return Object.fromEntries(
    PARTS.flatMap((part) => (valid(raw[part]) ? [[part, raw[part]]] : [])),
  ) as Partial<Record<Part, T>>;
}
const isKit = (value: unknown): value is KitId => KIT_IDS.includes(value as KitId);
const isLevel = (value: unknown): value is number =>
  Number.isInteger(value) &&
  (value as number) >= LEVEL_RANGE[0] &&
  (value as number) <= LEVEL_RANGE[1];

export function parsePlayback(input: unknown): PlaybackSettings {
  const raw = record(input);
  const d = DEFAULT_PLAYBACK;
  return {
    kit: isKit(raw.kit) ? raw.kit : d.kit,
    parts: byPart(raw.parts, isKit),
    levels: byPart(raw.levels, isLevel),
    volume: whole(raw.volume, 0, 100, d.volume),
    room: whole(raw.room, 0, 100, d.room),
    humanise: whole(raw.humanise, 0, 100, d.humanise),
    clickVolume: whole(raw.clickVolume, 10, 100, d.clickVolume),
    swing: whole(raw.swing, 50, 75, d.swing),
    audition: flag(raw.audition, d.audition),
    throughSilent: flag(raw.throughSilent, d.throughSilent),
    grooves: flag(raw.grooves, d.grooves),
  };
}

export function parsePlayer(input: unknown): PlayerMemory {
  const raw = record(input);
  const d = DEFAULT_PLAYER;
  const countIns = ['none', 'call', '1bar', '2bars'] as const;
  return {
    tempo: whole(raw.tempo, TEMPO_LIMITS[0], TEMPO_LIMITS[1], d.tempo),
    loop: flag(raw.loop, d.loop),
    click: flag(raw.click, d.click),
    clickHalves: flag(raw.clickHalves, d.clickHalves),
    countIn: countIns.find((c) => c === raw.countIn) ?? d.countIn,
    follow: raw.follow === 'slide' ? 'slide' : d.follow,
    size: whole(raw.size, SIZE_LIMITS[0], SIZE_LIMITS[1], d.size),
  };
}

const QUARTERS = { half: 2, 'dotted-quarter': 1.5, quarter: 1, eighth: 0.5 } as const;
/** Quarter notes a minute for a chart's tempo. It counts the written beat of its metre, quavers
 * in 6/8, unless the chart says what it counts. */
export function quarterTempo(bpm: number, meter: string, unit?: keyof typeof QUARTERS): number {
  const bottom = Number(meter.split('/')[1]) || 4;
  return Math.round(bpm * (unit ? QUARTERS[unit] : 4 / bottom));
}
