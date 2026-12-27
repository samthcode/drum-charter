import type { Sound, Stroke, Voice } from './performance';

/** One sound to start, `offset` seconds from its stroke's own place. */
export type Hit = {
  offset: number;
  voice: Voice;
  sound: Sound | 'mallet';
  velocity: number;
  /** Always play the recording nearest in strength, so that equal strokes sound the same. */
  exact?: boolean;
  /** Stop the sound this long after it starts, for a stroke that is grabbed or closed. */
  damp?: number;
  hand?: 'L' | 'R';
};

/** A small seeded random source, so a performance can be repeated exactly. */
export function randomFrom(seed: number) {
  let state = (seed ^ 0x9e3779b9) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type Random = () => number;
/** A bell curve from -2.5 to 2.5, wide enough to feel loose and never wild. */
const spread = (random: Random) =>
  Math.max(-2.5, Math.min(2.5, (random() + random() + random() + random() - 2) * 1.73));

/** How the time-keeping hand leans on the beat: harder on it, lighter between. */
const LEAN = [0.05, 0.03, -0.045, -0.09];
const KEEPS_TIME: ReadonlySet<Voice> = new Set(['hat', 'ride']);

/** Seconds between a flam's two strokes, and between the strokes of a drag. */
const FLAM = 0.028;
const DRAG = 0.044;
/** Bounces a second in a buzz stroke, and mallet strokes a second in a swell. */
const BUZZ_RATE = 26;
const ROLL_RATE = 15;
/** How long a barked hat or a grabbed cymbal sounds. */
const BARK = 0.12;
const GRAB = 0.2;

/** An accent may pass full strength, but never without limit. */
const HARDEST = 1.5;
const clamp = (n: number) => Math.max(0.04, Math.min(HARDEST, n));

export type RealiseOptions = {
  /** Playing speed: 0.5 gives everything written twice as long, but never slows a flam. */
  rate?: number;
  /** 0 plays exactly as written, 1 as loosely as a relaxed drummer. */
  humanise?: number;
  random?: Random;
  /** Whether the kit has its own recording of a sound. */
  has?: (voice: Voice, sound: Sound | 'mallet') => boolean;
};

/** Everything a drummer's hands do for one written stroke. */
export function realise(
  stroke: Stroke,
  { rate = 1, humanise = 0, random = Math.random, has = () => true }: RealiseOptions = {},
): Hit[] {
  const { voice, sound, hand, grace } = stroke;
  // Hands wander a few milliseconds and a shade in strength. Feet and ghosts wander less.
  const loose = humanise * (stroke.ghost ? 0.7 : 1);
  const drift = loose && spread(random) * 0.0036 * loose;
  const lean = KEEPS_TIME.has(voice) && sound !== 'pedal' ? LEAN[stroke.weight] * humanise : 0;
  const strength = (v: number, amount = 0.03) => clamp(v + spread(random) * amount * loose);
  const velocity = strength(stroke.velocity + lean);
  const length = (stroke.length ?? 0) / rate;

  if (sound === 'swell') return swell(stroke, length, humanise, random, has);

  // The quick strokes of a roll still vary, as one recording over and over would sound like a machine.
  const exact = !humanise;
  const hits: Hit[] = [];
  if (grace) {
    const soft = stroke.velocity * (grace.count === 1 ? 0.42 : 0.36);
    const gap = grace.count === 1 ? FLAM : DRAG;
    for (let i = grace.count; i > 0; i--)
      hits.push({
        offset: drift - gap * i * (1 + spread(random) * 0.06 * humanise),
        voice: grace.voice,
        sound: 'hit',
        velocity: strength(soft * (grace.count === 2 && i === 1 ? 1.15 : 1), 0.02),
        exact,
        hand: hand === 'R' ? 'L' : hand === 'L' ? 'R' : undefined,
      });
  }
  if (sound === 'buzz' && !has(voice, 'buzz')) return [...hits, ...buzz(stroke, length, drift)];
  const hit: Hit = { offset: drift, voice, sound, velocity, exact };
  if (hand) hit.hand = hand;
  // A buzz is pressed into the head until the next stroke.
  if (sound === 'buzz' && length) hit.damp = Math.max(0.09, length * 0.96);
  if (stroke.damped) hit.damp = voice === 'hat' ? BARK : GRAB;
  hits.push(hit);

  /** Without a recorded buzz, the stick bounces in ever smaller, quicker strokes. */
  function buzz({ velocity: v }: Stroke, seconds: number, at: number): Hit[] {
    const bounces: Hit[] = [];
    const total = Math.max(0.09, Math.min(seconds * 0.94, 0.6));
    let gap = 1 / BUZZ_RATE;
    for (let t = 0, i = 0; t < total; t += gap, i++) {
      const fade = i ? 0.5 * (1 - (0.55 * t) / total) : 0.72;
      bounces.push({
        offset: at + t,
        voice,
        sound: 'hit',
        velocity: strength(v * fade, 0.02),
      });
      gap *= 0.985;
    }
    return bounces;
  }
  return hits;
}

/** A cymbal rolled with soft mallets: even strokes that start as a whisper and bloom. */
function swell(
  stroke: Stroke,
  length: number,
  humanise: number,
  random: Random,
  has: NonNullable<RealiseOptions['has']>,
): Hit[] {
  const { voice, velocity, to = velocity } = stroke;
  const sound = has(voice, 'mallet') ? 'mallet' : 'hit';
  const count = Math.max(3, Math.round(length * ROLL_RATE));
  const gap = length / count;
  return Array.from({ length: count }, (_, i) => {
    const progress = i / (count - 1);
    // Loudness follows the square of the strength, so ease in to hear a steady climb.
    const climb = velocity + (to - velocity) * progress ** 1.35;
    return {
      offset: i * gap + (i ? spread(random) * gap * (0.05 + 0.05 * humanise) : 0),
      voice,
      sound,
      velocity: clamp(climb * (i % 2 ? 0.93 : 1) + spread(random) * 0.012),
      hand: i % 2 ? 'L' : 'R',
    };
  });
}
