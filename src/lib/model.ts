import { z } from 'zod';
import { uid } from './uid';
import { AppearanceSchema } from './appearance';
import { PreferencesSchema } from './preferences';

export const DEFAULT_SEARCH_PROVIDER = 'itunes' as const;

export const ROLES = [
  'unknown',
  'intro',
  're-intro',
  'verse',
  'pre-chorus',
  'chorus',
  'post-chorus',
  'bridge',
  'breakdown',
  'instrumental',
  'solo',
  'outro',
  'custom',
] as const;
const LEGACY_ROLE: Record<string, (typeof ROLES)[number]> = {
  refrain: 'chorus',
  interlude: 'instrumental',
};
export const RoleSchema = z.preprocess(
  (value) => (typeof value === 'string' && value in LEGACY_ROLE ? LEGACY_ROLE[value] : value),
  z.enum(ROLES),
);
export type Role = (typeof ROLES)[number];
const id = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[\w-]+$/);
const text = z.string().max(60_000);
const short = z.string().max(300);
const optionalNumber = z.number().positive().max(999).nullable();
export const LineSchema = z.object({
  id,
  text: z.string().max(5000),
  stanza: z.number().int().min(0),
  time: z.number().min(0).nullable(),
});
export type LyricLine = z.infer<typeof LineSchema>;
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
export type LyricSource = z.infer<typeof SourceSchema>;
export const ChangeSchema = z.object({
  id,
  bar: z.number().int().min(1).max(9999),
  bpm: optionalNumber,
  meter: z.string().max(12),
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
export type LyricRange = z.infer<typeof LyricRangeSchema>;
export const SectionSchema = z.object({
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
});
export type Section = z.infer<typeof SectionSchema>;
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
export type ExportProfile = z.infer<typeof ProfileSchema>;
export const LookPresetSchema = z.object({
  id,
  name: z.string().trim().min(1).max(60),
  profile: ProfileSchema,
});
export type LookPreset = z.infer<typeof LookPresetSchema>;
export const PreviewMatchSchema = z.object({
  id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  title: short,
  artist: short,
  album: short,
  duration: z.number().min(0).max(86400),
  version: short,
  link: z.string().max(1000),
});
export type PreviewMatch = z.infer<typeof PreviewMatchSchema>;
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
});
export type Song = z.infer<typeof SongSchema>;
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
});
export type LyricCue = z.infer<typeof LyricCueSchema>;
export const ChartContentSchema = z.object({
  name: short,
  lyricSize: z.number().int().min(14).max(30).optional(),
  chartSize: z.number().int().min(14).max(30).optional(),
  // Optional v1 pinned line indices into chart.source.lines, preserved across cuts/merges/edits.
  pinnedLines: z.array(z.number().int().min(0).max(799)).max(800).optional(),
  // Legacy v1 alias for pinnedLines; accepted on load/backup import and migrated into pinnedLines.
  cueLines: z.array(z.number().int().min(0).max(799)).max(800).optional(),
  // Optional v1 written lyric cues attached to source lines (separate from pinnedLines).
  lyricCues: z.array(LyricCueSchema).max(800).optional(),
  bpm: optionalNumber,
  // Optional v1 marker: true when BPM was auto-populated, false when explicitly edited/cleared.
  bpmAuto: z.boolean().optional(),
  beatUnit: z.enum(['quarter', 'dotted-quarter', 'eighth', 'half']),
  meter: z.string().max(12),
  notes: z.string().max(10_000),
  sections: z.array(SectionSchema).max(300),
  // Optional v1 list of spotted-section keys the user deleted so recalculation keeps them deleted.
  dismissedSpots: z.array(z.string().max(120)).max(100).optional(),
  profile: ProfileSchema,
});
export type ChartContent = z.infer<typeof ChartContentSchema>;
export const ChartSchema = z.object({
  id,
  songId: id,
  automaticName: z.enum(['main', 'arrangement', 'custom']).optional(),
  updatedAt: z.string().datetime(),
  source: SourceSchema,
  originalSource: SourceSchema.optional(),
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
});
export type Chart = z.infer<typeof ChartSchema>;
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
});
export type ChartVersion = z.infer<typeof VersionSchema>;
export const SetlistSchema = z.object({
  id,
  name: short,
  notes: z.string().max(10_000),
  updatedAt: z.string().datetime(),
  entries: z
    .array(z.object({ id, versionId: id, chartId: id.optional(), note: z.string().max(5000) }))
    .max(300),
});
export type Setlist = z.infer<typeof SetlistSchema>;
export const LibrarySchema = z.object({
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
    })
    .optional(),
});
export type Library = z.infer<typeof LibrarySchema>;
export const BackupSchema = z.object({
  format: z.literal('drumcharter-project'),
  schemaVersion: z.literal(1),
  exportedAt: z.string().datetime(),
  library: LibrarySchema,
  preferences: PreferencesSchema.optional(),
});
export type Backup = z.infer<typeof BackupSchema>;

