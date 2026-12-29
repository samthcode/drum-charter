import { uid } from './uid';
import type { ChartAppearance } from './appearance-core';
import { preserveRemovedMusic, restoreLinkedMusic, type DrumSheet } from './drums';
import { keptPastLines, pastLrclibLines, type PastLine } from './lrclib-source';
import type { Mix } from './playback/mix';
import type { Preferences } from './preferences-core';
import type { TempoUnit } from './tempo-unit';
import type { ChartEdits, ChartLook, ScoreEdits, ScoreLook, SectionException } from './print/look';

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
export type Role = (typeof ROLES)[number];

export type LyricLine = {
  id: string;
  text: string;
  stanza: number;
  time: number | null;
};

export type LyricMarker = {
  at: number;
  name: string;
  role: Role;
};

export type LyricSource = {
  raw: string;
  lines: LyricLine[];
  markers: LyricMarker[];
  provider: 'manual' | 'demo' | 'lrclib';
  /** Optional v1 LRCLIB record ID. Older charts only name it in `attribution`: see `lrclibIdOf`. */
  lrclibId?: number;
  attribution: string;
  url: string;
  permitted: boolean;
  warnings: string[];
  timing?: {
    raw: string;
    duration: number | null;
    emptyTimes: number[];
  };
};

export type SectionChange = {
  id: string;
  bar: number;
  /** Optional v1 gradual ramp arrival target: bar number (reaches `bpm` on that bar's beat 1) or
   * `'end'` (ramps continuously to the end of the section). Absent means an instant step change. */
  toBar?: number | 'end';
  bpm: number | null;
  meter: string;
  tempoUnit?: TempoUnit;
  note: string;
};

export type LyricRange = {
  start: number;
  end: number;
};

export type Section = {
  id: string;
  name: string;
  titleMode?: 'auto' | 'custom';
  role: Role;
  lines: LyricLine[];
  lyricRange?: LyricRange;
  bars: number | null;
  barsAuto?: boolean;
  barsConfident?: boolean;
  spotKey?: string;
  bpm: number | null;
  meter: string;
  /** Absent on older charts, which carry tempo changes forward. */
  bpmScope?: 'section' | 'following';
  /** Absent on older charts, whose metre changes carry on. */
  meterScope?: 'section';
  /** Absent on older charts, whose changes inside a section carry on after it. */
  changeScope?: 'section';
  /** What this section's tempo counts from here on, when that differs from the one before it. */
  tempoUnit?: TempoUnit;
  /** Optional v1 opt-in free-time / held section with no bar count. */
  fermata?: boolean;
  /** Optional v1 song-clock timestamp (seconds) where the section after this fermata begins. */
  fermataUntil?: number;
  /** Optional v1 per-section toggle: count 1 bar at the next section's tempo at the end of the hold. */
  fermataCountIn?: boolean;
  /** Early and late are mutually exclusive. Zero beats means no automatic correction. */
  pickupBeats?: number;
  vocalDelayBeats?: number;
  pickup: string;
  notes: string;
  changes: SectionChange[];
  cueIds: string[];
  lyricMode: 'inherit' | 'all' | 'opening' | 'selected' | 'none';
  locked: boolean;
  boundaryLocked: boolean;
  candidate: boolean;
  family: string | null;
  confidence: 'high' | 'medium' | 'low';
  boundaryConfidence: 'high' | 'medium' | 'low';
  evidence: string;
  provenance: 'manual' | 'source-heading' | 'lyric-repeat' | 'lyric-timing' | 'template';
  expression?: string;
  highlight?: 'crimson' | 'amber' | 'purple' | 'none';
  cue?: boolean;
  group?: string;
  scriptLine?: string;
  // Optional v1 drum notation examples, in reading order. Owned by this section only.
  sheets?: DrumSheet[];
};

export type ExportProfile = {
  lyricMode: 'all' | 'opening' | 'selected' | 'none';
  openingLines: number;
  showNotes: boolean;
  showMetadata: boolean;
  showTitle: boolean;
  titleStyle: 'plain' | 'rule' | 'solid';
  sectionStyle: 'rule' | 'solid' | 'plain';
  paper: 'A4' | 'Letter';
  fontSize: number;
  density: 'comfortable' | 'compact';
  appearance?: ChartAppearance;
};

