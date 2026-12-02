const RESET_GAP_MS = 3000;
const MIN_INTERVAL_MS = 60_000 / 999;
const MAX_TAPS = 17;
const SMOOTHING = 0.2;
const DISPLAY_DEADBAND_BPM = 0.8;

export type TapTempoState = {
  taps: number[];
  smoothedBpm: number | null;
  bpm: number | null;
};
export const emptyTapTempo = (): TapTempoState => ({ taps: [], smoothedBpm: null, bpm: null });

/** Monotonic timestamps only. A pause starts a new measurement; accidental double clicks are ignored. */
export function addTempoTap(taps: number[], time: number): number[] {
  if (!Number.isFinite(time) || time < 0) return taps;
  const last = taps.at(-1);
  if (last === undefined || time - last > RESET_GAP_MS) return [time];
  if (time - last < MIN_INTERVAL_MS - 1e-6) return taps;
  return [...taps.slice(-(MAX_TAPS - 1)), time];
}

/** Average recent intervals close to the median so a missed beat doesn't halve the estimate. */
export function detectTapBpm(taps: number[], minTaps = 4): number | null {
  const required = Math.max(3, minTaps);
  if (taps.length < required) return null;
  const intervals = taps.slice(1).map((time, i) => time - taps[i]);
  if (
    intervals.some(
      (interval) =>
        !Number.isFinite(interval) || interval < MIN_INTERVAL_MS - 1e-6 || interval > RESET_GAP_MS,
    )
  )
    return null;
  const sorted = intervals.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  const consistent = intervals.filter((interval) => Math.abs(interval - median) <= median * 0.25);
  if (consistent.length < 2) return null;
  const average = consistent.reduce((sum, interval) => sum + interval, 0) / consistent.length;
  return Math.min(999, Math.round(600_000 / average) / 10);
}

/** The displayed, applicable tempo is deliberately steadier than the raw measurement. */
export function recordTempoTap(previous: TapTempoState, time: number, minTaps = 4): TapTempoState {
  const required = Math.max(3, minTaps);
  const taps = addTempoTap(previous.taps, time);
  if (taps === previous.taps) return previous;
  if (taps.length < required) return { taps, smoothedBpm: null, bpm: null };
  const measured = detectTapBpm(taps, required);
  if (measured === null) return { ...previous, taps };
  const smoothedBpm =
    previous.smoothedBpm === null
      ? measured
      : previous.smoothedBpm + SMOOTHING * (measured - previous.smoothedBpm);
  // Don't toggle the whole-BPM readout on either side of a rounding boundary.
  const bpm =
    previous.bpm === null || Math.abs(smoothedBpm - previous.bpm) > DISPLAY_DEADBAND_BPM
      ? Math.round(smoothedBpm)
      : previous.bpm;
  return { taps, smoothedBpm, bpm };
}
