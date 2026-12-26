import { z } from 'zod';
import { CROSS_STICKS } from './drum-style';
import { EXTRA_SONG_SORTS } from './collection-sort';
import { DEFAULT_LISTEN_PROVIDER, LISTEN_PROVIDERS, parseListenProviders } from './listen';
import { DEFAULT_SHEET_MUSIC_SCALE, SHEET_MUSIC_SCALE_MAX, SHEET_MUSIC_SCALE_MIN } from './drums';
import { OFF, parsePlayback, parsePlayer, topOf } from './playback/settings';
import {
  DEFAULT_SKIP_SECONDS,
  SKIP_INTERVALS,
  legacyClickLevel,
  legacyRecentRows,
  parsePresets,
} from './preferences-core';

export * from './preferences-core';

// `last` was removed (switching views already saves on the chart); older backups read it as Smart.
export const DefaultViewSchema = z.preprocess(
  (value) => (value === 'last' ? 'smart' : value),
  z.enum(['smart', 'chart', 'lyrics']),
);
export const WideLayoutSchema = z.enum(['both', 'single']);
export const ChartDensitySchema = z.enum(['standard', 'compact']);
export const DrumPasteModeSchema = z.enum(['overwrite', 'new-bar']);
export const DefaultHighlightsSchema = z.enum(['chorus-bridge', 'chorus-only', 'none']);
export const HighlightPaletteSchema = z.enum(['orchid', 'highvis', 'minimal']);
export const MotionPreferenceSchema = z.enum(['system', 'always']);
export const NewChartFlowSchema = z.enum(['search', 'blank', 'quick', 'lyrics']);
export const AutoDetectLyricsSchema = z.enum(['chip', 'auto', 'manual']);
export const DefaultMeterSchema = z.enum(['4/4', '3/4', '6/8', '12/8', '']);
export const SectionNumberingSchema = z.enum(['auto', 'always', 'never']);
export const HomeOrderSchema = z.enum(['songs-first', 'setlists-first', 'pinned-first']);
export const RecentRowsSchema = z.union([z.literal(2), z.literal(3), z.literal(4)]);
export const HomeSongTargetSchema = z.enum(['latest', 'main']);
export const SearchProviderSchema = z.enum(['itunes', 'musicbrainz']);
export const ClickSoundSchema = z.enum(['woodblock', 'rim', 'beep', 'silent']);
export const CountInLengthSchema = z.enum(['none', 'call', '1bar', '2bars']);
export const TapCountSchema = z.union([z.literal(3), z.literal(4), z.literal(8)]);
export const KeepAwakeModeSchema = z.enum(['gig', 'sheets', 'off']);
export const BackupReminderSchema = z.enum(['edits10', 'monthly', 'quarterly', 'never']);

const CollectionSortValueSchema = z.enum(['name-asc', 'name-desc', 'edited-desc', 'edited-asc']);
const ArrangementSortValueSchema = z.enum([
  'original',
  'name-asc',
  'name-desc',
  'edited-desc',
  'edited-asc',
]);

