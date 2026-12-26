import {
  COLLECTION_SORTS,
  EXTRA_SONG_SORTS,
  type CollectionSort,
  type ExtraSongSort,
} from './collection-sort';
import { CROSS_STICKS, type CrossStick } from './drum-style';
import {
  clickLevelFrom,
  DEFAULT_PLAYBACK,
  DEFAULT_PLAYER,
  OFF,
  parsePlayback,
  parsePlayer,
  topOf,
  type PlaybackSettings,
  type PlayerMemory,
} from './playback/settings';
import { DEFAULT_SHEET_MUSIC_SCALE, SHEET_MUSIC_SCALE_MAX, SHEET_MUSIC_SCALE_MIN } from './drums';
import {
  DEFAULT_LISTEN_PROVIDER,
  LISTEN_PROVIDERS,
  parseListenProviders,
  type ListenProvider,
} from './listen';

export const RECENT_ROWS = [2, 3, 4] as const;
export type RecentRows = (typeof RECENT_ROWS)[number];

/**
 * Rows for a preference saved when Recent Songs held a song count (5, 8 or 12) rather
 * than whole rows. Anything else gets the default.
 */
export function legacyRecentRows(limit: unknown): RecentRows {
  return limit === 12 ? 4 : limit === 8 ? 3 : 2;
}

/** The click's level where its volume was saved instead, if it was one from 10 to 100. */
export function legacyClickLevel(volume: unknown): number | undefined {
  const percent = intInRange(volume, 10, 100, 0);
  return percent ? clickLevelFrom(percent) : undefined;
}

export const SKIP_INTERVALS = [1, 2, 3, 5, 10] as const;
export const DEFAULT_SKIP_SECONDS = 2;

export type Preferences = {
  // Song Sheet & Reading
  defaultView: 'smart' | 'chart' | 'lyrics';
  wideLayout: 'both' | 'single';
  defaultChartScale: number;
  defaultLyricSize: number;
  /** Default overall scale percentage (40–120) for inline sheet music in charts and lyrics. */
  defaultSheetMusicScale: number;
  chartDensity: 'standard' | 'compact';
  /** Where the drum editor pastes when no range is selected. */
  drumPasteMode: 'overwrite' | 'new-bar';
  /** How every score on this device writes a cross-stick. */
  crossStick: CrossStick;
  defaultHighlights: 'chorus-bridge' | 'chorus-only' | 'none';
  highlightPalette: 'orchid' | 'highvis' | 'minimal';
  showPinnedCues: boolean;
  oledBlack: boolean;
  reduceMotion: 'system' | 'always';

  // Editing & Authoring
  newChartFlow: 'search' | 'blank' | 'quick' | 'lyrics';
  autoDetectLyrics: 'chip' | 'auto' | 'manual';
  defaultMeter: '4/4' | '3/4' | '6/8' | '12/8' | '';
  sectionNumbering: 'auto' | 'always' | 'never';

  // Home, Library & Discovery
  homeOrder: 'songs-first' | 'setlists-first' | 'pinned-first';
  pinnedSetlistId: string | null;
  /** Rows of covers in Recent Songs; Home fills each row, less one cell for All songs. */
  recentRows: RecentRows;
  homeSongTarget: 'latest' | 'main';
  songsSort: 'name-asc' | 'name-desc' | 'edited-desc' | 'edited-asc';
  /** Songs by artist or tempo, over `songsSort`. Apart from it so earlier versions open backups. */
  songsExtraSort: ExtraSongSort | null;
  setlistsSort: 'name-asc' | 'name-desc' | 'edited-desc' | 'edited-asc';
  arrangementsSort: 'original' | 'name-asc' | 'name-desc' | 'edited-desc' | 'edited-asc';
  searchProvider: 'itunes' | 'musicbrainz';
  autoFetchPreview: boolean;

  // Tempo, Audio & Count-in
  clickSound: 'woodblock' | 'rim' | 'beep' | 'silent';
  accentBeatOne: boolean;
  /** Before Play. `call` is the band's "1 … 2 … 1 2 3 4": half-time calls, then a full bar. */
  countInLength: 'none' | 'call' | '1bar' | '2bars';
  /** Keep clicking under the song while Play runs, after any count-in. */
  playClick: boolean;
  /** Decibels up or down, for every click. */
  clickLevel: number;
  tapCount: 3 | 4 | 8;
  stopAudioOnCollapse: boolean;
  /** The service the song's cover art opens; the Listen on sheet offers the rest. */
  listenProvider: ListenProvider;
  /** Services the Listen on sheet shows, in order; the default always shows first, listed or not. */
  listenProviders: ListenProvider[];
  /** Drum cover and drum cam searches in the Listen on sheet. */
  listenDrumCovers: boolean;
  listenDrumCams: boolean;
  referenceSkipSeconds?: (typeof SKIP_INTERVALS)[number];
  timingInspector: boolean;
  visualBeatFlash: boolean;
  /** How scores sound, and the score player as it was last left. */
  playback: PlaybackSettings;
  player: PlayerMemory;

  // Gig & Stage
  keepAwake: 'gig' | 'sheets' | 'off';
  gigStartFocus: boolean;
  gigSwipeNav: boolean;
  /** Keep the “?” on estimated bar counts in Gig view. */
  gigShowEstimates: boolean;
  gigUniformScale: boolean;
  gigShowUpNext: boolean;
  pedalNext: string;
  pedalPrev: string;
  pedalCountIn: string;
  pedalToggleView: string;

  // Print & Backups
  scorePreview: 'Full' | number;
  scoreScale: number;
  scoreSort: 'Latest first' | 'Name' | 'Most bars';
  backupReminder: 'edits10' | 'monthly' | 'quarterly' | 'never';
  includePrefsInBackup: boolean;
  /** Set once the note about lyric rights has been accepted; it never shows again after that. */
  lyricsNoticeSeen?: boolean;

  /** Named setups the user saved from Settings, newest last. */
  presets: SettingsPreset[];
};

