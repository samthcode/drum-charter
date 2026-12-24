import type { Sound, Voice } from './performance';
import { drive, filter, finish, loudness, mode, noise, patch } from './synth';

/** The analogue drum machines of the early 1980s, drawn on the device. */

/** Draws one stroke: `v` is how hard, from 0 to 1, and `seed` makes each take its own. */
type Draw = (v: number, seed: number, rate: number) => Float32Array;
type Drawn = {
  /** Strengths to draw. The player picks the nearest and evens out the level between them. */
  layers: readonly number[];
  /** Different takes of each strength, so repeats never sound copied. */
  takes: number;
  draw: Draw;
};

const machineKick =
  (hz: number, decay: number): Draw =>
  (v, seed, rate) => {
    const p = patch(decay * 5, rate, seed);
    mode(p, { hz, level: 1, decay, bend: 1.9 + v, settle: 0.013, phase: 0 });
    noise(p, { level: 0.35 * v, decay: 0.0018, low: 900, high: 9000 });
    drive(p, 1.15 + v * 0.9);
    return finish(p);
  };
const machineSnare: Draw = (v, seed, rate) => {
  const p = patch(0.45, rate, seed);
  mode(p, { hz: 182, level: 0.75, decay: 0.06, bend: 0.5, settle: 0.01, phase: 0 });
  mode(p, { hz: 334, level: 0.5, decay: 0.045, bend: 0.4, settle: 0.008, phase: 0 });
  noise(p, { level: 0.55 + v * 0.35, decay: 0.05 + v * 0.03, low: 1300, high: 13000 });
  drive(p, 1.3);
  return finish(p);
};
const machineRim: Draw = (v, seed, rate) => {
  const p = patch(0.12, rate, seed);
  mode(p, { hz: 1690, level: 0.8, decay: 0.008, phase: 0, attack: 0.0002 });
  mode(p, { hz: 485, level: 0.7, decay: 0.01, phase: 0, attack: 0.0002 });
  drive(p, 2.4);
  return finish(p);
};
const clapRim: Draw = (v, seed, rate) => {
  const p = patch(0.45, rate, seed);
  for (const at of [0, 0.011, 0.022])
    noise(p, { level: 0.7, decay: 0.006, low: 800, high: 6000, at });
  noise(p, { level: 0.75, decay: 0.07, low: 900, high: 5200, at: 0.031 });
  mode(p, { hz: 190, level: 0.5, decay: 0.05, bend: 0.4, settle: 0.01, phase: 0 });
  drive(p, 1.5);
  return finish(p);
};
const machineTom =
  (hz: number): Draw =>
  (v, seed, rate) => {
    const p = patch(0.85, rate, seed);
    mode(p, { hz, level: 1, decay: 0.15, bend: 0.42, settle: 0.03, phase: 0 });
    noise(p, { level: 0.1, decay: 0.05, low: 200, high: 1500 });
    drive(p, 1.3);
    return finish(p);
  };
const SQUARES = [263, 400, 421, 474, 587, 845];
/** Six square waves clashing: how those machines made metal. */
const machineMetal =
  (seconds: number, decay: number, low: number, ping = 0): Draw =>
  (v, seed, rate) => {
    const p = patch(seconds, rate, seed);
    const phases = SQUARES.map(() => p.random());
    for (let i = 0; i < p.out.length; i++) {
      let x = 0;
      for (const [n, hz] of SQUARES.entries()) {
        phases[n] += (hz * 1.52) / rate;
        x += phases[n] % 1 < 0.5 ? 1 : -1;
      }
      p.out[i] = x / 6;
    }
    filter(p.out, rate, { low }, 1.1);
    filter(p.out, rate, { low: low * 0.8, high: 14000 });
    const down = Math.exp(-1 / (decay * rate));
    let env = 1;
    for (let i = 0; i < p.out.length; i++) {
      p.out[i] *= env;
      env *= down;
    }
    if (ping) for (const hz of [ping, ping * 1.51]) mode(p, { hz, level: 0.1, decay: 0.3 });
    noise(p, { level: 0.05 + v * 0.08, decay: decay * 0.7, low: 7000 });
    return finish(p);
  };
const machineCowbell: Draw = (v, seed, rate) => {
  const p = patch(0.5, rate, seed);
  for (let i = 0; i < p.out.length; i++) {
    const t = i / rate;
    const env = 0.65 * Math.exp(-t / 0.014) + 0.35 * Math.exp(-t / 0.085);
    p.out[i] = (((t * 540) % 1 < 0.5 ? 1 : -1) + ((t * 800) % 1 < 0.5 ? 1 : -1)) * env;
  }
  filter(p.out, rate, { low: 560, high: 3200 }, 1.4);
  return finish(p);
};
const machine = (draw: Draw, takes = 1): Drawn => ({ layers: [0.3, 0.8], takes, draw });

export const MACHINE: Partial<Record<Voice, Partial<Record<Sound | 'mallet', Drawn>>>> = {
  kick: { hit: machine(machineKick(49, 0.2)) },
  kick2: { hit: machine(machineKick(58, 0.09)) },
  snare: {
    hit: machine(machineSnare, 2),
    rimshot: machine(clapRim, 2),
    cross: machine(machineRim),
  },
  hat: {
    hit: machine(machineMetal(0.22, 0.028, 7600), 2),
    half: machine(machineMetal(0.6, 0.1, 7400), 2),
    open: machine(machineMetal(1.1, 0.24, 7200), 2),
    pedal: machine(machineMetal(0.15, 0.016, 6200)),
    foot: machine(machineMetal(0.7, 0.13, 6600)),
  },
  high: { hit: machine(machineTom(172)) },
  mid: { hit: machine(machineTom(128)) },
  floor: { hit: machine(machineTom(92)) },
  floor2: { hit: machine(machineTom(70)) },
  ride: {
    hit: machine(machineMetal(1.3, 0.22, 5600, 3150), 2),
    bell: machine(machineMetal(1.4, 0.24, 3600, 1180)),
  },
  crash: { hit: machine(machineMetal(2.6, 0.62, 4300), 2) },
  crash2: { hit: machine(machineMetal(2.2, 0.5, 5200), 2) },
  china: { hit: machine(machineMetal(1.6, 0.34, 2900), 2) },
  splash: { hit: machine(machineMetal(0.9, 0.17, 6100), 2) },
  cowbell: { hit: machine(machineCowbell) },
};

export type DrawnTake = { samples: Float32Array<ArrayBuffer>; strength: number; loudness: number };

/** Draw every take of one sound. It can take a moment, so the player asks a worker for it. */
export function drawTakes(voice: Voice, sound: Sound | 'mallet', rate: number): DrawnTake[] {
  const drawn = MACHINE[voice]?.[sound];
  if (!drawn) return [];
  return drawn.layers.flatMap((strength, layer) =>
    Array.from({ length: drawn.takes }, (_, take) => {
      const seed = [...voice].reduce((n, c) => n * 31 + c.charCodeAt(0), layer * 97 + take + 1);
      const samples = drawn.draw(strength, seed, rate) as Float32Array<ArrayBuffer>;
      return { samples, strength, loudness: loudness(samples, rate) };
    }),
  );
}
