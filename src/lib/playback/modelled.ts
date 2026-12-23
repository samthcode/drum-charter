import type { Sound, Voice } from './performance';
import { drive, filter, finish, loudness, metal, mode, noise, patch, type Patch } from './synth';

/** Draws one stroke: `v` is how hard, from 0 to 1, and `seed` makes each take its own. */
export type Draw = (v: number, seed: number, rate: number) => Float32Array;
export type Modelled = {
  /** Strengths to draw. The player picks the nearest and evens out the level between them. */
  layers: readonly number[];
  /** Different takes of each strength, so repeats never sound copied. */
  takes: number;
  draw: Draw;
};
export type ModelledKit = Partial<Record<Voice, Partial<Record<Sound | 'mallet', Modelled>>>>;

/** A fraction either way, for the small differences between two strokes. */
const vary = (p: Patch, amount: number) => 1 + (p.random() * 2 - 1) * amount;

const DRUM_LAYERS = [0.12, 0.3, 0.5, 0.7, 0.92] as const;
const CYMBAL_LAYERS = [0.2, 0.5, 0.85] as const;

/* ── Acoustic: drums and bronze modelled from how they ring ──────────── */

const kick =
  (hz: number): Draw =>
  (v, seed, rate) => {
    const p = patch(0.62, rate, seed);
    const bend = 0.55 + v * 0.75;
    mode(p, { hz, level: 1, decay: 0.1 + v * 0.05, bend, settle: 0.02, phase: 0.2 });
    mode(p, { hz: hz * 1.52, level: 0.34, decay: 0.07, bend: bend * 0.7, settle: 0.016 });
    mode(p, { hz: hz * 2.3, level: 0.17 * v, decay: 0.045, bend: 0.4, settle: 0.012 });
    // The beater: a felt thud, then the slap of the head on a hard stroke.
    noise(p, { level: 0.5 * v, decay: 0.006, low: 300, high: 1800 + v * 1400 });
    noise(p, { level: 0.5 * v ** 1.6, decay: 0.004, low: 2400, high: 7000 });
    mode(p, { hz: 1150 * vary(p, 0.05), level: 0.1 * v ** 1.5, decay: 0.006 });
    // Air moving inside the shell.
    noise(p, { level: 0.1, decay: 0.05, low: 60, high: 420 });
    drive(p, 1 + v * 0.7);
    return finish(p);
  };

