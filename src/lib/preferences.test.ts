import { afterEach, describe, expect, it, vi } from 'vitest';
import { EXTRA_SONG_SORTS, SONG_SORTS } from './collection-sort';
import { createDemo } from './demo';
import { BackupSchema, emptyLibrary, newChart, newSection, newSong } from './model';
import {
  activePreset,
  DEFAULT_BACKUP_HEALTH,
  DEFAULT_PREFERENCES,
  formatKeyCode,
  isBackupReminderDue,
  mergePresets,
  nextPreset,
  HOME_ORDER_MIGRATION_KEY,
  parsePreferences,
  parsePresets,
  PREFS_STORAGE_KEY,
  PreferencesSchema,
  presetInUse,
  presetValues,
  readPreferences,
  resetPreferences,
  restorePreset,
  SETTINGS_GROUPS,
  SETTINGS_GROUP_KEYS,
  undoReset,
  MAX_PRESETS,
  type BackupHealth,
  type SettingsPreset,
} from './preferences';
import { preferredView, sheetHighlight, sheetLabel } from './sheet';
import { createBackup, parseBackup } from './storage';
import { detectTapBpm, emptyTapTempo, recordTempoTap } from './tap-tempo';

const DAY_MS = 24 * 60 * 60 * 1000;

const tapsAt = (intervalMs: number, count: number, start = 1000) =>
  Array.from({ length: count }, (_, i) => start + i * intervalMs);