export type LookPreset = {
  id: string;
  name: string;
  /** Kept for older readers; the export page reads `look` or `score`. */
  profile: ExportProfile;
  // Optional v1 export look. A preset holds one of them; neither means a legacy chart preset.
  look?: ChartLook;
  score?: ScoreLook;
};

/** An export's preset plus whatever it changed. */
export type ExportChoice<Edits> = { preset: string; edits?: Edits };
export type ChartExport = ExportChoice<ChartEdits> & {
  /** Per-section exceptions by section ID. */
  sections?: Record<string, SectionException>;
};

export type PreviewMatch = {
  id: number;
  title: string;
  artist: string;
  album: string;
  duration: number;
  version: string;
  link: string;
};

/** A beat of a chart, by its section's ID. */
export type ChartBeat = { section: string; bar: number; beat: number };
/** A beat, and when it is heard in a recording, in the recording's own seconds. */
export type SyncAnchor = ChartBeat & { id: string; time: number };
/**
 * What a chart calls the known beats of its recordings, by `SyncAnchor.id`, once an edit has given
 * one another name here or taken its section away. `into` is how far into the song it falls.
 */
export type HeardBeats = Record<string, { into: number; beat?: ChartBeat }>;

export type Song = {
  id: string;
  mainChartId?: string;
  title: string;
  artist: string;
  album: string;
  duration: number | null;
  provider: 'manual' | 'musicbrainz' | 'itunes' | 'demo';
  providerId: string;
  sourceUrl: string;
  artworkUrl?: string;
  version: string;
  instrumental: boolean;
  previewMatch: PreviewMatch | null;
  bpm?: number | null;
  bpmSource?: 'freqblog' | 'deezer' | 'manual';
  // Optional v1 reading preference across every arrangement; never part of song identity.
  hideSheetMusic?: boolean;
  // Optional v1 video to play beside the chart, and where bar 1 falls in it, in seconds.
  youtubeId?: string;
  youtubeOffset?: number;
  // Optional v1 mix, once this song has been given one. Until then it follows Settings.
  mix?: Mix;
  // Optional v1 beat whose place in the video is known. It decides over `youtubeOffset`, which
  // stands in where a chart hasn't its section.
  youtubeAnchor?: SyncAnchor;
};

export type WorkspaceState = {
  mode: 'auto' | 'manual';
  baseHash: string;
  sections: Section[];
  undo: Section[][];
  redo: Section[][];
};

export type LyricCue = {
  line: number;
  placement: 'before' | 'end' | 'after';
  text: string;
  // Optional v1 drum notation examples, in reading order. A music-only cue keeps fallback text.
  sheets?: DrumSheet[];
};

export type ChartContent = {
  name: string;
  lyricSize?: number;
  chartSize?: number;
  pinnedLines?: number[];
  cueLines?: number[];
  lyricCues?: LyricCue[];
  bpm: number | null;
  bpmAuto?: boolean;
  /** Never shown or read: every chart has 'quarter' here, whatever its metre. See tempoUnit. */
  beatUnit: 'quarter' | 'dotted-quarter' | 'eighth' | 'half';
  /** What the BPM counts. Absent on older charts, which count the metre's written beat. */
  tempoUnit?: TempoUnit;
  meter: string;
  notes: string;
  sections: Section[];
  dismissedSpots?: string[];
  profile: ExportProfile;
};