export { uid };
export const now = () => new Date().toISOString();
export const emptyLibrary = (): Library => ({
  schemaVersion: 1,
  revision: 0,
  songs: [],
  charts: [],
  versions: [],
  setlists: [],
});
export const defaultProfile = (): ExportProfile => ({
  lyricMode: 'opening',
  openingLines: 1,
  showNotes: true,
  showMetadata: true,
  showTitle: true,
  titleStyle: 'plain',
  sectionStyle: 'rule',
  paper: 'A4',
  fontSize: 12,
  density: 'comfortable',
});
export function newSection(
  name = 'Section A',
  role: Role = 'unknown',
  lines: LyricLine[] = [],
): Section {
  return {
    id: uid(),
    name,
    titleMode: 'auto',
    role,
    lines,
    bars: null,
    bpm: null,
    meter: '',
    pickup: '',
    notes: '',
    changes: [],
    cueIds: [],
    lyricMode: 'inherit',
    locked: false,
    boundaryLocked: false,
    candidate: false,
    family: null,
    confidence: 'low',
    boundaryConfidence: 'low',
    evidence: 'Name this section or request a suggestion.',
    provenance: 'manual',
  };
}
export function newSong(title = 'Untitled song', artist = ''): Song {
  return {
    id: uid(),
    title,
    artist,
    album: '',
    duration: null,
    provider: 'manual',
    providerId: '',
    sourceUrl: '',
    version: '',
    instrumental: false,
    previewMatch: null,
  };
}
export function newChart(songId: string, source?: LyricSource, profile?: ExportProfile): Chart {
  const lyricSource = source ?? {
    raw: '',
    lines: [],
    markers: [],
    provider: 'manual',
    attribution: '',
    url: '',
    permitted: true,
    warnings: [],
  };
  return {
    id: uid(),
    songId,
    updatedAt: now(),
    source: lyricSource,
    content: {
      name: 'Main chart',
      bpm: null,
      beatUnit: 'quarter',
      meter: '4/4',
      notes: '',
      sections: lyricSource.lines.length
        ? [newSection('Section A', 'unknown', structuredClone(lyricSource.lines))]
        : [],
      profile: profile ? structuredClone(profile) : defaultProfile(),
    },
    workspace: null,
    reviewed: false,
  };
}

/** Charts are inserted at the front of the library; show songs in creation order. */
export function chartsForSong(charts: readonly Chart[], songId: string): Chart[] {
  return charts.filter((chart) => chart.songId === songId).reverse();
}

/** Keep generated names sequential; explicitly renamed charts and frozen versions are independent. */
export function renumberChartNames(charts: Chart[]): void {
  const positions = new Map<string, number>();
  for (let index = charts.length - 1; index >= 0; index--) {
    const chart = charts[index];
    const position = (positions.get(chart.songId) ?? 0) + 1;
    positions.set(chart.songId, position);
    // Earlier backups stored generated arrangement names without a naming mode.
    const mode =
      chart.automaticName ??
      (/^Arrangement [1-9]\d*$/.test(chart.content.name) ? 'arrangement' : undefined);
    if (mode === 'arrangement') {
      chart.automaticName = mode;
      chart.content.name = `Arrangement ${position}`;
    }
  }
}
export function roleLabel(role: Role): string {
  return role === 'unknown'
    ? 'Unassigned'
    : role
        .split('-')
        .map((s) => s[0].toUpperCase() + s.slice(1))
        .join('-');
}
/** Resolve automatic titles from the current order, without modifying stored snapshots. */
export function resolveSectionTitles(sections: Section[]): Section[] {
  const totals = new Map<Role, number>();
  for (const section of sections) {
    if (!section.candidate) totals.set(section.role, (totals.get(section.role) ?? 0) + 1);
  }
  const counts = new Map<Role, number>();
  return sections.map((section) => {
    const count = section.candidate ? 0 : (counts.get(section.role) ?? 0) + 1;
    if (!section.candidate) counts.set(section.role, count);
    if (section.titleMode !== 'auto') return section;
    const label = section.role === 'unknown' ? 'Section' : roleLabel(section.role);
    if (section.candidate) return { ...section, name: `${label}?` };
    const alwaysNumbered = [
      'unknown',
      'verse',
      'chorus',
      'pre-chorus',
      'post-chorus',
      'custom',
    ].includes(section.role);
    const number = alwaysNumbered || (totals.get(section.role) ?? 0) > 1 ? ` ${count}` : '';
    return { ...section, name: `${label}${number}` };
  });
}
/** Legacy names matching their type can become automatic when the arrangement changes. */
export function hasAutomaticSectionTitle(section: Section): boolean {
  if (section.titleMode !== undefined) return section.titleMode === 'auto';
  const name = section.name.trim().toLocaleLowerCase().replace(/\?$/, '');
  const label =
    section.role === 'unknown' ? 'section' : roleLabel(section.role).toLocaleLowerCase();
  return (
    name === label ||
    new RegExp(`^${label}\\s+\\d+$`).test(name) ||
    (section.role === 'unknown' && (/^section [a-z]$/.test(name) || name === 'unnamed section'))
  );
}
export function setSectionRole(section: Section, role: Role): void {
  if (section.titleMode === undefined && hasAutomaticSectionTitle(section))
    section.titleMode = 'auto';
  section.role = role;
  section.locked = true;
}
export function setSectionCustomTitle(section: Section, title: string): void {
  section.name = title;
  section.titleMode = title.trim() ? 'custom' : 'auto';
}
function hashText(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) hash = Math.imul(hash ^ input.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16);
}
export const sourceAnalysisKey = (source: LyricSource) =>
  hashText(
    JSON.stringify(
      source.timing
        ? [source.raw, source.lines, source.markers, source.timing]
        : [source.raw, source.lines, source.markers],
    ),
  );