describe('PreferencesSchema', () => {
  it('parses an empty object into the expected defaults', () => {
    expect(PreferencesSchema.parse({})).toEqual(DEFAULT_PREFERENCES);
  });

  it('supports partial parsing while filling missing fields with defaults', () => {
    const parsed = PreferencesSchema.parse({
      oledBlack: true,
      defaultChartScale: 24,
      homeOrder: 'pinned-first',
      pinnedSetlistId: 'setlist-1',
      tapCount: 8,
    });
    expect(parsed.oledBlack).toBe(true);
    expect(parsed.defaultChartScale).toBe(24);
    expect(parsed.homeOrder).toBe('pinned-first');
    expect(parsed.pinnedSetlistId).toBe('setlist-1');
    expect(parsed.tapCount).toBe(8);
    expect(parsed.defaultLyricSize).toBe(DEFAULT_PREFERENCES.defaultLyricSize);
    expect(parsed.searchProvider).toBe(DEFAULT_PREFERENCES.searchProvider);
  });

  it('rejects out-of-bounds sizes, volumes, and invalid enum or literal values', () => {
    expect(PreferencesSchema.safeParse({ defaultChartScale: 13 }).success).toBe(false);
    expect(PreferencesSchema.safeParse({ defaultChartScale: 31 }).success).toBe(false);
    expect(PreferencesSchema.safeParse({ defaultChartScale: 18.5 }).success).toBe(false);
    expect(PreferencesSchema.safeParse({ defaultLyricSize: 12 }).success).toBe(false);
    expect(PreferencesSchema.safeParse({ defaultLyricSize: 32 }).success).toBe(false);
    expect(PreferencesSchema.safeParse({ defaultSheetMusicScale: 39 }).success).toBe(false);
    expect(PreferencesSchema.safeParse({ defaultSheetMusicScale: 121 }).success).toBe(false);
    expect(PreferencesSchema.safeParse({ defaultSheetMusicScale: 75.5 }).success).toBe(false);
    expect(PreferencesSchema.parse({ defaultSheetMusicScale: 70 }).defaultSheetMusicScale).toBe(70);
    expect(parsePreferences({ defaultSheetMusicScale: 65 }).defaultSheetMusicScale).toBe(65);
    expect(parsePreferences({ defaultSheetMusicScale: 20 }).defaultSheetMusicScale).toBe(100);
    expect(SETTINGS_GROUP_KEYS.sheet).toContain('defaultSheetMusicScale');
    expect(PreferencesSchema.safeParse({ clickLevel: -41 }).success).toBe(false);
    expect(PreferencesSchema.safeParse({ clickLevel: 7 }).success).toBe(false);
    expect(PreferencesSchema.safeParse({ tapCount: 5 }).success).toBe(false);
    expect(PreferencesSchema.safeParse({ recentRows: 5 }).success).toBe(false);
    // A song count saved before Recent Songs counted rows becomes rows, in backups and storage.
    expect(PreferencesSchema.parse({ recentLimit: 12 }).recentRows).toBe(4);
    expect(PreferencesSchema.parse({ recentLimit: 8 }).recentRows).toBe(3);
    expect(PreferencesSchema.parse({ recentLimit: 10 }).recentRows).toBe(2);
    expect(PreferencesSchema.parse({ recentLimit: 12, recentRows: 3 }).recentRows).toBe(3);
    expect(parsePreferences({ recentLimit: 8 }).recentRows).toBe(3);
    expect(parsePreferences({ recentLimit: 5 }).recentRows).toBe(2);
    expect(PreferencesSchema.safeParse({ searchProvider: 'spotify' }).success).toBe(false);
    expect(PreferencesSchema.safeParse({ chartDensity: 'dense' }).success).toBe(false);
    // Older backups have no paste setting, so both parsers fill in Overwrite.
    expect(PreferencesSchema.safeParse({ drumPasteMode: 'merge' }).success).toBe(false);
    for (const read of [PreferencesSchema.parse, parsePreferences]) {
      expect(read({}).drumPasteMode).toBe('overwrite');
      expect(read({ drumPasteMode: 'new-bar' }).drumPasteMode).toBe('new-bar');
    }
    expect(parsePreferences({ drumPasteMode: 'merge' }).drumPasteMode).toBe('overwrite');
    expect(SETTINGS_GROUP_KEYS.sheet).toContain('drumPasteMode');
    expect(PreferencesSchema.safeParse({ listenProvider: 'napster' }).success).toBe(false);
    expect(PreferencesSchema.parse({ listenProvider: 'spotify' }).listenProvider).toBe('spotify');
    expect(parsePreferences({ listenProvider: 'tidal' }).listenProvider).toBe('tidal');
    expect(parsePreferences({ listenProvider: 'napster' }).listenProvider).toBe('apple-music');
    // Chosen services survive a backup in order; one saved before they existed shows them all.
    for (const read of [PreferencesSchema.parse, parsePreferences]) {
      expect(read({ listenProviders: ['tidal', 'napster', 'spotify'] }).listenProviders).toEqual([
        'tidal',
        'spotify',
      ]);
      expect(read({}).listenProviders).toHaveLength(8);
    }
    expect(PreferencesSchema.parse({ chartDensity: 'compact' }).chartDensity).toBe('compact');
    // The localStorage parser keeps a saved choice and falls back to Standard otherwise.
    expect(parsePreferences({}).homeOrder).toBe('setlists-first');
    expect(parsePreferences({ homeOrder: 'songs-first' }).homeOrder).toBe('songs-first');
    expect(parsePreferences({ chartDensity: 'compact' }).chartDensity).toBe('compact');
    expect(parsePreferences({ chartDensity: 'dense' }).chartDensity).toBe('standard');
    expect(parsePreferences({}).chartDensity).toBe('standard');

    // Boundary valid values
    expect(
      PreferencesSchema.safeParse({
        defaultChartScale: 14,
        defaultLyricSize: 30,
        clickLevel: -12,
        tapCount: 3,
        recentRows: 4,
      }).success,
    ).toBe(true);
  });
});

describe('the lyric notice', () => {
  it('counts as unseen until accepted, and stays accepted through storage and backups', () => {
    for (const parse of [parsePreferences, (input: unknown) => PreferencesSchema.parse(input)]) {
      expect(parse({}).lyricsNoticeSeen).toBe(false);
      const accepted = { ...DEFAULT_PREFERENCES, lyricsNoticeSeen: true };
      expect(parse(JSON.parse(JSON.stringify(accepted))).lyricsNoticeSeen).toBe(true);
    }
    expect(parsePreferences({ lyricsNoticeSeen: 'yes' }).lyricsNoticeSeen).toBe(false);
  });

  it('never belongs to a settings preset', () => {
    const accepted = { ...DEFAULT_PREFERENCES, lyricsNoticeSeen: true };
    expect(presetValues(accepted, SETTINGS_GROUPS)).not.toHaveProperty('lyricsNoticeSeen');
  });
});

