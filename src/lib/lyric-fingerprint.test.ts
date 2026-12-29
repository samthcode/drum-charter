import { describe, expect, it } from 'vitest';
import {
  alignHashes,
  decodeHashes,
  encodeHashes,
  lineHash,
  lineHashes,
  matchStrength,
} from './lyric-fingerprint';

const compare = (before: number[], after: number[]) =>
  matchStrength(before, after, alignHashes(before, after));

describe('line hashes', () => {
  it('stay the same from one release and device to the next', () => {
    // Shared charts carry these, so a change here orphans the ones already sent.
    expect(
      ['Morning on the road', 'Carry the light home', '♪', 'Ça ira, ÉTÉ'].map(lineHash),
    ).toEqual([12717, 31302, 46401, 41299]);
  });
  it('ignore case, punctuation and spacing but not words', () => {
    const hash = lineHash("Don't stop, the light");
    expect(lineHash('  DON’T stop  the light! ')).toBe(hash);
    expect(lineHash("Don't stop the lights")).not.toBe(hash);
    expect(lineHash('♪')).not.toBe(lineHash('…'));
  });
  it('spread over the whole range, so chance matches are as rare as two bytes allow', () => {
    const hashes = Array.from({ length: 20_000 }, (_, i) => lineHash(`Line number ${i}`));
    // 20,000 draws from 65,536 leave about 17,240 different values.
    expect(new Set(hashes).size).toBeGreaterThan(17_000);
  });
  it('pack into base64url at two bytes a line, and refuse anything else', () => {
    const hashes = [0, 1, 255, 256, 65535, 64250];
    const packed = encodeHashes(hashes);
    expect(packed).toMatch(/^[\w-]{16}$/);
    expect(decodeHashes(packed)).toEqual(hashes);
    expect(decodeHashes('')).toEqual([]);
    expect(decodeHashes('AAAA')).toBeNull();
    expect(decodeHashes('not base64!')).toBeNull();
  });
});

describe('alignment', () => {
  it('keeps every occurrence in place when the record is unchanged', () => {
    const lines = [1, 2, 3, 2, 3];
    expect(alignHashes(lines, [...lines])).toEqual({
      to: [0, 1, 2, 3, 4],
      same: [true, true, true, true, true],
    });
    expect(alignHashes([], [])).toEqual({ to: [], same: [] });
    expect(alignHashes(lines, [...lines, 4]).to).toEqual([0, 1, 2, 3, 4]);
    expect(alignHashes([...lines, 4], lines).to).toEqual([0, 1, 2, 3, 4, null]);
  });
  it('drops a missing repeat as a block instead of scattering it', () => {
    const chorus = [7, 8, 9];
    const before = [1, 2, ...chorus, ...chorus, 3, 4];
    const { to } = alignHashes(before, [1, 2, ...chorus, 3, 4]);
    expect(to.filter((line) => line === null)).toHaveLength(3);
    const first = to.slice(2, 5);
    const second = to.slice(5, 8);
    expect([first, second]).toContainEqual([2, 3, 4]);
    expect([first, second]).toContainEqual([null, null, null]);
  });
  it('pairs one or two changed lines between the same neighbours, and never a longer passage', () => {
    expect(alignHashes([1, 2, 3, 4], [1, 20, 30, 4])).toEqual({
      to: [0, 1, 2, 3],
      same: [true, false, false, true],
    });
    expect(alignHashes([1, 2, 3, 4, 5], [1, 20, 30, 40, 5]).to).toEqual([0, null, null, null, 4]);
    expect(alignHashes([1, 2, 3], [1, 20, 21, 3]).to).toEqual([0, null, 3]);
  });
});

describe('confidence', () => {
  it('needs three quarters of both lyrics', () => {
    const song = Array.from({ length: 20 }, (_, i) => i);
    expect(compare(song, [...song.slice(0, 15), 91, 92, 93, 94, 95]).confident).toBe(true);
    expect(compare(song, [...song.slice(0, 14), 91, 92, 93, 94, 95, 96]).confident).toBe(false);
    // Every line is there, but as a small part of something else.
    expect(compare(song, [...song, ...song.map((i) => i + 100)]).confident).toBe(false);
  });
  it('wants at least three different lines in common, or both lyrics identical', () => {
    expect(compare([1, 2, 3], [1, 2, 3]).confident).toBe(true);
    expect(compare([1, 2, 3], [1, 2, 4]).confident).toBe(false);
    expect(compare([1, 2, 3], [1, 2, 3, 4]).confident).toBe(true);
    expect(compare([1], [1]).confident).toBe(false);
    expect(compare([], []).confident).toBe(false);
  });
  it('is not taken in by one line repeated', () => {
    const chant = Array<number>(30).fill(5);
    expect(compare(chant, chant).confident).toBe(false);
    const other = (from: number) => [...chant, ...Array.from({ length: 8 }, (_, i) => from + i)];
    expect(compare(other(100), other(200)).ratio).toBeGreaterThan(0.75);
    expect(compare(other(100), other(200)).confident).toBe(false);
  });
  it('compares lyrics by their words', () => {
    const lines = (...text: string[]) => lineHashes(text.map((line) => ({ text: line })));
    expect(
      compare(lines('One day', 'Two roads', 'Three'), lines('one day!', 'Two roads', 'THREE')),
    ).toEqual({ ratio: 1, confident: true });
  });
});
