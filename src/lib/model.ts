import { z } from 'zod';
import { AppearanceSchema } from './appearance';
import { DrumSheetSchema, ScoreFolderSchema } from './drum-schema';
import { parseMix } from './playback/mix';
import { PreferencesSchema } from './preferences';
import { MAX_LRCLIB_ID, MAX_PAST_LYRICS } from './lrclib-source';
import { ROLES, adoptPickupText } from './model-core';
import {
  ChartEditsSchema,
  ChartLookSchema,
  ScoreEditsSchema,
  ScoreLookSchema,
  SectionExceptionSchema,
} from './print/look';

export * from './model-core';

const LEGACY_ROLE: Record<string, (typeof ROLES)[number]> = {
  refrain: 'chorus',
  interlude: 'instrumental',
};
export const RoleSchema = z.preprocess(
  (value) => (typeof value === 'string' && value in LEGACY_ROLE ? LEGACY_ROLE[value] : value),
  z.enum(ROLES),
);
const id = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[\w-]+$/);
const text = z.string().max(60_000);
const short = z.string().max(300);
const optionalNumber = z.number().positive().max(999).nullable();
// Optional v1 drum notation on a section or written cue. Not capped per owner: merging two
// owners must never truncate music. Each sheet bounds itself, and backups stay under 20 MB.
const sheets = z.array(DrumSheetSchema).optional();
// Tidied as it parses, so an odd mix falls back to the defaults rather than refusing a backup.
const MixSchema = z.unknown().transform(parseMix);
export const LrclibIdSchema = z.number().int().positive().max(MAX_LRCLIB_ID);
export const LineSchema = z.object({
  id,
  text: z.string().max(5000),
  stanza: z.number().int().min(0),
  time: z.number().min(0).nullable(),
});
const PastLyricsSchema = z
  .array(LineSchema.pick({ id: true, text: true }))
  .max(MAX_PAST_LYRICS)
  .optional();
export const MarkerSchema = z.object({
  at: z.number().int().min(0),
  name: short,
  role: RoleSchema,
});
export const SourceSchema = z.object({
  raw: text,
  lines: z.array(LineSchema).max(800),
  markers: z.array(MarkerSchema).max(300),
  provider: z.enum(['manual', 'demo', 'lrclib']),
  // Optional v1 LRCLIB record ID, so shared lyrics can be fetched again rather than sent.
  lrclibId: LrclibIdSchema.optional(),
  attribution: short,
  url: z.string().max(1000),
  // Legacy v1 export-inclusion flag; this is not evidence of a copyright licence.
  permitted: z.boolean(),
  warnings: z.array(z.string().max(1000)).max(100).default([]),
  // Optional on existing backups. Preserve both the formatted and synchronized source.
  timing: z
    .object({
      raw: text,
      duration: z.number().positive().max(86400).nullable(),
      emptyTimes: z.array(z.number().min(0).max(86400)).max(800),
    })
    .optional(),
});
// Optional v1 field: what a BPM counts. Absent means the metre's written beat.
const TempoUnitSchema = z.enum(['dotted-quarter', 'quarter', 'eighth', 'half']);
export const ChangeSchema = z.object({
  id,
  bar: z.number().int().min(1).max(9999),
  toBar: z.union([z.number().int().min(2).max(9999), z.literal('end')]).optional(),
  bpm: optionalNumber,
  meter: z.string().max(12),
  tempoUnit: TempoUnitSchema.optional(),
  note: z.string().max(1000),
});
export const LyricRangeSchema = z
  .object({
    start: z.number().int().min(0).max(800),
    end: z.number().int().min(0).max(800),
  })
  .refine((range) => range.end >= range.start, {
    message: 'Lyric range end must be at least start.',
  });