describe('settings presets', () => {
  const darkStage = (prefs = DEFAULT_PREFERENCES): SettingsPreset => ({
    id: 'dark',
    name: 'Dark stage',
    groups: ['colours', 'click'],
    values: presetValues(prefs, ['colours', 'click']),
  });

  it('saves only the chosen pages and knows when it is in use', () => {
    const tuned = { ...DEFAULT_PREFERENCES, oledBlack: true, clickSound: 'rim' as const };
    const preset = darkStage(tuned);
    expect(Object.keys(preset.values).sort()).toEqual(
      [...SETTINGS_GROUP_KEYS.colours, ...SETTINGS_GROUP_KEYS.click].sort(),
    );
    expect(preset.values).not.toHaveProperty('defaultChartScale');
    expect(presetValues({ ...tuned, timingInspector: true }, ['sheet'])).not.toHaveProperty(
      'timingInspector',
    );

    const withPreset = { ...tuned, presets: [preset] };
    expect(activePreset(withPreset)?.id).toBe('dark');
    // Settings outside the preset's pages do not stop it being in use.
    expect(activePreset({ ...withPreset, defaultChartScale: 26 })?.id).toBe('dark');
    expect(activePreset({ ...withPreset, oledBlack: false })).toBeNull();
  });

  it('parses stored presets defensively and keeps them through a reset', () => {
    const presets = [
      { id: 'a', name: '  Loud room ', groups: ['click', 'nope'], values: { clickLevel: 6 } },
      { id: 'a', name: 'Duplicate id', groups: ['click'], values: {} },
      { id: 'b', name: '', groups: ['click'], values: {} },
      { id: 'c', name: 'No pages', groups: [], values: {} },
      {
        id: 'd',
        name: 'Bad value',
        groups: ['click'],
        values: { clickLevel: 400, clickSound: 'rim', oops: 1 },
      },
      { id: 'e', name: 'Only bad', groups: ['click'], values: { clickLevel: 400 } },
    ];
    // A backup with odd presets still restores; the presets are tidied as they load.
    expect(PreferencesSchema.safeParse({ presets }).success).toBe(true);
    const stored = parsePreferences({ presets });
    expect(stored.presets.map((preset) => preset.name)).toEqual(['Loud room', 'Bad value']);
    expect(stored.presets[0]).toMatchObject({ groups: ['click'], values: { clickLevel: 6 } });
    // An invalid value is dropped rather than kept as the default it would parse to.
    expect(stored.presets[1].values).toEqual({ clickSound: 'rim' });

    const reset = resetPreferences({ ...stored, oledBlack: true });
    expect(reset.oledBlack).toBe(false);
    expect(reset.presets).toEqual(stored.presets);
  });

  it('reads volumes saved before the mixer as levels, in presets too', () => {
    const playback = { volume: 40, levels: { snare: 3 } };
    const old = { clickVolume: 38, playback };
    const levels = { snare: 3, drums: -12 };
    const click = { id: 'a', name: 'Old', groups: ['click', 'sounds'], values: old };
    for (const parsed of [
      parsePreferences({ ...old, presets: [click] }),
      PreferencesSchema.parse({ ...old, presets: [click] }),
    ]) {
      expect(parsed.clickLevel).toBe(-6);
      expect(parsed.playback.levels).toEqual(levels);
      expect(parsed.presets[0].values).toMatchObject({ clickLevel: -6, playback: { levels } });
      expect(presetInUse(parsed, parsed.presets[0])).toBe(true);
    }
    expect(parsePreferences({ clickVolume: 75, playback: { volume: 80 } })).toMatchObject({
      clickLevel: 0,
      playback: { levels: {} },
    });
  });

  it('steps from the preset last applied while several are in use', () => {
    const sheet = (id: string, size: number): SettingsPreset => ({
      id,
      name: id,
      groups: ['sheet'],
      values: { ...presetValues(DEFAULT_PREFERENCES, ['sheet']), defaultChartScale: size },
    });
    const click: SettingsPreset = {
      id: 'b',
      name: 'b',
      groups: ['click'],
      values: presetValues(DEFAULT_PREFERENCES, ['click']),
    };
    // A (sheet) and B (click) are both in use; C (sheet) is not.
    const prefs = { ...DEFAULT_PREFERENCES, presets: [sheet('a', 18), click, sheet('c', 24)] };
    expect(activePreset(prefs)?.id).toBe('a');
    expect(activePreset(prefs, 'b')?.id).toBe('b');
    expect(nextPreset(prefs, null, 1)?.id).toBe('b');
    expect(nextPreset(prefs, 'b', 1)?.id).toBe('c');
    expect(nextPreset(prefs, 'b', -1)?.id).toBe('a');
    // A preset no longer in use stops leading.
    expect(nextPreset({ ...prefs, clickLevel: -30 }, 'b', 1)?.id).toBe('b');
    expect(nextPreset({ ...DEFAULT_PREFERENCES, presets: [] }, null, 1)).toBeNull();
  });

  it('adds restored presets beside the device’s own, skipping known IDs, up to the limit', () => {
    const preset = (id: string): SettingsPreset => ({
      id,
      name: id,
      groups: ['click'],
      values: { clickLevel: -6 },
    });
    const own = [preset('a'), preset('b')];
    expect(mergePresets(own, [preset('b'), preset('c')])).toEqual({
      presets: [preset('a'), preset('b'), preset('c')],
      dropped: 0,
    });
    const many = Array.from({ length: 12 }, (_, index) => preset(`n${index}`));
    const merged = mergePresets(own, many);
    expect(merged.presets).toHaveLength(12);
    expect(merged.presets.slice(0, 2)).toEqual(own);
    expect(merged.dropped).toBe(2);
    // A different preset with a name already used here gets a number.
    const clash = { ...preset('z'), name: 'A' };
    expect(mergePresets(own, [clash]).presets[2].name).toBe('A (2)');
  });

  it('undoes a deleted preset in its old place, keeping presets saved since', () => {
    const preset = (id: string): SettingsPreset => ({
      id,
      name: id,
      groups: ['click'],
      values: { clickLevel: -6 },
    });
    // b was deleted from [a, b, c], then d was saved.
    const ids = (list: SettingsPreset[]) => list.map((item) => item.id);
    expect(ids(restorePreset([preset('a'), preset('c'), preset('d')], preset('b'), 1))).toEqual([
      'a',
      'b',
      'c',
      'd',
    ]);
    // Already back: nothing doubles up.
    expect(ids(restorePreset([preset('a'), preset('b')], preset('b'), 1))).toEqual(['a', 'b']);
    // A list filled up since stays at the limit.
    const full = Array.from({ length: MAX_PRESETS }, (_, index) => preset(`f${index}`));
    expect(restorePreset(full, preset('b'), 1)).toEqual(full);
  });

  it('undoes a reset without dropping presets saved since', () => {
    const before = { ...DEFAULT_PREFERENCES, oledBlack: true, presets: [] };
    const saved: SettingsPreset = {
      id: 'new',
      name: 'New',
      groups: ['click'],
      values: { clickLevel: -6 },
    };
    const current = { ...resetPreferences(before), presets: [saved] };
    const undone = undoReset(before, current);
    expect(undone.oledBlack).toBe(true);
    expect(undone.presets).toEqual([saved]);
  });

  it('reads removed settings from older backups without failing', () => {
    const legacy = PreferencesSchema.parse({
      defaultView: 'last',
      defaultBeatUnit: 'eighth',
      barSuggestions: ['8', '16'],
      editInputType: 'quick',
      oledBlack: true,
    });
    expect(legacy.defaultView).toBe('smart');
    expect(legacy.oledBlack).toBe(true);
    expect(legacy).not.toHaveProperty('defaultBeatUnit');
    expect(legacy).not.toHaveProperty('barSuggestions');
    expect(legacy).not.toHaveProperty('editInputType');
    expect(parsePreferences({ defaultView: 'last' }).defaultView).toBe('smart');
    // Presets that are not even a list never block a backup.
    expect(PreferencesSchema.parse({ presets: null }).presets).toEqual([]);
    expect(PreferencesSchema.parse({ presets: { a: 1 } }).presets).toEqual([]);
  });

  it('reads a Continuous count-in as Call-in with the click kept going during Play', () => {
    for (const read of [
      (input: unknown) => PreferencesSchema.parse(input),
      (input: unknown) => parsePreferences(input),
    ]) {
      const legacy = read({ countInLength: 'continuous' });
      expect(legacy.countInLength).toBe('call');
      expect(legacy.playClick).toBe(true);
      // A choice made since wins.
      expect(read({ countInLength: 'continuous', playClick: false }).playClick).toBe(false);
      expect(read({ countInLength: 'none' }).countInLength).toBe('none');
      expect(read({}).playClick).toBe(false);
    }
    const [preset] = parsePresets([
      { id: 'p', name: 'Old', groups: ['click'], values: { countInLength: 'continuous' } },
    ]);
    expect(preset.values).toEqual({ countInLength: 'call', playClick: true });
  });
});

