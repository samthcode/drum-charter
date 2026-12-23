import type { Sound, Voice } from './performance';
import { ACOUSTIC, ELECTRONIC, type ModelledKit } from './modelled';
import recorded from './recorded.json';

/** A sound a kit can have, including the soft mallets that roll a cymbal. */
export type KitSound = Sound | 'mallet';
export type SoundKey = `${Voice}:${KitSound}`;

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

export type KitInfo = {
  id: KitId;
  name: string;
  about: string;
  /** A recorded kit is downloaded the first time it plays. The others are made on the device. */
  recorded: boolean;
};
export const KITS: Record<KitId, KitInfo> = {
  studio: {
    id: 'studio',
    name: 'Studio',
    about: 'Clear and even. Suits most music.',
    recorded: true,
  },
  heavy: {
    id: 'heavy',
    name: 'Heavy',
    about: 'Hard-hitting, with two kick drums and big cymbals.',
    recorded: true,
  },
  jazz: {
    id: 'jazz',
    name: 'Jazz',
    about: 'Small, open drums heard from above.',
    recorded: true,
  },
  vintage: {
    id: 'vintage',
    name: 'Vintage',
    about: 'A big old kit with a deep kick.',
    recorded: true,
  },
  brushes: {
    id: 'brushes',
    name: 'Brushes',
    about: 'A quiet kit played with brushes.',
    recorded: true,
  },
  modelled: {
    id: 'modelled',
    name: 'Modelled',
    about: 'An acoustic kit made by the app. No download.',
    recorded: false,
  },
  machine: {
    id: 'machine',
    name: 'Drum machine',
    about: 'Early 1980s electronic drums. No download.',
    recorded: false,
  },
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
const PART_OF: Record<Voice, Part> = {
  kick: 'kick',
  kick2: 'kick',
  snare: 'snare',
  hat: 'hat',
  high: 'toms',
  mid: 'toms',
  floor: 'toms',
  floor2: 'toms',
  ride: 'ride',
  crash: 'cymbals',
  crash2: 'cymbals',
  china: 'cymbals',
  splash: 'cymbals',
  cowbell: 'cowbell',
};
export const partOf = (voice: Voice) => PART_OF[voice];

/** A recorded stroke: where it starts in its file, how long it is, how hard it was struck from
 * 0 to 1 and how loud it measures in decibels. */
export type RecordedStroke = [start: number, length: number, strength: number, loudness: number];
type Recorded = Partial<Record<SoundKey, { file: string; strokes: RecordedStroke[] }>>;
const RECORDED = recorded as unknown as Record<string, Recorded>;
const MODELLED: Partial<Record<KitId, ModelledKit>> = { modelled: ACOUSTIC, machine: ELECTRONIC };

/** Where one sound of a kit really comes from. */
export type Source = {
  /** Names the sound for a sound bank to find. */
  id: string;
  /** Playing speed, for a sound borrowed from a larger or smaller instrument. */
  pitch: number;
} & (
  | { file: string; strokes: RecordedStroke[] }
  | { model: { kit: 'modelled' | 'machine'; voice: Voice; sound: KitSound } }
);

/** What stands in for a sound a kit does not have, nearest first, and the speed to play it at. */
const STAND_INS: Partial<Record<SoundKey, [SoundKey, number?][]>> = {
  'kick2:hit': [['kick:hit']],
  'ride:bell': [['ride:hit']],
  'crash2:mallet': [['crash:mallet', 0.93]],
  'china:mallet': [['crash:mallet', 1.08]],
  'splash:mallet': [['crash:mallet', 1.5]],
  'ride:mallet': [['crash:mallet', 0.85]],
  'hat:half': [['hat:open']],
  'hat:foot': [['hat:open']],
};

function own(kit: string, key: SoundKey): Source | undefined {
  const [voice, sound] = key.split(':') as [Voice, KitSound];
  const model = MODELLED[kit as KitId];
  if (model)
    return model[voice]?.[sound]
      ? {
          id: `${kit}/${key}`,
          pitch: 1,
          model: { kit: kit as 'modelled' | 'machine', voice, sound },
        }
      : undefined;
  const found = RECORDED[kit]?.[key];
  return found && { id: `${kit}/${key}`, pitch: 1, ...found };
}

/** Find a sound in a kit, then among the sounds every recorded kit shares, then the nearest
 * thing to it. Only a buzz and a mallet may be missing: hands play those from other strokes. */
export function sourceOf(kit: KitId, voice: Voice, sound: KitSound): Source | undefined {
  const key: SoundKey = `${voice}:${sound}`;
  const search = (k: SoundKey) =>
    own(kit, k) ??
    (KITS[kit].recorded
      ? (own('shared', k) ?? (k === 'snare:cross' ? own('jazz', k) : undefined))
      : undefined);
  const direct = search(key);
  if (direct) return direct;
  for (const [stand, pitch = 1] of STAND_INS[key] ?? []) {
    const found = search(stand);
    if (found) return { ...found, pitch };
  }
  if (sound === 'buzz' || sound === 'mallet' || sound === 'hit') return undefined;
  return search(`${voice}:hit`);
}

export type Curve = { target: number; slope: number };
const DRUM = 40;
const HAT = 26;
const WASH = 24;
/** How loud each sound is at full strength beside a full snare stroke, in decibels, and how many
 * decibels it gives up each time the strength falls to a tenth. */
const LEVELS: Partial<Record<SoundKey, Curve>> & Record<`${Voice}:hit`, Curve> = {
  'kick:hit': { target: -0.5, slope: 34 },
  'kick2:hit': { target: -0.5, slope: 34 },
  'snare:hit': { target: 0, slope: DRUM },
  'snare:rimshot': { target: 1, slope: DRUM },
  'snare:cross': { target: -6, slope: 32 },
  'snare:buzz': { target: -2, slope: DRUM },
  'hat:hit': { target: -9, slope: HAT },
  'hat:half': { target: -6.5, slope: HAT },
  'hat:open': { target: -6, slope: HAT },
  'hat:pedal': { target: -12, slope: HAT },
  'hat:foot': { target: -10, slope: HAT },
  'high:hit': { target: -1, slope: DRUM },
  'mid:hit': { target: -1, slope: DRUM },
  'floor:hit': { target: -0.5, slope: DRUM },
  'floor2:hit': { target: -0.5, slope: DRUM },
  'ride:hit': { target: -9.5, slope: HAT },
  'ride:bell': { target: -7.5, slope: HAT },
  'ride:mallet': { target: -10, slope: 34 },
  'crash:hit': { target: -4, slope: WASH },
  'crash:mallet': { target: -9, slope: 34 },
  'crash2:hit': { target: -4, slope: WASH },
  'crash2:mallet': { target: -9, slope: 34 },
  'china:hit': { target: -4.5, slope: WASH },
  'china:mallet': { target: -9, slope: 34 },
  'splash:hit': { target: -7, slope: WASH },
  'splash:mallet': { target: -10, slope: 34 },
  'cowbell:hit': { target: -8, slope: 30 },
};
export const levelOf = (voice: Voice, sound: KitSound): Curve =>
  LEVELS[`${voice}:${sound}`] ?? LEVELS[`${voice}:hit`];

/** Loudness wanted for a stroke, in decibels beside a full snare stroke. */
export function loudnessFor(voice: Voice, sound: KitSound, velocity: number) {
  const { target, slope } = levelOf(voice, sound);
  return target + slope * Math.log10(Math.max(0.04, velocity));
}

export type KitChoice = { kit: KitId; parts?: Partial<Record<Part, KitId>> };
export const kitFor = ({ kit, parts }: KitChoice, voice: Voice): KitId =>
  parts?.[partOf(voice)] ?? kit;

/** The recorded files a kit can need, shared ones included. */
export function filesOf(choice: KitChoice): string[] {
  const files = new Set<string>();
  for (const voice of Object.keys(PART_OF) as Voice[])
    for (const sound of [
      'hit',
      'rimshot',
      'cross',
      'buzz',
      'half',
      'open',
      'pedal',
      'foot',
      'bell',
      'mallet',
    ] as const) {
      if (sound !== 'hit' && !LEVELS[`${voice}:${sound}`]) continue;
      const source = sourceOf(kitFor(choice, voice), voice, sound);
      if (source && 'file' in source) files.add(source.file);
    }
  return [...files];
}
export const soundUrl = (file: string) => `/sounds/${file}.mp3`;