/** The Settings pages a preset can cover. Backup, sorting and print settings never belong to one. */
export const SETTINGS_GROUPS = [
  'sheet',
  'colours',
  'click',
  'sounds',
  'gig',
  'new-songs',
  'home',
] as const;
export type SettingsGroup = (typeof SETTINGS_GROUPS)[number];

type PresetKey = Exclude<
  keyof Preferences,
  | 'presets'
  | 'pinnedSetlistId'
  | 'listenProvider'
  | 'listenProviders'
  | 'listenDrumCovers'
  | 'listenDrumCams'
  | 'referenceSkipSeconds'
  | 'timingInspector'
  | 'player'
  | 'songsSort'
  | 'songsExtraSort'
  | 'setlistsSort'
  | 'arrangementsSort'
  | 'scorePreview'
  | 'scoreScale'
  | 'scoreSort'
  | 'backupReminder'
  | 'includePrefsInBackup'
  | 'lyricsNoticeSeen'
>;

export const SETTINGS_GROUP_KEYS: Record<SettingsGroup, readonly PresetKey[]> = {
  sheet: [
    'defaultView',
    'defaultChartScale',
    'defaultLyricSize',
    'defaultSheetMusicScale',
    'chartDensity',
    'drumPasteMode',
    'crossStick',
    'wideLayout',
    'showPinnedCues',
    'sectionNumbering',
  ],
  colours: ['highlightPalette', 'defaultHighlights', 'oledBlack', 'reduceMotion'],
  click: [
    'clickSound',
    'clickLevel',
    'countInLength',
    'playClick',
    'accentBeatOne',
    'visualBeatFlash',
    'tapCount',
    'stopAudioOnCollapse',
  ],
  sounds: ['playback'],
  gig: [
    'keepAwake',
    'gigStartFocus',
    'gigSwipeNav',
    'gigShowEstimates',
    'gigUniformScale',
    'gigShowUpNext',
    'pedalNext',
    'pedalPrev',
    'pedalCountIn',
    'pedalToggleView',
  ],
  'new-songs': [
    'newChartFlow',
    'defaultMeter',
    'autoDetectLyrics',
    'searchProvider',
    'autoFetchPreview',
  ],
  // The pinned setlist is library data, not a preference to carry between setups.
  home: ['homeOrder', 'recentRows', 'homeSongTarget'],
};

