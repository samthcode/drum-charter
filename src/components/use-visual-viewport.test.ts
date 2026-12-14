import { describe, expect, it } from 'vitest';
import {
  KEYBOARD_CATCH_UP_MS,
  computeKeyboardBottomInset,
  isViewportMove,
  readViewportFrame,
  shouldHoldForKeyboardCatchUp,
  shouldLandAfterViewportMove,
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

describe('shouldLandAfterViewportMove', () => {
  it('lands when the keyboard opens or closes', () => {
    expect(
      shouldLandAfterViewportMove({
        zoomed: false,
        maxMoved: 320,
        keyboardBefore: false,
        keyboardAfter: true,
      }),
    ).toBe(true);
    expect(
      shouldLandAfterViewportMove({
        zoomed: false,
        maxMoved: 320,
        keyboardBefore: true,
        keyboardAfter: false,
      }),
    ).toBe(true);
  });

  it('stays still when Safari only collapses or expands its toolbar', () => {
    expect(
      shouldLandAfterViewportMove({
        zoomed: false,
        maxMoved: 60,
        keyboardBefore: false,
        keyboardAfter: false,
      }),
    ).toBe(false);
  });

  it('does not land when the keyboard stays open while the viewport pans', () => {
    expect(
      shouldLandAfterViewportMove({
        zoomed: false,
        maxMoved: 80,
        keyboardBefore: true,
        keyboardAfter: true,
      }),
    ).toBe(false);
  });

  it('ignores small moves and pinch zoom', () => {
    expect(
      shouldLandAfterViewportMove({
        zoomed: false,
        maxMoved: 12,
        keyboardBefore: false,
        keyboardAfter: true,
      }),
    ).toBe(false);
    expect(
      shouldLandAfterViewportMove({
        zoomed: true,
        maxMoved: 320,
        keyboardBefore: false,
        keyboardAfter: true,
      }),
    ).toBe(false);
  });
});

describe('readViewportFrame', () => {
  const base = { layoutHeight: 844, viewportTop: 0, zoomed: false };

  it('pins the pill to the bottom while Safari collapses its toolbar with no field focused', () => {
    // Mid-animation, the visual viewport and the fixed probe disagree by a few frames.
    const frame = readViewportFrame({
      ...base,
      viewportHeight: 780,
      fixedBottom: 844,
      textFocused: false,
    });
    expect(frame.bottom).toBe(0);
    expect(frame.keyboardOpen).toBe(false);
    expect(frame.height).toBe(780);
  });

  it('lifts the pill above the keyboard when a text field is focused', () => {
    const frame = readViewportFrame({
      ...base,
      viewportHeight: 454,
      fixedBottom: 844,
      textFocused: true,
    });
    expect(frame.bottom).toBe(390);
    expect(frame.keyboardOpen).toBe(true);
  });

  it('still reports the stale shrunken height after blur so the dismiss guard can hold', () => {
    const frame = readViewportFrame({
      ...base,
      viewportHeight: 454,
      fixedBottom: 844,
      textFocused: false,
    });
    expect(frame.bottom).toBe(0);
    expect(frame.keyboardOpen).toBe(false);
    expect(frame.viewportShrunk).toBe(true);
  });

  it('treats pinch zoom as no keyboard', () => {
    const frame = readViewportFrame({
      ...base,
      viewportHeight: 400,
      viewportTop: 200,
      fixedBottom: 844,
      zoomed: true,
      textFocused: true,
    });
    expect(frame).toMatchObject({ bottom: 0, top: 0, height: 844, keyboardOpen: false });
  });
});

describe('isViewportMove', () => {
  it('ignores toolbar-only height changes without a focused field', () => {
    expect(isViewportMove({ deltaBottom: 0, deltaHeight: 60, keyboardPossible: false })).toBe(
      false,
    );
  });

  it('counts height changes while a keyboard can be up', () => {
    expect(isViewportMove({ deltaBottom: 0, deltaHeight: 60, keyboardPossible: true })).toBe(true);
  });

  it('always counts a change in the bottom inset', () => {
    expect(isViewportMove({ deltaBottom: 12, deltaHeight: 0, keyboardPossible: false })).toBe(true);
  });
});

describe('shouldHoldForKeyboardCatchUp', () => {
  const opening = {
    keyboardPossible: true,
    restingBefore: true,
    bottom: 560,
    top: 0,
    fixedBottom: 844,
  };

  it('holds the pill at rest while the keyboard height lands before the pan or shift', () => {
    expect(shouldHoldForKeyboardCatchUp({ ...opening, hold: null, now: 0 })).toBe(true);
    const hold = { since: 0, top: 0, fixedBottom: 844 };
    expect(shouldHoldForKeyboardCatchUp({ ...opening, hold, now: 90 })).toBe(true);
  });

  it('releases once iOS 26 shifts fixed elements or Safari pans the viewport', () => {
    const hold = { since: 0, top: 0, fixedBottom: 844 };
    expect(
      shouldHoldForKeyboardCatchUp({ ...opening, fixedBottom: 622, bottom: 338, hold, now: 100 }),
    ).toBe(false);
    expect(
      shouldHoldForKeyboardCatchUp({ ...opening, top: 220, bottom: 340, hold, now: 100 }),
    ).toBe(false);
  });

  it('never holds longer than the catch-up limit', () => {
    const hold = { since: 0, top: 0, fixedBottom: 844 };
    expect(shouldHoldForKeyboardCatchUp({ ...opening, hold, now: KEYBOARD_CATCH_UP_MS })).toBe(
      false,
    );
  });

  it('leaves small moves, a raised pill and unfocused viewports alone', () => {
    expect(shouldHoldForKeyboardCatchUp({ ...opening, bottom: 80, hold: null, now: 0 })).toBe(
      false,
    );
    expect(
      shouldHoldForKeyboardCatchUp({ ...opening, restingBefore: false, hold: null, now: 0 }),
    ).toBe(false);
    expect(
      shouldHoldForKeyboardCatchUp({ ...opening, keyboardPossible: false, hold: null, now: 0 }),
    ).toBe(false);
  });
});
