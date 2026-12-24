import { describe, expect, it } from 'vitest';
import {
  analyseSamples,
  estimateTempo,
  findEnergyChanges,
  findSilence,
  measureLoudness,
  onsetStrength,
} from './analysis';
import { drumTrack, levels, RATE } from './test-audio';

const tempoOf = (samples: Float32Array) => estimateTempo(onsetStrength(samples, RATE));

describe('tempo', () => {
  it.each([72, 92.5, 100, 118, 124, 140, 168])('finds a steady %d BPM', (bpm) => {
    const found = tempoOf(drumTrack({ bpm, seconds: 40 }))!;
    expect([found.bpm, found.alternative]).toContainEqual(expect.closeTo(bpm, 0));
    const right = Math.abs(found.bpm - bpm) < 1 ? found.bpm : found.alternative!;
    expect(Math.abs(right - bpm)).toBeLessThanOrEqual(0.2);
    expect(found.confidence).toBeGreaterThan(0.5);
  });

  it('picks the beat people tap, and offers the other speed', () => {
    const found = tempoOf(drumTrack({ bpm: 100, seconds: 40 }))!;
    expect(found.bpm).toBe(100);
    expect([50, 200]).toContain(found.alternative);
  });

  it('puts the first beat where the playing starts', () => {
    for (const lead of [0.5, 2.4, 3.21]) {
      const found = tempoOf(drumTrack({ bpm: 120, seconds: 30, lead }))!;
      expect(Math.abs(found.firstBeat - lead)).toBeLessThan(0.03);
    }
  });

  it('is unsure of noise and silent about nothing', () => {
    const hiss = tempoOf(levels([0.3, 30]));
    expect(hiss?.confidence ?? 0).toBeLessThan(0.35);
    expect(tempoOf(new Float32Array(RATE * 20))).toBeNull();
    expect(tempoOf(new Float32Array(100))).toBeNull();
  });
});

describe('silence', () => {
  it('finds where the sound starts and stops', () => {
    const { start, end, gaps } = findSilence(
      drumTrack({ bpm: 120, seconds: 8, lead: 2.4, tail: 3 }),
      RATE,
    );
    expect(Math.abs(start - 2.4)).toBeLessThan(0.02);
    expect(end).toBeGreaterThan(9.5);
    expect(end).toBeLessThan(10.6);
    expect(gaps).toEqual([]);
  });

  it('reports a stop in the middle, and hiss as silence', () => {
    const { start, gaps } = findSilence(levels([0.0005, 1], [0.4, 3], [0.0005, 2], [0.4, 3]), RATE);
    expect(start).toBeCloseTo(1, 1);
    expect(gaps).toHaveLength(1);
    expect(gaps[0].start).toBeCloseTo(4, 1);
    expect(gaps[0].end).toBeCloseTo(6, 1);
  });

  it('takes a recording of nothing as it is', () => {
    expect(findSilence(new Float32Array(RATE), RATE)).toEqual({ start: 0, end: 1, gaps: [] });
  });
});

describe('energy', () => {
  it('measures how loud it is and how far it moves', () => {
    const steady = measureLoudness(levels([0.3, 10]), RATE)!;
    expect(steady.range).toBeLessThan(1);
    const moving = measureLoudness(levels([0.03, 10], [0.3, 10]), RATE)!;
    expect(moving.range).toBeGreaterThan(18);
    expect(moving.range).toBeLessThan(22);
    expect(measureLoudness(new Float32Array(RATE * 2), RATE)).toBeNull();
  });

  it('marks where a verse lifts into a chorus and drops back', () => {
    const changes = findEnergyChanges(levels([0.1, 20], [0.4, 20], [0.1, 20]), RATE);
    expect(changes).toHaveLength(2);
    expect(Math.abs(changes[0].time - 20)).toBeLessThanOrEqual(0.5);
    expect(changes[0].change).toBeGreaterThan(6);
    expect(Math.abs(changes[1].time - 40)).toBeLessThanOrEqual(0.5);
    expect(changes[1].change).toBeLessThan(-6);
  });

  it('says nothing of a steady recording or a short fill', () => {
    expect(findEnergyChanges(levels([0.2, 60]), RATE)).toEqual([]);
    expect(findEnergyChanges(levels([0.2, 30], [0.3, 1], [0.2, 30]), RATE)).toEqual([]);
  });
});

it('analyses a whole recording at once', () => {
  const { analysis, peaks } = analyseSamples(drumTrack({ bpm: 100, seconds: 30, lead: 1 }), RATE);
  expect(analysis.duration).toBeCloseTo(31, 2);
  expect(analysis.tempo?.bpm).toBe(100);
  expect(analysis.silence.start).toBeCloseTo(1, 1);
  expect(peaks.min.length / peaks.perSecond).toBeCloseTo(31, 1);
});
