import { describe, expect, it } from 'vitest';
import { agoLabel, dateLabel, dayLabel } from './dates';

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

  it('counts minutes, then hours, then names the day', () => {
    const at = (...parts: [number, number, number, number, number]) =>
      agoLabel(new Date(...parts).toISOString(), today);
    expect(at(2026, 11, 23, 9, 0)).toBe('just now');
    expect(at(2026, 11, 23, 8, 59)).toBe('1 minute ago');
    expect(at(2026, 11, 23, 8, 48)).toBe('12 minutes ago');
    expect(at(2026, 11, 22, 23, 0)).toBe('10 hours ago');
    expect(at(2026, 11, 22, 8, 0)).toBe('yesterday');
    expect(at(2026, 11, 20, 9, 0)).toBe('on 20 Dec');
    // A clock put back since leaves the date ahead of now.
    expect(at(2026, 11, 23, 11, 0)).toBe('just now');
    expect(agoLabel('nonsense', today)).toBe('');
  });
});
