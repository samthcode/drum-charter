import { buildPeaks, type Peaks } from './peaks';

/*
 * What a recording says about itself: where the sound starts and stops, how loud it runs, how fast
 * it goes (and whether it drifts or changes), what metre and downbeat it implies, and where drum
 * fills, lifts and stops land. Pure functions of its samples, run progressively in a worker. All
 * of it is a suggestion: nothing here writes to a chart.
 */

export const ANALYSIS_VERSION = 3;

export type SilenceResult = {
  /** Where the sound starts and stops. */
  start: number;
  end: number;
  /** Quiet stretches between them. */
  gaps: { start: number; end: number }[];
};

export type EnergyChange = {
  time: number;
  /** Decibels louder (or, below zero, quieter) than the stretch before. */
  change: number;
};

export type TempoStability = 'steady' | 'drifting' | 'variable';

export type TempoShift = {
  time: number;
  bpm: number;
  confidence: number;
};

export type MeterEstimate = {
  meter: '4/4' | '3/4' | '6/8';
  confidence: number;
};

export type PickupInfo = {
  kind: 'count-in' | 'pickup';
  /** Where the count-in or pickup sound begins, in seconds. */
  start: number;
  /** Where bar 1 (the band downbeat) lands, in seconds. */
  bar1: number;
  /** Approximate beat count before bar 1. */
  beats: number;
};

export type TempoResult = {
  bpm: number;
  /** 0 to 1: how regular the beat is. */
  confidence: number;
  /** The same beat felt at half or twice the speed. */
  alternative: number | null;
  /** Where bar 1 (or the first strong beat) falls. */
  firstBeat: number;
  /** Whether the track holds steady, drifts organically, or shifts tempo. */
  stability?: TempoStability;
  /** Typical spread in BPM across the recording when drifting. */
  driftBpm?: number;
  /** Sustained step-changes in tempo detected mid-song. */
  changes?: TempoShift[];
  /** Estimated time signature, omitted when ambiguous. */
  meter?: MeterEstimate | null;
  /** Count-in or pickup detected ahead of bar 1. */
  pickup?: PickupInfo | null;
  /** 0-based index into `beats` where bar 1 falls. */
  downbeatIndex?: number;
  /** Tracked beat timestamps in seconds (kept only in the local media store, never in Library JSON). */
  beats?: number[];
};

export type DrumCueKind = 'lift' | 'drop' | 'stop' | 'fill';

export type DrumCue = {
  time: number;
  end?: number;
  kind: DrumCueKind;
  /** Relative strength (0–1 for fills/stops, dB delta for lifts/drops). */
  strength: number;
  label: string;
};

export type Analysis = {
  version?: number;
  duration: number;
  silence: SilenceResult;
  changes: EnergyChange[];
  tempo: TempoResult | null;
  cues?: DrumCue[];
};

export type SpectralFrames = {
  frames: number;
  perSecond: number;
  strength: Float32Array;
  lowOnset: Float32Array;
  midOnset: Float32Array;
  highOnset: Float32Array;
  lowEnergy: Float32Array;
  midEnergy: Float32Array;
  highEnergy: Float32Array;
  /** Coarse (~4 Hz) 12-bin pitch-class chroma vectors, flattened. */
  coarsePerSecond: number;
  coarseFrames: number;
  chroma: Float32Array;
};

export const decibels = (power: number) => 10 * Math.log10(power + 1e-12);

