import { z } from 'zod';
import { COLLECTION_SORTS, type CollectionSort } from './collection-sort';

export const BAR_SUGGESTION_OPTIONS = ['4', '8', '12', '16', '24', '32'] as const;

export const DefaultViewSchema = z.enum(['smart', 'chart', 'lyrics', 'last']);
export const WideLayoutSchema = z.enum(['both', 'single']);
export const DefaultHighlightsSchema = z.enum(['chorus-bridge', 'chorus-only', 'none']);
export const HighlightPaletteSchema = z.enum(['orchid', 'highvis', 'minimal']);
export const StagePulseModeSchema = z.enum(['all', 'home', 'off']);
export const MotionPreferenceSchema = z.enum(['system', 'always']);
export const EditInputTypeSchema = z.enum(['timeline', 'quick', 'ask']);
export const NewChartFlowSchema = z.enum(['search', 'blank', 'quick', 'lyrics']);
export const AutoDetectLyricsSchema = z.enum(['chip', 'auto', 'manual']);
export const DefaultMeterSchema = z.enum(['4/4', '3/4', '6/8', '12/8', '']);
export const BeatUnitSchema = z.enum(['quarter', 'dotted-quarter', 'eighth', 'half']);
export const SectionNumberingSchema = z.enum(['auto', 'always', 'never']);
export const HomeOrderSchema = z.enum(['songs-first', 'setlists-first', 'pinned-first']);
export const RecentLimitSchema = z.union([z.literal(5), z.literal(8), z.literal(12)]);
export const HomeSongTargetSchema = z.enum(['latest', 'main']);
export const SearchProviderSchema = z.enum(['itunes', 'musicbrainz']);
export const ClickSoundSchema = z.enum(['woodblock', 'rim', 'beep', 'silent']);
export const CountInLengthSchema = z.enum(['1bar', '2bars', 'continuous']);
export const TapCountSchema = z.union([z.literal(3), z.literal(4), z.literal(8)]);
export const KeepAwakeModeSchema = z.enum(['gig', 'sheets', 'off']);
export const PrintPaperSchema = z.enum(['A4', 'Letter']);
export const PrintLyricsSchema = z.enum(['opening', 'selected', 'all', 'none']);
export const PrintDensitySchema = z.enum(['comfortable', 'compact']);
export const BackupReminderSchema = z.enum(['edits10', 'monthly', 'quarterly', 'never']);

const CollectionSortValueSchema = z.enum(['name-asc', 'name-desc', 'edited-desc', 'edited-asc']);
const ArrangementSortValueSchema = z.enum([
  'original',
  'name-asc',
  'name-desc',
  'edited-desc',
  'edited-asc',
]);

