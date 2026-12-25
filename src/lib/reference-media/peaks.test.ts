import { describe, expect, it } from 'vitest';
import { buildPeaks, displayGain, levelBetween, levelFor, peakPyramid } from './peaks';
import { levels, RATE } from './test-audio';

describe('peaks', () => {
  const samples = levels([0.1, 2], [0.8, 0.5], [0.2, 2.5]);
  const peaks = buildPeaks(samples, RATE);

  it('covers the whole recording at a steady rate', () => {
    expect(peaks.min.length / peaks.perSecond).toBeCloseTo(samples.length / RATE, 1);
  });

  it('keeps the loudest moment at every scale', () => {
    const pyramid = peakPyramid(peaks);
    expect(pyramid.length).toBeGreaterThan(1);
    const loudest = (level: typeof peaks) =>
      Math.max(...level.max.map((v, i) => Math.max(v, -level.min[i])));
    for (const level of pyramid) expect(loudest(level)).toBe(loudest(peaks));
    pyramid.slice(1).forEach((level, i) => {
      expect(level.min.length).toBe(Math.ceil(pyramid[i].min.length / 2));
    });
  });

  it('is louder where the recording is, and quiet past its end', () => {
    const loud = levelBetween(peaks, 2.1, 2.4);
    const quiet = levelBetween(peaks, 0.5, 1.5);
    expect(loud.peak).toBeGreaterThan(quiet.peak * 4);
    expect(loud.rms).toBeLessThanOrEqual(loud.peak);
    expect(levelBetween(peaks, 100, 101)).toEqual({ peak: 0, rms: 0 });
  });

  it('reads a coarser scale for a wider view, never too coarse for a bar', () => {
    const pyramid = peakPyramid(peaks);
    const near = levelFor(pyramid, 0.01);
    const far = levelFor(pyramid, 0.1);
    expect(far.perSecond).toBeLessThan(near.perSecond);
    expect(far.perSecond * 0.1).toBeGreaterThanOrEqual(1);
  });

  it('fills the tape with a quiet recording, but not with silence', () => {
    expect(displayGain(peaks)).toBeGreaterThan(1);
    expect(displayGain(buildPeaks(new Float32Array(RATE), RATE))).toBe(1);
  });
});
