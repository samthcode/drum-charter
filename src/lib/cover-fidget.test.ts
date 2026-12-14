import { describe, expect, it } from 'vitest';
import {
  FIDGET_MAX_PITCH,
  FIDGET_MAX_SPIN_VELOCITY,
  applyDrag,
  applyRelease,
  createFidgetState,
  isShowingBack,
  releaseVelocityFromSamples,
  stepFidget,
  triggerFlip,
} from './cover-fidget';

describe('cover-fidget physics', () => {
  it('clamps pitch during vertical drag while allowing unbounded yaw', () => {
    let state = createFidgetState();
    state = applyDrag(state, 100, -500);
    expect(state.rx).toBe(FIDGET_MAX_PITCH);
    expect(state.ry).toBeGreaterThan(0);

    state = applyDrag(state, -40, 1000);
    expect(state.rx).toBe(-FIDGET_MAX_PITCH);
  });

  it('spins for multiple rotations on a fast flick and magnet-snaps square to a face', () => {
    let state = createFidgetState();
    state = applyDrag(state, 28, 0);
    state = applyRelease(state, { totalMove: 28, wasSpinning: false });

    expect(state.snapping).toBe(false);
    expect(state.vy).toBeGreaterThan(20);
    expect(state.vy).toBeLessThanOrEqual(FIDGET_MAX_SPIN_VELOCITY);

    let settled = false;
    let frames = 0;
    while (!settled && frames < 1200) {
      const next = stepFidget(state, 16.667);
      state = next.state;
      settled = next.settled;
      frames++;
    }

    expect(settled).toBe(true);
    expect(Math.abs(state.ry)).toBeGreaterThan(720);
    expect(state.ry % 180).toBe(0);
    expect(state.rx).toBe(0);
    expect(state.vy).toBe(0);
  });

  it('produces the same release velocity across 60Hz and 120Hz input rates and 0 after a pause', () => {
    const hz60 = releaseVelocityFromSamples(
      [
        { dx: 16, time: 100 },
        { dx: 16, time: 116.67 },
        { dx: 16, time: 133.33 },
      ],
      150,
    );
    const hz120 = releaseVelocityFromSamples(
      [
        { dx: 8, time: 100 },
        { dx: 8, time: 108.33 },
        { dx: 8, time: 116.67 },
        { dx: 8, time: 125 },
        { dx: 8, time: 133.33 },
        { dx: 8, time: 141.67 },
      ],
      150,
    );
    expect(hz120).toBeCloseTo(hz60, 1);
    expect(releaseVelocityFromSamples([{ dx: 24, time: 100 }], 250)).toBe(0);
  });

  it('catches and snaps to nearest face on tap while spinning, and never flips on cancel', () => {
    let state = { ...createFidgetState(), ry: 172, vy: 24 };
    state = applyRelease(state, { totalMove: 2, wasSpinning: true });
    expect(state.vy).toBe(0);
    expect(state.snapping).toBe(true);
    expect(state.snapTarget).toBe(180);

    const cancelled = applyRelease(createFidgetState(), {
      totalMove: 1,
      wasSpinning: false,
      cancelled: true,
    });
    expect(cancelled.snapTarget).toBe(0);
  });

  it('flips cleanly 180 degrees with minimal overshoot and preserves leftward spin direction', () => {
    let state = applyRelease(createFidgetState(), { totalMove: 1, wasSpinning: false });
    expect(state.snapping).toBe(true);
    expect(state.snapTarget).toBe(180);

    let maxRy = 0;
    let settled = false;
    let frames = 0;
    while (!settled && frames < 120) {
      const next = stepFidget(state, 16.667);
      state = next.state;
      settled = next.settled;
      maxRy = Math.max(maxRy, state.ry);
      frames++;
    }
    expect(settled).toBe(true);
    expect(state.ry).toBe(180);
    expect(maxRy - 180).toBeLessThan(10);

    const leftward = triggerFlip({ ...createFidgetState(), ry: -20, vy: -12 });
    expect(leftward.snapTarget).toBe(-180);
    expect(leftward.vy).toBeLessThan(0);
  });

  it('identifies front vs back faces across positive and negative rotations', () => {
    expect(isShowingBack(0)).toBe(false);
    expect(isShowingBack(180)).toBe(true);
    expect(isShowingBack(-180)).toBe(true);
    expect(isShowingBack(360)).toBe(false);
    expect(isShowingBack(540)).toBe(true);
  });
});