export const PreferencesSchema = z.object({
  // Song Sheet & Reading
  defaultView: DefaultViewSchema.default('smart'),
  wideLayout: WideLayoutSchema.default('both'),
  defaultChartScale: z.number().int().min(14).max(30).default(18),
  defaultLyricSize: z.number().int().min(14).max(30).default(18),
  defaultHighlights: DefaultHighlightsSchema.default('chorus-bridge'),
  highlightPalette: HighlightPaletteSchema.default('orchid'),
  showPinnedCues: z.boolean().default(true),
  stagePulse: StagePulseModeSchema.default('all'),
  oledBlack: z.boolean().default(false),
  reduceMotion: MotionPreferenceSchema.default('system'),

  // Editing & Authoring
  editInputType: EditInputTypeSchema.default('timeline'),
  newChartFlow: NewChartFlowSchema.default('search'),
  autoDetectLyrics: AutoDetectLyricsSchema.default('auto'),
  defaultMeter: DefaultMeterSchema.default('4/4'),
  defaultBeatUnit: BeatUnitSchema.default('quarter'),
  barSuggestions: z.array(z.enum(BAR_SUGGESTION_OPTIONS)).min(1).max(6).default(['8', '16', '32']),
  sectionNumbering: SectionNumberingSchema.default('auto'),

  // Home, Library & Discovery
  homeOrder: HomeOrderSchema.default('songs-first'),
  pinnedSetlistId: z.string().max(120).nullable().default(null),
  recentLimit: RecentLimitSchema.default(5),
  homeSongTarget: HomeSongTargetSchema.default('latest'),
  songsSort: CollectionSortValueSchema.default('name-asc'),
  setlistsSort: CollectionSortValueSchema.default('edited-desc'),
  arrangementsSort: ArrangementSortValueSchema.default('original'),
  searchProvider: SearchProviderSchema.default('itunes'),
  autoFetchPreview: z.boolean().default(true),

  // Tempo, Audio & Count-in
  clickSound: ClickSoundSchema.default('woodblock'),
  accentBeatOne: z.boolean().default(true),
  countInLength: CountInLengthSchema.default('continuous'),
  clickVolume: z.number().int().min(10).max(100).default(75),
  tapCount: TapCountSchema.default(4),
  stopAudioOnCollapse: z.boolean().default(true),
  visualBeatFlash: z.boolean().default(true),

  // Gig & Stage
  keepAwake: KeepAwakeModeSchema.default('gig'),
  gigStartFocus: z.boolean().default(false),
  gigSwipeNav: z.boolean().default(true),
  gigUniformScale: z.boolean().default(false),
  gigShowUpNext: z.boolean().default(true),
  pedalNext: z.string().max(32).default('PageDown'),
  pedalPrev: z.string().max(32).default('PageUp'),
  pedalCountIn: z.string().max(32).default('Space'),
  pedalToggleView: z.string().max(32).default('KeyV'),

  // Print & Backups
  printPaper: PrintPaperSchema.default('A4'),
  printMonochrome: z.boolean().default(false),
  printLyrics: PrintLyricsSchema.default('opening'),
  printDensity: PrintDensitySchema.default('comfortable'),
  backupReminder: BackupReminderSchema.default('quarterly'),
  includePrefsInBackup: z.boolean().default(true),
});

export type Preferences = z.infer<typeof PreferencesSchema>;
export const DEFAULT_PREFERENCES: Preferences = PreferencesSchema.parse({});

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
    tagline: '100% scale · Woodblock click · Swipe on · Stage Pulse',
    accent: 'orchid',
    patch: {
      defaultView: 'smart',
      wideLayout: 'both',
      defaultChartScale: 18,
      defaultLyricSize: 18,
      stagePulse: 'all',
      oledBlack: false,
      highlightPalette: 'orchid',
      keepAwake: 'gig',
      gigStartFocus: false,
      gigSwipeNav: true,
      gigUniformScale: false,
      clickSound: 'woodblock',
      visualBeatFlash: true,
      editInputType: 'timeline',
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
      stagePulse: 'off',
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
    tagline: 'Quick script · Auto-detect · Paired layout',
    accent: 'sage',
    patch: {
      defaultView: 'chart',
      wideLayout: 'both',
      defaultChartScale: 18,
      defaultLyricSize: 16,
      stagePulse: 'all',
      oledBlack: false,
      highlightPalette: 'orchid',
      editInputType: 'quick',
      autoDetectLyrics: 'auto',
      homeOrder: 'songs-first',
      autoFetchPreview: true,
    },
  },
];

export function applyStageProfile(current: Preferences, id: StageProfileId): Preferences {
  const profile = STAGE_PROFILES.find((item) => item.id === id);
  if (!profile) return current;
  return PreferencesSchema.parse({ ...current, ...profile.patch });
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
export const BACKUP_HEALTH_KEY = 'drumcharter:backup-health:v1';
const LAST_VIEW_PREFIX = 'drumcharter:last-view:v1:';

export type BackupHealth = {
  lastBackupAt: string | null;
  editsSinceBackup: number;
  dismissedAt: string | null;
};

const BackupHealthSchema = z.object({
  lastBackupAt: z.string().nullable().default(null),
  editsSinceBackup: z.number().int().min(0).default(0),
  dismissedAt: z.string().nullable().default(null),
});

export const DEFAULT_BACKUP_HEALTH: BackupHealth = {
  lastBackupAt: null,
  editsSinceBackup: 0,
  dismissedAt: null,
};

export function readPreferences(): Preferences {
  if (typeof window === 'undefined') return DEFAULT_PREFERENCES;
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    const parsed = raw ? PreferencesSchema.safeParse(JSON.parse(raw)) : null;
    const base = parsed?.success ? parsed.data : { ...DEFAULT_PREFERENCES };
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
    const parsed = BackupHealthSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : DEFAULT_BACKUP_HEALTH;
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