export type SettingsPreset = {
  id: string;
  name: string;
  groups: SettingsGroup[];
  values: Partial<Pick<Preferences, PresetKey>>;
};

export const MAX_PRESETS = 12;
export const PRESET_NAME_MAX = 40;

export const DEFAULT_PREFERENCES: Preferences = {
  defaultView: 'smart',
  wideLayout: 'both',
  defaultChartScale: 18,
  defaultLyricSize: 18,
  defaultSheetMusicScale: DEFAULT_SHEET_MUSIC_SCALE,
  chartDensity: 'standard',
  drumPasteMode: 'overwrite',
  crossStick: 'cross',
  defaultHighlights: 'chorus-bridge',
  highlightPalette: 'orchid',
  showPinnedCues: true,
  oledBlack: false,
  reduceMotion: 'system',

  newChartFlow: 'search',
  autoDetectLyrics: 'auto',
  defaultMeter: '4/4',
  sectionNumbering: 'auto',

  homeOrder: 'setlists-first',
  pinnedSetlistId: null,
  recentRows: 2,
  homeSongTarget: 'latest',
  songsSort: 'name-asc',
  songsExtraSort: null,
  setlistsSort: 'edited-desc',
  arrangementsSort: 'original',
  searchProvider: 'itunes',
  autoFetchPreview: true,

  clickSound: 'woodblock',
  accentBeatOne: true,
  countInLength: 'call',
  playClick: false,
  clickLevel: 0,
  tapCount: 4,
  stopAudioOnCollapse: true,
  listenProvider: DEFAULT_LISTEN_PROVIDER,
  listenProviders: [...LISTEN_PROVIDERS],
  listenDrumCovers: true,
  listenDrumCams: true,
  referenceSkipSeconds: DEFAULT_SKIP_SECONDS,
  timingInspector: false,
  visualBeatFlash: true,
  playback: DEFAULT_PLAYBACK,
  player: DEFAULT_PLAYER,

  keepAwake: 'gig',
  gigStartFocus: false,
  gigSwipeNav: true,
  gigShowEstimates: true,
  gigUniformScale: false,
  gigShowUpNext: true,
  pedalNext: 'PageDown',
  pedalPrev: 'PageUp',
  pedalCountIn: 'Space',
  pedalToggleView: 'KeyV',

  scorePreview: 1,
  scoreScale: 75,
  scoreSort: 'Latest first',
  backupReminder: 'quarterly',
  includePrefsInBackup: true,
  lyricsNoticeSeen: false,

  presets: [],
};

function oneOf<T extends string | number>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function intInRange(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
    ? value
    : fallback;
}

