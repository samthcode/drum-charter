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
  it('converges B2 open spring with a gentle overshoot and no wobble', () => {
    const result = simulateSpring(54, 340, B2_SPRINGS.open);
    expect(result.done).toBe(true);
    expect(result.value).toBe(340);
    // Gentle overshoot above 340 (about 1–4% of travel) and settles cleanly.
    expect(result.peak).toBeGreaterThan(340);
    expect(result.peak).toBeLessThan(355);
    expect(result.elapsedMs).toBeGreaterThan(180);
    expect(result.elapsedMs).toBeLessThan(650);
  });

  it('feeds downward flick velocity into the B2 close spring', () => {
    const gentle = simulateSpring(340, 54, B2_SPRINGS.close, 0);
    const flicked = simulateSpring(340, 54, B2_SPRINGS.close, -1800);
    expect(gentle.done).toBe(true);
    expect(flicked.done).toBe(true);
    expect(flicked.elapsedMs).toBeLessThan(gentle.elapsedMs);
  });

  it('settles B2 land and pill bump springs cleanly', () => {
    const land = simulateSpring(0, 0, B2_SPRINGS.land, B2_SPRINGS.land.v, 0.08);
    expect(land.done).toBe(true);
    expect(land.value).toBe(0);
    expect(land.peak).toBeLessThan(0);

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

describe('PillSheet swipe-down-to-close thresholds', () => {
  it('closes past 30% of sheet height even with slow release velocity', () => {
    expect(shouldCloseSheetOnSwipe({ deltaY: 121, velocityY: 0.05, sheetHeight: 400 })).toBe(true);
    expect(shouldCloseSheetOnSwipe({ deltaY: 120, velocityY: 0.05, sheetHeight: 400 })).toBe(false);
  });

  it('closes when downward velocity exceeds 0.5 px/ms', () => {
    expect(shouldCloseSheetOnSwipe({ deltaY: 20, velocityY: 0.55, sheetHeight: 400 })).toBe(true);
    expect(shouldCloseSheetOnSwipe({ deltaY: 20, velocityY: 0.5, sheetHeight: 400 })).toBe(false);
  });

  it('never closes on upward or zero drags', () => {
    expect(shouldCloseSheetOnSwipe({ deltaY: 0, velocityY: 1.5, sheetHeight: 400 })).toBe(false);
    expect(shouldCloseSheetOnSwipe({ deltaY: -80, velocityY: 1.5, sheetHeight: 400 })).toBe(false);
    expect(shouldCloseSheetOnSwipe({ deltaY: 100, velocityY: 1, sheetHeight: 0 })).toBe(false);
  });

  it('rubber-bands upward drags gently and caps displacement', () => {
    expect(rubberBandUpward(40)).toBe(0);
    expect(rubberBandUpward(0)).toBe(0);
    expect(rubberBandUpward(-50)).toBeCloseTo(-9, 2);
    expect(rubberBandUpward(-400)).toBe(-18);
  });
});

describe('A2 edge-swipe-back thresholds', () => {
  it('maps travel 1:1 across 48% of viewport width', () => {
    expect(edgeSwipeProgress(0, 400)).toBe(0);
    expect(edgeSwipeProgress(-20, 400)).toBe(0);
    // 48% of 400 = 192px
    expect(edgeSwipeProgress(96, 400)).toBeCloseTo(0.5, 4);
    expect(edgeSwipeProgress(192, 400)).toBe(1);
    expect(edgeSwipeProgress(300, 400)).toBe(1);
  });

  it('finishes pop past 35% of the 48% travel or faster than 0.4 px/ms', () => {
    // 35% of 192px = 67.2px
    expect(shouldFinishEdgeSwipeBack({ deltaX: 68, velocityX: 0.1, viewportWidth: 400 })).toBe(
      true,
    );
    expect(shouldFinishEdgeSwipeBack({ deltaX: 60, velocityX: 0.1, viewportWidth: 400 })).toBe(
      false,
    );
    expect(shouldFinishEdgeSwipeBack({ deltaX: 18, velocityX: 0.45, viewportWidth: 400 })).toBe(
      true,
    );
    expect(shouldFinishEdgeSwipeBack({ deltaX: -20, velocityX: 0.9, viewportWidth: 400 })).toBe(
      false,
    );
  });
});
