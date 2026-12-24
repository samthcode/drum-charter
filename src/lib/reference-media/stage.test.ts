import { describe, expect, it } from 'vitest';
import { HEIGHTS, nextHeight, parseStage } from './stage';
import { PIXELS_PER_SECOND, tapeMiddle } from './tape';

describe('the stage’s height', () => {
  it('never lets a video under YouTube’s 200 pixels, whatever was stored', () => {
    for (const youtube of [0, 50, 199.9, -4, null, 'tall', Number.NaN])
      expect(parseStage(JSON.stringify({ youtube })).youtube).toBeGreaterThanOrEqual(200);
    expect(HEIGHTS.youtube.min).toBeGreaterThanOrEqual(200);
    expect(nextHeight('youtube', 360)).toBeGreaterThanOrEqual(200);
  });

  it('starts compact, and survives nonsense in storage', () => {
    const fresh = { audio: 52, youtube: 200, zoom: 1 };
    for (const text of [null, '', 'null', '[', '{"audio":"x","zoom":3}'])
      expect(parseStage(text)).toEqual(fresh);
    expect(parseStage('{"audio":180,"zoom":4}')).toEqual({ audio: 180, youtube: 200, zoom: 4 });
  });

  it('goes back and forth between compact and expanded', () => {
    expect(nextHeight('audio', 52)).toBe(156);
    expect(nextHeight('audio', 156)).toBe(52);
    expect(nextHeight('youtube', 210)).toBe(320);
  });
});

describe('what the tape holds at its middle', () => {
  it('is the moment playing, so the needle stays put', () => {
    expect(tapeMiddle(12.345, 360, PIXELS_PER_SECOND, false)).toBe(12.345);
  });

  it('turns page by page with reduced motion, with the needle always in view', () => {
    const middles = new Set<number>();
    for (let time = 0; time < 60; time += 0.25) {
      const middle = tapeMiddle(time, 360, PIXELS_PER_SECOND, true);
      middles.add(middle);
      expect(Math.abs(time - middle) * PIXELS_PER_SECOND).toBeLessThan(180);
    }
    expect(middles.size).toBeLessThan(12);
  });
});