const PreferencesFields = z.object({
  // Song Sheet & Reading
  defaultView: DefaultViewSchema.default('smart'),
  wideLayout: WideLayoutSchema.default('both'),
  defaultChartScale: z.number().int().min(14).max(30).default(18),
  defaultLyricSize: z.number().int().min(14).max(30).default(18),
  defaultSheetMusicScale: z
    .number()
    .int()
    .min(SHEET_MUSIC_SCALE_MIN)
    .max(SHEET_MUSIC_SCALE_MAX)
    .default(DEFAULT_SHEET_MUSIC_SCALE),
  chartDensity: ChartDensitySchema.default('standard'),
  drumPasteMode: DrumPasteModeSchema.default('overwrite'),
  crossStick: z.enum(CROSS_STICKS).default('cross'),
  defaultHighlights: DefaultHighlightsSchema.default('chorus-bridge'),
  highlightPalette: HighlightPaletteSchema.default('orchid'),
  showPinnedCues: z.boolean().default(true),
  oledBlack: z.boolean().default(false),
  reduceMotion: MotionPreferenceSchema.default('system'),

  // Editing & Authoring
  newChartFlow: NewChartFlowSchema.default('search'),
  autoDetectLyrics: AutoDetectLyricsSchema.default('auto'),
  defaultMeter: DefaultMeterSchema.default('4/4'),
  sectionNumbering: SectionNumberingSchema.default('auto'),

  // Home, Library & Discovery
  homeOrder: HomeOrderSchema.default('setlists-first'),
  pinnedSetlistId: z.string().max(120).nullable().default(null),
  recentRows: RecentRowsSchema.default(2),
  homeSongTarget: HomeSongTargetSchema.default('latest'),
  // Keep to these four: earlier versions refuse a whole backup over a value they don't know.
  songsSort: CollectionSortValueSchema.default('name-asc'),
  songsExtraSort: z.enum(EXTRA_SONG_SORTS).nullable().catch(null),
  setlistsSort: CollectionSortValueSchema.default('edited-desc'),
  arrangementsSort: ArrangementSortValueSchema.default('original'),
  searchProvider: SearchProviderSchema.default('itunes'),
  autoFetchPreview: z.boolean().default(true),

  // Tempo, Audio & Count-in
  clickSound: ClickSoundSchema.default('woodblock'),
  accentBeatOne: z.boolean().default(true),
  countInLength: CountInLengthSchema.default('call'),
  playClick: z.boolean().default(false),
  clickLevel: z.number().int().min(OFF).max(topOf('click')).default(0),
  tapCount: TapCountSchema.default(4),
  stopAudioOnCollapse: z.boolean().default(true),
  listenProvider: z.enum(LISTEN_PROVIDERS).default(DEFAULT_LISTEN_PROVIDER),
  // Tidied as it parses: unknown services drop out, and a missing list means every service.
  listenProviders: z.unknown().default(null).transform(parseListenProviders),
  listenDrumCovers: z.boolean().default(true),
  listenDrumCams: z.boolean().default(true),
  referenceSkipSeconds: z.literal(SKIP_INTERVALS).catch(DEFAULT_SKIP_SECONDS),
  timingInspector: z.boolean().default(false),
  visualBeatFlash: z.boolean().default(true),
  playback: z.unknown().default(null).transform(parsePlayback),
  player: z.unknown().default(null).transform(parsePlayer),

  // Gig & Stage
  keepAwake: KeepAwakeModeSchema.default('gig'),
  gigStartFocus: z.boolean().default(false),
  gigSwipeNav: z.boolean().default(true),
  gigShowEstimates: z.boolean().default(true),
  gigUniformScale: z.boolean().default(false),
  gigShowUpNext: z.boolean().default(true),
  pedalNext: z.string().max(32).default('PageDown'),
  pedalPrev: z.string().max(32).default('PageUp'),
  pedalCountIn: z.string().max(32).default('Space'),
  pedalToggleView: z.string().max(32).default('KeyV'),

  // Print & Backups
  scorePreview: z.preprocess(
    (value) => (value === 'One bar' ? 1 : value === 'Off' ? 0 : value),
    z.union([z.literal('Full'), z.int().nonnegative()]).default(1),
  ),
  scoreScale: z.int().min(40).max(120).default(75),
  scoreSort: z.enum(['Latest first', 'Name', 'Most bars']).default('Latest first'),
  backupReminder: BackupReminderSchema.default('quarterly'),
  includePrefsInBackup: z.boolean().default(true),
  lyricsNoticeSeen: z.boolean().default(false),

  // Presets are tidied as they parse (`parsePresets`), so one odd preset never blocks a backup.
  presets: z.unknown().default([]).transform(parsePresets),
});

/**
 * Preferences in a backup. One saved before Recent Songs counted rows has its old count mapped,
 * a Continuous count-in (the click that kept going) becomes Call-in plus Play's click, and the
 * click's volume becomes a level.
 */
export const PreferencesSchema = z.preprocess((input) => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return input;
  let fields = input as Record<string, unknown>;
  if (fields.countInLength === 'continuous') {
    fields = { ...fields, countInLength: 'call', playClick: fields.playClick ?? true };
  }
  if ('clickVolume' in fields) {
    const { clickVolume, ...rest } = fields;
    fields = { clickLevel: legacyClickLevel(clickVolume), ...rest };
  }
  if ('recentRows' in fields) return fields;
  const { recentLimit, ...rest } = fields;
  return recentLimit === undefined ? rest : { ...rest, recentRows: legacyRecentRows(recentLimit) };
}, PreferencesFields);