describe('isBackupReminderDue', () => {
  const now = Date.parse('2026-06-15T12:00:00.000Z');

  it('returns false when library has no data or reminder is set to never', () => {
    const busyHealth: BackupHealth = {
      lastBackupAt: null,
      editsSinceBackup: 25,
      dismissedAt: null,
    };
    expect(isBackupReminderDue({ backupReminder: 'edits10' }, busyHealth, false, now).due).toBe(
      false,
    );
    expect(isBackupReminderDue({ backupReminder: 'never' }, busyHealth, true, now).due).toBe(false);
  });

  it('triggers edits10 only at 10 or more edits since backup', () => {
    const nine: BackupHealth = { lastBackupAt: null, editsSinceBackup: 9, dismissedAt: null };
    const ten: BackupHealth = { lastBackupAt: null, editsSinceBackup: 10, dismissedAt: null };

    expect(isBackupReminderDue({ backupReminder: 'edits10' }, nine, true, now).due).toBe(false);
    const due = isBackupReminderDue({ backupReminder: 'edits10' }, ten, true, now);
    expect(due.due).toBe(true);
    expect(due.reason).toContain('10');
  });

  it('triggers monthly when never backed up after 5 edits or after 30 days with edits', () => {
    const fewEdits: BackupHealth = { lastBackupAt: null, editsSinceBackup: 4, dismissedAt: null };
    expect(isBackupReminderDue({ backupReminder: 'monthly' }, fewEdits, true, now).due).toBe(false);

    const fiveEdits: BackupHealth = { lastBackupAt: null, editsSinceBackup: 5, dismissedAt: null };
    const firstBackup = isBackupReminderDue({ backupReminder: 'monthly' }, fiveEdits, true, now);
    expect(firstBackup.due).toBe(true);
    expect(firstBackup.reason).toMatch(/no backup/i);

    const recentBackup: BackupHealth = {
      lastBackupAt: new Date(now - 15 * DAY_MS).toISOString(),
      editsSinceBackup: 8,
      dismissedAt: null,
    };
    expect(isBackupReminderDue({ backupReminder: 'monthly' }, recentBackup, true, now).due).toBe(
      false,
    );

    const staleNoEdits: BackupHealth = {
      lastBackupAt: new Date(now - 45 * DAY_MS).toISOString(),
      editsSinceBackup: 0,
      dismissedAt: null,
    };
    expect(isBackupReminderDue({ backupReminder: 'monthly' }, staleNoEdits, true, now).due).toBe(
      false,
    );

    const staleWithEdits: BackupHealth = {
      lastBackupAt: new Date(now - 31 * DAY_MS).toISOString(),
      editsSinceBackup: 2,
      dismissedAt: null,
    };
    const monthlyDue = isBackupReminderDue(
      { backupReminder: 'monthly' },
      staleWithEdits,
      true,
      now,
    );
    expect(monthlyDue.due).toBe(true);
    expect(monthlyDue.reason).toMatch(/30 days/i);
  });

  it('triggers quarterly after 15 initial edits or after 90 days with edits', () => {
    const fourteen: BackupHealth = { lastBackupAt: null, editsSinceBackup: 14, dismissedAt: null };
    expect(isBackupReminderDue({ backupReminder: 'quarterly' }, fourteen, true, now).due).toBe(
      false,
    );

    const fifteen: BackupHealth = { lastBackupAt: null, editsSinceBackup: 15, dismissedAt: null };
    expect(isBackupReminderDue({ backupReminder: 'quarterly' }, fifteen, true, now).due).toBe(true);

    const sixtyDays: BackupHealth = {
      lastBackupAt: new Date(now - 60 * DAY_MS).toISOString(),
      editsSinceBackup: 5,
      dismissedAt: null,
    };
    expect(isBackupReminderDue({ backupReminder: 'quarterly' }, sixtyDays, true, now).due).toBe(
      false,
    );

    const ninetyOneDays: BackupHealth = {
      lastBackupAt: new Date(now - 91 * DAY_MS).toISOString(),
      editsSinceBackup: 2,
      dismissedAt: null,
    };
    const quarterlyDue = isBackupReminderDue(
      { backupReminder: 'quarterly' },
      ninetyOneDays,
      true,
      now,
    );
    expect(quarterlyDue.due).toBe(true);
    expect(quarterlyDue.reason).toMatch(/3 months/i);
  });

  it('respects the 21-day cooldown after dismissal', () => {
    const withinCooldown: BackupHealth = {
      ...DEFAULT_BACKUP_HEALTH,
      editsSinceBackup: 15,
      dismissedAt: new Date(now - 10 * DAY_MS).toISOString(),
    };
    expect(isBackupReminderDue({ backupReminder: 'edits10' }, withinCooldown, true, now).due).toBe(
      false,
    );

    const afterCooldown: BackupHealth = {
      ...DEFAULT_BACKUP_HEALTH,
      editsSinceBackup: 15,
      dismissedAt: new Date(now - 22 * DAY_MS).toISOString(),
    };
    expect(isBackupReminderDue({ backupReminder: 'edits10' }, afterCooldown, true, now).due).toBe(
      true,
    );
  });
});

