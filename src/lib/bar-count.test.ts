import { describe, expect, it } from 'vitest';
import { parseBarCount, sectionBars } from './bar-count';

describe('written bar counts', () => {
  it.each([
    ['8+8+4', 20],
    ['8 + 8 + 4', 20],
    ['4x2', 8],
    ['8 x 3', 24],
    ['8 × 3', 24],
    ['2 x (4+4)', 16],
    ['(4+4) x 2', 16],
    ['8 (x2)', 16],
    ['8 + 4x2', 16],
    ['14 + 2 stop', 16],
    ['4+4 (rpt)', 8],
    ['16 bars', 16],
    ['8 bars + 2 bars', 10],
    ['8 & 4', 12],
    ['8 half-time', 8],
    ['16 (8+8)', 16],
    ['stop 2 + 14', 16],
    ['14+[2 stop reintro]', 16],
    ['8 plus 8', 16],
    ['8 double kick', 8],
    ['8 double-time', 8],
    ['4x2 + 8', 16],
  ])('reads %s as %i', (text, bars) => {
    expect(parseBarCount(text)).toBe(bars);
  });

  it.each([
    '',
    'vamp',
    '8-16',
    '8–16',
    '8 or 16',
    '8 twice',
    'eight plus 8',
    '8 plus two',
    '8 plus',
    '8 except last',
    '8 skip last',
    '8 without the last',
    '8 double',
    '8 triple',
    '8 less 1',
    '4 x 2 + 8',
    '8 x',
    'x2',
    '8+',
    '~8',
    '8?',
    '8ish',
    '7.5',
    '8½',
    '8 8',
    '8+8 x2',
    '4 + 2 beats',
    '3/4',
    '16 (8+4)',
    'V1',
    '0',
    '99999',
    '((8)',
  ])('leaves %j unknown', (text) => {
    expect(parseBarCount(text)).toBeNull();
  });

  it('prefers the written count to a stale stored number', () => {
    expect(sectionBars({ bars: 8, expression: '8+8+4' })).toBe(20);
    expect(sectionBars({ bars: 8, expression: 'vamp' })).toBeNull();
    expect(sectionBars({ bars: 8 })).toBe(8);
    expect(sectionBars({ bars: null, cue: true, expression: '2 bar stop' })).toBeNull();
  });
});