/** Mean power in consecutive windows of `seconds`. */
export function powerContour(samples: Float32Array, sampleRate: number, seconds: number) {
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
/** Coarse frame stride for chroma features (~4 frames/sec at 22,050 Hz). */
const COARSE_STRIDE = 21;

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

function localMeanSubtract(raw: Float32Array, reach: number) {
  const out = new Float32Array(raw.length);
  let sum = 0;
  let from = 0;
  let to = 0;
  for (let i = 0; i < raw.length; i++) {
    while (to < Math.min(raw.length, i + reach + 1)) sum += raw[to++];
    while (from < i - reach) sum -= raw[from++];
    out[i] = Math.max(0, raw[i] - sum / (to - from));
  }
  return out;
}

/**
 * Single-pass STFT front-end: produces the 24-band onset strength, drum sub-band onsets and
 * energies (low kick/bass, mid snare/vocals, high hats/cymbals), plus compact 4 Hz chroma
 * vectors for downbeat alignment.
 */
export function extractSpectralFrames(samples: Float32Array, sampleRate: number): SpectralFrames {
  // Centre each FFT window at `frame * HOP` with virtual zero-padding at edges so a downbeat
  // trimmed right to t=0 still registers an onset rise on frame 0 without a 1-beat lag.
  const frames = samples.length >= FFT_SIZE ? Math.floor(samples.length / HOP) + 1 : 0;
  const perSecond = sampleRate / HOP;
  const coarseFrames = frames > 0 ? Math.ceil(frames / COARSE_STRIDE) : 0;
  const coarsePerSecond = perSecond / COARSE_STRIDE;

  const strengthRaw = new Float32Array(frames);
  const lowRaw = new Float32Array(frames);
  const midRaw = new Float32Array(frames);
  const highRaw = new Float32Array(frames);
  const lowEnergy = new Float32Array(frames);
  const midEnergy = new Float32Array(frames);
  const highEnergy = new Float32Array(frames);
  const chroma = new Float32Array(coarseFrames * 12);
  const coarseCounts = new Uint16Array(coarseFrames);

  if (frames === 0) {
    return {
      frames,
      perSecond,
      strength: strengthRaw,
      lowOnset: lowRaw,
      midOnset: midRaw,
      highOnset: highRaw,
      lowEnergy,
      midEnergy,
      highEnergy,
      coarsePerSecond,
      coarseFrames,
      chroma,
    };
  }

  const window = Float32Array.from(
    { length: FFT_SIZE },
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT_SIZE),
  );
  const top = Math.min(10_000, sampleRate / 2);
  const half = FFT_SIZE / 2;
  const bandOf = new Int8Array(half).fill(-1);
  const subBandOf = new Int8Array(half).fill(-1); // 0=low(40-180), 1=mid(180-2500), 2=high(2500+)
  const pitchOf = new Int8Array(half).fill(-1); // 0..11 pitch class (65-2000 Hz)
  for (let bin = 1; bin < half; bin++) {
    const hertz = (bin * sampleRate) / FFT_SIZE;
    if (hertz >= 40 && hertz < top) {
      bandOf[bin] = Math.min(23, Math.floor((24 * Math.log(hertz / 40)) / Math.log(top / 40)));
      subBandOf[bin] = hertz < 180 ? 0 : hertz < 2500 ? 1 : 2;
    }
    if (hertz >= 65 && hertz <= 2000) {
      const midi = Math.round(69 + 12 * Math.log2(hertz / 440));
      pitchOf[bin] = ((midi % 12) + 12) % 12;
    }
  }

  const transform = createFft(FFT_SIZE);
  const re = new Float32Array(FFT_SIZE);
  const im = new Float32Array(FFT_SIZE);
  let before = new Float32Array(24);
  let levels = new Float32Array(24);
  let prevLow = 0;
  let prevMid = 0;
  let prevHigh = 0;

  const halfFft = FFT_SIZE / 2;
  for (let frame = 0; frame < frames; frame++) {
    const start = frame * HOP - halfFft;
    for (let i = 0; i < FFT_SIZE; i++) {
      const idx = start + i;
      re[i] = idx >= 0 && idx < samples.length ? samples[idx] * window[i] : 0;
    }
    im.fill(0);
    transform(re, im);
    levels.fill(0);
    let eLow = 0;
    let eMid = 0;
    let eHigh = 0;
    const coarse = Math.floor(frame / COARSE_STRIDE);
    const cOff = coarse * 12;
    coarseCounts[coarse]++;

    for (let bin = 1; bin < half; bin++) {
      const mag2 = re[bin] * re[bin] + im[bin] * im[bin];
      const b = bandOf[bin];
      if (b >= 0) levels[b] += mag2;
      const sb = subBandOf[bin];
      if (sb === 0) eLow += mag2;
      else if (sb === 1) eMid += mag2;
      else if (sb === 2) eHigh += mag2;
      const pc = pitchOf[bin];
      if (pc >= 0) chroma[cOff + pc] += Math.sqrt(mag2);
    }

    lowEnergy[frame] = eLow;
    midEnergy[frame] = eMid;
    highEnergy[frame] = eHigh;

    const lLog = Math.log1p(100 * Math.sqrt(eLow));
    const mLog = Math.log1p(100 * Math.sqrt(eMid));
    const hLog = Math.log1p(100 * Math.sqrt(eHigh));
    lowRaw[frame] = Math.max(0, lLog - prevLow);
    midRaw[frame] = Math.max(0, mLog - prevMid);
    highRaw[frame] = Math.max(0, hLog - prevHigh);
    prevLow = lLog;
    prevMid = mLog;
    prevHigh = hLog;

    let rise = 0;
    for (let band = 0; band < 24; band++) {
      const value = Math.log1p(100 * Math.sqrt(levels[band]));
      levels[band] = value;
      rise += Math.max(0, value - before[band]);
    }
    strengthRaw[frame] = rise;
    [before, levels] = [levels, before];
  }

  for (let c = 0; c < coarseFrames; c++) {
    const count = coarseCounts[c] || 1;
    const cOff = c * 12;
    let norm = 0;
    for (let p = 0; p < 12; p++) {
      chroma[cOff + p] /= count;
      norm += chroma[cOff + p] * chroma[cOff + p];
    }
    norm = Math.sqrt(norm) || 1;
    for (let p = 0; p < 12; p++) chroma[cOff + p] /= norm;
  }

  const reach = Math.round(perSecond * 0.4);
  return {
    frames,
    perSecond,
    strength: localMeanSubtract(strengthRaw, reach),
    lowOnset: localMeanSubtract(lowRaw, reach),
    midOnset: localMeanSubtract(midRaw, reach),
    highOnset: localMeanSubtract(highRaw, reach),
    lowEnergy,
    midEnergy,
    highEnergy,
    coarsePerSecond,
    coarseFrames,
    chroma,
  };
}

export type Onsets = { strength: Float32Array; perSecond: number };

/** How strongly something new starts at each moment: the rise in level, summed over 24 bands. */
export function onsetStrength(samples: Float32Array, sampleRate: number): Onsets {
  const { strength, perSecond } = extractSpectralFrames(samples, sampleRate);
  return { strength, perSecond };
}

const SLOWEST = 50;
const FASTEST = 210;

/** A tenth is as fine as this can tell, and a tempo that close to a whole number was one. */
export function tidyBpm(bpm: number) {
  const whole = Math.round(bpm);
  return Math.abs(bpm - whole) < 0.25 ? whole : Math.round(bpm * 10) / 10;
}

