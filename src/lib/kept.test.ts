import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepCopy, keepCopyOver, listCopies } from './kept';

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

describe('keeping a copy over those of a lesser kind', () => {
  beforeEach(() => {
    expect(keepCopy('score:new', copy(3, 200))).toBe(true);
    expect(keepCopy('score:old', copy(1, 200))).toBe(true);
    expect(keepCopy('score:mid', copy(2, 200))).toBe(true);
  });

  it('leaves them alone while there is room', () => {
    expect(keepCopyOver('score:', 'library:a', copy(4, 100))).toBe(true);
    expect(days('score:')).toEqual(['3', '2', '1']);
  });

  it('makes only the room it needs, oldest first and any that cannot be read before those', () => {
    items.set('score:torn', '{"at":"2026');
    expect(keepCopyOver('score:', 'library:a', copy(4, 400))).toBe(true);
    expect(days('score:')).toEqual(['3', '2']);
    expect(items.has('score:torn')).toBe(false);
    expect(days('library:')).toEqual(['4']);
  });

  it('puts them back if it cannot fit, with its own earlier copy still there', () => {
    expect(keepCopyOver('score:', 'library:a', copy(4, 50))).toBe(true);
    expect(keepCopyOver('score:', 'library:a', copy(5, 2000))).toBe(false);
    expect(days('score:')).toEqual(['3', '2', '1']);
    expect(days('library:')).toEqual(['4']);
  });

  it('gives up quietly where storage is blocked', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(keepCopyOver('score:', 'library:a', copy(4, 50))).toBe(false);
  });
});
