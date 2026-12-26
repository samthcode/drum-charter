import { describe, expect, it } from 'vitest';
import { createSmoothClock } from './clock';

const FRAME = 1000 / 60;

/** Plays media whose own reports are stepped and late, and returns each frame's place. */
function run({
  seconds,
  rate = 1,
  step = 0.25,
  speed = 1,
}: {
  seconds: number;
  rate?: number;
  /** How far apart its reports are, in media seconds. */
  step?: number;
  /** How fast the media really goes against the page's clock. */
  speed?: number;
}) {
  const clock = createSmoothClock();
  clock.setRate(rate, 0);
  clock.start(0, 0);
  const places: { truth: number; read: number }[] = [];
  for (let now = 0; now < seconds * 1000; now += FRAME) {
    const truth = (now / 1000) * rate * speed;
    clock.observe(Math.floor(truth / step) * step, now);
    places.push({ truth, read: clock.read(now) });
  }
  return places;
}

describe('the smooth clock', () => {
  it.each([0.5, 0.75, 1])('moves evenly every frame at %s× while the media steps', (rate) => {
    const places = run({ seconds: 20, rate });
    const due = (FRAME / 1000) * rate;
    for (let i = 1; i < places.length; i++) {
      const moved = places[i].read - places[i - 1].read;
      expect(moved).toBeGreaterThan(due * 0.94);
      expect(moved).toBeLessThan(due * 1.06);
    }
  });

  it('stays with media that runs a little fast or slow', () => {
    for (const speed of [0.99, 1.01]) {
      const { truth, read } = run({ seconds: 120, speed, step: 0.02 }).at(-1)!;
      expect(Math.abs(truth - read)).toBeLessThan(0.05);
    }
  });

  it('goes straight to media that is somewhere else', () => {
    const clock = createSmoothClock();
    clock.start(0, 0);
    clock.observe(60, 100);
    expect(clock.read(100)).toBe(60);
  });

  it('snaps on a seek, and does not believe reports from before it', () => {
    const clock = createSmoothClock();
    clock.start(10, 0);
    clock.seek(90, 1000);
    expect(clock.read(1000)).toBe(90);
    clock.observe(11, 1050);
    expect(clock.read(1100)).toBeCloseTo(90.1, 3);
    clock.observe(90.12, 1120);
    expect(clock.read(1200)).toBeCloseTo(90.2, 1);
  });

  it('resumes at the seek target when buffering starts late', () => {
    const clock = createSmoothClock();
    clock.setRate(1.5, 0);
    clock.start(15, 0);
    clock.seek(17, 0);
    clock.observe(15, 200);
    clock.stop(300);
    clock.start(17, 700);
    expect(clock.read(700)).toBe(17);
  });

  it('holds still when stopped, and carries on from there without a jump', () => {
    const clock = createSmoothClock();
    clock.start(0, 0);
    clock.stop(2000);
    expect(clock.read(9000)).toBe(2);
    clock.start(2.05, 9000);
    expect(clock.read(9000)).toBe(2);
  });

  it('starts where it was sent, though the media still says where it was', () => {
    const clock = createSmoothClock();
    clock.start(40, 0);
    clock.stop(1000);
    clock.seek(8, 2000);
    clock.start(41, 2010);
    expect(clock.read(2010)).toBe(8);
    clock.observe(41, 2100);
    expect(clock.read(2110)).toBeCloseTo(8.1, 3);
    // Long after, it is believed.
    clock.stop(3000);
    clock.start(41, 9000);
    expect(clock.read(9000)).toBe(41);
  });

  it('says when it jumped, and not when it only leant', () => {
    const clock = createSmoothClock();
    clock.start(10, 0);
    expect(clock.observe(10.2, 100)).toBe(false);
    expect(clock.observe(2, 200)).toBe(true);
    expect(clock.read(200)).toBe(2);
  });

  it('can look back to an earlier moment than it has reached', () => {
    const clock = createSmoothClock();
    clock.start(0, 0);
    expect(clock.read(1000)).toBeCloseTo(1);
    expect(clock.read(990)).toBeCloseTo(0.99);
    expect(clock.read(1000)).toBeCloseTo(1);
  });
});