export type Chart = {
  id: string;
  songId: string;
  automaticName?: 'main' | 'arrangement' | 'custom';
  updatedAt: string;
  source: LyricSource;
  originalSource?: LyricSource;
  /**
   * Optional v1: LRCLIB lines from editions found since the original and left again, which section
   * copies may still hold. They must not leave with a shared chart. See `pastLrclibLines`.
   */
  pastLyrics?: PastLine[];
  // One initial recording prediction, including after navigating away during lookup.
  initialTimingPending?: boolean;
  content: ChartContent;
  workspace: WorkspaceState | null;
  analysisBaseline?: {
    sourceKey: string;
    sections: Section[];
  } | null;
  reviewed: boolean;
  view?: 'chart' | 'lyrics';
  // Optional v1 pinned view for standalone gig mode (independent of setlist entries and chart.view).
  gigPinnedView?: 'chart' | 'lyrics';
  // Optional v1 export look for this arrangement. Never part of a saved version.
  exportLook?: ChartExport;
  heardBeats?: HeardBeats;
};

export type ChartVersion = {
  id: string;
  chartId: string;
  song: Song;
  number: number;
  createdAt: string;
  content: ChartContent;
  lyricsPermitted: boolean;
  attribution: string;
  sourceWarnings: string[];
  source?: LyricSource;
  // Optional v1: as on Chart, and with the original's lines, which a version does not keep.
  pastLyrics?: PastLine[];
};

export type SetlistEntryRecord = {
  id: string;
  versionId: string;
  chartId?: string;
  note: string;
  // Optional v1 per-entry view preference (overrides lastView until cleared).
  pinnedView?: 'chart' | 'lyrics';
  // Optional v1 last-opened view for this entry in this setlist.
  lastView?: 'chart' | 'lyrics';
  // Optional v1: gaps the pre-gig check was told are fine for this entry.
  gigOkay?: ('copy' | 'empty' | 'tempo' | 'bars')[];
};

export type Setlist = {
  id: string;
  name: string;
  notes: string;
  updatedAt: string;
  entries: SetlistEntryRecord[];
  // Optional v1 export look for this setlist; section exceptions stay on each chart.
  exportLook?: ExportChoice<ChartEdits>;
};

export type DeletedItem = { id: string; deletedAt: string } & (
  | { kind: 'folder'; name: string; scores: { index: number; score: DrumSheet }[] }
  | { kind: 'score'; score: DrumSheet; index: number }
  | {
      kind: 'song' | 'chart';
      song: Song;
      charts: Chart[];
      versions: ChartVersion[];
      /** Its place in `Library.charts`. */
      index: number;
      /** Optional v1: the song's arrangements as one was deleted, itself included, oldest first. */
      siblings?: string[];
    }
  | { kind: 'setlist'; setlist: Setlist; versions: ChartVersion[] }
);
export type Library = {
  deleted?: DeletedItem[];
  sheetMusic?: DrumSheet[];
  scoreFolders?: string[];
  // Optional v1 mixes of saved scores, by score ID. A score in a chart uses its song's.
  scoreMixes?: Partial<Record<string, Mix>>;
  schemaVersion: 1;
  revision: number;
  songs: Song[];
  charts: Chart[];
  versions: ChartVersion[];
  setlists: Setlist[];
  looks?: {
    defaultProfile: ExportProfile | null;
    presets: LookPreset[];
    // Optional v1 export defaults: the preset new chart/score exports start from (built-in or
    // saved), legacy shared scoreLook, and per-score export choices by score ID.
    defaultPreset?: string;
    defaultScorePreset?: string;
    scoreLook?: ExportChoice<ScoreEdits>;
    scoreLooks?: Record<string, ExportChoice<ScoreEdits>>;
  };
};