function boolVal(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function shortStr(value: unknown, max: number, fallback: string): string {
  return typeof value === 'string' && value.length <= max ? value : fallback;
}

/** Zero-dependency parser for local preferences stored in localStorage. */
export function parsePreferences(input: unknown): Preferences {
  if (!input || typeof input !== 'object') return { ...DEFAULT_PREFERENCES };
  const raw = input as Record<string, unknown>;
  return {
    // A stored `last` (removed: switching views already saves on the chart) reads as Smart.
    defaultView: oneOf(raw.defaultView, ['smart', 'chart', 'lyrics'] as const, 'smart'),
    wideLayout: oneOf(raw.wideLayout, ['both', 'single'] as const, 'both'),
    defaultChartScale: intInRange(raw.defaultChartScale, 14, 30, 18),
    defaultLyricSize: intInRange(raw.defaultLyricSize, 14, 30, 18),
    defaultSheetMusicScale: intInRange(
      raw.defaultSheetMusicScale,
      SHEET_MUSIC_SCALE_MIN,
      SHEET_MUSIC_SCALE_MAX,
      DEFAULT_SHEET_MUSIC_SCALE,
    ),
    chartDensity: oneOf(raw.chartDensity, ['standard', 'compact'] as const, 'standard'),
    drumPasteMode: oneOf(raw.drumPasteMode, ['overwrite', 'new-bar'] as const, 'overwrite'),
    crossStick: oneOf(raw.crossStick, CROSS_STICKS, 'cross'),
    defaultHighlights: oneOf(
      raw.defaultHighlights,
      ['chorus-bridge', 'chorus-only', 'none'] as const,
      'chorus-bridge',
    ),
    highlightPalette: oneOf(
      raw.highlightPalette,
      ['orchid', 'highvis', 'minimal'] as const,
      'orchid',
    ),
    showPinnedCues: boolVal(raw.showPinnedCues, true),
    oledBlack: boolVal(raw.oledBlack, false),
    reduceMotion: oneOf(raw.reduceMotion, ['system', 'always'] as const, 'system'),

    newChartFlow: oneOf(
      raw.newChartFlow,
      ['search', 'blank', 'quick', 'lyrics'] as const,
      'search',
    ),
    autoDetectLyrics: oneOf(raw.autoDetectLyrics, ['chip', 'auto', 'manual'] as const, 'auto'),
    defaultMeter: oneOf(raw.defaultMeter, ['4/4', '3/4', '6/8', '12/8', ''] as const, '4/4'),
    sectionNumbering: oneOf(raw.sectionNumbering, ['auto', 'always', 'never'] as const, 'auto'),

    homeOrder: oneOf(
      raw.homeOrder,
      ['songs-first', 'setlists-first', 'pinned-first'] as const,
      'setlists-first',
    ),
    pinnedSetlistId:
      raw.pinnedSetlistId === null ||
      (typeof raw.pinnedSetlistId === 'string' && raw.pinnedSetlistId.length <= 120)
        ? (raw.pinnedSetlistId as string | null)
        : null,
    recentRows: oneOf(raw.recentRows, RECENT_ROWS, legacyRecentRows(raw.recentLimit)),
    homeSongTarget: oneOf(raw.homeSongTarget, ['latest', 'main'] as const, 'latest'),
    songsSort: oneOf(
      raw.songsSort,
      ['name-asc', 'name-desc', 'edited-desc', 'edited-asc'] as const,
      'name-asc',
    ),
    songsExtraSort: EXTRA_SONG_SORTS.find((order) => order === raw.songsExtraSort) ?? null,
    setlistsSort: oneOf(
      raw.setlistsSort,
      ['name-asc', 'name-desc', 'edited-desc', 'edited-asc'] as const,
      'edited-desc',
    ),
    arrangementsSort: oneOf(
      raw.arrangementsSort,
      ['original', 'name-asc', 'name-desc', 'edited-desc', 'edited-asc'] as const,
      'original',
    ),
    searchProvider: oneOf(raw.searchProvider, ['itunes', 'musicbrainz'] as const, 'itunes'),
    autoFetchPreview: boolVal(raw.autoFetchPreview, true),

    clickSound: oneOf(raw.clickSound, ['woodblock', 'rim', 'beep', 'silent'] as const, 'woodblock'),
    accentBeatOne: boolVal(raw.accentBeatOne, true),
    countInLength: oneOf(raw.countInLength, ['none', 'call', '1bar', '2bars'] as const, 'call'),
    playClick: boolVal(raw.playClick, raw.countInLength === 'continuous'),
    clickLevel: intInRange(
      raw.clickLevel,
      OFF,
      topOf('click'),
      legacyClickLevel(raw.clickVolume) ?? 0,
    ),
    tapCount: oneOf(raw.tapCount, [3, 4, 8] as const, 4),
    stopAudioOnCollapse: boolVal(raw.stopAudioOnCollapse, true),
    listenProvider: oneOf(raw.listenProvider, LISTEN_PROVIDERS, DEFAULT_LISTEN_PROVIDER),
    listenProviders: parseListenProviders(raw.listenProviders),
    listenDrumCovers: boolVal(raw.listenDrumCovers, true),
    listenDrumCams: boolVal(raw.listenDrumCams, true),
    referenceSkipSeconds: oneOf(raw.referenceSkipSeconds, SKIP_INTERVALS, DEFAULT_SKIP_SECONDS),
    timingInspector: boolVal(raw.timingInspector, false),
    visualBeatFlash: boolVal(raw.visualBeatFlash, true),
    playback: parsePlayback(raw.playback),
    player: parsePlayer(raw.player),

    keepAwake: oneOf(raw.keepAwake, ['gig', 'sheets', 'off'] as const, 'gig'),
    gigStartFocus: boolVal(raw.gigStartFocus, false),
    gigSwipeNav: boolVal(raw.gigSwipeNav, true),
    gigShowEstimates: boolVal(raw.gigShowEstimates, true),
    gigUniformScale: boolVal(raw.gigUniformScale, false),
    gigShowUpNext: boolVal(raw.gigShowUpNext, true),
    pedalNext: shortStr(raw.pedalNext, 32, 'PageDown'),
    pedalPrev: shortStr(raw.pedalPrev, 32, 'PageUp'),
    pedalCountIn: shortStr(raw.pedalCountIn, 32, 'Space'),
    pedalToggleView: shortStr(raw.pedalToggleView, 32, 'KeyV'),

    scorePreview:
      raw.scorePreview === 'Full'
        ? 'Full'
        : raw.scorePreview === 'Off'
          ? 0
          : intInRange(raw.scorePreview, 0, Number.MAX_SAFE_INTEGER, 1),
    scoreScale: intInRange(raw.scoreScale, 40, 120, 75),
    scoreSort: oneOf(raw.scoreSort, ['Latest first', 'Name', 'Most bars'] as const, 'Latest first'),
    backupReminder: oneOf(
      raw.backupReminder,
      ['edits10', 'monthly', 'quarterly', 'never'] as const,
      'quarterly',
    ),
    includePrefsInBackup: boolVal(raw.includePrefsInBackup, true),
    lyricsNoticeSeen: boolVal(raw.lyricsNoticeSeen, false),

    presets: parsePresets(raw.presets),
  };
}

/** Keeps only well-formed presets, and within each only valid values for the pages it covers. */
export function parsePresets(input: unknown): SettingsPreset[] {
  if (!Array.isArray(input)) return [];
  const presets: SettingsPreset[] = [];
  const ids = new Set<string>();
  for (const item of input) {
    if (presets.length >= MAX_PRESETS) break;
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const id = typeof raw.id === 'string' && raw.id && raw.id.length <= 64 ? raw.id : null;
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, PRESET_NAME_MAX) : '';
    if (!id || ids.has(id) || !name) continue;
    const groups = SETTINGS_GROUPS.filter(
      (group) => Array.isArray(raw.groups) && raw.groups.includes(group),
    );
    const stored =
      raw.values && typeof raw.values === 'object' ? (raw.values as Record<string, unknown>) : {};
    // Parse through the full parser so every kept value is valid; unset keys stay unset.
    const parsed = parsePreferences({ ...stored, presets: undefined });
    const values: Record<string, unknown> = {};
    for (const group of groups) {
      for (const key of SETTINGS_GROUP_KEYS[group]) {
        if (!(key in stored)) continue;
        // Keep only values that were valid as stored, so applying a preset never quietly
        // resets a setting to its default. A legacy `last` view reads as Smart.
        const kept =
          JSON.stringify(parsed[key]) === JSON.stringify(stored[key]) ||
          (key === 'defaultView' && stored[key] === 'last') ||
          // Its fields are checked one by one, so a preset outlives new ones.
          key === 'playback' ||
          (key === 'countInLength' && stored[key] === 'continuous');
        if (kept) values[key] = parsed[key];
      }
      // A legacy Continuous count-in was the click that keeps going: Call-in plus Play's click.
      if (group === 'click' && stored.countInLength === 'continuous' && !('playClick' in stored))
        values.playClick = true;
      const level = legacyClickLevel(stored.clickVolume);
      if (group === 'click' && level !== undefined && !('clickLevel' in stored))
        values.clickLevel = level;
    }
    if (!groups.length || !Object.keys(values).length) continue;
    ids.add(id);
    presets.push({ id, name, groups, values: values as SettingsPreset['values'] });
  }
  return presets;
}