/** Autocorrelation comb-filter BPM estimation on an onset slice. */
function estimateBpmOnSlice(
  strength: Float32Array,
  perSecond: number,
  from: number,
  to: number,
  preferNear?: number,
) {
  const len = to - from;
  const longest = Math.ceil((perSecond * 60 * 16) / 60);
  const lags = Math.min(Math.floor(len / 2), longest);
  if (lags < perSecond * 3) return null;
  const match = new Float32Array(lags + 2);
  for (let lag = 0; lag < match.length; lag++) {
    let sum = 0;
    const limit = to - lag;
    for (let i = from; i < limit; i++) sum += strength[i] * strength[i + lag];
    match[lag] = sum / (len - lag);
  }
  if (match[0] <= 0) return null;
  const at = (lag: number) => {
    const whole = Math.floor(lag);
    if (whole < 0 || whole + 1 >= match.length) return 0;
    return match[whole] + (match[whole + 1] - match[whole]) * (lag - whole);
  };
  const period = (bpm: number) => (perSecond * 60) / bpm;
  const near = (lag: number) =>
    Math.max(at(lag - 1), at(lag - 0.5), at(lag), at(lag + 0.5), at(lag + 1));
  const comb = (bpm: number) => {
    let sum = 0;
    for (let beat = 1; beat <= 4; beat++) sum += near(period(bpm) * beat);
    return sum / 4;
  };
  const centre = preferNear ?? 115;
  const spread = preferNear ? 0.65 : 0.95;
  const usual = (bpm: number) => Math.exp(-0.5 * (Math.log2(bpm / centre) / spread) ** 2);

  let bpm = 0;
  let best = 0;
  for (let tried = SLOWEST; tried <= FASTEST; tried += 0.5) {
    const score = comb(tried) * usual(tried);
    if (score > best) [best, bpm] = [score, tried];
  }
  if (!bpm) return null;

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
  for (let i = from; i < to; i++) mean += strength[i] / len;
  const chance = mean * mean;
  const confidence = Math.max(0, Math.min(1, (comb(bpm) - chance) / (match[0] - chance || 1)));
  return { bpm, confidence, comb, usual };
}

/**
 * Checks whether a candidate BPM shows genuine kick-snare backbeat alternation (kick on even
 * beats, snare on odd beats) vs its half/double-time neighbour. Only flips when strong sub-band
 * evidence favours the alternate octave inside a comfortable drumming pulse range (70–175 BPM).
 */
function backbeatAlternation(spectral: SpectralFrames, bpm: number, firstBeat: number) {
  const { lowOnset, midOnset, perSecond, frames } = spectral;
  const period = (perSecond * 60) / bpm;
  if (period < 4) return 0;
  const start = Math.round(firstBeat * perSecond);
  let evenLow = 0;
  let oddLow = 0;
  let evenMid = 0;
  let oddMid = 0;
  let count = 0;
  const radius = Math.max(1, Math.round(period * 0.08));
  const peakAround = (arr: Float32Array, centre: number) => {
    let hi = 0;
    const a = Math.max(0, centre - radius);
    const b = Math.min(frames - 1, centre + radius);
    for (let i = a; i <= b; i++) if (arr[i] > hi) hi = arr[i];
    return hi;
  };
  for (let k = 0; start + k * period < frames - radius && k < 128; k++) {
    const pos = Math.round(start + k * period);
    const l = peakAround(lowOnset, pos);
    const m = peakAround(midOnset, pos);
    if (k % 2 === 0) {
      evenLow += l;
      evenMid += m;
    } else {
      oddLow += l;
      oddMid += m;
    }
    count++;
  }
  if (count < 8) return 0;
  const totalLow = evenLow + oddLow + 1e-6;
  const totalMid = evenMid + oddMid + 1e-6;
  const lowBias = Math.abs(evenLow - oddLow) / totalLow;
  const midBias = Math.abs(evenMid - oddMid) / totalMid;
  // Kick on one parity and snare on the opposite parity gives opposite signs.
  const opposite = (evenLow - oddLow) * (evenMid - oddMid) < 0 ? 1 : 0.25;
  return (lowBias + midBias) * 0.5 * opposite;
}

/** The tempo that lines most onsets up with those one, two, three and four beats later. */
export function estimateTempo(
  input: Onsets | SpectralFrames,
  silence?: SilenceResult,
): TempoResult | null {
  const { strength, perSecond } = input;
  const base = estimateBpmOnSlice(strength, perSecond, 0, strength.length);
  if (!base) return null;
  let bpm = base.bpm;
  const { comb, usual, confidence } = base;

  const spectral = 'lowOnset' in input ? input : null;
  let firstBeat = beatPhase({ strength, perSecond }, bpm);

  // Backbeat half/double-time disambiguation when sub-band spectral frames are present.
  if (spectral && confidence >= 0.3) {
    const altCandidates = [bpm / 2, bpm * 2].filter((other) => other >= 70 && other <= 175);
    const selfBackbeat = backbeatAlternation(spectral, bpm, firstBeat);
    const selfComb = comb(bpm);
    for (const candidate of altCandidates) {
      const candComb = comb(candidate);
      if (candComb < selfComb * 0.88) continue;
      const candPhase = beatPhase({ strength, perSecond }, candidate);
      const candBackbeat = backbeatAlternation(spectral, candidate, candPhase);
      if (candBackbeat > selfBackbeat + 0.18 && candBackbeat > 0.24) {
        bpm = candidate;
        firstBeat = candPhase;
        break;
      }
    }
  }

  const others = [bpm / 2, bpm * 2].filter(
    (other) => other >= SLOWEST - 10 && other <= FASTEST + 30,
  );
  const alternative = others.sort((x, y) => comb(y) * usual(y) - comb(x) * usual(x))[0] ?? null;

  const result: TempoResult = {
    bpm: tidyBpm(bpm),
    confidence,
    alternative: alternative ? tidyBpm(alternative) : null,
    firstBeat,
  };

  if (spectral && silence) {
    const quickPickup = detectCountIn(spectral, silence, bpm, firstBeat);
    if (quickPickup) {
      result.pickup = quickPickup;
      result.firstBeat = quickPickup.bar1;
    }
  }

  return result;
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
  if (period - phase < 2) phase = 0;
  // Frames are already centred at `frame * HOP / sampleRate`.
  return Math.max(0, (begins + phase) / perSecond);
}

