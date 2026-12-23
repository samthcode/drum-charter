import type { Sound, Stroke, Voice } from './performance';
import { ACOUSTIC, ELECTRONIC, type ModelledKit } from './modelled';
import recorded from './recorded.json';
import { type KitId, type Part } from './settings';

export { PARTS, type KitId, type Part } from './settings';

/** A sound a kit can have, including the soft mallets that roll a cymbal. */
export type KitSound = Sound | 'mallet';
const SOUNDS: readonly KitSound[] = [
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
];
export type SoundKey = `${Voice}:${KitSound}`;

export type KitInfo = {
  about: string;
  /** A recorded kit is downloaded the first time it plays. The others are made on the device. */
  recorded: boolean;
};
export const KITS: Record<KitId, KitInfo> = {
  studio: {
    about: 'Clear and even. Suits most music.',
    recorded: true,
  },
  heavy: {
    about: 'Hard-hitting, with two kick drums and big cymbals.',
    recorded: true,
  },
  jazz: {
    about: 'Small, open drums heard from above.',
    recorded: true,
  },
  vintage: {
    about: 'A big old kit with a deep kick.',
    recorded: true,
  },
  brushes: {
    about: 'A quiet kit played with brushes.',
    recorded: true,
  },
  modelled: {
    about: 'An acoustic kit made by the app. No download.',
    recorded: false,
  },
  machine: {
    about: 'Early 1980s electronic drums. No download.',
    recorded: false,
  },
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
const { files: FILES, ...RECORDED } = recorded as unknown as {
  /** Each file's fingerprint and its size in bytes. */
  files: Record<string, [version: string, bytes: number]>;
} & Record<string, Recorded>;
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

/** The kit that lends a sound to recorded kits without one. */
const LENDERS: Partial<Record<SoundKey, KitId>> = { 'snare:cross': 'jazz', 'china:hit': 'vintage' };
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
    own(kit, k) ?? (KITS[kit].recorded ? own(LENDERS[k] ?? 'shared', k) : undefined);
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
/** The kit that needs no download, for when another cannot be had. */
export const BUILT_IN: KitChoice = { kit: 'modelled' };
export const kitFor = ({ kit, parts }: KitChoice, voice: Voice): KitId =>
  parts?.[partOf(voice)] ?? kit;

/** Whether a kit has its own version of a sound, not another stroke standing in for it. */
export function hasOwn(choice: KitChoice, voice: Voice, sound: KitSound) {
  const source = sourceOf(kitFor(choice, voice), voice, sound);
  return !!source && (sound === 'mallet' || source.id.endsWith(`/${voice}:${sound}`));
}

/** Every sound a kit can play, borrowed ones included. */
export function sourcesOf(choice: KitChoice): Source[] {
  const sources = new Map<string, Source>();
  for (const voice of Object.keys(PART_OF) as Voice[])
    for (const sound of SOUNDS) {
      if (sound !== 'hit' && !LEVELS[`${voice}:${sound}`]) continue;
      const source = sourceOf(kitFor(choice, voice), voice, sound);
      if (source) sources.set(source.id, source);
    }
  return [...sources.values()];
}
/** Only the sounds these strokes need. */
export function soundsFor(strokes: readonly Stroke[], choice: KitChoice): Source[] {
  const sources = new Map<string, Source>();
  const want = (voice: Voice, sound: KitSound) => {
    const source = sourceOf(kitFor(choice, voice), voice, sound);
    if (source) sources.set(source.id, source);
  };
  for (const { voice, sound, grace } of strokes) {
    if (sound !== 'swell') want(voice, sound);
    else {
      // A roll is mallets over the cymbal's own wash.
      want(voice, 'hit');
      if (hasOwn(choice, voice, 'mallet')) want(voice, 'mallet');
    }
    if (sound === 'buzz' && !hasOwn(choice, voice, 'buzz')) want(voice, 'hit');
    if (grace) want(grace.voice, 'hit');
  }
  return [...sources.values()];
}
/** The recorded files a kit can need. */
export const filesOf = (choice: KitChoice) => [
  ...new Set(sourcesOf(choice).flatMap((source) => ('file' in source ? [source.file] : []))),
];
export const soundUrl = (file: string) => `/sounds/${file}.mp3?v=${FILES[file]?.[0] ?? 0}`;
export const megabytes = (files: readonly string[]) =>
  files.reduce((sum, file) => sum + (FILES[file]?.[1] ?? 0), 0) / 1e6;