describe('backup round-trip with and without preferences', () => {
  it('round-trips a v1 backup including preferences', () => {
    const { song, chart } = createDemo();
    const lib = emptyLibrary();
    lib.songs.push(song);
    lib.charts.push(chart);

    const tuned = {
      ...DEFAULT_PREFERENCES,
      oledBlack: true,
      defaultChartScale: 22,
      keepAwake: 'sheets' as const,
    };
    const customPrefs = {
      ...tuned,
      presets: [
        {
          id: 'gig',
          name: 'Gig',
          groups: ['colours' as const, 'gig' as const],
          values: presetValues(tuned, ['colours', 'gig']),
        },
      ],
    };
    const backup = createBackup(lib, undefined, undefined, customPrefs);
    expect(BackupSchema.safeParse(backup).success).toBe(true);
    expect(backup.preferences).toEqual(customPrefs);

    const restored = parseBackup(JSON.stringify(backup));
    expect(restored.schemaVersion).toBe(1);
    expect(restored.preferences).toEqual(customPrefs);
    expect(restored.library.songs).toHaveLength(1);
  });

  it('keeps a sort earlier versions don’t know out of the field they check', () => {
    // The only values v1 readers accept here: any other makes them refuse the whole backup.
    const known = ['name-asc', 'name-desc', 'edited-desc', 'edited-asc'];
    const accepts = (songsSort: string) =>
      PreferencesSchema.safeParse({ ...DEFAULT_PREFERENCES, songsSort }).success;
    expect(SONG_SORTS.filter(accepts).sort()).toEqual([...known].sort());

    for (const songsExtraSort of EXTRA_SONG_SORTS) {
      const raw = JSON.stringify(
        createBackup(emptyLibrary(), undefined, undefined, {
          ...DEFAULT_PREFERENCES,
          songsExtraSort,
        }),
      );
      expect(known).toContain(JSON.parse(raw).preferences.songsSort);
      expect(parseBackup(raw).preferences?.songsExtraSort).toBe(songsExtraSort);
      expect(parsePreferences({ songsExtraSort }).songsExtraSort).toBe(songsExtraSort);
    }
    // A sort from some later version is dropped rather than refused.
    expect(
      PreferencesSchema.parse({ ...DEFAULT_PREFERENCES, songsExtraSort: 'key-asc' }).songsExtraSort,
    ).toBeNull();
  });

  it('parses legacy v1 backups without a preferences field', () => {
    const { song, chart } = createDemo();
    const lib = emptyLibrary();
    lib.songs.push(song);
    lib.charts.push(chart);

    const backup = createBackup(lib);
    expect('preferences' in backup).toBe(false);

    const raw = JSON.stringify(backup);
    const restored = parseBackup(raw);
    expect(restored.schemaVersion).toBe(1);
    expect(restored.preferences).toBeUndefined();
    expect(restored.library.charts[0].id).toBe(chart.id);
  });
});

