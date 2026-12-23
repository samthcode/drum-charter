import { randomFrom } from './realise';

/** Building blocks for drums made from scratch. Everything here is plain arithmetic on arrays of
 * samples, so a built-in kit needs no download and sounds the same in every browser. */

type Random = () => number;
export type Patch = {
  rate: number;
  random: Random;
  out: Float32Array;
};

export function patch(seconds: number, rate: number, seed: number): Patch {
  return {
    rate,
    random: randomFrom(seed),
    out: new Float32Array(Math.ceil(seconds * rate)),
  };
}

const TAU = Math.PI * 2;
/** Per-sample factor that falls to 1/e in `seconds`. */
const fall = (seconds: number, rate: number) => Math.exp(-1 / (seconds * rate));

/** A struck, ringing mode: a sine that dies away. `bend` starts it sharp by that ratio and lets
 * it settle, as a drumhead does when hit hard. */
export function mode(
  { out, rate, random }: Patch,
  {
    hz,
    level,
    decay,
    bend = 0,
    settle = 0.03,
    attack = 0.0006,
    phase = random() * TAU,
    at = 0,
  }: {
    hz: number;
    level: number;
    decay: number;
    bend?: number;
    settle?: number;
    attack?: number;
    phase?: number;
    at?: number;
  },
) {
  if (hz > rate * 0.45) return;
  const down = fall(decay, rate);
  const relax = fall(settle, rate);
  const rise = 1 / Math.max(1, attack * rate);
  let amp = level;
  let extra = bend;
  let angle = phase;
  const step = (TAU * hz) / rate;
  const from = Math.round(at * rate);
  for (let i = from; i < out.length && amp > 1e-5; i++) {
    const gate = Math.min(1, (i - from + 1) * rise);
    out[i] += Math.sin(angle) * amp * gate;
    angle += step * (1 + extra);
    extra *= relax;
    amp *= down;
  }
}

/** A steady partial computed without a sine per sample, for the hundreds inside a cymbal. */
function partial(out: Float32Array, step: number, phase: number, level: number, down: number) {
  // Rotating a point on a circle that shrinks each sample.
  const c = Math.cos(step) * down;
  const s = Math.sin(step) * down;
  let x = Math.cos(phase) * level;
  let y = Math.sin(phase) * level;
  for (let i = 0; i < out.length; i++) {
    out[i] += y;
    const next = x * c - y * s;
    y = x * s + y * c;
    x = next;
    if (!(i & 2047) && x * x + y * y < 1e-11) return;
  }
}

type Band = { low?: number; high?: number };
/** Two-pole filters: `low` is where a high-pass starts letting through, `high` a low-pass. */
export function filter(samples: Float32Array, rate: number, { low, high }: Band, q = 0.707) {
  for (const [hz, pass] of [
    [low, 'high'],
    [high, 'low'],
  ] as const) {
    if (!hz || hz >= rate * 0.49) continue;
    const w = (TAU * hz) / rate;
    const alpha = Math.sin(w) / (2 * q);
    const cos = Math.cos(w);
    const a0 = 1 + alpha;
    const sign = pass === 'low' ? 1 : -1;
    const b1 = (sign * (1 - sign * cos)) / a0;
    const b0 = (1 - sign * cos) / 2 / a0;
    const a1 = (-2 * cos) / a0;
    const a2 = (1 - alpha) / a0;
    let [x1, x2, y1, y2] = [0, 0, 0, 0];
    for (let i = 0; i < samples.length; i++) {
      const x = samples[i];
      const y = b0 * x + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
      samples[i] = y;
    }
  }
  return samples;
}

/** Filtered noise with a quick rise and a fall in one or two stages: wires, sticks and air. */
export function noise(
  { out, rate, random }: Patch,
  {
    level,
    decay,
    tail,
    tailLevel = 0,
    attack = 0.0008,
    at = 0,
    q,
    ...band
  }: {
    level: number;
    decay: number;
    /** A slower second fall, and how much of the sound follows it. */
    tail?: number;
    tailLevel?: number;
    attack?: number;
    at?: number;
    q?: number;
  } & Band,
) {
  const from = Math.round(at * rate);
  const longest = Math.max(decay, tail ?? 0) * 11;
  const burst = new Float32Array(Math.min(out.length - from, Math.ceil(longest * rate)));
  for (let i = 0; i < burst.length; i++) burst[i] = random() * 2 - 1;
  filter(burst, rate, band, q);
  const quick = fall(decay, rate);
  const slow = tail ? fall(tail, rate) : 0;
  const rise = 1 / Math.max(1, attack * rate);
  let a = level * (1 - tailLevel);
  let b = level * tailLevel;
  for (let i = 0; i < burst.length; i++) {
    out[from + i] += burst[i] * (a + b) * Math.min(1, (i + 1) * rise);
    a *= quick;
    b *= slow;
  }
}