/**
 * Fast stick count-in detector: looks for sparse high/mid clicks ahead of a sharp low-end band
 * entry within the opening 8 beats after `silence.start`.
 */
function detectCountIn(
  spectral: SpectralFrames,
  silence: SilenceResult,
  bpm: number,
  firstBeat: number,
): PickupInfo | null {
  const { lowEnergy, perSecond, frames } = spectral;
  const activeStart = Math.max(0, Math.floor(silence.start * perSecond));
  const activeEnd = Math.min(frames, Math.ceil(silence.end * perSecond));
  if (activeEnd - activeStart < perSecond * 8) return null;

  // Upper-quartile (85th percentile) low-band energy captures actual kick/bass hits cleanly.
  const sampled: number[] = [];
  const step = Math.max(1, Math.floor((activeEnd - activeStart) / 400));
  for (let i = activeStart; i < activeEnd; i += step) sampled.push(lowEnergy[i]);
  sampled.sort((a, b) => a - b);
  const bandLow = sampled[Math.floor(sampled.length * 0.85)] ?? 0;
  if (bandLow <= 1e-6) return null;

  const beatSec = 60 / bpm;
  const searchEnd = Math.min(silence.end, silence.start + Math.min(10, beatSec * 9.5));
  const windowFrames = Math.max(2, Math.round(beatSec * 0.45 * perSecond));
  const lowThreshold = bandLow * 0.16;

  // Check if the opening beat(s) have virtually no bass/kick before a sharp band entry.
  const startWindowEnd = Math.min(frames, activeStart + windowFrames);
  let openingLow = 0;
  for (let i = activeStart; i < startWindowEnd; i++) openingLow += lowEnergy[i];
  openingLow /= Math.max(1, startWindowEnd - activeStart);
  if (openingLow >= lowThreshold) return null;

  // Walk beat-by-beat from firstBeat to find where the full band enters.
  for (let k = 1; k <= 8; k++) {
    const t = firstBeat + k * beatSec;
    if (t > searchEnd) break;
    const idx = Math.round(t * perSecond);
    const end = Math.min(frames, idx + windowFrames);
    let winLow = 0;
    for (let i = idx; i < end; i++) winLow += lowEnergy[i];
    winLow /= Math.max(1, end - idx);
    if (winLow >= bandLow * 0.45) {
      const kind: PickupInfo['kind'] =
        k === 4 || k === 8 || k === 3 || k === 6 ? 'count-in' : 'pickup';
      return {
        kind,
        start: Math.round(silence.start * 100) / 100,
        bar1: Math.round(t * 100) / 100,
        beats: k,
      };
    }
  }
  return null;
}

/**
 * Ellis-style dynamic programming beat tracker guided by global tempo. Produces beat timestamps
 * that stay locked to the pulse while flexing smoothly with live-drummer drift or rubato.
 */
