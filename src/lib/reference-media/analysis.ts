import { buildPeaks, type Peaks } from './peaks';

/*
 * What a recording says about itself: where the sound starts and stops, how loud it runs, where
 * its energy changes, and how fast it goes. Pure functions of its samples, run in a worker. All of
 * it is a suggestion: nothing here writes to a chart.
 */

export type SilenceResult = {
  /** Where the sound starts and stops. */
  start: number;
  end: number;
  /** Quiet stretches between them. */
  gaps: { start: number; end: number }[];
};

export type LoudnessResult = {
  /** Average level of the parts that sound, in decibels below full scale. */
  average: number;
  /** From its quiet parts to its loud ones, in decibels. */
  range: number;
};

export type EnergyChange = {
  time: number;
  /** Decibels louder (or, below zero, quieter) than the stretch before. */
  change: number;
};

export type TempoResult = {
  bpm: number;
  /** 0 to 1: how regular the beat is. */
  confidence: number;
  /** The same beat felt at half or twice the speed. */
  alternative: number | null;
  /** Where the first beat falls. */
  firstBeat: number;
};

export type Analysis = {
  duration: number;
  silence: SilenceResult;
  loudness: LoudnessResult | null;
  changes: EnergyChange[];
  tempo: TempoResult | null;
};

const decibels = (power: number) => 10 * Math.log10(power + 1e-12);

/** Mean power in consecutive windows of `seconds`. */
function powerContour(samples: Float32Array, sampleRate: number, seconds: number) {
  const size = Math.max(1, Math.round(sampleRate * seconds));
  const power = new Float32Array(Math.ceil(samples.length / size));
  for (let i = 0; i < power.length; i++) {
    const end = Math.min(samples.length, (i + 1) * size);
    let sum = 0;
    for (let j = i * size; j < end; j++) sum += samples[j] * samples[j];
    power[i] = sum / (end - i * size);
  }
  return { power, seconds: size / sampleRate };
}

/** Quieter than this under the loudest moment counts as silence, and so does anything at the floor. */
const SILENCE_BELOW_PEAK = 45;
const SILENCE_FLOOR = -60;
const SHORTEST_GAP = 0.7;

export function findSilence(samples: Float32Array, sampleRate: number): SilenceResult {
  const duration = samples.length / sampleRate;
  const { power, seconds } = powerContour(samples, sampleRate, 0.01);
  let loudest = 0;
  for (const value of power) loudest = Math.max(loudest, value);
  const limit = Math.max(SILENCE_FLOOR, decibels(loudest) - SILENCE_BELOW_PEAK);
  const gaps: SilenceResult['gaps'] = [];
  let first = -1;
  let last = -1;
  for (let i = 0; i < power.length; i++) {
    if (decibels(power[i]) <= limit) continue;
    if (first < 0) first = i;
    else if ((i - last - 1) * seconds >= SHORTEST_GAP)
      gaps.push({ start: (last + 1) * seconds, end: i * seconds });
    last = i;
  }
  if (first < 0) return { start: 0, end: duration, gaps: [] };
  return { start: first * seconds, end: Math.min(duration, (last + 1) * seconds), gaps };
}

const percentile = (sorted: readonly number[], at: number) =>
  sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * at))];

export function measureLoudness(samples: Float32Array, sampleRate: number): LoudnessResult | null {
  const { power } = powerContour(samples, sampleRate, 0.4);
  const sounding = [...power].filter((value) => decibels(value) > SILENCE_FLOOR);
  if (!sounding.length) return null;
  const levels = sounding.map(decibels).sort((a, b) => a - b);
  return {
    average: decibels(sounding.reduce((sum, value) => sum + value, 0) / sounding.length),
    range: percentile(levels, 0.95) - percentile(levels, 0.1),
  };
}

const CHANGE_STEP = 0.5;
/** Seconds compared on each side of a change. A shorter one is a fill or a stop. */
const CHANGE_SPAN = 6;
/** Decibels of difference, across the bands, that make a change worth naming. */
const CHANGE_LEAST = 3;

/**
 * Where the energy moves and stays moved, as from a verse into a chorus: the level in three bands
 * is compared before and after every half second, and the clearest moments are kept.
 */