describe('sheet helpers with preference parameters', () => {
  it('applies defaultHighlights preference while preserving explicit highlights and cues', () => {
    const chorus = newSection('Chorus', 'chorus');
    const bridge = newSection('Bridge', 'bridge');
    const verse = newSection('Verse', 'verse');
    const explicitOff = { ...newSection('Chorus', 'chorus'), highlight: 'none' as const };
    const cue = { ...newSection('Stop', 'unknown'), cue: true };

    expect(sheetHighlight(chorus, 'chorus-bridge')).toBe('purple');
    expect(sheetHighlight(bridge, 'chorus-bridge')).toBe('purple');
    expect(sheetHighlight(verse, 'chorus-bridge')).toBe('none');

    expect(sheetHighlight(chorus, 'chorus-only')).toBe('purple');
    expect(sheetHighlight(bridge, 'chorus-only')).toBe('none');

    expect(sheetHighlight(chorus, 'none')).toBe('none');
    expect(sheetHighlight(bridge, 'none')).toBe('none');

    // Explicit highlight and cues override defaultHighlights
    expect(sheetHighlight(explicitOff, 'chorus-bridge')).toBe('none');
    expect(sheetHighlight(cue, 'none')).toBe('crimson');
  });

  it('respects the preferredView defaultView option', () => {
    const song = newSong('Test');
    const both = newChart(song.id, {
      raw: 'Line one',
      lines: [{ id: 'l1', text: 'Line one', stanza: 0, time: null }],
      markers: [],
      provider: 'manual',
      attribution: '',
      url: '',
      permitted: true,
      warnings: [],
    });
    both.content.sections = [newSection('Verse', 'verse')];

    expect(preferredView(both, { defaultView: 'smart' })).toBe('chart');
    expect(preferredView(both, { defaultView: 'lyrics' })).toBe('lyrics');
    expect(preferredView(both, { defaultView: 'chart' })).toBe('chart');

    // Lyrics-only chart without sections falls back to lyrics in smart mode
    const lyricsOnly = newChart(song.id, {
      raw: 'Just lyrics',
      lines: [{ id: 'l2', text: 'Just lyrics', stanza: 0, time: null }],
      markers: [],
      provider: 'manual',
      attribution: '',
      url: '',
      permitted: true,
      warnings: [],
    });
    lyricsOnly.content.sections = [];
    expect(preferredView(lyricsOnly, { defaultView: 'smart' })).toBe('lyrics');
    expect(preferredView(lyricsOnly, { defaultView: 'chart' })).toBe('chart');

    // Explicit chart.view wins over preferences
    const pinnedLyrics = { ...both, view: 'lyrics' as const };
    expect(preferredView(pinnedLyrics, { defaultView: 'chart' })).toBe('lyrics');
  });

  it('formats section labels according to sectionNumbering preference', () => {
    const intro = newSection('Intro', 'intro');
    const verse1 = newSection('Verse', 'verse');
    const verse2 = newSection('Verse', 'verse');
    const bridge = newSection('Bridge', 'bridge');
    const sections = [intro, verse1, verse2, bridge];

    // auto: verses numbered, single intro/bridge unnumbered
    expect(sheetLabel(intro, sections, 'auto')).toBe('Intro');
    expect(sheetLabel(verse1, sections, 'auto')).toBe('Verse 1');
    expect(sheetLabel(verse2, sections, 'auto')).toBe('Verse 2');
    expect(sheetLabel(bridge, sections, 'auto')).toBe('Bridge');

    // always: every section gets a number
    expect(sheetLabel(intro, sections, 'always')).toBe('Intro 1');
    expect(sheetLabel(bridge, sections, 'always')).toBe('Bridge 1');
    expect(sheetLabel(verse2, sections, 'always')).toBe('Verse 2');

    // never: no section gets auto-numbered
    expect(sheetLabel(verse1, sections, 'never')).toBe('Verse');
    expect(sheetLabel(verse2, sections, 'never')).toBe('Verse');
    expect(sheetLabel(intro, sections, 'never')).toBe('Intro');
  });
});