export function trackBeats(
  spectral: SpectralFrames,
  bpm: number,
  silence: SilenceResult,
): number[] {
  const { strength, perSecond, frames } = spectral;
  const startFrame = Math.max(0, Math.floor(silence.start * perSecond));
  const endFrame = Math.min(frames - 1, Math.ceil(silence.end * perSecond));
  const period = (perSecond * 60) / bpm;
  if (endFrame - startFrame < period * 4 || period < 6) return [];

  const minLag = Math.max(4, Math.round(period * 0.55));
  const maxLag = Math.min(endFrame - startFrame, Math.round(period * 1.65));
  const stiffness = 65;

  // Precompute transition penalties for every candidate lag.
  const penalty = new Float32Array(maxLag + 1);
  for (let lag = minLag; lag <= maxLag; lag++) {
    const ratio = Math.log(lag / period);
    penalty[lag] = stiffness * ratio * ratio;
  }

  // Smooth onset slightly so beats land cleanly on the peak of each transient.
  const smooth = new Float32Array(frames);
  for (let i = startFrame; i <= endFrame; i++) {
    smooth[i] =
      (strength[Math.max(0, i - 1)] ?? 0) * 0.25 +
      strength[i] * 0.5 +
      (strength[Math.min(frames - 1, i + 1)] ?? 0) * 0.25;
  }

  const dp = new Float32Array(frames);
  const back = new Int32Array(frames).fill(-1);
  for (let i = startFrame; i <= endFrame; i++) {
    let bestScore = 0;
    let bestPrev = -1;
    const fromLag = Math.min(maxLag, i - startFrame);
    for (let lag = minLag; lag <= fromLag; lag++) {
      const cand = dp[i - lag] - penalty[lag];
      if (cand > bestScore) {
        bestScore = cand;
        bestPrev = i - lag;
      }
    }
    dp[i] = smooth[i] + bestScore;
    back[i] = bestPrev;
  }

  // Start backtracking from the best beat inside the final 1.5 beats of active audio.
  const tailStart = Math.max(startFrame, endFrame - Math.round(period * 1.5));
  let cur = tailStart;
  for (let i = tailStart + 1; i <= endFrame; i++) if (dp[i] > dp[cur]) cur = i;

  const beatFrames: number[] = [];
  while (cur >= startFrame) {
    beatFrames.push(cur);
    cur = back[cur];
  }
  beatFrames.reverse();

  return beatFrames.map((frame) => {
    // Parabolic refinement around the local onset peak (frames are already centred on audio time).
    const a = strength[Math.max(0, frame - 1)] ?? 0;
    const b = strength[frame] ?? 0;
    const c = strength[Math.min(frames - 1, frame + 1)] ?? 0;
    const denom = a - 2 * b + c;
    const delta =
      Math.abs(denom) > 1e-6 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / denom)) : 0;
    const sec = Math.max(0, (frame + delta) / perSecond);
    return Math.round(sec * 1000) / 1000;
  });
}

/**
 * Sliding-window tempo stability & tempo-change detector. Distinguishes steady studio clicks,
 * organic live-band drift / rubato, and genuine mid-song tempo changes.
 */
function analyseTempoStability(
  spectral: SpectralFrames,
  silence: SilenceResult,
  globalBpm: number,
): { stability: TempoStability; driftBpm?: number; changes: TempoShift[] } {
  const { strength, perSecond, frames } = spectral;
  const activeDuration = silence.end - silence.start;
  if (activeDuration < 24) return { stability: 'steady', changes: [] };

  const winSec = 12;
  const stepSec = 4;
  const winFrames = Math.round(winSec * perSecond);
  const stepFrames = Math.round(stepSec * perSecond);
  const startFrame = Math.max(0, Math.floor(silence.start * perSecond));
  const endFrame = Math.min(frames, Math.ceil(silence.end * perSecond));

  const readings: { time: number; bpm: number; confidence: number }[] = [];
  for (let f = startFrame; f + winFrames <= endFrame; f += stepFrames) {
    // Allow free tempo search to catch real step shifts, with a gentle bias toward globalBpm.
    const free = estimateBpmOnSlice(strength, perSecond, f, f + winFrames);
    if (!free || free.confidence < 0.32) continue;
    // Normalize octave errors back toward globalBpm unless the octave itself is very clear.
    let bpm = free.bpm;
    if (Math.abs(bpm * 2 - globalBpm) / globalBpm < 0.08) bpm *= 2;
    else if (Math.abs(bpm / 2 - globalBpm) / globalBpm < 0.08) bpm /= 2;
    readings.push({
      time: (f + winFrames / 2) / perSecond,
      bpm,
      confidence: free.confidence,
    });
  }

  if (readings.length < 4) return { stability: 'steady', changes: [] };

  // Detect sustained step-changes (≥ 2 consecutive windows ≥ 6% away from current plateau).
  const changes: TempoShift[] = [];
  let plateau = readings[0].bpm;
  for (let i = 1; i < readings.length - 1; i++) {
    const curr = readings[i];
    const next = readings[i + 1];
    const relCurr = Math.abs(curr.bpm - plateau) / plateau;
    const relNext = Math.abs(next.bpm - plateau) / plateau;
    const consistent = Math.abs(curr.bpm - next.bpm) / curr.bpm < 0.04;
    if (relCurr >= 0.06 && relNext >= 0.06 && consistent && curr.confidence >= 0.38) {
      const nextPlateau = (curr.bpm + next.bpm) / 2;
      // Avoid reporting pure half/double-time oscillation as a tempo change.
      const ratio = nextPlateau / plateau;
      const isOctave = Math.abs(ratio - 2) < 0.07 || Math.abs(ratio - 0.5) < 0.04;
      if (!isOctave) {
        changes.push({
          time: Math.round(Math.max(silence.start, curr.time - winSec * 0.35) * 10) / 10,
          bpm: tidyBpm(nextPlateau),
          confidence: Math.round(((curr.confidence + next.confidence) / 2) * 100) / 100,
        });
        plateau = nextPlateau;
        i++; // Skip the second window of the confirmed step.
      }
    }
  }

  if (changes.length > 0) return { stability: 'variable', changes };

  const sorted = readings.map((r) => r.bpm).sort((a, b) => a - b);
  const p10 = sorted[Math.floor(sorted.length * 0.1)];
  const p90 = sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.9))];
  const spread = Math.round((p90 - p10) * 10) / 10;
  if (spread > Math.max(2.5, globalBpm * 0.025)) {
    return { stability: 'drifting', driftBpm: spread, changes: [] };
  }
  return { stability: 'steady', changes: [] };
}

/**
 * Estimates whether the beat groups naturally in 4/4, 3/4, or compound 6/8. Conservative by design:
 * returns null when beat accents are ambiguous rather than guessing a wrong metre.
 */
