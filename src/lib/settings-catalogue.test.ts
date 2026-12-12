import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFERENCES, SETTINGS_GROUPS } from './preferences-core';
import {
  SETTINGS_INDEX,
  SETTINGS_PAGES,
  groupSummary,
  isSettingsPageId,
  resizeTogether,
  searchSettings,
  settingsHref,
} from './settings-catalogue';

describe('settings catalogue', () => {
  it('has one page per preset group, plus Backup', () => {
    expect(SETTINGS_PAGES.map((page) => page.id)).toEqual([...SETTINGS_GROUPS, 'backup']);
    expect(isSettingsPageId('click')).toBe(true);
    expect(isSettingsPageId('look')).toBe(false);
    expect(settingsHref('sheet')).toBe('/settings/sheet');
    expect(settingsHref('sheet', 'lyric-size')).toBe('/settings/sheet#lyric-size');
  });

  it('gives every row a unique ID on its page', () => {
    const keys = SETTINGS_INDEX.map((entry) => `${entry.page}#${entry.id}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('finds settings by the words people use for them', () => {
    const ids = (query: string) => searchSettings(query).map((entry) => entry.id);
    expect(ids('')).toEqual([]);
    expect(ids('pedal')).toEqual(['pedals']);
    expect(ids('OLED')).toEqual(['true-black']);
    expect(ids('metronome loud')).toEqual(['volume']);
    expect(ids('click')).toContain('sound');
    // Labels that start with the query lead, so Enter opens the row people mean.
    expect(ids('count')[0]).toBe('count-in');
    expect(ids('volume')[0]).toBe('volume');
    expect(ids('aeroplane')).toEqual(['offline']);
    expect(ids('zzz')).toEqual([]);
  });

  it('summarises each page in a few words', () => {
    expect(groupSummary('sheet', DEFAULT_PREFERENCES)).toBe('Smart · 100%');
    expect(groupSummary('colours', { ...DEFAULT_PREFERENCES, oledBlack: true })).toBe(
      'Orchid · True black',
    );
    expect(groupSummary('click', DEFAULT_PREFERENCES)).toBe('Woodblock · 75%');
    expect(groupSummary('click', { ...DEFAULT_PREFERENCES, clickSound: 'silent' })).toBe('Silent');
    expect(groupSummary('new-songs', { ...DEFAULT_PREFERENCES, defaultMeter: '' })).toBe(
      'Search · No meter',
    );
    expect(groupSummary('home', DEFAULT_PREFERENCES)).toBe('Setlists first');
  });

  it('keeps the gap between chart and lyric size through a clamp', () => {
    // Chart 18, lyrics 16: slide to the smallest size and back again.
    let sizes = { chart: 18, lyric: 16, gap: -2 };
    for (const next of [16, 14, 16, 18]) {
      sizes = resizeTogether(sizes.chart, sizes.lyric, next, sizes.gap);
    }
    expect(sizes).toEqual({ chart: 18, lyric: 16, gap: -2 });
    // A size changed elsewhere sets a new gap.
    expect(resizeTogether(18, 24, 20, -2)).toEqual({ chart: 20, lyric: 26, gap: 6 });
  });
});