/** The current values for the chosen pages, ready to store in a preset. */
export function presetValues(
  prefs: Preferences,
  groups: readonly SettingsGroup[],
): SettingsPreset['values'] {
  const values: Record<string, unknown> = {};
  for (const group of groups) {
    for (const key of SETTINGS_GROUP_KEYS[group]) values[key] = structuredClone(prefs[key]);
  }
  return values as SettingsPreset['values'];
}

/** A preset is in use when every value it holds matches the current settings. */
export function presetInUse(prefs: Preferences, preset: SettingsPreset): boolean {
  return Object.entries(preset.values).every(
    ([key, value]) => JSON.stringify(prefs[key as PresetKey]) === JSON.stringify(value),
  );
}

/**
 * The preset showing now: the one last applied while it is still in use, else the first in use.
 * Presets covering different pages can be in use together, so the last applied one leads.
 */
export function activePreset(
  prefs: Preferences,
  lastId: string | null = null,
): SettingsPreset | null {
  const last = lastId ? prefs.presets.find((preset) => preset.id === lastId) : undefined;
  if (last && presetInUse(prefs, last)) return last;
  return prefs.presets.find((preset) => presetInUse(prefs, preset)) ?? null;
}

/** The preset a swipe moves to: the next (1) or previous (-1) from the one showing, wrapping. */
export function nextPreset(
  prefs: Preferences,
  lastId: string | null,
  direction: 1 | -1,
): SettingsPreset | null {
  const { presets } = prefs;
  if (!presets.length) return null;
  const current = activePreset(prefs, lastId);
  const index = current ? presets.indexOf(current) : direction > 0 ? -1 : presets.length;
  return presets[(index + direction + presets.length) % presets.length];
}

