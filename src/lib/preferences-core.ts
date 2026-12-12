import { COLLECTION_SORTS, type CollectionSort } from './collection-sort';
import { DEFAULT_LISTEN_PROVIDER, LISTEN_PROVIDERS, type ListenProvider } from './listen';

export const BAR_SUGGESTION_OPTIONS = ['4', '8', '12', '16', '24', '32'] as const;
export type BarSuggestionOption = (typeof BAR_SUGGESTION_OPTIONS)[number];

export type Preferences = {
  // Song Sheet & Reading
  defaultView: 'smart' | 'chart' | 'lyrics' | 'last';
  wideLayout: 'both' | 'single';
  defaultChartScale: number;
  defaultLyricSize: number;
  chartDensity: 'standard' | 'compact';
  defaultHighlights: 'chorus-bridge' | 'chorus-only' | 'none';
  highlightPalette: 'orchid' | 'highvis' | 'minimal';
  showPinnedCues: boolean;
  oledBlack: boolean;
  reduceMotion: 'system' | 'always';

  // Editing & Authoring
  newChartFlow: 'search' | 'blank' | 'quick' | 'lyrics';
  autoDetectLyrics: 'chip' | 'auto' | 'manual';
  defaultMeter: '4/4' | '3/4' | '6/8' | '12/8' | '';
  defaultBeatUnit: 'quarter' | 'dotted-quarter' | 'eighth' | 'half';
  barSuggestions: BarSuggestionOption[];
  sectionNumbering: 'auto' | 'always' | 'never';

  // Home, Library & Discovery
  homeOrder: 'songs-first' | 'setlists-first' | 'pinned-first';
  pinnedSetlistId: string | null;
  recentLimit: 5 | 8 | 12;
  homeSongTarget: 'latest' | 'main';
  songsSort: 'name-asc' | 'name-desc' | 'edited-desc' | 'edited-asc';
  setlistsSort: 'name-asc' | 'name-desc' | 'edited-desc' | 'edited-asc';
  arrangementsSort: 'original' | 'name-asc' | 'name-desc' | 'edited-desc' | 'edited-asc';
  searchProvider: 'itunes' | 'musicbrainz';
  autoFetchPreview: boolean;

  // Tempo, Audio & Count-in
  clickSound: 'woodblock' | 'rim' | 'beep' | 'silent';
  accentBeatOne: boolean;
  /** `call` is the band's "1 … 2 … 1 2 3 4": half-time calls, then a full bar. */
  countInLength: 'call' | '1bar' | '2bars' | 'continuous';
  clickVolume: number;
  tapCount: 3 | 4 | 8;
  stopAudioOnCollapse: boolean;
  /** The service the song's cover art opens; the Listen on sheet offers the rest. */
  listenProvider: ListenProvider;
  visualBeatFlash: boolean;

  // Gig & Stage
  keepAwake: 'gig' | 'sheets' | 'off';
  gigStartFocus: boolean;
  gigSwipeNav: boolean;
  gigUniformScale: boolean;
  gigShowUpNext: boolean;
  pedalNext: string;
  pedalPrev: string;
  pedalCountIn: string;
  pedalToggleView: string;

  // Print & Backups
  printPaper: 'A4' | 'Letter';
  printMonochrome: boolean;
  printLyrics: 'opening' | 'selected' | 'all' | 'none';
  printDensity: 'comfortable' | 'compact';
  printLayout: 'stand' | 'roadmap' | 'columns';
  printCues: boolean;
  backupReminder: 'edits10' | 'monthly' | 'quarterly' | 'never';
  includePrefsInBackup: boolean;
};

