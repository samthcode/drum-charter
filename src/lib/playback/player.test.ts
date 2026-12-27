import { describe, expect, it } from 'vitest';
import { writeBars } from './demos';
import { perform } from './performance';
import { countIn, placeAt, samePlace } from './player';
import {
  parsePlayback,
  parsePlayer,
  DEFAULT_PLAYBACK,
  DEFAULT_PLAYER,
  quarterTempo,
} from './settings';

const bar = { hat: 'x.x. x.x. x.x. x.x.', snare: '.... x... .... x...' };
const sheet = writeBars('4/4', [bar, bar, bar]);
const music = (options = {}) => perform(sheet, { tempo: 120, ...options });

describe('placeAt', () => {
  it('moves steadily through the written score', () => {
    const played = music();
    let last = -1;
    for (let t = 0; t < played.duration; t += 0.01) {
      const at = placeAt(played, t)!;
      const tick = at.from + (at.to - at.from) * at.share;
      expect(tick).toBeGreaterThanOrEqual(last);
      expect(at.bar).toBe(Math.floor(at.from / 192));
      last = tick;
    }
    expect(last).toBeCloseTo(3 * 192, -1);
  });

  it('never runs across the page when a repeat jumps back', () => {
    const repeated = perform(
      { ...sheet, passages: [{ start: 0, end: 1, plays: 2 }] },
      { tempo: 120 },
    );
    expect(repeated.bars.map((b) => b.bar)).toEqual([0, 1, 0, 1, 2]);
    for (let t = 0; t < repeated.duration; t += 0.01) {
      const at = placeAt(repeated, t)!;
      expect(at.to).toBeGreaterThanOrEqual(at.from);
      expect(at.to).toBeLessThanOrEqual((at.bar + 1) * 192);
    }
  });
});

describe('samePlace', () => {
  it('keeps its place when the tempo or the bars around it change', () => {
    const before = music();
    const slower = music({ tempo: 60 });
    expect(samePlace(before, 3, slower)).toBeCloseTo(6, 6);
    const looped = music({ range: [1, 1] });
    expect(samePlace(before, 3, looped)).toBeCloseTo(1, 6);
    // Outside the new range it starts at the top.
    expect(samePlace(before, 1, looped)).toBe(0);
  });
});

describe('countIn', () => {
  const [first] = music().bars;
  it('counts a bar, two bars or a call, ending where the music starts', () => {
    expect(countIn(first, 'none', 1)).toEqual([]);
    expect(countIn(first, '1bar', 1).map((b) => b.time)).toEqual([-2, -1.5, -1, -0.5]);
    expect(countIn(first, '2bars', 1)).toHaveLength(8);
    expect(countIn(first, 'call', 1).map((b) => [b.time, b.label])).toEqual([
      [-4, 1],
      [-3, 2],
      [-2, 1],
      [-1.5, 2],
      [-1, 3],
      [-0.5, 4],
    ]);
  });
  it('gives enough warning in a bar of two', () => {
    const [two] = perform(writeBars('2/4', [{}]), { tempo: 120 }).bars;
    expect(countIn(two, '1bar', 1).length).toBeGreaterThanOrEqual(3);
  });
  it('counts steadily into a bar with a held note or a change of tempo inside it', () => {
    const at = (beat: number, tick = 0) => ({ bar: 0, beat, tick });
    for (const expression of [
      { kind: 'fermata', at: at(0) },
      { kind: 'fermata', at: at(3) },
      { kind: 'rit', at: at(0), end: at(3) },
    ] as const) {
      const [held] = perform({ ...sheet, expressions: [expression] }, { tempo: 120 }).bars;
      expect(countIn(held, '1bar', 1).map((b) => b.time)).toEqual([-2, -1.5, -1, -0.5]);
    }
  });
  it('counts at the speed being played', () => {
    expect(countIn(first, '1bar', 0.5)[0].time).toBe(-4);
  });
});

describe('stored settings', () => {
  it('fills anything missing or unknown with its default', () => {
    expect(parsePlayback(undefined)).toEqual(DEFAULT_PLAYBACK);
    expect(parsePlayer('nonsense')).toEqual(DEFAULT_PLAYER);
    expect(parsePlayer({ follow: 'spin', size: 9000 })).toEqual(DEFAULT_PLAYER);
    expect(parsePlayer({ follow: 'slide', size: 180 })).toMatchObject({
      follow: 'slide',
      size: 180,
    });
    expect(
      parsePlayback({
        kit: 'from-a-later-version',
        parts: { snare: 'jazz', kick: 'gone', banjo: 'jazz' },
        levels: { snare: 3, kick: 99, ride: 0, drums: -6, click: -6 },
        muted: ['toms', 'click', 'banjo'],
        room: 'big',
      }),
    ).toEqual({
      ...DEFAULT_PLAYBACK,
      parts: { snare: 'jazz' },
      levels: { drums: -6, snare: 3 },
      muted: ['toms'],
    });
  });
  it('reads a chart tempo in the beat its metre is written in', () => {
    expect(quarterTempo(120, '4/4')).toBe(120);
    expect(quarterTempo(180, '6/8')).toBe(90);
    expect(quarterTempo(60, '6/8', 'dotted-quarter')).toBe(90);
  });
});