export type Backup = {
  format: 'drumcharter-project';
  schemaVersion: 1;
  exportedAt: string;
  library: Library;
  preferences?: Preferences;
};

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
export const emptyLyricSource = (): LyricSource => ({
  raw: '',
  lines: [],
  markers: [],
  provider: 'manual',
  attribution: '',
  url: '',
  permitted: true,
  warnings: [],
});
export function newChart(songId: string, source?: LyricSource, profile?: ExportProfile): Chart {
  const lyricSource = source ?? emptyLyricSource();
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
    // A cue row keeps the type it had as a section, but is not one of the song's sections.
    if (!section.candidate && !section.cue)
      totals.set(section.role, (totals.get(section.role) ?? 0) + 1);
  }
  const counts = new Map<Role, number>();
  return sections.map((section) => {
    if (section.cue) return section;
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
  library.versions = library.versions.filter((version) => {
    if (!matches(version) || pinned.has(version.id)) return true;
    preserveRemovedMusic(library, version.content);
    return false;
  });
}

/** Chart and Cut share whole-chart history. Undo can remove music as well as restore it. */
export function restoreChartSnapshot(library: Library, snapshot: Chart) {
  const index = library.charts.findIndex((chart) => chart.id === snapshot.id);
  if (index < 0) return;
  const { content } = library.charts[index];
  preserveRemovedMusic(library, content, snapshot.content);
  restoreLinkedMusic(library, content, snapshot.content);
  const restored = { ...snapshot, updatedAt: now() };
  // Undo restores the edit, not a completed discovery request.
  if (!library.charts[index].initialTimingPending) delete restored.initialTimingPending;
  library.charts[index] = restored;
}

// An automatic number is positional, so renumbering alone is not a conflicting edit; an export
// look is presentation, so a differently styled copy is the same chart (the local look wins).
// Nor is it another chart for how its recordings are lined up.
// Score links name IDs in one library, so they never make a chart different either.
export function chartImportKey(chart: Chart) {
  const { automaticName, ...record } = chart;
  delete record.exportLook;
  delete record.heardBeats;
  const generated =
    automaticName === 'arrangement' ||
    (!automaticName && /^Arrangement [1-9]\d*$/.test(chart.content.name));
  return JSON.stringify(
    { ...record, content: { ...chart.content, name: generated ? '' : chart.content.name } },
    (key, value) => (key === 'sourceId' ? undefined : value),
  );
}

/** Remove a working chart and unreferenced versions; prepared setlists keep their snapshots. */
export function deleteChart(library: Library, chartId: string): void {
  const chart = library.charts.find((item) => item.id === chartId);
  if (!chart) return;
  preserveRemovedMusic(library, chart.content);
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
  library.charts = library.charts.filter((chart) => {
    if (chart.songId !== songId) return true;
    preserveRemovedMusic(library, chart.content);
    return false;
  });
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
  delete copy.initialTimingPending;
  renewSheetIds(copy.content);
  return {
    ...copy,
    id: uid(),
    updatedAt: now(),
    automaticName: 'custom',
    content: { ...copy.content, name },
  };
}

/** Freeze a working arrangement as its next saved version, ready to add to `library.versions`. */
export function newVersion(library: Library, chartId: string): ChartVersion | undefined {
  const chart = library.charts.find((item) => item.id === chartId);
  const song = chart && library.songs.find((item) => item.id === chart.songId);
  if (!chart || !song) return undefined;
  const numbers = library.versions
    .filter((version) => version.chartId === chartId)
    .map((version) => version.number);
  const past = keptPastLines(chart, pastLrclibLines(chart));
  return {
    id: uid(),
    chartId,
    song: structuredClone(song),
    number: Math.max(0, ...numbers) + 1,
    createdAt: now(),
    content: structuredClone(chart.content),
    lyricsPermitted: chart.source.permitted,
    attribution: chart.source.attribution,
    sourceWarnings: structuredClone(chart.source.warnings),
    source: structuredClone(chart.source),
    ...((past.length || chart.pastLyrics) && { pastLyrics: past }),
  };
}

/** Caption a music-only lyric cue, so older readers' required text stays valid. */
export const MUSIC_CUE_TEXT = 'Drum fill';

type SheetOwner = { sheets?: DrumSheet[] };

/** Every sheet owner in reading order: sections, then written lyric cues. */
function sheetOwners(content: Pick<ChartContent, 'sections' | 'lyricCues'>): SheetOwner[] {
  return [...content.sections, ...(content.lyricCues ?? [])];
}

/** Sheet IDs on a chart's sections and written cues, in order (repeats kept). */
export function contentSheetIds(content: Pick<ChartContent, 'sections' | 'lyricCues'>): string[] {
  return sheetOwners(content).flatMap((owner) => owner.sheets?.map((sheet) => sheet.id) ?? []);
}

/** Sheet IDs present before a change and gone after it: the music the change would remove. */
export function lostSheetIds(
  before: Pick<ChartContent, 'sections' | 'lyricCues'>,
  after: Pick<ChartContent, 'sections' | 'lyricCues'>,
): string[] {
  const kept = new Set(contentSheetIds(after));
  return [...new Set(contentSheetIds(before))].filter((id) => !kept.has(id));
}

/** Deep copies with fresh IDs (paste, duplicate). Linked scores stay linked. */
export function copySheets(sheets: readonly DrumSheet[]): DrumSheet[] {
  return sheets.map((sheet) => ({ ...structuredClone(sheet), id: uid() }));
}

/** Join two owners' lists in order, keeping the first of any repeated identity. */
export function mergeSheetLists(
  first: readonly DrumSheet[] | undefined,
  second: readonly DrumSheet[] | undefined,
): DrumSheet[] | undefined {
  if (!second?.length) return first?.length ? [...first] : undefined;
  if (!first?.length) return [...second];
  const seen = new Set(first.map((sheet) => sheet.id));
  return [...first, ...second.filter((sheet) => !seen.has(sheet.id))];
}

/**
 * Keep sheet IDs unique within one chart's content: a later repeat takes a fresh ID, so the
 * first owner keeps its identity. `taken` IDs (used elsewhere) also count as repeats.
 * Never call this on a frozen ChartVersion. Returns true when an ID changed.
 */
export function ensureUniqueSheetIds(
  content: Pick<ChartContent, 'sections' | 'lyricCues'>,
  taken: Iterable<string> = [],
): boolean {
  const seen = new Set(taken);
  let changed = false;
  for (const owner of sheetOwners(content)) {
    if (!owner.sheets?.length) continue;
    const sheets = uniqueSheetList(owner.sheets, seen);
    if (sheets !== owner.sheets) {
      owner.sheets = sheets;
      changed = true;
    }
  }
  return changed;
}

/** Repair only later copies of a repeated ID. Leave intact lists untouched. */
export function uniqueSheetList(sheets: DrumSheet[], seen = new Set<string>()) {
  let result = sheets;
  for (const [index, sheet] of sheets.entries()) {
    let id = sheet.id;
    if (seen.has(id)) {
      if (result === sheets) result = sheets.slice();
      do id = uid();
      while (seen.has(id));
      result[index] = { ...sheet, id };
    }
    seen.add(id);
  }
  return result;
}

/** Give every sheet in the content a fresh ID, for an independent copy of a chart. */
export function renewSheetIds(content: Pick<ChartContent, 'sections' | 'lyricCues'>): void {
  for (const owner of sheetOwners(content)) {
    if (owner.sheets) owner.sheets = copySheets(owner.sheets);
  }
}

/** Persist Song.mainChartId without touching chart timestamps, lyrics, or setlist snapshots. */
export function setMainChart(library: Library, songId: string, chartId: string): boolean {
  const song = library.songs.find((item) => item.id === songId);
  if (!song || !library.charts.some((item) => item.id === chartId && item.songId === songId))
    return false;
  song.mainChartId = chartId;
  return true;
}

const ID_RE = /^[\w-]{1,120}$/;
const SONG_PROVIDERS = new Set(['manual', 'musicbrainz', 'itunes', 'demo']);
const BPM_SOURCES = new Set(['freqblog', 'deezer', 'manual']);

/** Zero-dependency runtime validator for PreviewMatch objects returned by /api/music. */
export function parsePreviewMatch(input: unknown): PreviewMatch | null {
  if (!input || typeof input !== 'object') return null;
  const obj = input as Record<string, unknown>;
  if (
    typeof obj.id !== 'number' ||
    !Number.isInteger(obj.id) ||
    obj.id <= 0 ||
    obj.id > Number.MAX_SAFE_INTEGER ||
    typeof obj.title !== 'string' ||
    obj.title.length > 300 ||
    typeof obj.artist !== 'string' ||
    obj.artist.length > 300 ||
    typeof obj.album !== 'string' ||
    obj.album.length > 300 ||
    typeof obj.duration !== 'number' ||
    !Number.isFinite(obj.duration) ||
    obj.duration < 0 ||
    obj.duration > 86400 ||
    typeof obj.version !== 'string' ||
    obj.version.length > 300 ||
    typeof obj.link !== 'string' ||
    obj.link.length > 1000
  ) {
    return null;
  }
  return {
    id: obj.id,
    title: obj.title,
    artist: obj.artist,
    album: obj.album,
    duration: obj.duration,
    version: obj.version,
    link: obj.link,
  };
}

/** Zero-dependency runtime validator for Song arrays returned by /api/music search. */
export function parseSongsResponse(data: unknown): Song[] {
  if (!Array.isArray(data)) throw new Error('Invalid search response.');
  const out: Song[] = [];
  for (const item of data) {
    if (!item || typeof item !== 'object') throw new Error('Invalid song in search response.');
    const obj = item as Record<string, unknown>;
    if (
      typeof obj.id !== 'string' ||
      !ID_RE.test(obj.id) ||
      typeof obj.title !== 'string' ||
      obj.title.length > 300 ||
      typeof obj.artist !== 'string' ||
      obj.artist.length > 300 ||
      typeof obj.album !== 'string' ||
      obj.album.length > 300 ||
      (obj.duration !== null &&
        (typeof obj.duration !== 'number' ||
          !Number.isFinite(obj.duration) ||
          obj.duration < 0 ||
          obj.duration > 86400)) ||
      typeof obj.provider !== 'string' ||
      !SONG_PROVIDERS.has(obj.provider) ||
      typeof obj.providerId !== 'string' ||
      obj.providerId.length > 120 ||
      typeof obj.sourceUrl !== 'string' ||
      obj.sourceUrl.length > 1000 ||
      typeof obj.version !== 'string' ||
      obj.version.length > 300 ||
      typeof obj.instrumental !== 'boolean'
    ) {
      throw new Error('Invalid song in search response.');
    }
    const previewMatch =
      obj.previewMatch === undefined || obj.previewMatch === null
        ? null
        : parsePreviewMatch(obj.previewMatch);
    if (obj.previewMatch !== undefined && obj.previewMatch !== null && !previewMatch) {
      throw new Error('Invalid song preview metadata.');
    }
    const song: Song = {
      id: obj.id,
      title: obj.title,
      artist: obj.artist,
      album: obj.album,
      duration: obj.duration as number | null,
      provider: obj.provider as Song['provider'],
      providerId: obj.providerId,
      sourceUrl: obj.sourceUrl,
      version: obj.version,
      instrumental: obj.instrumental,
      previewMatch,
    };
    if (typeof obj.mainChartId === 'string' && ID_RE.test(obj.mainChartId))
      song.mainChartId = obj.mainChartId;
    if (typeof obj.artworkUrl === 'string' && obj.artworkUrl.length <= 1000)
      song.artworkUrl = obj.artworkUrl;
    if (
      obj.bpm === null ||
      (typeof obj.bpm === 'number' && Number.isFinite(obj.bpm) && obj.bpm > 0 && obj.bpm <= 999)
    )
      song.bpm = obj.bpm;
    if (typeof obj.bpmSource === 'string' && BPM_SOURCES.has(obj.bpmSource))
      song.bpmSource = obj.bpmSource as Song['bpmSource'];
    out.push(song);
  }
  return out;
}

/** Older charts kept a pickup as free text. A plain beat count there becomes the
 * vocal entry the Timing page edits; anything else stays as a printed note. */
export function adoptPickupText<
  T extends Pick<Section, 'pickup' | 'pickupBeats' | 'vocalDelayBeats'>,
>(section: T): T {
  const match = /^\s*(\d+(?:\.\d+)?)\s*(?:beats?)?\s*$/i.exec(section.pickup);
  const beats = match ? Number(match[1]) : NaN;
  if (
    !(beats >= 0 && beats <= 16) ||
    section.pickupBeats !== undefined ||
    section.vocalDelayBeats !== undefined
  )
    return section;
  return { ...section, pickup: '', pickupBeats: beats };
}