export const SectionSchema = z
  .object({
    id,
    name: short,
    // Missing on older charts: retain their saved names rather than rewriting them.
    titleMode: z.enum(['auto', 'custom']).optional(),
    role: RoleSchema,
    lines: z.array(LineSchema).max(800),
    // Optional v1 half-open [start, end) range into chart.source.lines.
    lyricRange: LyricRangeSchema.optional(),
    bars: z.number().int().positive().max(9999).nullable(),
    // Optional v1 marker for suggested/default bar counts (plumbed for automatic detection).
    barsAuto: z.boolean().optional(),
    // Optional v1 confidence flag for automatic bar counts (false = uncertain, review recommended).
    barsConfident: z.boolean().optional(),
    // Optional v1 identity for timing-spotted sections (e.g. 'intro', 'outro', 'instrumental:12').
    spotKey: z.string().max(120).optional(),
    bpm: optionalNumber,
    meter: z.string().max(12),
    bpmScope: z.enum(['section', 'following']).optional(),
    // Optional v1 marker: this section's metre goes back afterwards instead of carrying on.
    meterScope: z.literal('section').optional(),
    // Optional v1 marker: changes inside this section end with it.
    changeScope: z.literal('section').optional(),
    tempoUnit: TempoUnitSchema.optional(),
    // Optional v1 opt-in free-time / fermata section with no bar count.
    fermata: z.boolean().optional(),
    fermataUntil: z.number().min(0).max(86400).optional(),
    fermataCountIn: z.boolean().optional(),
    pickupBeats: z.number().min(0).max(16).optional(),
    vocalDelayBeats: z.number().positive().max(16).optional(),
    pickup: short,
    notes: z.string().max(10_000),
    changes: z.array(ChangeSchema).max(100),
    // Derived from chart.content.pinnedLines for range-backed sections; also retains
    // local-copy-only pins whose line IDs do not exist in chart.source.lines.
    cueIds: z.array(id).max(800),
    lyricMode: z.enum(['inherit', 'all', 'opening', 'selected', 'none']),
    locked: z.boolean(),
    boundaryLocked: z.boolean(),
    candidate: z.boolean(),
    family: z.string().max(120).nullable(),
    confidence: z.enum(['high', 'medium', 'low']),
    boundaryConfidence: z.enum(['high', 'medium', 'low']).default('low'),
    evidence: z.string().max(1500),
    provenance: z.enum(['manual', 'source-heading', 'lyric-repeat', 'lyric-timing', 'template']),
    // Optional chart-sheet fields. Absent on v1 backups; derived from bars/notes/role.
    expression: z.string().max(400).optional(),
    highlight: z.enum(['crimson', 'amber', 'purple', 'none']).optional(),
    cue: z.boolean().optional(),
    group: z.string().max(40).optional(),
    scriptLine: z.string().max(24_000).optional(),
    sheets,
  })
  .transform(adoptPickupText);