export const DEFAULT_PREFERENCES: Preferences = {
  defaultView: 'smart',
  wideLayout: 'both',
  defaultChartScale: 18,
  defaultLyricSize: 18,
  chartDensity: 'standard',
  defaultHighlights: 'chorus-bridge',
  highlightPalette: 'orchid',
  showPinnedCues: true,
  oledBlack: false,
  reduceMotion: 'system',

  newChartFlow: 'search',
  autoDetectLyrics: 'auto',
  defaultMeter: '4/4',
  defaultBeatUnit: 'quarter',
  barSuggestions: ['8', '16', '32'],
  sectionNumbering: 'auto',

  homeOrder: 'setlists-first',
  pinnedSetlistId: null,
  recentLimit: 5,
  homeSongTarget: 'latest',
  songsSort: 'name-asc',
  setlistsSort: 'edited-desc',
  arrangementsSort: 'original',
  searchProvider: 'itunes',
  autoFetchPreview: true,

  clickSound: 'woodblock',
  accentBeatOne: true,
  countInLength: 'call',
  clickVolume: 75,
  tapCount: 4,
  stopAudioOnCollapse: true,
  listenProvider: DEFAULT_LISTEN_PROVIDER,
  visualBeatFlash: true,

  keepAwake: 'gig',
  gigStartFocus: false,
  gigSwipeNav: true,
  gigUniformScale: false,
  gigShowUpNext: true,
  pedalNext: 'PageDown',
  pedalPrev: 'PageUp',
  pedalCountIn: 'Space',
  pedalToggleView: 'KeyV',

  printPaper: 'A4',
  printMonochrome: false,
  printLyrics: 'opening',
  printDensity: 'comfortable',
  printLayout: 'stand',
  printCues: true,
  backupReminder: 'quarterly',
  includePrefsInBackup: true,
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
  const barSuggestions =
    Array.isArray(raw.barSuggestions) &&
    raw.barSuggestions.length >= 1 &&
    raw.barSuggestions.length <= 6 &&
    raw.barSuggestions.every((item) =>
      (BAR_SUGGESTION_OPTIONS as readonly unknown[]).includes(item),
    )
      ? ([...raw.barSuggestions] as BarSuggestionOption[])
      : [...DEFAULT_PREFERENCES.barSuggestions];

  return {
    defaultView: oneOf(raw.defaultView, ['smart', 'chart', 'lyrics', 'last'] as const, 'smart'),
    wideLayout: oneOf(raw.wideLayout, ['both', 'single'] as const, 'both'),
    defaultChartScale: intInRange(raw.defaultChartScale, 14, 30, 18),
    defaultLyricSize: intInRange(raw.defaultLyricSize, 14, 30, 18),
    chartDensity: oneOf(raw.chartDensity, ['standard', 'compact'] as const, 'standard'),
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
    defaultBeatUnit: oneOf(
      raw.defaultBeatUnit,
      ['quarter', 'dotted-quarter', 'eighth', 'half'] as const,
      'quarter',
    ),
    barSuggestions,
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
    recentLimit: oneOf(raw.recentLimit, [5, 8, 12] as const, 5),
    homeSongTarget: oneOf(raw.homeSongTarget, ['latest', 'main'] as const, 'latest'),
    songsSort: oneOf(
      raw.songsSort,
      ['name-asc', 'name-desc', 'edited-desc', 'edited-asc'] as const,
      'name-asc',
    ),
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
    countInLength: oneOf(
      raw.countInLength,
      ['call', '1bar', '2bars', 'continuous'] as const,
      'call',
    ),
    clickVolume: intInRange(raw.clickVolume, 10, 100, 75),
    tapCount: oneOf(raw.tapCount, [3, 4, 8] as const, 4),
    stopAudioOnCollapse: boolVal(raw.stopAudioOnCollapse, true),
    listenProvider: oneOf(raw.listenProvider, LISTEN_PROVIDERS, DEFAULT_LISTEN_PROVIDER),
    visualBeatFlash: boolVal(raw.visualBeatFlash, true),

    keepAwake: oneOf(raw.keepAwake, ['gig', 'sheets', 'off'] as const, 'gig'),
    gigStartFocus: boolVal(raw.gigStartFocus, false),
    gigSwipeNav: boolVal(raw.gigSwipeNav, true),
    gigUniformScale: boolVal(raw.gigUniformScale, false),
    gigShowUpNext: boolVal(raw.gigShowUpNext, true),
    pedalNext: shortStr(raw.pedalNext, 32, 'PageDown'),
    pedalPrev: shortStr(raw.pedalPrev, 32, 'PageUp'),
    pedalCountIn: shortStr(raw.pedalCountIn, 32, 'Space'),
    pedalToggleView: shortStr(raw.pedalToggleView, 32, 'KeyV'),

    printPaper: oneOf(raw.printPaper, ['A4', 'Letter'] as const, 'A4'),
    printMonochrome: boolVal(raw.printMonochrome, false),
    printLyrics: oneOf(raw.printLyrics, ['opening', 'selected', 'all', 'none'] as const, 'opening'),
    printDensity: oneOf(raw.printDensity, ['comfortable', 'compact'] as const, 'comfortable'),
    printLayout: oneOf(raw.printLayout, ['stand', 'roadmap', 'columns'] as const, 'stand'),
    printCues: boolVal(raw.printCues, true),
    backupReminder: oneOf(
      raw.backupReminder,
      ['edits10', 'monthly', 'quarterly', 'never'] as const,
      'quarterly',
    ),
    includePrefsInBackup: boolVal(raw.includePrefsInBackup, true),
  };
}