export function findEnergyChanges(samples: Float32Array, sampleRate: number): EnergyChange[] {
  // One-pole filters split off the kick and bass, and the cymbals.
  const low = new Float32Array(samples.length);
  const high = new Float32Array(samples.length);
  const lowPass = 1 - Math.exp((-2 * Math.PI * 180) / sampleRate);
  const highPass = 1 - Math.exp((-2 * Math.PI * 4000) / sampleRate);
  let a = 0;
  let b = 0;
  for (let i = 0; i < samples.length; i++) {
    a += lowPass * (samples[i] - a);
    b += highPass * (samples[i] - b);
    low[i] = a;
    high[i] = samples[i] - b;
  }
  const bands = [samples, low, high].map((band) => {
    const { power } = powerContour(band, sampleRate, CHANGE_STEP);
    return Float32Array.from(power, (value) => Math.max(SILENCE_FLOOR, decibels(value)));
  });
  const count = bands[0].length;
  const span = CHANGE_SPAN / CHANGE_STEP;
  if (count < span * 2) return [];
  const mean = (band: Float32Array, from: number, to: number) => {
    let sum = 0;
    for (let i = from; i < to; i++) sum += band[i];
    return sum / (to - from);
  };
  const novelty = new Float32Array(count);
  const louder = new Float32Array(count);
  const least = span / 2;
  for (let i = least; i <= count - least; i++) {
    const from = Math.max(0, i - span);
    const to = Math.min(count, i + span);
    const moves = bands.map((band) => mean(band, i, to) - mean(band, from, i));
    louder[i] = moves[0];
    novelty[i] = Math.sqrt(moves.reduce((sum, move) => sum + move * move, 0) / moves.length);
  }
  const order = Array.from(novelty.keys())
    .filter((i) => novelty[i] >= CHANGE_LEAST)
    .sort((x, y) => novelty[y] - novelty[x]);
  const kept: number[] = [];
  for (const i of order) {
    if (kept.length >= 24) break;
    if (kept.every((other) => Math.abs(other - i) >= span)) kept.push(i);
  }
  return kept
    .sort((x, y) => x - y)
    .map((i) => ({ time: i * CHANGE_STEP, change: Math.round(louder[i] * 10) / 10 }));
}

const FFT_SIZE = 1024;
const HOP = 256;

/** An in-place radix-2 transform, with its tables made once. */
function createFft(size: number) {
  const cos = Float32Array.from({ length: size / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / size));
  const sin = Float32Array.from({ length: size / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / size));
  const bits = Math.log2(size);
  const reversed = Uint32Array.from({ length: size }, (_, i) => {
    let out = 0;
    for (let bit = 0; bit < bits; bit++) if (i & (1 << bit)) out |= 1 << (bits - 1 - bit);
    return out;
  });
  return (re: Float32Array, im: Float32Array) => {
    for (let i = 0; i < size; i++) {
      const j = reversed[i];
      if (j > i) {
        [re[i], re[j]] = [re[j], re[i]];
        [im[i], im[j]] = [im[j], im[i]];
      }
    }
    for (let half = 1; half < size; half *= 2) {
      const step = size / (half * 2);
      for (let from = 0; from < size; from += half * 2)
        for (let k = 0; k < half; k++) {
          const p = from + k;
          const q = p + half;
          const c = cos[k * step];
          const s = -sin[k * step];
          const x = re[q] * c - im[q] * s;
          const y = re[q] * s + im[q] * c;
          re[q] = re[p] - x;
          im[q] = im[p] - y;
          re[p] += x;
          im[p] += y;
        }
    }
  };
}

export type Onsets = { strength: Float32Array; perSecond: number };

/** How strongly something new starts at each moment: the rise in level, summed over 24 bands. */
export function onsetStrength(samples: Float32Array, sampleRate: number): Onsets {
  const frames = Math.max(0, Math.floor((samples.length - FFT_SIZE) / HOP) + 1);
  const perSecond = sampleRate / HOP;
  const window = Float32Array.from(
    { length: FFT_SIZE },
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT_SIZE),
  );
  // Band edges a steady ratio apart, from 40 Hz up.
  const top = Math.min(10_000, sampleRate / 2);
  const bandOf = new Int8Array(FFT_SIZE / 2).fill(-1);
  for (let bin = 1; bin < FFT_SIZE / 2; bin++) {
    const hertz = (bin * sampleRate) / FFT_SIZE;
    if (hertz >= 40 && hertz < top)
      bandOf[bin] = Math.floor((24 * Math.log(hertz / 40)) / Math.log(top / 40));
  }
  const transform = createFft(FFT_SIZE);
  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);
  let before = new Float32Array(24);
  let levels = new Float32Array(24);
  const raw = new Float32Array(frames);
  for (let frame = 0; frame < frames; frame++) {
    for (let i = 0; i < FFT_SIZE; i++) re[i] = samples[frame * HOP + i] * window[i];
    im.fill(0);
    transform(re, im);
    levels.fill(0);
    for (let bin = 1; bin < FFT_SIZE / 2; bin++)
      if (bandOf[bin] >= 0) levels[bandOf[bin]] += re[bin] * re[bin] + im[bin] * im[bin];
    let rise = 0;
    for (let band = 0; band < 24; band++) {
      levels[band] = Math.log1p(100 * Math.sqrt(levels[band]));
      if (frame) rise += Math.max(0, levels[band] - before[band]);
    }
    raw[frame] = rise;
    [before, levels] = [levels, before];
  }
  // Only what stands out from the moment around it counts as an onset.
  const reach = Math.round(perSecond * 0.4);
  const strength = new Float32Array(frames);
  let sum = 0;
  let from = 0;
  let to = 0;
  for (let i = 0; i < frames; i++) {
    while (to < Math.min(frames, i + reach + 1)) sum += raw[to++];
    while (from < i - reach) sum -= raw[from++];
    strength[i] = Math.max(0, raw[i] - sum / (to - from));
  }
  return { strength, perSecond };
}

