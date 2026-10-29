import { describe, expect, it } from 'vitest';
import { reconcileLines } from './lines';
import { parseLyrics } from './sectioning';

describe('stable lyric IDs during section text edits', () => {
  it('keeps an existing cue attached when a new line is inserted before it', () => {
    const previous = parseLyrics('First line\nSelected cue\nLast line').lines;
    const edited = reconcileLines(previous, 'A new line\nFirst line\nSelected cue\nLast line');
    expect(edited.find((l) => l.text === 'Selected cue')!.id).toBe(previous[1].id);
    expect(edited[0].id).not.toBe(previous[0].id);
  });
  it('does not silently assign a removed cue ID to replacement words', () => {
    const previous = parseLyrics('First line\nSelected cue\nLast line').lines;
    const edited = reconcileLines(previous, 'First line\nCompletely different words\nLast line');
    expect(edited.some((l) => l.id === previous[1].id)).toBe(false);
    expect(edited[2].id).toBe(previous[2].id);
  });
  it('handles identical repeated lines as separate occurrences without collapsing them', () => {
    const previous = parseLyrics('Same line\nSame line\nEnding').lines;
    const edited = reconcileLines(previous, 'Same line\nSame line\nEnding');
    expect(edited.map((l) => l.id)).toEqual(previous.map((l) => l.id));
  });
  it('clears empty text and respects analysis input limits', () => {
    expect(reconcileLines(parseLyrics('Some text').lines, '')).toEqual([]);
    expect(() => reconcileLines([], 'a'.repeat(5001))).toThrow();
  });
});