export type StageProfileId = 'rehearsal' | 'gig' | 'charting';

export const STAGE_PROFILES: readonly {
  id: StageProfileId;
  name: string;
  tagline: string;
  accent: string;
  patch: Partial<Preferences>;
}[] = [
  {
    id: 'rehearsal',
    name: 'Rehearsal',
    tagline: '100% scale · Woodblock click · Swipe on · Visual flash',
    accent: 'orchid',
    patch: {
      defaultView: 'smart',
      wideLayout: 'both',
      defaultChartScale: 18,
      defaultLyricSize: 18,
      oledBlack: false,
      highlightPalette: 'orchid',
      keepAwake: 'gig',
      gigStartFocus: false,
      gigSwipeNav: true,
      gigUniformScale: false,
      clickSound: 'woodblock',
      visualBeatFlash: true,
    },
  },
  {
    id: 'gig',
    name: 'Live Gig',
    tagline: '122% OLED · Wake Lock · Swipe off · Visual flash',
    accent: 'amber',
    patch: {
      defaultView: 'chart',
      defaultChartScale: 22,
      defaultLyricSize: 22,
      oledBlack: true,
      highlightPalette: 'highvis',
      keepAwake: 'sheets',
      gigStartFocus: true,
      gigSwipeNav: false,
      gigUniformScale: true,
      gigShowUpNext: true,
      clickSound: 'silent',
      visualBeatFlash: true,
      homeOrder: 'setlists-first',
    },
  },
  {
    id: 'charting',
    name: 'Charting Desk',
    tagline: 'Quick create · Auto-detect · Paired layout',
    accent: 'sage',
    patch: {
      defaultView: 'chart',
      wideLayout: 'both',
      defaultChartScale: 18,
      defaultLyricSize: 16,
      oledBlack: false,
      highlightPalette: 'orchid',
      newChartFlow: 'quick',
      autoDetectLyrics: 'auto',
      homeOrder: 'songs-first',
      autoFetchPreview: true,
    },
  },
];

export function applyStageProfile(current: Preferences, id: StageProfileId): Preferences {
  const profile = STAGE_PROFILES.find((p) => p.id === id);
  if (!profile) return current;
  return parsePreferences({ ...current, ...profile.patch });
}

export function detectStageProfile(prefs: Preferences): StageProfileId | 'custom' {
  for (const profile of STAGE_PROFILES) {
    const matches = Object.entries(profile.patch).every(
      ([key, value]) => JSON.stringify(prefs[key as keyof Preferences]) === JSON.stringify(value),
    );
    if (matches) return profile.id;
  }
  return 'custom';
}

export function countModifiedPreferences(prefs: Preferences): number {
  let count = 0;
  for (const key of Object.keys(DEFAULT_PREFERENCES) as (keyof Preferences)[]) {
    if (JSON.stringify(prefs[key]) !== JSON.stringify(DEFAULT_PREFERENCES[key])) count++;
  }
  return count;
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
const LAST_VIEW_PREFIX = 'drumcharter:last-view:v1:';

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
    if (collection === 'songs' && order !== 'original') current.songsSort = order;
    if (collection === 'setlists' && order !== 'original') current.setlistsSort = order;
    if (collection === 'arrangements') current.arrangementsSort = order;
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(current));
  } catch {
    /* Ignore storage errors. */
  }
}

export function readLastChartView(chartId: string): 'chart' | 'lyrics' | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const val = window.localStorage.getItem(`${LAST_VIEW_PREFIX}${chartId}`);
    return val === 'chart' || val === 'lyrics' ? val : undefined;
  } catch {
    return undefined;
  }
}

export function writeLastChartView(chartId: string, view: 'chart' | 'lyrics'): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${LAST_VIEW_PREFIX}${chartId}`, view);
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
        reason: `${health.editsSinceBackup} local edits since your last backup`,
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
        reason: 'No backup downloaded yet on this device',
      };
    }
    return { due: false, reason: '' };
  }
  const lastMs = Date.parse(health.lastBackupAt);
  if (Number.isFinite(lastMs) && nowMs - lastMs >= intervalMs && health.editsSinceBackup > 0) {
    return {
      due: true,
      reason: quarterly
        ? 'Over 3 months since your last local backup'
        : 'Over 30 days since your last local backup',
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
