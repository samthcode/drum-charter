import { describe, expect, it } from 'vitest';
import {
  BAR_OPS_GAP,
  BAR_OPS_WIDTH,
  barOpsBeside,
  MIN_BESIDE_WIDTH,
  NON_PAD_DRUMS,
  PAD_DRUMS,
  SLIM_PAGE_SIZE,
  slimPages,
} from './drum-editor-layout';
import { DRUMS } from './drums';

describe('slim kit', () => {
  it('offers exactly the drums the pad cannot enter', () => {
    expect([...NON_PAD_DRUMS, ...PAD_DRUMS].sort()).toEqual([...DRUMS].sort());
    expect(NON_PAD_DRUMS).toEqual(['open', 'bell', 'crash2', 'china', 'splash', 'cowbell']);
  });

  it('pages every drum once, three at a time', () => {
    const pages = slimPages(NON_PAD_DRUMS);
    expect(pages.map((p) => p.length)).toEqual([3, 3]);
    expect(pages.flat()).toEqual(NON_PAD_DRUMS);
  });

  it('keeps a short last page when the drums do not divide evenly', () => {
    const pages = slimPages(DRUMS);
    expect(pages).toHaveLength(Math.ceil(DRUMS.length / SLIM_PAGE_SIZE));
    expect(pages.flat()).toEqual(DRUMS);
    expect(slimPages([])).toEqual([]);
  });
});

describe('barOpsBeside', () => {
  const sheet = { width: 750, staveHeight: 110, opsHeight: 44 };
  const decide = (aspect: number, beside = false, room = sheet) =>
    barOpsBeside({ ...room, aspect, beside });

  it('stacks on phones and before the editor is measured, whatever the bar', () => {
    for (const width of [0, 310, MIN_BESIDE_WIDTH - 1]) {
      for (const aspect of [0.5, 2, 5, 12]) {
        expect(decide(aspect, false, { ...sheet, width })).toBe(false);
        expect(decide(aspect, true, { ...sheet, width })).toBe(false);
      }
    }
    expect(decide(3, false, { ...sheet, staveHeight: 0 })).toBe(false);
    expect(decide(NaN)).toBe(false);
  });

  it('moves beside a tall or sparse bar and stacks above a wide dense one', () => {
    expect(decide(2)).toBe(true);
    expect(decide(3.5)).toBe(true);
    expect(decide(8)).toBe(false);
    expect(decide(8, true)).toBe(false);
  });

  it('keeps the current layout between the two cutoffs', () => {
    // The bar draws at the same size either way at about 564 / 110.
    const even = (sheet.width - BAR_OPS_WIDTH - BAR_OPS_GAP) / sheet.staveHeight;
    for (const beside of [true, false]) {
      expect(decide(even, beside)).toBe(beside);
      expect(decide(even * 0.97, beside)).toBe(beside);
      expect(decide(even * 1.01, beside)).toBe(beside);
      expect(decide(even * 0.9, beside)).toBe(true);
      expect(decide(even * 1.05, beside)).toBe(false);
    }
  });

  it('settles in one step at every aspect ratio and width', () => {
    for (let width = 400; width <= 860; width += 20) {
      for (let aspect = 1; aspect < 12; aspect += 0.05) {
        for (const beside of [true, false]) {
          const next = decide(aspect, beside, { ...sheet, width });
          expect(decide(aspect, next, { ...sheet, width })).toBe(next);
        }
      }
    }
  });
});