const SLOWEST = 50;
const FASTEST = 210;

/** The tempo that lines most onsets up with those one, two, three and four beats later. */
export function estimateTempo({ strength, perSecond }: Onsets): TempoResult | null {
  const longest = Math.ceil((perSecond * 60 * 16) / 60);
  const lags = Math.min(Math.floor(strength.length / 2), longest);
  if (lags < perSecond * 3) return null;
  const match = new Float32Array(lags + 2);
  for (let lag = 0; lag < match.length; lag++) {
    let sum = 0;
    for (let i = 0; i + lag < strength.length; i++) sum += strength[i] * strength[i + lag];
    // Per frame compared, so long lags are not marked down for having fewer.
    match[lag] = sum / (strength.length - lag);
  }
  if (match[0] <= 0) return null;
  const at = (lag: number) => {
    const whole = Math.floor(lag);
    if (whole + 1 >= match.length) return 0;
    return match[whole] + (match[whole + 1] - match[whole]) * (lag - whole);
  };
  const period = (bpm: number) => (perSecond * 60) / bpm;
  // The nearest peak, as a beat rarely lands on a whole frame.
  const near = (lag: number) =>
    Math.max(at(lag - 1), at(lag - 0.5), at(lag), at(lag + 0.5), at(lag + 1));
  const comb = (bpm: number) => {
    let sum = 0;
    for (let beat = 1; beat <= 4; beat++) sum += near(period(bpm) * beat);
    return sum / 4;
  };
  // Where two speeds fit equally well, people mostly tap the one nearer two beats a second.
  const usual = (bpm: number) => Math.exp(-0.5 * (Math.log2(bpm / 115) / 0.95) ** 2);
  let bpm = 0;
  let best = 0;
  for (let tried = SLOWEST; tried <= FASTEST; tried += 0.5) {
    const score = comb(tried) * usual(tried);
    if (score > best) [best, bpm] = [score, tried];
  }
  if (!bpm) return null;
  // Beats further apart fix the number more finely.
  let beats = 4;
  for (let width = 1.5; beats <= 32 && period(bpm) * beats < lags - 2; beats *= 2, width /= 2) {
    let fine = bpm;
    let highest = 0;
    for (let tried = bpm - width; tried <= bpm + width; tried += width / 40) {
      const score = at(period(tried) * beats);
      if (score > highest) [highest, fine] = [score, tried];
    }
    bpm = fine;
  }
  let mean = 0;
  for (const value of strength) mean += value / strength.length;
  const chance = mean * mean;
  const confidence = Math.max(0, Math.min(1, (comb(bpm) - chance) / (match[0] - chance || 1)));
  const others = [bpm / 2, bpm * 2].filter(
    (other) => other >= SLOWEST - 10 && other <= FASTEST + 30,
  );
  const alternative = others.sort((x, y) => comb(y) * usual(y) - comb(x) * usual(x))[0] ?? null;
  return {
    bpm: tidyBpm(bpm),
    confidence,
    alternative: alternative && tidyBpm(alternative),
    firstBeat: beatPhase({ strength, perSecond }, bpm),
  };
}

/** A tenth is as fine as this can tell, and a tempo that close to a whole number was one. */
function tidyBpm(bpm: number) {
  const whole = Math.round(bpm);
  return Math.abs(bpm - whole) < 0.25 ? whole : Math.round(bpm * 10) / 10;
}

/** Where the first beat falls, from the half minute after the sound starts. */
function beatPhase({ strength, perSecond }: Onsets, bpm: number) {
  const period = (perSecond * 60) / bpm;
  let peak = 0;
  for (const value of strength) peak = Math.max(peak, value);
  const begins = Math.max(
    0,
    strength.findIndex((value) => value > peak * 0.1),
  );
  const ends = Math.min(strength.length, begins + perSecond * 30);
  let phase = 0;
  let best = -1;
  for (let tried = 0; tried < period; tried += 0.5) {
    let sum = 0;
    for (let beat = begins + tried; beat < ends; beat += period)
      sum += strength[Math.round(beat)] ?? 0;
    if (sum > best) [best, phase] = [sum, tried];
  }
  // A beat just before the first onset is that onset, found a frame late.
  if (period - phase < 2) phase = 0;
  // An onset shows in the frame whose window first reaches it, most of a window early.
  return Math.max(0, (begins + phase) / perSecond + FFT_SIZE / 2 / (perSecond * HOP));
}

export function analyseSamples(
  samples: Float32Array,
  sampleRate: number,
): { analysis: Analysis; peaks: Peaks } {
  const silence = findSilence(samples, sampleRate);
  return {
    peaks: buildPeaks(samples, sampleRate),
    analysis: {
      duration: samples.length / sampleRate,
      silence,
      loudness: measureLoudness(samples, sampleRate),
      // The recording itself starting and stopping is not news.
      changes: findEnergyChanges(samples, sampleRate).filter(
        ({ time }) => time > silence.start + 2 && time < silence.end - 2,
      ),
      tempo: estimateTempo(onsetStrength(samples, sampleRate)),
    },
  };
}