describe('tap tempo with custom minTaps', () => {
  it('supports minTaps of 3, 4, and 8 in detectTapBpm', () => {
    expect(detectTapBpm(tapsAt(500, 2), 3)).toBeNull();
    expect(detectTapBpm(tapsAt(500, 3), 3)).toBe(120);

    expect(detectTapBpm(tapsAt(500, 3), 4)).toBeNull();
    expect(detectTapBpm(tapsAt(500, 4), 4)).toBe(120);

    expect(detectTapBpm(tapsAt(500, 7), 8)).toBeNull();
    expect(detectTapBpm(tapsAt(500, 8), 8)).toBe(120);
  });

  it('applies custom minTaps in recordTempoTap before reporting BPM', () => {
    for (const minTaps of [3, 4, 8] as const) {
      let state = emptyTapTempo();
      for (let i = 0; i < minTaps - 1; i++) {
        state = recordTempoTap(state, 1000 + i * 500, minTaps);
        expect(state.bpm).toBeNull();
      }
      state = recordTempoTap(state, 1000 + (minTaps - 1) * 500, minTaps);
      expect(state.bpm).toBe(120);
    }
  });
});

describe('formatKeyCode', () => {
  it('formats pedal and keyboard codes into readable labels', () => {
    expect(formatKeyCode('')).toBe('Unbound');
    expect(formatKeyCode('Space')).toBe('Space');
    expect(formatKeyCode('PageDown')).toBe('Page Down');
    expect(formatKeyCode('PageUp')).toBe('Page Up');
    expect(formatKeyCode('KeyV')).toBe('V');
    expect(formatKeyCode('Digit4')).toBe('4');
    expect(formatKeyCode('ArrowRight')).toBe('→');
  });
});