/** Presets from a restored backup join the device's own, skipping known IDs, up to the limit. */
export function mergePresets(
  own: readonly SettingsPreset[],
  incoming: readonly SettingsPreset[],
): { presets: SettingsPreset[]; dropped: number } {
  const known = new Set(own.map((preset) => preset.id));
  const taken = new Set(own.map((preset) => preset.name.toLowerCase()));
  // A name already on this device gets a number, as the save sheet refuses duplicates.
  const added = incoming
    .filter((preset) => !known.has(preset.id))
    .map((preset) => {
      let name = preset.name;
      for (let n = 2; taken.has(name.toLowerCase()); n += 1) {
        const suffix = ` (${n})`;
        name = `${preset.name.slice(0, PRESET_NAME_MAX - suffix.length).trimEnd()}${suffix}`;
      }
      taken.add(name.toLowerCase());
      return name === preset.name ? preset : { ...preset, name };
    });
  const presets = [...own, ...added].slice(0, Math.max(MAX_PRESETS, own.length));
  return { presets, dropped: own.length + added.length - presets.length };
}

/**
 * Undo for a deleted preset: puts it back at its old place, keeping presets saved since. A
 * preset already back, or a list now full, is left as it is.
 */
export function restorePreset(
  current: readonly SettingsPreset[],
  preset: SettingsPreset,
  index: number,
): SettingsPreset[] {
  if (current.some((item) => item.id === preset.id) || current.length >= MAX_PRESETS)
    return [...current];
  return [...current.slice(0, index), preset, ...current.slice(index)];
}