export const ProfileSchema = z.object({
  lyricMode: z.enum(['all', 'opening', 'selected', 'none']),
  openingLines: z.number().int().min(1).max(8),
  showNotes: z.boolean(),
  showMetadata: z.boolean(),
  showTitle: z.boolean(),
  titleStyle: z.enum(['plain', 'rule', 'solid']).default('plain'),
  sectionStyle: z.enum(['rule', 'solid', 'plain']),
  paper: z.enum(['A4', 'Letter']),
  fontSize: z.number().int().min(10).max(20),
  density: z.enum(['comfortable', 'compact']),
  appearance: AppearanceSchema.optional(),
});
export const LookPresetSchema = z.object({
  id,
  name: z.string().trim().min(1).max(60),
  profile: ProfileSchema,
  look: ChartLookSchema.optional(),
  score: ScoreLookSchema.optional(),
});
const choice = <E extends z.ZodType>(edits: E) => z.object({ preset: id, edits: edits.optional() });
const ChartChoiceSchema = choice(ChartEditsSchema);
export const PreviewMatchSchema = z.object({
  id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  title: short,
  artist: short,
  album: short,
  duration: z.number().min(0).max(86400),
  version: short,
  link: z.string().max(1000),
});
const ChartBeatSchema = z.object({
  section: id,
  bar: z.number().int().min(1).max(9999),
  beat: z.number().int().min(1).max(99),
});
export const SongSchema = z.object({
  id,
  // Optional v1 preference. Recents still follows chart edit times.
  mainChartId: id.optional(),
  title: short,
  artist: short,
  album: short,
  duration: z.number().min(0).max(86400).nullable(),
  provider: z.enum(['manual', 'musicbrainz', 'itunes', 'demo']),
  providerId: z.string().max(120),
  sourceUrl: z.string().max(1000),
  artworkUrl: z.string().max(1000).optional(),
  version: short,
  instrumental: z.boolean(),
  previewMatch: PreviewMatchSchema.nullable().default(null),
  // Optional v1 cached song tempo and provenance (auto-detected or manual).
  bpm: optionalNumber.optional(),
  bpmSource: z.enum(['freqblog', 'deezer', 'manual']).optional(),
  // Optional v1 video beside the chart. Audio files of a song are never in the library.
  youtubeId: z
    .string()
    .regex(/^[\w-]{11}$/)
    .optional(),
  youtubeOffset: z.number().min(-3600).max(3600).optional(),
  youtubeAnchor: ChartBeatSchema.extend({
    id,
    time: z.number().min(-3600).max(3600),
  }).optional(),
  // Optional v1 song-wide reading preference. A backup merge keeps the local choice.
  hideSheetMusic: z.boolean().optional(),
  mix: MixSchema.optional(),
});
export const WorkspaceSchema = z.object({
  mode: z.enum(['auto', 'manual']),
  baseHash: z.string().max(80),
  sections: z.array(SectionSchema).max(300),
  undo: z.array(z.array(SectionSchema).max(300)).max(15),
  redo: z.array(z.array(SectionSchema).max(300)).max(15),
});
export const LyricCueSchema = z.object({
  line: z.number().int().min(0).max(799),
  placement: z.enum(['before', 'end', 'after']),
  text: z.string().trim().min(1).max(300),
  sheets,
});
export const ChartContentSchema = z.object({
  name: short,
  lyricSize: z.number().int().min(14).max(30).optional(),
  chartSize: z.number().int().min(14).max(30).optional(),
  // Optional v1 pinned line indices into chart.source.lines, preserved across cuts/merges/edits.
  pinnedLines: z.array(z.number().int().min(0).max(799)).max(800).optional(),
  // Legacy v1 alias for pinnedLines; accepted on load/backup import and migrated into pinnedLines.
  cueLines: z.array(z.number().int().min(0).max(799)).max(800).optional(),
  // Each of up to 800 lines has an end and an after slot, plus one before line one.
  lyricCues: z
    .array(LyricCueSchema)
    .max(2 * 800 + 1)
    .optional(),
  bpm: optionalNumber,
  // Optional v1 marker: true when BPM was auto-populated, false when explicitly edited/cleared.
  bpmAuto: z.boolean().optional(),
  // Legacy v1 field, never shown or read. `tempoUnit` says what the BPM counts.
  beatUnit: z.enum(['quarter', 'dotted-quarter', 'eighth', 'half']),
  tempoUnit: TempoUnitSchema.optional(),
  meter: z.string().max(12),
  notes: z.string().max(10_000),
  sections: z.array(SectionSchema).max(300),
  // Optional v1 list of spotted-section keys the user deleted so recalculation keeps them deleted.
  dismissedSpots: z.array(z.string().max(120)).max(100).optional(),
  profile: ProfileSchema,
});
export const ChartSchema = z.object({
  id,
  songId: id,
  automaticName: z.enum(['main', 'arrangement', 'custom']).optional(),
  updatedAt: z.string().datetime(),
  source: SourceSchema,
  originalSource: SourceSchema.optional(),
  // Optional v1: LRCLIB lines from earlier editions that section copies may still hold.
  pastLyrics: PastLyricsSchema,
  initialTimingPending: z.boolean().optional(),
  content: ChartContentSchema,
  workspace: WorkspaceSchema.nullable(),
  // Optional for schema-v1 backups; never infer this from an edited arrangement.
  analysisBaseline: z
    .object({
      sourceKey: z.string().max(80),
      sections: z.array(SectionSchema).max(300),
    })
    .nullable()
    .optional(),
  reviewed: z.boolean(),
  // Optional. Unset charts open on lyrics only when they have lyrics and no sections.
  view: z.enum(['chart', 'lyrics']).optional(),
  // Optional v1 pinned view for standalone gig mode (overrides chart.view / Settings default on open).
  gigPinnedView: z.enum(['chart', 'lyrics']).optional(),
  exportLook: ChartChoiceSchema.extend({
    sections: z
      .record(id, SectionExceptionSchema)
      .refine((sections) => Object.keys(sections).length <= 300)
      .optional(),
  }).optional(),
  // Optional v1 names this chart has for beats its recordings are lined up by.
  heardBeats: z
    .record(id, z.object({ into: z.number(), beat: ChartBeatSchema.optional() }))
    .optional(),
});
export const VersionSchema = z.object({
  id,
  chartId: id,
  song: SongSchema,
  number: z.number().int().positive(),
  createdAt: z.string().datetime(),
  content: ChartContentSchema,
  lyricsPermitted: z.boolean(),
  attribution: short,
  sourceWarnings: z.array(z.string().max(1000)).max(100).default([]),
  // New snapshots retain lyrics-only songs; older v1 snapshots derive lyrics from sections.
  source: SourceSchema.optional(),
  pastLyrics: PastLyricsSchema,
});
export const SetlistEntryViewSchema = z.enum(['chart', 'lyrics']);
export const SetlistSchema = z.object({
  id,
  name: short,
  notes: z.string().max(10_000),
  updatedAt: z.string().datetime(),
  entries: z
    .array(
      z.object({
        id,
        versionId: id,
        chartId: id.optional(),
        note: z.string().max(5000),
        // Optional v1 per-entry view preferences; live on the setlist entry, never on ChartVersion.
        pinnedView: SetlistEntryViewSchema.optional(),
        lastView: SetlistEntryViewSchema.optional(),
        gigOkay: z
          .array(z.enum(['copy', 'empty', 'tempo', 'bars']))
          .max(4)
          .optional(),
      }),
    )
    .max(300),
  exportLook: ChartChoiceSchema.optional(),
});
const deletedMeta = { id, deletedAt: z.string().datetime() };
const index = z.int().nonnegative();
const versions = z.array(VersionSchema).max(10000);
const indexedScore = { score: DrumSheetSchema, index };
const deletedItem = z.discriminatedUnion('kind', [
  z.object({ ...deletedMeta, kind: z.literal('score'), ...indexedScore }),
  z.object({
    ...deletedMeta,
    kind: z.literal('folder'),
    name: ScoreFolderSchema,
    scores: z.array(z.object(indexedScore)),
  }),
  z.object({
    ...deletedMeta,
    kind: z.literal('song'),
    song: SongSchema,
    charts: z.array(ChartSchema).max(3000),
    versions,
    index,
  }),
  z.object({
    ...deletedMeta,
    kind: z.literal('chart'),
    song: SongSchema,
    charts: z.array(ChartSchema).length(1),
    versions,
    index,
    siblings: z.array(id).max(3000).optional(),
  }),
  z.object({ ...deletedMeta, kind: z.literal('setlist'), setlist: SetlistSchema, versions }),
]);
export const LibrarySchema = z.object({
  deleted: z.array(deletedItem).optional(),
  sheetMusic: sheets,
  scoreFolders: z.array(ScoreFolderSchema).optional(),
  scoreMixes: z.record(id, MixSchema).optional(),
  schemaVersion: z.literal(1),
  revision: z.number().int().min(0),
  songs: z.array(SongSchema).max(3000),
  charts: z.array(ChartSchema).max(3000),
  versions: z.array(VersionSchema).max(10_000),
  setlists: z.array(SetlistSchema).max(500),
  looks: z
    .object({
      defaultProfile: ProfileSchema.nullable(),
      presets: z.array(LookPresetSchema).max(100),
      defaultPreset: id.optional(),
      defaultScorePreset: id.optional(),
      scoreLook: choice(ScoreEditsSchema).optional(),
      scoreLooks: z.record(id, choice(ScoreEditsSchema)).optional(),
    })
    .optional(),
});
export const BackupSchema = z.object({
  format: z.literal('drumcharter-project'),
  schemaVersion: z.literal(1),
  exportedAt: z.string().datetime(),
  library: LibrarySchema,
  preferences: PreferencesSchema.optional(),
});
