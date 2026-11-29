import { describe, expect, it } from 'vitest';
import { sortCollection } from './collection-sort';

describe('collection sorting', () => {
  const items = [
    { name: 'Arrangement 10', updatedAt: '2024-01-01T00:00:00.000Z' },
    { name: 'Arrangement 2', updatedAt: '2025-01-01T00:00:00.000Z' },
    { name: 'Acoustic', updatedAt: '2023-01-01T00:00:00.000Z' },
  ];
  it('sorts names naturally in both directions without rewriting the source order', () => {
    expect(sortCollection(items, 'name-asc', (item) => item).map((item) => item.name)).toEqual([
      'Acoustic',
      'Arrangement 2',
      'Arrangement 10',
    ]);
    expect(sortCollection(items, 'name-desc', (item) => item).map((item) => item.name)).toEqual([
      'Arrangement 10',
      'Arrangement 2',
      'Acoustic',
    ]);
    expect(items[0].name).toBe('Arrangement 10');
    expect(sortCollection(items, 'original', (item) => item)).toEqual(items);
  });
  it('sorts by edit time independently of names and retains the original records', () => {
    const recent = sortCollection(items, 'edited-desc', (item) => item);
    expect(recent).toEqual([items[1], items[0], items[2]]);
    expect(recent[0]).toBe(items[1]);
    expect(sortCollection(items, 'edited-asc', (item) => item)).toEqual([
      items[2],
      items[0],
      items[1],
    ]);
  });
});
