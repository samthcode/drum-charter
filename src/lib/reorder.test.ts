import { describe, expect, it } from 'vitest';
import { dragIndex, edgeScrollSpeed, rowShift } from './reorder';

const rows = (...heights: number[]) => {
  let top = 0;
  return heights.map((height) => {
    const row = { top, height };
    top += height;
    return row;
  });
};

describe('drag reordering', () => {
  const list = rows(50, 50, 50, 50);

  it('stays put until the leading edge passes the middle of a neighbour', () => {
    expect(dragIndex(list, 1, 50)).toBe(1);
    expect(dragIndex(list, 1, 74)).toBe(1);
    expect(dragIndex(list, 1, 76)).toBe(2);
    expect(dragIndex(list, 1, 26)).toBe(1);
    expect(dragIndex(list, 1, 24)).toBe(0);
  });

  it('reaches either end from anywhere in one drag', () => {
    expect(dragIndex(list, 0, 150)).toBe(3);
    expect(dragIndex(list, 3, 0)).toBe(0);
    expect(dragIndex(list, 3, -400)).toBe(0);
    expect(dragIndex(list, 0, 4000)).toBe(3);
  });

  it('never takes the place of a fixed row', () => {
    expect(dragIndex(list, 3, 0, 1)).toBe(1);
    expect(dragIndex(list, 1, -100, 1)).toBe(1);
  });

  it('handles rows of different heights', () => {
    const mixed = rows(40, 120, 60);
    expect(dragIndex(mixed, 0, 50)).toBe(0);
    expect(dragIndex(mixed, 0, 70)).toBe(1);
    expect(dragIndex(mixed, 2, 90)).toBe(1);
  });

  it('opens exactly the space the dragged row needs', () => {
    const mixed = [
      { top: 0, height: 40 },
      { top: 48, height: 100 },
      { top: 156, height: 40 },
    ];
    // The gap between rows travels with them.
    expect([0, 1, 2].map((i) => rowShift(mixed, i, 0, 2))).toEqual([0, -48, -48]);
    expect([0, 1, 2].map((i) => rowShift(mixed, i, 2, 0))).toEqual([48, 48, 0]);
    expect([0, 1, 2].map((i) => rowShift(mixed, i, 1, 1))).toEqual([0, 0, 0]);
  });
});

describe('edge scrolling', () => {
  it('rests in the middle and speeds up towards either edge', () => {
    expect(edgeScrollSpeed(300, 0, 600)).toBe(0);
    expect(edgeScrollSpeed(20, 0, 600)).toBeLessThan(edgeScrollSpeed(60, 0, 600));
    expect(edgeScrollSpeed(60, 0, 600)).toBeLessThan(0);
    expect(edgeScrollSpeed(560, 0, 600)).toBeGreaterThan(0);
    expect(edgeScrollSpeed(900, 0, 600)).toBe(edgeScrollSpeed(600, 0, 600));
  });

  it('keeps a still middle on a very short screen', () => {
    expect(edgeScrollSpeed(60, 0, 120)).toBe(0);
  });
});