function estimateMeter(
  spectral: SpectralFrames,
  beats: readonly number[],
  bpm: number,
): MeterEstimate | null {
  if (beats.length < 16) return null;
  const { strength, lowOnset, lowEnergy, perSecond, frames } = spectral;

  // Measure sub-beat subdivision energy (duple 1/2 vs triple 1/3 & 2/3) to spot compound 6/8.
  let dupleSum = 0;
  let tripleSum = 0;
  let onBeatSum = 0;
  let pairs = 0;
  const samplePeak = (arr: Float32Array, sec: number, tolSec: number) => {
    const c = Math.round(Math.max(0, sec) * perSecond);
    const r = Math.max(1, Math.round(tolSec * perSecond));
    let hi = 0;
    for (let i = Math.max(0, c - r); i <= Math.min(frames - 1, c + r); i++)
      if (arr[i] > hi) hi = arr[i];
    return hi;
  };
  for (let i = 0; i + 1 < beats.length; i++) {
    const dt = beats[i + 1] - beats[i];
    if (dt < 0.2 || dt > 1.6) continue;
    const tol = dt * 0.08;
    const onBeat = samplePeak(strength, beats[i], tol);
    const mid = samplePeak(strength, beats[i] + dt * 0.5, tol);
    const t1 = samplePeak(strength, beats[i] + dt / 3, tol);
    const t2 = samplePeak(strength, beats[i] + (dt * 2) / 3, tol);
    onBeatSum += onBeat;
    dupleSum += mid;
    tripleSum += (t1 + t2) * 0.5;
    pairs++;
  }
  const tripleRatio = pairs > 0 ? tripleSum / (dupleSum + tripleSum + 1e-6) : 0.5;
  const hasRealTripleSubdivision =
    pairs > 0 &&
    onBeatSum > 1e-6 &&
    tripleSum / pairs >= (onBeatSum / pairs) * 0.15 &&
    (dupleSum + tripleSum) / pairs >= (onBeatSum / pairs) * 0.18;

  // Per-beat accent weights (downbeats carry stronger kick/low energy and onset accent).
  const weights = new Float32Array(beats.length);
  let meanW = 0;
  for (let i = 0; i < beats.length; i++) {
    const w =
      samplePeak(lowOnset, beats[i], 0.06) * 1.8 +
      samplePeak(strength, beats[i], 0.05) * 0.8 +
      Math.log1p(50 * Math.sqrt(samplePeak(lowEnergy, beats[i], 0.06))) * 0.5;
    weights[i] = w;
    meanW += w;
  }
  meanW /= beats.length;
  if (meanW <= 1e-6) return null;

  // Beat-level autocorrelation at bar lengths 2, 3, 4, 6, 8.
  const centered = Float32Array.from(weights, (w) => w - meanW);
  let variance = 0;
  for (const v of centered) variance += v * v;
  if (variance <= 1e-6) return null;
  const ac = (lag: number) => {
    if (lag >= centered.length) return 0;
    let sum = 0;
    for (let i = 0; i + lag < centered.length; i++) sum += centered[i] * centered[i + lag];
    return sum / ((centered.length - lag) * (variance / centered.length));
  };

  const phaseContrast = (period: number) => {
    let best = 0;
    for (let p = 0; p < period; p++) {
      let sum = 0;
      let count = 0;
      for (let i = p; i < weights.length; i += period) {
        sum += weights[i];
        count++;
      }
      if (count > 0) best = Math.max(best, sum / count / meanW);
    }
    return best;
  };

  const ac2 = ac(2);
  const ac3 = ac(3);
  const ac4 = ac(4);
  const ac6 = ac(6);
  const ac8 = ac(8);
  const c3 = phaseContrast(3);
  const c4 = phaseContrast(4);

  // Compound 6/8: clear triple subdivision inside each main pulse (dotted crotchet), gated on
  // genuine subdivision energy so sparse/crotchet-only 4/4 grooves never false-trigger 6/8.
  if (hasRealTripleSubdivision && tripleRatio > 0.62 && bpm >= 45 && bpm <= 120) {
    const compoundScore = (tripleRatio - 0.5) * 2 + Math.max(0, ac2) * 0.4;
    return {
      meter: '6/8',
      confidence: Math.round(Math.min(0.95, Math.max(0.45, compoundScore)) * 100) / 100,
    };
  }

  const score3 = ac3 * 0.6 + ac6 * 0.4 + (c3 - 1) * 0.8;
  const score4 = ac4 * 0.6 + ac8 * 0.4 + (c4 - 1) * 0.8;

  if (score3 > score4 + 0.12 && c3 > 1.06 && Math.max(ac3, ac6) > 0.15 && ac3 > ac4) {
    const conf = Math.min(0.95, Math.max(0.45, 0.5 + (score3 - score4) * 0.9));
    return { meter: '3/4', confidence: Math.round(conf * 100) / 100 };
  }
  if (score4 >= score3 && (c4 > 1.03 || ac4 > 0.12)) {
    const conf = Math.min(0.95, Math.max(0.5, 0.55 + Math.max(0, score4 - score3) * 0.8));
    return { meter: '4/4', confidence: Math.round(conf * 100) / 100 };
  }
  return null;
}

/**
 * Picks which beat phase (0..beatsPerBar-1) is beat 1 using low-end punch, harmonic chroma change
 * across bar lines, and band-entry alignment.
 */
