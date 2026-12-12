import { z } from 'zod';
import { BAR_SUGGESTION_OPTIONS } from './preferences-core';
import { DEFAULT_LISTEN_PROVIDER, LISTEN_PROVIDERS } from './listen';

export * from './preferences-core';

export const DefaultViewSchema = z.enum(['smart', 'chart', 'lyrics', 'last']);
export const WideLayoutSchema = z.enum(['both', 'single']);
export const ChartDensitySchema = z.enum(['standard', 'compact']);
export const DefaultHighlightsSchema = z.enum(['chorus-bridge', 'chorus-only', 'none']);
export const HighlightPaletteSchema = z.enum(['orchid', 'highvis', 'minimal']);
export const MotionPreferenceSchema = z.enum(['system', 'always']);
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
export const CountInLengthSchema = z.enum(['call', '1bar', '2bars', 'continuous']);
export const TapCountSchema = z.union([z.literal(3), z.literal(4), z.literal(8)]);
export const KeepAwakeModeSchema = z.enum(['gig', 'sheets', 'off']);
export const PrintPaperSchema = z.enum(['A4', 'Letter']);
export const PrintLyricsSchema = z.enum(['opening', 'selected', 'all', 'none']);
export const PrintDensitySchema = z.enum(['comfortable', 'compact']);
export const PrintLayoutSchema = z.enum(['stand', 'roadmap', 'columns']);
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
  chartDensity: ChartDensitySchema.default('standard'),
  defaultHighlights: DefaultHighlightsSchema.default('chorus-bridge'),
  highlightPalette: HighlightPaletteSchema.default('orchid'),
  showPinnedCues: z.boolean().default(true),
  oledBlack: z.boolean().default(false),
  reduceMotion: MotionPreferenceSchema.default('system'),

  // Editing & Authoring
  newChartFlow: NewChartFlowSchema.default('search'),
  autoDetectLyrics: AutoDetectLyricsSchema.default('auto'),
  defaultMeter: DefaultMeterSchema.default('4/4'),
  defaultBeatUnit: BeatUnitSchema.default('quarter'),
  barSuggestions: z.array(z.enum(BAR_SUGGESTION_OPTIONS)).min(1).max(6).default(['8', '16', '32']),
  sectionNumbering: SectionNumberingSchema.default('auto'),

  // Home, Library & Discovery
  homeOrder: HomeOrderSchema.default('setlists-first'),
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
  countInLength: CountInLengthSchema.default('call'),
  clickVolume: z.number().int().min(10).max(100).default(75),
  tapCount: TapCountSchema.default(4),
  stopAudioOnCollapse: z.boolean().default(true),
  listenProvider: z.enum(LISTEN_PROVIDERS).default(DEFAULT_LISTEN_PROVIDER),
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
  printLayout: PrintLayoutSchema.default('stand'),
  printCues: z.boolean().default(true),
  backupReminder: BackupReminderSchema.default('quarterly'),
  includePrefsInBackup: z.boolean().default(true),
});
