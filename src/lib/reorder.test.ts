import { describe, expect, it } from 'vitest';
import { gapAt, gapTarget } from './reorder';

describe('drag reorder gaps', () => {
  const order = ['a', 'b', 'c', 'd'];

  it('picks the gap above a row over its top half and below it over its bottom half', () => {
    expect(gapAt(2, 100, 50, 110)).toBe(2);
    expect(gapAt(2, 100, 50, 140)).toBe(3);
  });

  // The target is the row whose place the item takes (`reorderSetlist` and
  // `moveListenProvider` move it to that row's index), so it lands in the gap.
  it('slots the item into the gap, between the rows either side of it', () => {
    expect(gapTarget(order, 'd', 1)).toBe('b'); // a, d, b, c
    expect(gapTarget(order, 'd', 0)).toBe('a'); // d, a, b, c
    expect(gapTarget(order, 'a', 2)).toBe('b'); // b, a, c, d
    expect(gapTarget(order, 'a', 4)).toBe('d'); // b, c, d, a
    expect(gapTarget(order, 'b', 3)).toBe('c'); // a, c, b, d
  });

  it('leaves the item where it is in the gaps either side of it', () => {
    expect(gapTarget(order, 'b', 1)).toBeNull();
    expect(gapTarget(order, 'b', 2)).toBeNull();
    expect(gapTarget(order, 'z', 0)).toBeNull();
  });
});
