import { describe, expect, it } from 'vitest';
import { addTempoTap, detectTapBpm, emptyTapTempo, recordTempoTap } from './tap-tempo';

const tapsAt = (interval: number, count = 8) =>
  Array.from({ length: count }, (_, index) => index * interval);

describe('tap tempo', () => {
  it('requires at least four taps and measures steady beats', () => {
    expect(detectTapBpm([])).toBeNull();
    expect(detectTapBpm(tapsAt(500, 3))).toBeNull();
    expect(detectTapBpm(tapsAt(500))).toBe(120);
    expect(detectTapBpm(tapsAt(1000))).toBe(60);
    expect(detectTapBpm(tapsAt(400))).toBe(150);
    expect(detectTapBpm(tapsAt(60_000 / 120.5))).toBe(120.5);
    expect(detectTapBpm(tapsAt(60_000 / 999))).toBe(999);
    expect(detectTapBpm(tapsAt(3000))).toBe(20);
  });
  it('averages ordinary jitter and ignores an isolated missed or extra beat', () => {
    expect(detectTapBpm([0, 490, 1000, 1490, 2000, 2500])).toBe(120);
    expect(detectTapBpm([0, 500, 1000, 2000, 2500, 3000])).toBe(120);
    expect(detectTapBpm([0, 500, 750, 1000, 1500, 2000])).toBe(120);
  });
  it('ignores accidental double clicks and non-monotonic timestamps', () => {
    const previous = [0, 500];
    expect(addTempoTap(previous, 520)).toBe(previous);
    expect(addTempoTap(previous, 500)).toBe(previous);
    expect(addTempoTap(previous, 100)).toBe(previous);
    expect(addTempoTap(previous, NaN)).toBe(previous);
    expect(addTempoTap(previous, -1)).toBe(previous);
    expect(addTempoTap(previous, 1000)).toEqual([0, 500, 1000]);
  });
  it('restarts after a pause and keeps a bounded recent window that follows tempo changes', () => {
    const previous = tapsAt(500);
    expect(addTempoTap(previous, 7000)).toEqual([7000]);
    expect(detectTapBpm(addTempoTap(previous, 7000))).toBeNull();
    let taps = previous;
    for (let time = 4100; time <= 18_500; time += 600) taps = addTempoTap(taps, time);
    expect(taps).toHaveLength(17);
    expect(detectTapBpm(taps)).toBe(100);
    expect(previous).toEqual(tapsAt(500));
  });
  it('settles to whole BPM despite ongoing human-sized timing jitter', () => {
    const timingErrors = [0, 24, -18, 31, -27, 12, -8, 19, -14, 7];
    let state = emptyTapTempo();
    const displayed: (number | null)[] = [];
    for (let i = 0; i < 80; i++) {
      state = recordTempoTap(state, 1000 + i * 500 + timingErrors[i % timingErrors.length]);
      displayed.push(state.bpm);
    }
    expect(displayed.slice(0, 3)).toEqual([null, null, null]);
    expect(displayed.slice(-24)).toEqual(Array(24).fill(120));
    expect(displayed.filter((value) => value !== null).every(Number.isInteger)).toBe(true);
    expect(state.taps).toHaveLength(17);
  });
  it('does not flip the displayed tempo across an ordinary rounding boundary', () => {
    let state = emptyTapTempo();
    for (const time of tapsAt(60_000 / 120.4)) state = recordTempoTap(state, time);
    expect(state.bpm).toBe(120);
    let time = state.taps.at(-1)!;
    for (let i = 0; i < 40; i++) {
      time += 60_000 / (i % 2 ? 120.4 : 120.6);
      state = recordTempoTap(state, time);
      expect(state.bpm).toBe(120);
    }
  });
  it('still follows a sustained tempo change, and Reset starts a new measurement immediately', () => {
    let state = emptyTapTempo();
    for (const time of tapsAt(500)) state = recordTempoTap(state, time);
    expect(state.bpm).toBe(120);
    let time = state.taps.at(-1)!;
    for (let i = 0; i < 50; i++) {
      time += 60_000 / 126;
      state = recordTempoTap(state, time);
    }
    expect(state.bpm).toBe(126);
    state = emptyTapTempo();
    for (const time of tapsAt(750, 4)) state = recordTempoTap(state, time);
    expect(state.bpm).toBe(80);
  });
  it('clears smoothing after a pause and ignores a double click without changing the estimate', () => {
    let state = emptyTapTempo();
    for (const time of tapsAt(500, 4)) state = recordTempoTap(state, time);
    expect(recordTempoTap(state, 1520)).toBe(state);
    expect(recordTempoTap(state, 1200)).toBe(state);
    const restarted = recordTempoTap(state, 5000);
    expect(restarted).toEqual({ taps: [5000], smoothedBpm: null, bpm: null });
  });
  it('applies the same whole BPM that is displayed, not the fractional internal estimate', () => {
    let state = emptyTapTempo();
    for (const time of tapsAt(60_000 / 120.5)) state = recordTempoTap(state, time);
    expect(state.smoothedBpm).toBe(120.5);
    expect(state.bpm).toBe(121);
  });
  it('does not return an estimate for invalid intervals', () => {
    expect(detectTapBpm([0, 0, 500, 1000])).toBeNull();
    expect(detectTapBpm([0, 500, 1000, Infinity])).toBeNull();
    expect(detectTapBpm([0, 500, 1000, 5000])).toBeNull();
  });
});