export const contentHash = (sections: Section[]) => hashText(JSON.stringify(sections));
export function validMeter(meter: string): boolean {
  return !meter || /^(?:[1-9]|[1-5]\d|6[0-4])\/(?:1|2|4|8|16|32|64)$/.test(meter);
}
function deleteUnpinnedVersions(
  library: Library,
  matches: (version: ChartVersion) => boolean,
): void {
  const pinned = new Set(
    library.setlists.flatMap((setlist) => setlist.entries.map((entry) => entry.versionId)),
  );
  library.versions = library.versions.filter(
    (version) => !matches(version) || pinned.has(version.id),
  );
}

/** Remove a working chart and unreferenced versions; prepared setlists keep their snapshots. */
export function deleteChart(library: Library, chartId: string): void {
  if (!library.charts.some((chart) => chart.id === chartId)) return;
  library.charts = library.charts.filter((chart) => chart.id !== chartId);
  for (const song of library.songs) {
    if (song.mainChartId === chartId) delete song.mainChartId;
  }
  renumberChartNames(library.charts);
  deleteUnpinnedVersions(library, (version) => version.chartId === chartId);
}

/** Song snapshots in pinned versions are self-contained and can outlive the library song. */
export function deleteSong(library: Library, songId: string): void {
  if (!library.songs.some((song) => song.id === songId)) return;
  const chartSongs = new Map(library.charts.map((chart) => [chart.id, chart.songId]));
  library.songs = library.songs.filter((song) => song.id !== songId);
  library.charts = library.charts.filter((chart) => chart.songId !== songId);
  deleteUnpinnedVersions(
    library,
    (version) =>
      chartSongs.get(version.chartId) === songId ||
      (!chartSongs.has(version.chartId) && version.song.id === songId),
  );
}

/** Remove a setlist and prune versions whose working chart is already gone and unpinned elsewhere. */
export function deleteSetlist(library: Library, setlistId: string): void {
  if (!library.setlists.some((setlist) => setlist.id === setlistId)) return;
  library.setlists = library.setlists.filter((setlist) => setlist.id !== setlistId);
  const workingCharts = new Set(library.charts.map((chart) => chart.id));
  deleteUnpinnedVersions(library, (version) => !workingCharts.has(version.chartId));
}

export function duplicateChart(chart: Chart, name = `${chart.content.name} (copy)`): Chart {
  const copy = structuredClone(chart);
  return {
    ...copy,
    id: uid(),
    updatedAt: now(),
    automaticName: 'custom',
    content: { ...copy.content, name },
  };
}

/** Persist Song.mainChartId without touching chart timestamps, lyrics, or setlist snapshots. */
export function setMainChart(library: Library, songId: string, chartId: string): boolean {
  const song = library.songs.find((item) => item.id === songId);
  if (!song || !library.charts.some((item) => item.id === chartId && item.songId === songId))
    return false;
  song.mainChartId = chartId;
  return true;
}