const SNARE_MODES = [
  [186, 0.62, 0.075],
  [281, 0.3, 0.05],
  [332, 0.36, 0.06],
  [418, 0.2, 0.05],
  [527, 0.18, 0.046],
  [664, 0.16, 0.04],
  [812, 0.13, 0.034],
  [1090, 0.09, 0.026],
  [1420, 0.06, 0.02],
] as const;
/** The head and shell of a snare, struck at `edge` (0 the middle, 1 the rim). */
function snareHead(p: Patch, v: number, edge: number, level = 1) {
  for (const [i, [hz, amp, decay]] of SNARE_MODES.entries())
    mode(p, {
      hz: hz * vary(p, 0.006),
      level: level * amp * (i ? 0.55 + edge * 0.9 : 1 - edge * 0.45) * vary(p, 0.12),
      decay: decay * (0.8 + v * 0.45),
      bend: 0.05 + v * 0.1,
      settle: 0.014,
    });
}
function wires(p: Patch, v: number, level: number, length = 1) {
  noise(p, {
    level: level * vary(p, 0.08),
    decay: 0.03 * length,
    tail: (0.065 + v * 0.03) * length,
    tailLevel: 0.42,
    attack: 0.0016,
    low: 900,
    high: 6200,
    at: 0.0008,
  });
  noise(p, { level: level * 0.3, decay: 0.045 * length, low: 3600, high: 8200, at: 0.0014 });
}
const snare: Draw = (v, seed, rate) => {
  const p = patch(0.5, rate, seed);
  snareHead(p, v, 0.15 + (1 - v) * 0.5);
  wires(p, v, 0.5 - v * 0.12);
  // The stick: a crack across the head, then its edge.
  noise(p, { level: 0.3 + v * 0.9, decay: 0.004, low: 450, high: 3000 });
  noise(p, { level: 0.15 + v * 0.45, decay: 0.0018, low: 1800, high: 9000 });
  drive(p, 1 + v * 0.6);
  return finish(p);
};
const rimshot: Draw = (v, seed, rate) => {
  const p = patch(0.55, rate, seed);
  snareHead(p, v, 0.8, 0.95);
  for (const [hz, amp, decay] of [
    [478, 0.52, 0.075],
    [788, 0.42, 0.055],
    [1168, 0.32, 0.04],
    [1730, 0.24, 0.028],
    [2480, 0.17, 0.018],
  ])
    mode(p, { hz: hz * vary(p, 0.008), level: amp, decay, bend: 0.02, settle: 0.01 });
  wires(p, v, 0.42);
  noise(p, { level: 0.9, decay: 0.002, low: 2000, high: 12000 });
  drive(p, 1.6);
  return finish(p);
};
const crossStick: Draw = (v, seed, rate) => {
  const p = patch(0.28, rate, seed);
  for (const [hz, amp, decay] of [
    [412, 0.32, 0.024],
    [893, 0.75, 0.02],
    [1386, 0.62, 0.016],
    [2140, 0.42, 0.011],
    [3260, 0.22, 0.007],
    [4700, 0.12, 0.004],
  ])
    mode(p, { hz: hz * vary(p, 0.012), level: amp * vary(p, 0.15), decay, attack: 0.0003 });
  mode(p, { hz: 188, level: 0.2, decay: 0.045 });
  noise(p, { level: 0.35 + v * 0.3, decay: 0.0014, low: 1500, high: 9000 });
  noise(p, { level: 0.05, decay: 0.04, low: 2500, high: 9000 });
  return finish(p);
};
/** A closed roll: the stick pressed into the head, bouncing too fast to count. */
const buzz: Draw = (v, seed, rate) => {
  const p = patch(0.8, rate, seed);
  let gap = 0.03;
  for (let t = 0, i = 0; t < 0.62; t += gap, i++) {
    const level = (i ? 0.5 : 0.8) * (1 - t / 0.75) * vary(p, 0.16);
    mode(p, { hz: 192, level: level * 0.4, decay: 0.03, at: t });
    mode(p, { hz: 338, level: level * 0.22, decay: 0.024, at: t });
    noise(p, {
      level: level * 0.8,
      decay: 0.02,
      tail: 0.05,
      tailLevel: 0.35,
      low: 1500,
      high: 10500,
      at: t,
    });
    gap = Math.max(0.017, gap * 0.955) * vary(p, 0.06);
  }
  drive(p, 1 + v * 0.4);
  return finish(p);
};

const tom =
  (hz: number, decay: number): Draw =>
  (v, seed, rate) => {
    const p = patch(decay * 4.2 + 0.15, rate, seed);
    const bend = 0.035 + v * 0.13;
    for (const [ratio, amp, life] of [
      [1, 1, 1],
      [1.51, 0.34, 0.5],
      [1.98, 0.24, 0.4],
      [2.44, 0.18, 0.32],
      [2.91, 0.15, 0.26],
      [3.6, 0.12, 0.2],
      [4.7, 0.09, 0.15],
    ])
      mode(p, {
        hz: hz * ratio * vary(p, 0.004),
        level: amp * vary(p, 0.1) * (ratio === 1 ? 1 : 0.5 + v * 0.7),
        decay: decay * life * (0.85 + v * 0.25),
        bend,
        settle: 0.05,
      });
    // The stick on the head, then the shell and the wires across the kit answering.
    noise(p, { level: 0.6 + v * 1.7, decay: 0.0045, low: 450, high: 2600 + v * 2600 });
    noise(p, { level: 0.3, decay: 0.045, low: 320, high: 2600 });
    noise(p, { level: 0.03, decay: 0.09, low: 900, high: 5200 });
    drive(p, 1 + v * 0.35);
    return finish(p);
  };

type Bronze = { size: number; bright: number; seconds: number };
const crash =
  ({ size, bright, seconds }: Bronze): Draw =>
  (v, seed, rate) => {
    const p = patch(seconds, rate, seed);
    const hard = v ** 1.4;
    metal(p, {
      from: 262 / size,
      to: 15500,
      count: 190,
      level: 1,
      decay: seconds * 0.5,
      damping: 0.42,
      tilt: -0.2 + hard * 0.45 * bright,
      bloom: 0.012 + hard * 0.012,
    });
    noise(p, {
      level: 0.3 + 0.6 * hard * bright,
      decay: 0.09,
      tail: seconds * 0.2,
      tailLevel: 0.34,
      attack: 0.006,
      low: 4200,
      high: 15000,
    });
    noise(p, { level: 0.2 + 0.9 * v, decay: 0.004, low: 700, high: 8000 });
    return finish(p);
  };
