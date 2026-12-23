import { describe, expect, it } from 'vitest';
import type { Stroke } from './performance';
import { randomFrom, realise } from './realise';

const stroke = (over: Partial<Stroke>): Stroke => ({
  time: 0,
  tick: 0,
  voice: 'snare',
  sound: 'hit',
  velocity: 0.7,
  weight: 0,
  ...over,
});

describe('realise', () => {
  it('plays exactly what is written with no human feel', () => {
    expect(realise(stroke({}))).toMatchObject([{ offset: 0, voice: 'snare', velocity: 0.7 }]);
  });

  it('puts grace notes softly before the beat, on the drum they come from', () => {
    const drag = realise(stroke({ grace: { count: 2, voice: 'high' } }));
    expect(drag.map((h) => h.voice)).toEqual(['high', 'high', 'snare']);
    expect(drag[0].offset).toBeLessThan(drag[1].offset);
    expect(drag[1].offset).toBeLessThan(0);
    expect(drag[2].offset).toBe(0);
    for (const grace of drag.slice(0, 2)) expect(grace.velocity).toBeLessThan(0.5 * 0.7);
  });

  it('keeps a flam as tight at half speed, but stretches a swell', () => {
    const flam = (rate: number) =>
      realise(stroke({ grace: { count: 1, voice: 'snare' } }), { rate });
    expect(flam(0.5)).toEqual(flam(1));
    const last = (rate: number) =>
      realise(stroke({ voice: 'crash', sound: 'swell', length: 2, to: 1, velocity: 0.2 }), {
        rate,
        random: randomFrom(1),
      }).at(-1)!.offset;
    expect(last(0.5)).toBeGreaterThan(last(1) * 1.8);
  });

  it('builds a swell from a whisper to its peak in soft, even strokes', () => {
    const roll = realise(
      stroke({ voice: 'crash', sound: 'swell', length: 2, velocity: 0.15, to: 0.9 }),
      { random: randomFrom(3) },
    );
    expect(roll.length).toBeGreaterThan(20);
    expect(roll.every((h) => h.sound === 'mallet')).toBe(true);
    const thirds = [0, 1, 2].map((n) => {
      const part = roll.slice((n * roll.length) / 3, ((n + 1) * roll.length) / 3);
      return part.reduce((sum, h) => sum + h.velocity, 0) / part.length;
    });
    expect(thirds[1]).toBeGreaterThan(thirds[0] + 0.1);
    expect(thirds[2]).toBeGreaterThan(thirds[1] + 0.1);
    const gaps = roll.slice(1).map((h, i) => h.offset - roll[i].offset);
    expect(Math.min(...gaps)).toBeGreaterThan(0.03);
  });

  it('bounces a buzz until the next stroke when a kit has no recording of one', () => {
    const buzz = realise(stroke({ sound: 'buzz', length: 0.5 }), { has: () => false });
    expect(buzz.length).toBeGreaterThan(5);
    expect(buzz.at(-1)!.offset).toBeLessThan(0.5);
    expect(buzz.at(-1)!.velocity).toBeLessThan(buzz[0].velocity);
    expect(realise(stroke({ sound: 'buzz', length: 0.5 }))).toMatchObject([
      { sound: 'buzz', damp: 0.48 },
    ]);
  });

  it('wanders by milliseconds at most, and the same way for the same seed', () => {
    const play = () => {
      const random = randomFrom(42);
      return Array.from({ length: 400 }, () => realise(stroke({}), { humanise: 1, random })[0]);
    };
    const hits = play();
    expect(play()).toEqual(hits);
    expect(Math.max(...hits.map((h) => Math.abs(h.offset)))).toBeLessThan(0.01);
    expect(new Set(hits.map((h) => h.offset)).size).toBeGreaterThan(300);
  });
});