describe('home order migration', () => {
  function stubStorage(entries: Record<string, string> = {}) {
    const store = new Map(Object.entries(entries));
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => void store.set(key, value),
      },
    });
    return store;
  }
  afterEach(() => vi.unstubAllGlobals());

  it('moves a stored songs-first to setlists-first once, keeping other choices', () => {
    const store = stubStorage({
      [PREFS_STORAGE_KEY]: JSON.stringify({
        ...DEFAULT_PREFERENCES,
        homeOrder: 'songs-first',
        recentRows: 3,
      }),
    });
    const prefs = readPreferences();
    expect(prefs.homeOrder).toBe('setlists-first');
    expect(prefs.recentRows).toBe(3);
    expect(JSON.parse(store.get(PREFS_STORAGE_KEY)!).homeOrder).toBe('setlists-first');
    expect(store.get(HOME_ORDER_MIGRATION_KEY)).toBe('1');
  });

  it('keeps songs-first chosen after the migration has run', () => {
    stubStorage({
      [PREFS_STORAGE_KEY]: JSON.stringify({ ...DEFAULT_PREFERENCES, homeOrder: 'songs-first' }),
      [HOME_ORDER_MIGRATION_KEY]: '1',
    });
    expect(readPreferences().homeOrder).toBe('songs-first');
  });

  it('leaves pinned-first alone and marks fresh installs as migrated', () => {
    stubStorage({
      [PREFS_STORAGE_KEY]: JSON.stringify({ ...DEFAULT_PREFERENCES, homeOrder: 'pinned-first' }),
    });
    expect(readPreferences().homeOrder).toBe('pinned-first');
    const fresh = stubStorage();
    expect(readPreferences().homeOrder).toBe('setlists-first');
    expect(fresh.get(HOME_ORDER_MIGRATION_KEY)).toBe('1');
    expect(fresh.has(PREFS_STORAGE_KEY)).toBe(false);
  });
});
