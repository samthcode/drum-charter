import { describe, expect, it } from 'vitest';
import { createStretch } from './stretch';

const RATE = 22_050;
/** A tone that climbs, so its pitch says where in the recording it is from. */
const pitchAt = (time: number) => 200 + 50 * time;
const climb = Float32Array.from({ length: 10 * RATE }, (_, i) => {
  const t = i / RATE;
  return 0.5 * Math.sin(2 * Math.PI * (200 * t + 25 * t * t));
});
const pitch = (samples: Float32Array) => {
  let rises = 0;
  for (let i = 1; i < samples.length; i++) if (samples[i - 1] < 0 && samples[i] >= 0) rises++;
  return (rises * RATE) / samples.length;
};

describe('a recording at another speed', () => {
  it.each([0.5, 0.75, 1.25, 1.5])('keeps its pitch, its level and its place at %s×', (rate) => {
    const stretch = createStretch([climb, climb.map((v) => v / 2)], RATE, rate, 2);
    const [left, right] = stretch.read(400);
    const seconds = left.length / RATE;
    expect(seconds).toBeCloseTo(4, 1);
    for (let at = 0; at + 0.5 <= seconds; at += 0.5) {
      const part = left.slice(at * RATE, (at + 0.5) * RATE);
      expect(Math.abs(pitch(part) - pitchAt(2 + (at + 0.25) * rate))).toBeLessThan(6);
      const loudness = Math.sqrt(part.reduce((sum, v) => sum + v * v, 0) / part.length);
      expect(loudness).toBeGreaterThan(0.33);
      expect(loudness).toBeLessThan(0.37);
    }
    // No clicks where one piece meets the next.
    const steepest = left.reduce(
      (most, v, i) => Math.max(most, Math.abs(v - (left[i - 1] ?? v))),
      0,
    );
    expect(steepest).toBeLessThan((0.5 * 2 * Math.PI * pitchAt(8)) / RATE + 0.02);
    left.forEach((v, i) => i % 997 || expect(right[i]).toBeCloseTo(v / 2, 5));
  });

  it('carries straight on from one read to the next, and says when it is over', () => {
    const whole = createStretch([climb], RATE, 0.5, 8).read(200)[0];
    const parts = createStretch([climb], RATE, 0.5, 8);
    const joined = [0, 1, 2, 3].flatMap(() => [...parts.read(50)[0]]);
    expect(joined).toEqual([...whole]);
    expect(parts.over()).toBe(false);
    parts.read(201);
    expect(parts.over()).toBe(true);
  });
});
