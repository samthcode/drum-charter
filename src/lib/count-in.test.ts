import { describe, expect, it } from 'vitest';
import {
  beatsPerBar,
  callBeats,
  countInBeatLabel,
  countInBeatSounds,
  maxCountInBeats,
} from './count-in';

describe('beatsPerBar', () => {
  it('parses standard and compound time signatures', () => {
    expect(beatsPerBar('4/4')).toBe(4);
    expect(beatsPerBar('3/4')).toBe(3);
    expect(beatsPerBar('6/8')).toBe(6);
    expect(beatsPerBar('12/8')).toBe(12);
    expect(beatsPerBar('5/4')).toBe(5);
    expect(beatsPerBar('7/8')).toBe(7);
    expect(beatsPerBar(' 3/4 ')).toBe(3);
    expect(beatsPerBar('1/4')).toBe(1);
    expect(beatsPerBar('16/16')).toBe(16);
  });

  it('falls back to 4 for empty, undefined, or malformed meters', () => {
    expect(beatsPerBar()).toBe(4);
    expect(beatsPerBar('')).toBe(4);
    expect(beatsPerBar('   ')).toBe(4);
    expect(beatsPerBar('0/4')).toBe(4);
    expect(beatsPerBar('17/4')).toBe(4);
    expect(beatsPerBar('-3/4')).toBe(4);
    expect(beatsPerBar('4')).toBe(4);
    expect(beatsPerBar('4/4/4')).toBe(4);
    expect(beatsPerBar('common')).toBe(4);
  });
});

describe('maxCountInBeats', () => {
  it('calculates 1-bar and 2-bar beat limits across meters', () => {
    expect(maxCountInBeats('1bar', '4/4')).toBe(4);
    expect(maxCountInBeats('2bars', '4/4')).toBe(8);

    expect(maxCountInBeats('1bar', '3/4')).toBe(3);
    expect(maxCountInBeats('2bars', '3/4')).toBe(6);

    expect(maxCountInBeats('1bar', '6/8')).toBe(6);
    expect(maxCountInBeats('2bars', '6/8')).toBe(12);

    expect(maxCountInBeats('1bar', '12/8')).toBe(12);
    expect(maxCountInBeats('2bars', '12/8')).toBe(24);
  });

  it('returns null for continuous count-in regardless of meter', () => {
    expect(maxCountInBeats('continuous', '4/4')).toBeNull();
    expect(maxCountInBeats('continuous', '3/4')).toBeNull();
    expect(maxCountInBeats('continuous', '6/8')).toBeNull();
    expect(maxCountInBeats('continuous', '')).toBeNull();
  });

  it('uses fallback 4-beat bar when meter is empty or invalid', () => {
    expect(maxCountInBeats('1bar', '')).toBe(4);
    expect(maxCountInBeats('2bars', undefined)).toBe(8);
    expect(maxCountInBeats('1bar', 'bad')).toBe(4);
    expect(maxCountInBeats('2bars', '99/4')).toBe(8);
  });
});

describe('called count-in (1 … 2 … 1 2 3 4)', () => {
  it('lasts two bars', () => {
    expect(maxCountInBeats('call', '4/4')).toBe(8);
    expect(maxCountInBeats('call', '3/4')).toBe(6);
  });

  it('calls beat one and the middle of an even bar, or only beat one in an odd bar', () => {
    expect(callBeats('4/4')).toEqual([0, 2]);
    expect(callBeats('6/8')).toEqual([0, 3]);
    expect(callBeats('3/4')).toEqual([0]);
    expect(callBeats('2/4')).toEqual([0]);
  });

  it('rests between the calls, then sounds every beat of the second bar', () => {
    const sounds = Array.from({ length: 8 }, (_, i) => countInBeatSounds('call', i, '4/4'));
    expect(sounds).toEqual([true, false, true, false, true, true, true, true]);
    expect(countInBeatSounds('1bar', 1, '4/4')).toBe(true);
  });

  it('reads 1 … 2 … 1 2 3 4', () => {
    const labels = Array.from({ length: 8 }, (_, i) => countInBeatLabel('call', i, '4/4'));
    expect(labels).toEqual([1, 1, 2, 2, 1, 2, 3, 4]);
    expect(countInBeatLabel('2bars', 5, '4/4')).toBe(2);
  });
});
