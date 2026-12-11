import { describe, expect, it } from 'vitest';
import { dominantColours, washColours, washPools, washTone, type Rgb } from './cover-colours';

function pixels(...runs: [Rgb, number][]) {
  const data: number[] = [];
  for (const [[r, g, b], count] of runs) {
    for (let i = 0; i < count; i++) data.push(r, g, b, 255);
  }
  return data;
}

describe('cover colours', () => {
  it('finds the main colours, letting vivid colour outrank flat grey', () => {
    const colours = dominantColours(
      pixels([[128, 128, 128], 500], [[220, 40, 40], 300], [[30, 60, 200], 150]),
    );
    expect(colours[0]).toEqual([220, 40, 40]);
    expect(colours).toContainEqual([30, 60, 200]);
    expect(colours).toHaveLength(3);
  });

  it('skips near-duplicates and transparent pixels', () => {
    const data = pixels([[220, 40, 40], 300], [[224, 44, 44], 300]);
    data.push(0, 255, 0, 0);
    expect(dominantColours(data)).toHaveLength(1);
  });

  it('caps lightness so pale covers stay behind white text', () => {
    const [r, g, b] = washTone([250, 245, 240]);
    expect(Math.max(r, g, b)).toBeLessThan(200);
  });

  it('picks at most three colours that suit each other, dropping a clashing accent', () => {
    const orange: Rgb = [220, 120, 30];
    const teal: Rgb = [30, 180, 190];
    const purple: Rgb = [130, 40, 200];
    const colours = washColours([[orange, purple], [teal]]);
    expect(colours).toHaveLength(3);
    expect(colours[0]).toEqual(washTone(orange));
    expect(colours[1]).toEqual(washTone(teal));
    expect(colours).not.toContainEqual(washTone(purple));
  });

  it('keeps three colours for a one-colour cover and never more than three colours', () => {
    expect(washColours([[[200, 30, 30]]])).toHaveLength(3);
    expect(washColours([])).toEqual([]);
    const many = Array.from({ length: 4 }, (_, i): Rgb[] => [
      [i * 60, 20, 200 - i * 40],
      [20, i * 60, 90],
    ]);
    expect(washColours(many)).toHaveLength(3);
  });

  it('lays out one pool per colour, mirrored by some seeds and stable for each', () => {
    const pools = washPools(0);
    expect(pools).toHaveLength(3);
    expect(washPools(2)).toEqual(pools);
    expect(washPools(1).map((pool) => pool.cx)).toEqual(pools.map((pool) => 100 - pool.cx));
  });
});
