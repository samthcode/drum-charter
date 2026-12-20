import { describe, expect, it } from 'vitest';
import {
  computeKeyboardBottomInset,
  glideViewport,
  heldDismissViewport,
  readViewportFrame,
} from './use-visual-viewport';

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

describe('readViewportFrame', () => {
  const base = { layoutHeight: 844, viewportTop: 0, zoomed: false, textFocused: true };

  it('ignores toolbar motion even with a hardware keyboard', () => {
    for (const textFocused of [true, false]) {
      const frame = readViewportFrame({ ...base, textFocused, viewportHeight: 780 });
      expect(frame).toEqual({ keyboardOpen: false, height: base.layoutHeight, top: 0 });
    }
  });

  it('uses the panned viewport while typing', () => {
    expect(readViewportFrame({ ...base, viewportHeight: 380, viewportTop: 40 })).toEqual({
      height: 380,
      top: 40,
      keyboardOpen: true,
    });
  });

  it('ignores stale keyboard geometry after blur and during pinch zoom', () => {
    const raised = { ...base, viewportHeight: 380, viewportTop: 40 };
    for (const change of [{ textFocused: false }, { zoomed: true }]) {
      expect(readViewportFrame({ ...raised, ...change })).toEqual({
        height: 844,
        top: 0,
        keyboardOpen: false,
      });
    }
  });
});

describe('glideViewport', () => {
  const full = { height: 844, top: 0, progress: 0 };
  const typing = { height: 380, top: 60, progress: 1 };
  it('keeps both edges moving together with no overshoot on entry or dismissal', () => {
    for (const [from, to] of [
      [full, typing],
      [typing, full],
    ]) {
      let previous = from;
      for (let ms = 0; ms <= 300; ms += 10) {
        const next = glideViewport(from, to, ms);
        expect(Math.abs(to.height - next.height)).toBeLessThanOrEqual(
          Math.abs(to.height - previous.height),
        );
        expect(next.height).toBeCloseTo(
          full.height + (typing.height - full.height) * next.progress,
        );
        expect(next.top).toBeCloseTo(typing.top * next.progress);
        previous = next;
      }
      expect(previous).toEqual(to);
    }
  });

  it('reverses from the displayed frame without snapping to either endpoint', () => {
    const midway = glideViewport(full, typing, 65);
    expect(glideViewport(midway, full, 0)).toEqual(midway);
    expect(glideViewport(midway, full, 100).height).toBeGreaterThan(midway.height);
  });
});

describe('heldDismissViewport', () => {
  it('holds the dismiss glide at the live fixed edge while iOS 26 Safari pins position:fixed', () => {
    expect(
      heldDismissViewport({
        layoutHeight: 844,
        fixedBottom: 454,
        viewportTop: 0,
        originHeight: 454,
      }),
    ).toEqual({ height: 454, top: 0, progress: 1 });

    expect(
      heldDismissViewport({
        layoutHeight: 844,
        fixedBottom: 649,
        viewportTop: 0,
        originHeight: 454,
      }),
    ).toEqual({ height: 649, top: 0, progress: 0.5 });
  });

  it('releases the hold once fixedBottom returns near the full layout height', () => {
    expect(
      heldDismissViewport({
        layoutHeight: 844,
        fixedBottom: 844,
        viewportTop: 0,
        originHeight: 454,
      }),
    ).toBeNull();
    expect(
      heldDismissViewport({
        layoutHeight: 844,
        fixedBottom: 780,
        viewportTop: 0,
        originHeight: 454,
      }),
    ).toBeNull();
  });
});