const china: Draw = (v, seed, rate) => {
  const p = patch(2.3, rate, seed);
  metal(p, {
    from: 390,
    to: 11500,
    count: 130,
    level: 1,
    decay: 0.95,
    damping: 0.4,
    tilt: 0.05 + v * 0.3,
    bloom: 0.01,
  });
  noise(p, {
    level: 0.9 * v,
    decay: 0.12,
    tail: 0.4,
    tailLevel: 0.4,
    attack: 0.004,
    low: 2200,
    high: 11000,
  });
  drive(p, 2.4);
  return finish(p);
};
const ride: Draw = (v, seed, rate) => {
  const p = patch(2.6, rate, seed);
  // A ride is mostly stick: a clear ping over a low, quiet wash.
  for (const [hz, amp, decay] of [
    [1180, 0.16, 0.5],
    [2210, 0.2, 0.36],
    [3270, 0.34, 0.24],
    [4390, 0.3, 0.17],
    [5630, 0.24, 0.12],
    [7320, 0.18, 0.08],
  ])
    mode(p, { hz: hz * vary(p, 0.01), level: amp * vary(p, 0.25), decay, attack: 0.0003 });
  metal(p, {
    from: 275,
    to: 12500,
    count: 110,
    level: 0.34 + v * 0.3,
    decay: 1.5,
    damping: 0.5,
    tilt: -0.3 + v * 0.25,
    bloom: 0.02,
  });
  noise(p, { level: 0.5, decay: 0.0016, low: 2800, high: 13000 });
  return finish(p);
};
const bell: Draw = (v, seed, rate) => {
  const p = patch(2.4, rate, seed);
  for (const [hz, amp, decay] of [
    [782, 0.5, 0.75],
    [1236, 0.34, 0.6],
    [1905, 0.46, 0.5],
    [2712, 0.4, 0.38],
    [3581, 0.28, 0.3],
    [4870, 0.2, 0.2],
    [6410, 0.12, 0.14],
  ])
    mode(p, { hz: hz * vary(p, 0.0015), level: amp * vary(p, 0.14), decay, attack: 0.0003 });
  metal(p, { from: 420, to: 11000, count: 70, level: 0.2 + v * 0.12, decay: 1.1, damping: 0.5 });
  noise(p, { level: 0.5, decay: 0.0016, low: 2400, high: 12000 });
  return finish(p);
};

/** `open` runs from 0, clamped shut, to 1, swinging free. */
const hats =
  (open: number, seconds: number): Draw =>
  (v, seed, rate) => {
    const p = patch(seconds, rate, seed);
    const life = 0.022 + open ** 1.6 * 0.62 + v * 0.012;
    metal(p, {
      from: 520 + (1 - open) * 900,
      to: 15500,
      count: 90,
      level: 0.8,
      decay: life * 3.2,
      damping: 0.62,
      tilt: 0.25 + v * 0.2,
    });
    noise(p, {
      level: 0.75 + v * 0.25,
      decay: 0.012 + open * 0.05,
      tail: life,
      tailLevel: 0.3 + open * 0.3,
      low: 5200 - open * 1400,
      high: 16000,
    });
    // Loosely closed hats sizzle against each other.
    if (open > 0.2 && open < 0.8)
      noise(p, {
        level: 0.4,
        decay: life * 0.8,
        attack: 0.012,
        low: 6500,
        high: 13500,
      });
    noise(p, { level: 0.5, decay: 0.0012, low: 2500, high: 10000 });
    // The body of the bronze, under the sizzle.
    for (const [hz, amp] of [
      [342, 0.07],
      [468, 0.1],
      [655, 0.11],
      [871, 0.1],
    ])
      mode(p, { hz: hz * vary(p, 0.02), level: amp * vary(p, 0.3), decay: 0.03 + open * 0.3 });
    return finish(p);
  };