function alignDownbeat(
  spectral: SpectralFrames,
  beats: readonly number[],
  beatsPerBar: number,
  pickup: PickupInfo | null,
): { downbeatIndex: number; pickup: PickupInfo | null } {
  if (beats.length === 0) return { downbeatIndex: 0, pickup };

  // If a count-in already pinpointed bar 1, snap to the nearest tracked beat.
  if (pickup?.kind === 'count-in') {
    let closest = 0;
    let bestDist = Infinity;
    for (let i = 0; i < beats.length; i++) {
      const dist = Math.abs(beats[i] - pickup.bar1);
      if (dist < bestDist) {
        bestDist = dist;
        closest = i;
      }
    }
    return {
      downbeatIndex: closest,
      pickup: { ...pickup, bar1: Math.round(beats[closest] * 100) / 100 },
    };
  }

  const { lowOnset, strength, chroma, perSecond, coarsePerSecond, coarseFrames, frames } = spectral;
  const phaseScore = new Float64Array(beatsPerBar);

  for (let i = 0; i < beats.length; i++) {
    const idx = Math.round(beats[i] * perSecond);
    const radius = Math.max(1, Math.round(0.05 * perSecond));
    let low = 0;
    let total = 0;
    for (let j = Math.max(0, idx - radius); j <= Math.min(frames - 1, idx + radius); j++) {
      if (lowOnset[j] > low) low = lowOnset[j];
      if (strength[j] > total) total = strength[j];
    }
    // Harmonic change right at beat `i` (chords change predominantly on bar downbeats).
    const cNow = Math.min(coarseFrames - 1, Math.max(0, Math.round(beats[i] * coarsePerSecond)));
    const cPrev = Math.max(0, cNow - 1);
    let chromaDelta = 0;
    if (coarseFrames > 1 && cNow !== cPrev) {
      let dot = 0;
      for (let p = 0; p < 12; p++) dot += chroma[cNow * 12 + p] * chroma[cPrev * 12 + p];
      chromaDelta = Math.max(0, 1 - dot);
    }
    phaseScore[i % beatsPerBar] += low * 1.4 + total * 0.5 + chromaDelta * 1.2;
  }

  // Slight prior for beat 0 (most recordings start right on bar 1 when there is no count-in).
  phaseScore[0] *= 1.12;

  let bestPhase = 0;
  for (let p = 1; p < beatsPerBar; p++) if (phaseScore[p] > phaseScore[bestPhase]) bestPhase = p;

  let resolvedPickup = pickup;
  if (!resolvedPickup && bestPhase > 0 && bestPhase < beats.length) {
    resolvedPickup = {
      kind: 'pickup',
      start: Math.round(beats[0] * 100) / 100,
      bar1: Math.round(beats[bestPhase] * 100) / 100,
      beats: bestPhase,
    };
  }
  return { downbeatIndex: bestPhase, pickup: resolvedPickup };
}

/**
 * Extracts drummer-relevant cues from the recording:
 * - `stop`: silent gaps inside active music
 * - `lift` / `drop`: sustained energy shifts across bands
 * - `fill`: short high-density transient bursts
 */
function detectDrummerCues({
  spectral,
  silence,
  changes,
  duration,
}: {
  spectral: SpectralFrames;
  silence: SilenceResult;
  changes: readonly EnergyChange[];
  duration: number;
}): DrumCue[] {
  const cues: DrumCue[] = [];

  // 1. Sustained lifts & drops from multi-band energy changes.
  for (const change of changes) {
    cues.push({
      time: Math.round(change.time * 10) / 10,
      kind: change.change >= 0 ? 'lift' : 'drop',
      strength: Math.abs(change.change),
      label: change.change >= 0 ? 'Energy lift' : 'Energy drop',
    });
  }

  // 2. Silent stops inside the active recording.
  for (const gap of silence.gaps) {
    if (gap.start > silence.start + 1 && gap.end < silence.end - 1) {
      cues.push({
        time: Math.round(gap.start * 10) / 10,
        end: Math.round(gap.end * 10) / 10,
        kind: 'stop',
        strength: Math.min(1, (gap.end - gap.start) / 2),
        label: 'Stop',
      });
    }
  }

  // 3. Drum fills: short (~1s) high+mid transient bursts spiking >= 1.9x above surrounding 6s median.
  const { midOnset, highOnset, lowEnergy, midEnergy, highEnergy, perSecond, frames } = spectral;
  const activeStart = Math.max(0, Math.floor((silence.start + 2) * perSecond));
  const activeEnd = Math.min(frames, Math.ceil((silence.end - 2) * perSecond));
  if (activeEnd - activeStart > perSecond * 8) {
    const binSec = 0.5;
    const binFrames = Math.max(1, Math.round(binSec * perSecond));
    const totalBins = Math.floor(frames / binFrames);
    const burst = new Float32Array(totalBins);
    const energy = new Float32Array(totalBins);
    for (let b = 0; b < totalBins; b++) {
      let sum = 0;
      let eSum = 0;
      const from = b * binFrames;
      const to = Math.min(frames, from + binFrames);
      for (let f = from; f < to; f++) {
        sum += midOnset[f] * 0.55 + highOnset[f] * 0.45;
        eSum += lowEnergy[f] + midEnergy[f] + highEnergy[f];
      }
      burst[b] = sum / (to - from);
      energy[b] = eSum / (to - from);
    }

    const startBin = Math.max(6, Math.floor(activeStart / binFrames));
    const endBin = Math.min(totalBins - 4, Math.floor(activeEnd / binFrames));
    const fillCandidates: { time: number; end: number; ratio: number }[] = [];

    for (let b = startBin; b < endBin; b++) {
      const localBurst = (burst[b] + burst[b + 1]) * 0.5;
      const localEnergy = (energy[b] + energy[b + 1]) * 0.5;
      if (localEnergy < 1e-6) continue;
      const windowVals: number[] = [];
      for (let k = Math.max(0, b - 12); k < b; k++) windowVals.push(burst[k]);
      windowVals.sort((x, y) => x - y);
      const baseline = windowVals[Math.floor(windowVals.length / 2)] || 1e-6;
      const ratio = localBurst / baseline;
      const time = b * binSec;
      if (ratio >= 1.9 && localBurst > 0.35) {
        fillCandidates.push({
          time: Math.round(time * 10) / 10,
          end: Math.round(Math.min(duration, time + 1) * 10) / 10,
          ratio,
        });
      }
    }

    fillCandidates.sort((a, b) => b.ratio - a.ratio);
    const keptFills: typeof fillCandidates = [];
    for (const cand of fillCandidates) {
      if (keptFills.length >= 6) break;
      if (keptFills.every((other) => Math.abs(other.time - cand.time) >= 4)) keptFills.push(cand);
    }
    for (const fill of keptFills) {
      if (cues.some((existing) => Math.abs(existing.time - fill.time) < 0.75)) continue;
      cues.push({
        time: fill.time,
        end: fill.end,
        kind: 'fill',
        strength: Math.round(Math.min(1, (fill.ratio - 1.4) / 1.6) * 100) / 100,
        label: 'Drum fill',
      });
    }
  }

  const priority = (cue: DrumCue) =>
    (cue.kind === 'stop' ? 2 : cue.kind === 'fill' ? 1.4 : 1) + cue.strength;
  return cues
    .sort((a, b) => priority(b) - priority(a) || a.time - b.time)
    .slice(0, 18)
    .sort((a, b) => a.time - b.time);
}