/** Undo for Reset settings: every setting as it was, with presets as they are now. */
export function undoReset(before: Preferences, current: Preferences): Preferences {
  return { ...before, presets: current.presets };
}

/** Resetting settings keeps the user's saved presets. */
export function resetPreferences(prefs: Preferences): Preferences {
  return { ...structuredClone(DEFAULT_PREFERENCES), presets: prefs.presets };
}

export const PREFS_STORAGE_KEY = 'drumcharter:prefs:v1';
/** Set once the one-off Home order migration below has run on this device. */
export const HOME_ORDER_MIGRATION_KEY = 'drumcharter:migrated:home-order:v1';

/**
 * Home's default order became `setlists-first`. Saved preferences are stored whole, so a
 * stored `songs-first` written before then cannot be told apart from a deliberate choice:
 * move it over once. Choices made after the migration has run are kept.
 */
export function migrateHomeOrder(prefs: Preferences): Preferences {
  return prefs.homeOrder === 'songs-first' ? { ...prefs, homeOrder: 'setlists-first' } : prefs;
}
export const BACKUP_HEALTH_KEY = 'drumcharter:backup-health:v1';

export type BackupHealth = {
  lastBackupAt: string | null;
  editsSinceBackup: number;
  dismissedAt: string | null;
};

export const DEFAULT_BACKUP_HEALTH: BackupHealth = {
  lastBackupAt: null,
  editsSinceBackup: 0,
  dismissedAt: null,
};

function parseBackupHealth(input: unknown): BackupHealth {
  if (!input || typeof input !== 'object') return DEFAULT_BACKUP_HEALTH;
  const raw = input as Record<string, unknown>;
  return {
    lastBackupAt: typeof raw.lastBackupAt === 'string' ? raw.lastBackupAt : null,
    editsSinceBackup:
      typeof raw.editsSinceBackup === 'number' &&
      Number.isInteger(raw.editsSinceBackup) &&
      raw.editsSinceBackup >= 0
        ? raw.editsSinceBackup
        : 0,
    dismissedAt: typeof raw.dismissedAt === 'string' ? raw.dismissedAt : null,
  };
}

export function readPreferences(): Preferences {
  if (typeof window === 'undefined') return DEFAULT_PREFERENCES;
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    let base = raw ? parsePreferences(JSON.parse(raw)) : { ...DEFAULT_PREFERENCES };
    if (!window.localStorage.getItem(HOME_ORDER_MIGRATION_KEY)) {
      if (raw) {
        base = migrateHomeOrder(base);
        window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(base));
      }
      window.localStorage.setItem(HOME_ORDER_MIGRATION_KEY, '1');
    }
    // Sync legacy collection sort keys so existing per-page sort choices are respected.
    const songsSort = window.localStorage.getItem('drumcharter:sort:v1:songs');
    if (songsSort && COLLECTION_SORTS.some((o) => o.value === songsSort)) {
      base.songsSort = songsSort as Preferences['songsSort'];
    }
    const setlistsSort = window.localStorage.getItem('drumcharter:sort:v1:setlists');
    if (setlistsSort && COLLECTION_SORTS.some((o) => o.value === setlistsSort)) {
      base.setlistsSort = setlistsSort as Preferences['setlistsSort'];
    }
    const arrSort = window.localStorage.getItem('drumcharter:sort:v1:arrangements');
    if (arrSort && (arrSort === 'original' || COLLECTION_SORTS.some((o) => o.value === arrSort))) {
      base.arrangementsSort = arrSort as Preferences['arrangementsSort'];
    }
    return base;
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function writePreferences(prefs: Preferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
    window.localStorage.setItem('drumcharter:sort:v1:songs', prefs.songsSort);
    window.localStorage.setItem('drumcharter:sort:v1:setlists', prefs.setlistsSort);
    window.localStorage.setItem('drumcharter:sort:v1:arrangements', prefs.arrangementsSort);
  } catch {
    /* Preferences stay functional in memory when storage is restricted. */
  }
}

