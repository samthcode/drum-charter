/** Names and stored settings for playback. This is part of the first page load, so it must not
 * import the kits themselves. */

export const KIT_IDS = ['studio', 'heavy', 'jazz', 'vintage', 'brushes', 'machine'] as const;
export type KitId = (typeof KIT_IDS)[number];
export const KIT_NAMES: Record<KitId, string> = {
  studio: 'Studio',
  heavy: 'Heavy',
  jazz: 'Jazz',
  vintage: 'Vintage',
  brushes: 'Brushes',
  machine: 'Drum machine',
};

/** Groups of instruments with their own kit. */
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
/** The mixer's strips: a recording, the click, all of the drums together, then each part. */
export const STRIPS = ['recording', 'click', 'drums', ...PARTS] as const;
export type Strip = (typeof STRIPS)[number];
export const STRIP_NAMES: Record<Strip, string> = {
  recording: 'Recording',
  click: 'Click',
  drums: 'Drums',
  ...PART_NAMES,
};
/** A fader's travel in decibels. At the bottom it is off, not just quiet. */
export const OFF = -40;
/** A recording is as loud as it can be at 0: browsers only turn one down. */
export const topOf = (strip: Strip) => (strip === 'recording' ? 0 : 6);

/** How drums sound on this device. The kit, levels and mutes are the mix that songs and scores
 * start from. The click's place in it is in `Preferences`, with the rest of the click. */
export type PlaybackSettings = {
  kit: KitId;
  /** Parts played by another kit. */
  parts: Partial<Record<Part, KitId>>;
  /** Decibels up or down. A strip that is not here is at 0. */
  levels: Partial<Record<Strip, number>>;
  muted: Strip[];
  /** Percentages. */
  room: number;
  humanise: number;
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
  muted: [],
  room: 40,
  humanise: 40,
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
export const record = (value: unknown): Raw =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : {};
const flag = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback);
const whole = (value: unknown, min: number, max: number, fallback: number) =>
  Number.isInteger(value) && (value as number) >= min && (value as number) <= max
    ? (value as number)
    : fallback;
/** Keep the entries of a stored map that still make sense, in a steady order. */
function pick<K extends string, T>(
  keys: readonly K[],
  value: unknown,
  valid: (item: unknown, key: K) => item is T & {},
): Partial<Record<K, T>> {
  const raw = record(value);
  return Object.fromEntries(
    keys.flatMap((key) => (valid(raw[key], key) ? [[key, raw[key]]] : [])),
  ) as Partial<Record<K, T>>;
}
export const among = <T extends string>(all: readonly T[], value: unknown): T[] =>
  Array.isArray(value) ? all.filter((item) => value.includes(item)) : [];
export const isKit = (value: unknown): value is KitId => KIT_IDS.includes(value as KitId);
export const readParts = (value: unknown) => pick(PARTS, value, isKit);
/** A level that means nothing, or nothing new, is left out, which is 0. */
export const readLevels = (value: unknown) =>
  pick(
    STRIPS,
    value,
    (level, strip): level is number =>
      Number.isInteger(level) &&
      level !== 0 &&
      (level as number) >= OFF &&
      (level as number) <= topOf(strip),
  );

/** A click at 0, as a share of its full size. */
export const CLICK_SIZE = 0.75;
/* Levels from before the mixer, when both volumes were percentages. */
const drumsLevelFrom = (percent: number) =>
  percent <= 0 ? OFF : Math.max(OFF + 1, Math.round(40 * Math.log10(percent / 80)));
export const clickLevelFrom = (percent: number) =>
  // Adding 0 keeps a rounded −0 out of storage.
  Math.round(20 * Math.log10(percent / 100 / CLICK_SIZE)) + 0;

/** The others are muted by settings of their own: Click during Play and Hear scores. */
const MUTABLE = STRIPS.filter((strip) => strip !== 'click' && strip !== 'drums');

export function parsePlayback(input: unknown): PlaybackSettings {
  const raw = record(input);
  const d = DEFAULT_PLAYBACK;
  // Saved before the mixer, the drums' own level was a volume.
  const before = 'volume' in raw && { drums: drumsLevelFrom(whole(raw.volume, 0, 100, 80)) };
  return {
    kit: isKit(raw.kit) ? raw.kit : d.kit,
    parts: readParts(raw.parts),
    levels: readLevels({ ...before, ...record(raw.levels), click: undefined }),
    muted: among(MUTABLE, raw.muted),
    room: whole(raw.room, 0, 100, d.room),
    humanise: whole(raw.humanise, 0, 100, d.humanise),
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
