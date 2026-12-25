/** The shape of a recording: its lowest, highest and average level, many times a second. */
export type Peaks = {
  /** Buckets a second, which need not be whole. */
  perSecond: number;
  min: Int8Array;
  max: Int8Array;
  rms: Uint8Array;
};

/** Fine enough for the closest zoom on the sharpest screen. */
export const PEAKS_PER_SECOND = 200;

export function buildPeaks(samples: Float32Array, sampleRate: number): Peaks {
  const size = Math.max(1, Math.round(sampleRate / PEAKS_PER_SECOND));
  const count = Math.ceil(samples.length / size);
  const min = new Int8Array(count);
  const max = new Int8Array(count);
  const rms = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const end = Math.min(samples.length, (i + 1) * size);
    let low = 1;
    let high = -1;
    let sum = 0;
    for (let j = i * size; j < end; j++) {
      const value = samples[j];
      if (value < low) low = value;
      if (value > high) high = value;
      sum += value * value;
    }
    min[i] = Math.round(Math.max(-1, low) * 127);
    max[i] = Math.round(Math.min(1, high) * 127);
    rms[i] = Math.round(Math.min(1, Math.sqrt(sum / (end - i * size))) * 255);
  }
  return { perSecond: sampleRate / size, min, max, rms };
}

/** Half as many buckets, each covering two, with nothing sticking out of them lost. */
function halve({ perSecond, min, max, rms }: Peaks): Peaks {
  const count = Math.ceil(min.length / 2);
  const half: Peaks = {
    perSecond: perSecond / 2,
    min: new Int8Array(count),
    max: new Int8Array(count),
    rms: new Uint8Array(count),
  };
  for (let i = 0; i < count; i++) {
    const a = i * 2;
    const b = Math.min(a + 1, min.length - 1);
    half.min[i] = Math.min(min[a], min[b]);
    half.max[i] = Math.max(max[a], max[b]);
    half.rms[i] = Math.round(Math.sqrt((rms[a] ** 2 + rms[b] ** 2) / 2));
  }
  return half;
}

/** The peaks at every scale, finest first, so any zoom reads only a few buckets for each bar. */
export function peakPyramid(peaks: Peaks): Peaks[] {
  const levels = [peaks];
  while (levels[levels.length - 1].min.length > 256) levels.push(halve(levels[levels.length - 1]));
  return levels;
}

/** The coarsest level that still has a bucket for every `seconds`. */
export function levelFor(pyramid: readonly Peaks[], seconds: number): Peaks {
  let chosen = pyramid[0];
  for (const level of pyramid) {
    if (level.perSecond * seconds < 1) break;
    chosen = level;
  }
  return chosen;
}

/** The highest and average level between two moments, 0 to 1. */
export function levelBetween({ perSecond, min, max, rms }: Peaks, from: number, to: number) {
  const first = Math.max(0, Math.floor(from * perSecond));
  const last = Math.min(min.length, Math.max(first + 1, Math.floor(to * perSecond)));
  let peak = 0;
  let sum = 0;
  for (let i = first; i < last; i++) {
    peak = Math.max(peak, max[i], -min[i]);
    sum += rms[i] ** 2;
  }
  return last > first
    ? { peak: Math.min(1, peak / 127), rms: Math.sqrt(sum / (last - first)) / 255 }
    : { peak: 0, rms: 0 };
}

/** How much to grow the drawing by so a quiet recording still fills the tape. */
export function displayGain({ min, max }: Peaks) {
  let peak = 0;
  for (let i = 0; i < min.length; i++) peak = Math.max(peak, max[i], -min[i]);
  return peak > 4 ? 127 / peak : 1;
}