export function syncSortPreference(
  collection: 'songs' | 'setlists' | 'arrangements',
  order: CollectionSort,
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`drumcharter:sort:v1:${collection}`, order);
    const current = readPreferences();
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(current));
  } catch {
    /* Ignore storage errors. */
  }
}

export function readBackupHealth(): BackupHealth {
  if (typeof window === 'undefined') return DEFAULT_BACKUP_HEALTH;
  try {
    const raw = window.localStorage.getItem(BACKUP_HEALTH_KEY);
    if (!raw) return DEFAULT_BACKUP_HEALTH;
    return parseBackupHealth(JSON.parse(raw));
  } catch {
    return DEFAULT_BACKUP_HEALTH;
  }
}

export function writeBackupHealth(health: BackupHealth): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(BACKUP_HEALTH_KEY, JSON.stringify(health));
  } catch {
    /* Ignore storage errors. */
  }
}

const MONTH_MS = 30 * 24 * 60 * 60 * 1000;
const QUARTER_MS = 90 * 24 * 60 * 60 * 1000;
const DISMISS_COOLDOWN_MS = 21 * 24 * 60 * 60 * 1000;

export function isBackupReminderDue(
  prefs: Pick<Preferences, 'backupReminder'>,
  health: BackupHealth,
  hasData: boolean,
  nowMs = Date.now(),
): { due: boolean; reason: string } {
  if (!hasData || prefs.backupReminder === 'never') return { due: false, reason: '' };
  if (health.dismissedAt) {
    const dismissedMs = Date.parse(health.dismissedAt);
    if (Number.isFinite(dismissedMs) && nowMs - dismissedMs < DISMISS_COOLDOWN_MS) {
      return { due: false, reason: '' };
    }
  }
  if (prefs.backupReminder === 'edits10') {
    if (health.editsSinceBackup >= 10) {
      return {
        due: true,
        reason: `${health.editsSinceBackup} edits since your last backup`,
      };
    }
    return { due: false, reason: '' };
  }
  const quarterly = prefs.backupReminder === 'quarterly';
  const initialEdits = quarterly ? 15 : 5;
  const intervalMs = quarterly ? QUARTER_MS : MONTH_MS;
  if (!health.lastBackupAt) {
    if (health.editsSinceBackup >= initialEdits) {
      return {
        due: true,
        reason: 'No backup on this device yet',
      };
    }
    return { due: false, reason: '' };
  }
  const lastMs = Date.parse(health.lastBackupAt);
  if (Number.isFinite(lastMs) && nowMs - lastMs >= intervalMs && health.editsSinceBackup > 0) {
    return {
      due: true,
      reason: quarterly
        ? 'Over 3 months since your last backup'
        : 'Over 30 days since your last backup',
    };
  }
  return { due: false, reason: '' };
}

export function formatKeyCode(code: string): string {
  if (!code) return 'Unbound';
  if (code === 'Space') return 'Space';
  if (code === 'PageDown') return 'Page Down';
  if (code === 'PageUp') return 'Page Up';
  if (code === 'ArrowRight') return '→';
  if (code === 'ArrowLeft') return '←';
  if (code === 'ArrowDown') return '↓';
  if (code === 'ArrowUp') return '↑';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return code;
}