export type ProgressiveCallbacks = {
  onPeaks?: (peaks: Peaks) => void;
  onFast?: (analysis: Analysis) => void;
};

export type AnalyseOptions = {
  callbacks?: ProgressiveCallbacks;
};

/**
 * Full on-device analysis of mono audio samples. When `callbacks` are provided (in the Web Worker),
 * streams waveform peaks first, then fast tempo/silence findings, and finally returns tracked
 * beats, metre, downbeat and drummer cues.
 */
export function analyseSamples(
  samples: Float32Array,
  sampleRate: number,
  options: AnalyseOptions = {},
): { analysis: Analysis; peaks: Peaks } {
  const { callbacks } = options;
  const duration = samples.length / sampleRate;

  // Stage 1a: Waveform peaks (fastest win — lets the 60fps tape paint immediately).
  const peaks = buildPeaks(samples, sampleRate);
  callbacks?.onPeaks?.(peaks);

  // Stage 1b: Silence, single-pass spectral front-end, and core tempo/start.
  const silence = findSilence(samples, sampleRate);
  const spectral = extractSpectralFrames(samples, sampleRate);
  const tempo = estimateTempo(spectral, silence);
  const changes = findEnergyChanges(samples, sampleRate).filter(
    ({ time }) => time > silence.start + 2 && time < silence.end - 2,
  );

  const fastAnalysis: Analysis = {
    version: 1,
    duration,
    silence,
    changes,
    tempo,
  };
  callbacks?.onFast?.(fastAnalysis);

  // Stage 2: Beat tracking, tempo stability/shifts, metre, downbeat & drummer cues.
  let richTempo = tempo;
  if (tempo && tempo.confidence >= 0.25) {
    const beats = trackBeats(spectral, tempo.bpm, silence);
    const stabilityInfo = analyseTempoStability(spectral, silence, tempo.bpm);
    const meter = estimateMeter(spectral, beats, tempo.bpm);
    const beatsPerBar = meter?.meter === '3/4' ? 3 : meter?.meter === '6/8' ? 2 : 4;
    const { downbeatIndex, pickup } = alignDownbeat(
      spectral,
      beats,
      beatsPerBar,
      tempo.pickup ?? null,
    );

    // Align bar 1 to the tracked downbeat when confident; if trimmed right to t=0, keep 0.
    const bar1 =
      beats.length > downbeatIndex
        ? downbeatIndex > 0
          ? beats[downbeatIndex]
          : silence.start <= 0.04 && beats[0] <= 0.12
            ? 0
            : Math.abs(beats[0] - tempo.firstBeat) < 0.08
              ? tempo.firstBeat
              : beats[0]
        : tempo.firstBeat;

    richTempo = {
      ...tempo,
      firstBeat: Math.round(bar1 * 100) / 100,
      stability: stabilityInfo.stability,
      ...(stabilityInfo.driftBpm !== undefined && { driftBpm: stabilityInfo.driftBpm }),
      ...(stabilityInfo.changes.length > 0 && { changes: stabilityInfo.changes }),
      meter,
      pickup,
      downbeatIndex,
      beats,
    };
  }

  const cues = detectDrummerCues({
    spectral,
    silence,
    changes,
    duration,
  });

  return {
    peaks,
    analysis: {
      version: ANALYSIS_VERSION,
      duration,
      silence,
      changes,
      tempo: richTempo,
      cues,
    },
  };
}