/** The dense, inharmonic ring of a bronze plate. Low partials last longest. The highest take a
 * moment to bloom after a hard stroke, which `bloom` sets in seconds. */
export function metal(
  { out, rate, random }: Patch,
  {
    from,
    to,
    count,
    level,
    decay,
    damping = 0.7,
    tilt = 0,
    bloom = 0,
  }: {
    from: number;
    to: number;
    count: number;
    level: number;
    /** Seconds for the lowest partials to fall. */
    decay: number;
    /** How much faster high partials fall. */
    damping?: number;
    /** Above 0 brightens the sound, below 0 darkens it. */
    tilt?: number;
    bloom?: number;
  },
) {
  const ring = new Float32Array(out.length);
  const each = level / Math.sqrt(count);
  for (let i = 0; i < count; i++) {
    // Evenly spread in pitch, then shaken so no two beat together.
    const place = (i + random()) / count;
    const hz = from * (to / from) ** place;
    if (hz > rate * 0.45) continue;
    const life = decay * (from / hz) ** damping * (0.6 + random() * 0.8);
    partial(
      ring,
      (TAU * hz) / rate,
      random() * TAU,
      each * (0.35 + random()) * (hz / from) ** tilt,
      fall(Math.max(0.01, life), rate),
    );
  }
  const rise = bloom ? fall(bloom, rate) : 0;
  let open = 1;
  for (let i = 0; i < out.length; i++) {
    out[i] += ring[i] * (1 - 0.75 * open);
    open *= rise;
  }
}

/** Round off peaks as a driven preamp would. */
export function drive({ out }: Patch, amount: number) {
  const scale = 1 / Math.tanh(amount);
  for (let i = 0; i < out.length; i++) out[i] = Math.tanh(out[i] * amount) * scale;
}

/** Bring the loudest peak to `peak` and fade the last moments to silence. */
export function finish({ out, rate }: Patch, peak = 0.9) {
  // Remove any offset first, so a sound starts and ends at rest.
  filter(out, rate, { low: 18 });
  let top = 1e-9;
  for (const x of out) top = Math.max(top, Math.abs(x));
  const fade = Math.min(out.length, Math.round(rate * 0.03));
  for (let i = 0; i < out.length; i++)
    out[i] *= (peak / top) * Math.min(1, (out.length - 1 - i) / fade);
  return out;
}

/** The loudest fifth of a second in decibels, weighted as ITU-R BS.1770 weights it, so that
 * drums this makes sit level with the recorded ones. */
export function loudness(samples: Float32Array, rate: number) {
  const shelf = (x: Float32Array, b: number[], a: number[]) => {
    let [x1, x2, y1, y2] = [0, 0, 0, 0];
    return x.map((v) => {
      const y = b[0] * v + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2;
      [x2, x1, y2, y1] = [x1, v, y1, y];
      return y;
    });
  };
  const tan = (hz: number) => Math.tan((Math.PI * hz) / rate);
  let k = tan(1681.974450955533);
  let q = 0.7071752369554196;
  const high = 10 ** (3.999843853973347 / 20);
  const band = high ** 0.4996667741545416;
  let a0 = 1 + k / q + k * k;
  const bright = shelf(
    samples,
    [
      (high + (band * k) / q + k * k) / a0,
      (2 * (k * k - high)) / a0,
      (high - (band * k) / q + k * k) / a0,
    ],
    [(2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0],
  );
  k = tan(38.13547087602444);
  q = 0.5003270373238773;
  a0 = 1 + k / q + k * k;
  const heard = shelf(bright, [1, -2, 1], [(2 * (k * k - 1)) / a0, (1 - k / q + k * k) / a0]);
  const window = Math.round(rate * 0.2);
  let sum = 0;
  let most = 0;
  for (let i = 0; i < heard.length; i++) {
    sum += heard[i] ** 2;
    if (i >= window) sum -= heard[i - window] ** 2;
    most = Math.max(most, sum);
  }
  // Heard from two speakers, as a stereo recording is.
  return 10 * Math.log10((most * 2) / window + 1e-12);
}
