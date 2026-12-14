import { describe, expect, it } from 'vitest';
import {
  B2_SPRINGS,
  edgeSwipeProgress,
  rubberBandUpward,
  shouldCloseSheetOnSwipe,
  shouldFinishEdgeSwipeBack,
  stepSpring,
} from './motion';

function simulateSpring(
  from: number,
  to: number,
  config: { k: number; c: number },
  initialVelocity = 0,
  precision = 0.2,
) {
  let value = from;
  let velocity = initialVelocity;
  let elapsedMs = 0;
  let peak = from;
  const dt = 1 / 60;

  for (let i = 0; i < 180; i++) {
    const next = stepSpring(value, to, velocity, config, dt, precision);
    value = next.value;
    velocity = next.velocity;
    elapsedMs += dt * 1000;
    if (to > from ? value > peak : value < peak) peak = value;
    if (next.done) return { value, velocity, elapsedMs, peak, done: true };
  }
  return { value, velocity, elapsedMs, peak, done: false };
}

describe('B2 spring solver', () => {
  it('converges B2 open, close, land, and pill springs cleanly', () => {
    const open = simulateSpring(54, 340, B2_SPRINGS.open);
    expect(open.done).toBe(true);
    expect(open.value).toBe(340);
    // A small, visible overshoot that settles without a long sub-pixel tail.
    expect(open.peak - 340).toBeGreaterThan(2);
    expect(open.peak - 340).toBeLessThan(8);
    expect(open.elapsedMs).toBeLessThan(400);

    const gentle = simulateSpring(340, 54, B2_SPRINGS.close, 0);
    const flicked = simulateSpring(340, 54, B2_SPRINGS.close, -1800);
    expect(gentle.done).toBe(true);
    expect(flicked.done).toBe(true);
    expect(flicked.elapsedMs).toBeLessThan(gentle.elapsedMs);

    const land = simulateSpring(0, 0, B2_SPRINGS.land, B2_SPRINGS.land.v, 0.08);
    expect(land.done).toBe(true);
    expect(land.value).toBe(0);

    const pill = simulateSpring(B2_SPRINGS.pill.from, 1, B2_SPRINGS.pill, 0, 0.0005);
    expect(pill.done).toBe(true);
    expect(pill.value).toBe(1);
  });

  it('stays stable even on large frame-drop deltas', () => {
    const next = stepSpring(54, 340, 0, B2_SPRINGS.open, 0.5);
    expect(Number.isFinite(next.value)).toBe(true);
    expect(Number.isFinite(next.velocity)).toBe(true);
  });
});

describe('gesture guards', () => {
  it('never closes on upward, zero, or degenerate drags and caps upward rubber-banding', () => {
    expect(shouldCloseSheetOnSwipe({ deltaY: 0, velocityY: 1.5, sheetHeight: 400 })).toBe(false);
    expect(shouldCloseSheetOnSwipe({ deltaY: -80, velocityY: 1.5, sheetHeight: 400 })).toBe(false);
    expect(shouldCloseSheetOnSwipe({ deltaY: 100, velocityY: 1, sheetHeight: 0 })).toBe(false);
    expect(rubberBandUpward(40)).toBe(0);
    expect(rubberBandUpward(0)).toBe(0);
    expect(rubberBandUpward(-50)).toBeLessThan(0);
    expect(rubberBandUpward(-400)).toBeGreaterThanOrEqual(rubberBandUpward(-4000));
  });

  it('clamps edge-swipe progress to [0, 1] and ignores leftward drags', () => {
    expect(edgeSwipeProgress(0, 400)).toBe(0);
    expect(edgeSwipeProgress(-20, 400)).toBe(0);
    expect(edgeSwipeProgress(300, 400)).toBe(1);
    expect(shouldFinishEdgeSwipeBack({ deltaX: -20, velocityX: 0.9, viewportWidth: 400 })).toBe(
      false,
    );
  });
});
