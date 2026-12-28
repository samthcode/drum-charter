import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearCopies, dropCopy, keepCopy, listCopies } from './kept';

const ROOM = 1000;
let items: Map<string, string>;
beforeEach(() => {
  items = new Map();
  const used = () => [...items].reduce((sum, [key, text]) => sum + key.length + text.length, 0);
  vi.stubGlobal('localStorage', {
    get length() {
      return items.size;
    },
    key: (index: number) => [...items.keys()][index] ?? null,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      const before = items.get(key);
      items.set(key, value);
      if (used() <= ROOM) return;
      if (before === undefined) items.delete(key);
      else items.set(key, before);
      throw new DOMException('Full', 'QuotaExceededError');
    },
    removeItem: (key: string) => void items.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

const copy = (day: number, size: number) => ({ at: `2026-01-0${day}`, text: 'x'.repeat(size) });
const days = (prefix: string) => listCopies(prefix).map(({ at }) => at.slice(-1));

describe('keeping copies in localStorage', () => {
  it('lists newest first, ignores torn entries, and clears by prefix', () => {
    expect(keepCopy('library:old', copy(1, 50))).toBe(true);
    expect(keepCopy('library:new', copy(3, 50))).toBe(true);
    expect(keepCopy('library:mid', copy(2, 50))).toBe(true);
    items.set('library:torn', '{"at":"2026');
    expect(days('library:')).toEqual(['3', '2', '1']);
    dropCopy('library:mid');
    expect(days('library:')).toEqual(['3', '1']);
    clearCopies('library:');
    expect(items.size).toBe(0);
  });

  it('keeps an earlier copy if an update overflows storage and gives up quietly if blocked', () => {
    expect(keepCopy('library:a', copy(4, 50))).toBe(true);
    expect(keepCopy('library:a', copy(5, 2000))).toBe(false);
    expect(days('library:')).toEqual(['4']);
    vi.stubGlobal('localStorage', undefined);
    expect(keepCopy('library:b', copy(6, 50))).toBe(false);
    expect(listCopies('library:')).toEqual([]);
  });
});