const chick: Draw = (v, seed, rate) => {
  const p = patch(0.24, rate, seed);
  metal(p, { from: 700, to: 9500, count: 60, level: 0.7, decay: 0.1, damping: 0.8, tilt: 0.1 });
  noise(p, { level: 0.7, decay: 0.018, attack: 0.003, low: 1900, high: 9500 });
  mode(p, { hz: 430 * vary(p, 0.03), level: 0.14 * v, decay: 0.02 });
  return finish(p);
};
const footSplash: Draw = (v, seed, rate) => {
  const p = patch(1.5, rate, seed);
  metal(p, { from: 480, to: 13500, count: 100, level: 0.9, decay: 0.75, damping: 0.45, tilt: 0.1 });
  noise(p, {
    level: 0.45,
    decay: 0.03,
    tail: 0.3,
    tailLevel: 0.4,
    attack: 0.004,
    low: 3800,
    high: 14000,
  });
  return finish(p);
};
const cowbell: Draw = (v, seed, rate) => {
  const p = patch(0.5, rate, seed);
  for (const [hz, amp, decay] of [
    [562, 0.8, 0.085],
    [845, 0.95, 0.07],
    [1416, 0.32, 0.05],
    [2310, 0.26, 0.032],
    [3390, 0.18, 0.022],
    [5120, 0.1, 0.014],
  ])
    mode(p, { hz: hz * vary(p, 0.004), level: amp * vary(p, 0.1), decay: decay * (0.8 + v * 0.5) });
  noise(p, { level: 0.3 * v, decay: 0.0018, low: 1800, high: 9000 });
  drive(p, 1.5);
  return finish(p);
};
/** Soft mallets on the edge: no stick, only the wash rising. */
const mallet =
  ({ size, bright, seconds }: Bronze): Draw =>
  (v, seed, rate) => {
    const p = patch(seconds * 0.8, rate, seed);
    metal(p, {
      from: 230 / size,
      to: 5200 + v * 8500 * bright,
      count: 130,
      level: 1,
      decay: seconds * 0.42,
      damping: 0.35,
      tilt: -0.75 + v * 0.75,
      bloom: 0.05,
    });
    return finish(p);
  };

const drums = (draw: Draw, takes = 3): Modelled => ({ layers: DRUM_LAYERS, takes, draw });
const bronze = (draw: Draw, takes = 2): Modelled => ({ layers: CYMBAL_LAYERS, takes, draw });
const CRASH: Bronze = { size: 1, bright: 1, seconds: 3.4 };
const CRASH_2: Bronze = { size: 1.16, bright: 0.85, seconds: 3.8 };
const SPLASH: Bronze = { size: 0.56, bright: 1.15, seconds: 1.3 };

export const ACOUSTIC: ModelledKit = {
  kick: { hit: drums(kick(52)) },
  kick2: { hit: drums(kick(56)) },
  snare: {
    hit: drums(snare, 4),
    rimshot: { layers: [0.5, 0.9], takes: 3, draw: rimshot },
    cross: { layers: [0.3, 0.75], takes: 3, draw: crossStick },
    buzz: { layers: [0.25, 0.7], takes: 2, draw: buzz },
  },
  hat: {
    hit: { layers: [0.15, 0.4, 0.65, 0.9], takes: 4, draw: hats(0.02, 0.24) },
    half: { layers: [0.35, 0.8], takes: 3, draw: hats(0.42, 0.9) },
    open: { layers: [0.35, 0.8], takes: 3, draw: hats(0.95, 2) },
    pedal: { layers: [0.3, 0.75], takes: 3, draw: chick },
    foot: { layers: [0.6], takes: 3, draw: footSplash },
  },
  high: { hit: drums(tom(168, 0.133), 2) },
  mid: { hit: drums(tom(128, 0.164), 2) },
  floor: { hit: drums(tom(92, 0.218), 2) },
  floor2: { hit: drums(tom(73, 0.257), 2) },
  ride: { hit: bronze(ride, 4), bell: { layers: [0.35, 0.85], takes: 3, draw: bell } },
  crash: { hit: bronze(crash(CRASH)), mallet: bronze(mallet(CRASH)) },
  crash2: { hit: bronze(crash(CRASH_2)), mallet: bronze(mallet(CRASH_2)) },
  china: { hit: bronze(china) },
  splash: { hit: bronze(crash(SPLASH)) },
  cowbell: { hit: { layers: [0.35, 0.8], takes: 2, draw: cowbell } },
};

/* ── Electronic: the analogue drum machines of the early 1980s ───────── */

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
const machine = (draw: Draw, takes = 1): Modelled => ({ layers: [0.3, 0.8], takes, draw });

export const ELECTRONIC: ModelledKit = {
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
export function drawTakes(
  kit: 'modelled' | 'machine',
  voice: Voice,
  sound: Sound | 'mallet',
  rate: number,
): DrawnTake[] {
  const model = (kit === 'machine' ? ELECTRONIC : ACOUSTIC)[voice]?.[sound];
  if (!model) return [];
  return model.layers.flatMap((strength, layer) =>
    Array.from({ length: model.takes }, (_, take) => {
      const seed = [...voice].reduce((n, c) => n * 31 + c.charCodeAt(0), layer * 97 + take + 1);
      const samples = model.draw(strength, seed, rate) as Float32Array<ArrayBuffer>;
      return { samples, strength, loudness: loudness(samples, rate) };
    }),
  );
}
