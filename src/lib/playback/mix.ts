import {
  among,
  CLICK_SIZE,
  isKit,
  OFF,
  PARTS,
  readLevels,
  readParts,
  record,
  STRIP_NAMES,
  STRIPS,
  topOf,
  type KitId,
  type Part,
  type Strip,
} from './settings';
import type { Preferences } from '../preferences-core';

/* What the mixer holds, and what its settings mean. It is in the first page load, as songs carry a
 * mix, so it must not import the kits themselves. */

/** A whole mix. A song or score that has one keeps to it, whatever the defaults become. */
export type Mix = {
  kit: KitId;
  /** Parts played by another kit. */
  parts: Partial<Record<Part, KitId>>;
  /** Decibels up or down. A strip that is not here is at 0. */
  levels: Partial<Record<Strip, number>>;
  muted: Strip[];
  /** What also sounds while a recording plays. It has a click and drums of its own. */
  withRecording: Backing[];
};
const BACKING = ['click', 'drums'] as const;
type Backing = (typeof BACKING)[number];

export const isPart = (strip: Strip): strip is Part => PARTS.includes(strip as Part);
export const levelIn = (levels: Mix['levels'], strip: Strip) => levels[strip] ?? 0;

/** The mix a song or score has until it is given one of its own. */
export function defaultMix({ playback, playClick, clickLevel }: Preferences): Mix {
  const { kit, parts, levels, muted, grooves } = playback;
  return {
    kit,
    parts,
    levels: readLevels({ ...levels, click: clickLevel }),
    muted: [
      ...(playClick ? [] : (['click'] as const)),
      ...(grooves ? [] : (['drums'] as const)),
      ...muted,
    ],
    withRecording: [],
  };
}
/** The settings that make a mix the usual one. */
export function asDefaults(
  { kit, parts, levels, muted }: Mix,
  { playback }: Preferences,
): Pick<Preferences, 'playback' | 'playClick' | 'clickLevel'> {
  const { click = 0, ...others } = levels;
  const own = muted.filter((strip) => strip !== 'click' && strip !== 'drums');
  return {
    playback: {
      ...playback,
      kit,
      parts,
      levels: others,
      muted: own,
      grooves: !muted.includes('drums'),
    },
    playClick: !muted.includes('click'),
    clickLevel: click,
  };
}

/** A mix from storage, or nothing if there is not one there. */
export function parseMix(input: unknown): Mix | undefined {
  const raw = record(input);
  if (!isKit(raw.kit)) return undefined;
  return {
    kit: raw.kit,
    parts: readParts(raw.parts),
    levels: readLevels(raw.levels),
    muted: among(STRIPS, raw.muted),
    withRecording: among(BACKING, raw.withRecording),
  };
}

/** What a chart plays along with decides whether its click and its drums are in. */
export function mutedIn(mix: Mix, recording: boolean): Strip[] {
  if (!recording) return mix.muted;
  return STRIPS.filter((strip) =>
    BACKING.includes(strip as Backing)
      ? !mix.withRecording.includes(strip as Backing)
      : mix.muted.includes(strip),
  );
}
export function withMuted(mix: Mix, strip: Strip, on: boolean, recording: boolean): Mix {
  const backing = BACKING.find((b) => recording && b === strip);
  return backing
    ? { ...mix, withRecording: flip(BACKING, mix.withRecording, backing, !on) }
    : { ...mix, muted: flip(STRIPS, mix.muted, strip, on) };
}
/** A list with one thing in it or not, in its usual order. */
export const flip = <T extends string>(
  all: readonly T[],
  list: readonly T[],
  item: T,
  on = !list.includes(item),
) => all.filter((other) => (other === item ? on : list.includes(other)));
export function withLevel(mix: Mix, strip: Strip, level: number): Mix {
  const next = Math.max(OFF, Math.min(topOf(strip), level));
  return { ...mix, levels: readLevels({ ...mix.levels, [strip]: next }) };
}

/** Whether a strip is let through. Any solo silences everything that is not soloed. */
export function isHeard(strip: Strip, muted: readonly Strip[], solo: readonly Strip[]): boolean {
  if (!solo.length) return !muted.includes(strip);
  if (solo.includes(strip)) return true;
  const oneDrum = solo.some(isPart);
  if (strip === 'drums') return oneDrum;
  // All the drums soloed together still leave out what is muted among them.
  return isPart(strip) && !oneDrum && solo.includes('drums') && !muted.includes(strip);
}
/** Whether anything comes out of a strip, which for one drum needs all of them let through too. */
export const isSilent = (
  strip: Strip,
  muted: readonly Strip[],
  solo: readonly Strip[],
  levels: Mix['levels'] = {},
) => {
  const out = (s: Strip) => !isHeard(s, muted, solo) || levelIn(levels, s) <= OFF;
  return out(strip) || (isPart(strip) && out('drums'));
};

/** Says what a mix leaves out, so a missing drum is never a puzzle. */
export function mixLabel(muted: readonly Strip[], solo: readonly Strip[]) {
  const name = (list: readonly Strip[]) =>
    new Intl.ListFormat('en-GB').format(
      STRIPS.filter((s) => list.includes(s)).map((s) => STRIP_NAMES[s]),
    );
  if (solo.length) return { short: 'Solo', long: `${name(solo)} soloed` };
  return muted.length ? { short: 'Mute', long: `${name(muted)} muted` } : null;
}

/** How much a fader lets through. At the bottom of its travel nothing does. */
export const faderGain = (level = 0) => (level <= OFF ? 0 : 10 ** (level / 20));
/** A click at 0 is this much of its full size, which leaves room to turn it up. */
export const clickGain = (level = 0) => CLICK_SIZE * faderGain(level);
export const levelText = (level: number) =>
  level <= OFF ? 'Off' : level > 0 ? `+${level}` : String(level).replace('-', '−');
export const levelLabel = (level: number) => (level <= OFF ? 'Off' : `${levelText(level)} dB`);
export const levelWords = (level: number) =>
  level <= OFF ? 'Off' : `${levelText(level)} decibels`;

/** Where a level sits on its fader, from 0 at the bottom to 1. The part that matters most, around
 * 0, has the most room. */
const LAW = [
  [OFF, 0],
  [-24, 0.2],
  [-12, 0.42],
  [0, 0.78],
  [6, 1],
] as const;
export function faderPlace(level: number): number {
  const i = Math.max(
    1,
    LAW.findIndex(([at]) => level <= at),
  );
  const [[a, from], [b, to]] = [LAW[i - 1], LAW[i]];
  return from + ((level - a) / (b - a)) * (to - from);
}
export function levelAt(place: number): number {
  const p = Math.max(0, Math.min(1, place));
  const i = Math.max(
    1,
    LAW.findIndex(([, at]) => p <= at),
  );
  const [[a, from], [b, to]] = [LAW[i - 1], LAW[i]];
  return Math.round(a + ((p - from) / (to - from)) * (b - a));
}
