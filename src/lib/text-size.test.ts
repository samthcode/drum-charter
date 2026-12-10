import { describe, expect, it } from 'vitest';
import {
  clampTextSize,
  formatTextSizeValue,
  scrubSizeFromDelta,
  textSizeValueText,
} from './text-size';

describe('text size scrub and formatting', () => {
  it('maps horizontal pointer deltas across the 14–30 range with clamping', () => {
    expect(scrubSizeFromDelta(18, 0)).toBe(18);
    expect(scrubSizeFromDelta(18, 22, 11)).toBe(20);
    expect(scrubSizeFromDelta(18, -33, 11)).toBe(15);
    expect(scrubSizeFromDelta(18, 500, 11)).toBe(30);
    expect(scrubSizeFromDelta(18, -500, 11)).toBe(14);
    expect(clampTextSize(10)).toBe(14);
    expect(clampTextSize(40)).toBe(30);
  });

  it('formats chart scale as a percentage of 18 and lyric size in pixels, visibly and spoken', () => {
    expect(formatTextSizeValue(18, true)).toBe('100%');
    expect(formatTextSizeValue(27, true)).toBe('150%');
    expect(formatTextSizeValue(14, false)).toBe('14px');
    expect(textSizeValueText(27, true)).toBe('150 percent');
    expect(textSizeValueText(14, false)).toBe('14 pixels');
  });
});
