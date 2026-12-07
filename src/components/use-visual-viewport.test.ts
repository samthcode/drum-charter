import { describe, expect, it } from 'vitest';
import { computeKeyboardBottomInset } from './use-visual-viewport';

describe('computeKeyboardBottomInset', () => {
  it('computes the exact distance above the keyboard on classic iOS Safari', () => {
    expect(
      computeKeyboardBottomInset({
        fixedBottom: 844,
        viewportTop: 0,
        viewportHeight: 454,
        zoomed: false,
      }),
    ).toBe(390);
  });

  it('accounts for Safari visual viewport panning without double-offsetting', () => {
    expect(
      computeKeyboardBottomInset({
        fixedBottom: 844,
        viewportTop: 80,
        viewportHeight: 320,
        zoomed: false,
      }),
    ).toBe(444);
    expect(
      computeKeyboardBottomInset({
        fixedBottom: 844,
        viewportTop: 524,
        viewportHeight: 320,
        zoomed: false,
      }),
    ).toBe(0);
  });

  it('returns 0 when iOS 26 Safari already moves position:fixed above the keyboard', () => {
    expect(
      computeKeyboardBottomInset({
        fixedBottom: 454,
        viewportTop: 0,
        viewportHeight: 454,
        zoomed: false,
      }),
    ).toBe(0);
  });

  it('clamps extreme transient heights so the pill never flies into the top edge', () => {
    expect(
      computeKeyboardBottomInset({
        fixedBottom: 844,
        viewportTop: 0,
        viewportHeight: 40,
        zoomed: false,
      }),
    ).toBe(724);
  });

  it('returns 0 when pinch-zoomed', () => {
    expect(
      computeKeyboardBottomInset({
        fixedBottom: 844,
        viewportTop: 0,
        viewportHeight: 400,
        zoomed: true,
      }),
    ).toBe(0);
  });
});
