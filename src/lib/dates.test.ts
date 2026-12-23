import { describe, expect, it } from 'vitest';
import { dateLabel, dayLabel } from './dates';

describe('dates', () => {
  const today = new Date(2026, 11, 23, 9);
  const on = (...parts: [number, number, number, number?]) => new Date(...parts).toISOString();

  it('names recent days by calendar day, not by elapsed hours', () => {
    expect(dayLabel(on(2026, 11, 23, 0), today)).toBe('today');
    expect(dayLabel(on(2026, 11, 22, 23), today)).toBe('yesterday');
    expect(dayLabel(on(2026, 11, 21, 23), today)).toBe('21 Dec');
  });

  it('adds the year once it differs, and never shows an invalid date', () => {
    expect(dayLabel(on(2025, 11, 23), today)).toBe('23 Dec 2025');
    expect(dateLabel(on(2026, 2, 3))).toBe('3 Mar 2026');
    expect(dayLabel('nonsense', today)).toBe('');
    expect(dateLabel('')).toBe('');
  });
});
