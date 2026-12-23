import { openDB, type IDBPDatabase } from 'idb';
import { migrateChartPinnedLines } from './cut';
import {
  emptyLibrary,
  ensureUniqueSheetIds,
  uniqueSheetList,
  now,
  type Backup,
  type ChartVersion,
  type Library,
} from './model-core';

export const MAX_BACKUP_BYTES = 20 * 1024 * 1024;

export class ConflictError extends Error {
  constructor() {
    super('A newer library was saved in another tab. Your edits are still in this tab.');
    this.name = 'ConflictError';
  }
}

let dbPromise: Promise<IDBPDatabase> | undefined;
let initialLoadPromise: Promise<Library> | undefined;
const versionFingerprintCache = new WeakMap<ChartVersion, string>();

function versionFingerprint(version: ChartVersion): string {
  let cached = versionFingerprintCache.get(version);
  if (cached === undefined) {
    cached = JSON.stringify(version);
    versionFingerprintCache.set(version, cached);
  }
  return cached;
}

function database() {
  if (!dbPromise)
    dbPromise = openDB('drumcharter', 1, {
      upgrade(db) {
        db.createObjectStore('library');
      },
      blocking() {
        dbPromise?.then((db) => db.close());
        dbPromise = undefined;
      },
      terminated() {
        dbPromise = undefined;
      },
    }).catch((error) => {
      dbPromise = undefined;
      throw error;
    });
  return dbPromise;
}

export function checkLibraryIntegrity(library: Library): Library {
  for (const key of ['songs', 'charts', 'versions', 'setlists'] as const) {
    const list = library[key];
    const seen = new Set<string>();
    for (const item of list) {
      if (seen.has(item.id)) throw new Error(`Duplicate ${key} IDs in project.`);
      seen.add(item.id);
    }
  }
  const deletedIds = new Set<string>();
  for (const item of library.deleted ?? []) {
    if (deletedIds.has(item.id)) throw new Error('Duplicate Recently deleted IDs.');
    deletedIds.add(item.id);
    if (item.kind === 'score' || item.kind === 'folder') continue;
    // Validate dependencies inside the snapshot, independent of live records.
    checkLibraryIntegrity({
      ...emptyLibrary(),
      versions: item.versions,
      ...(item.kind === 'setlist'
        ? { setlists: [item.setlist] }
        : { songs: [item.song], charts: item.charts }),
    });
  }
  const presets = library.looks?.presets;
  if (presets) {
    const seenPresets = new Set<string>();
    for (const preset of presets) {
      if (seenPresets.has(preset.id)) throw new Error('Duplicate look preset IDs.');
      seenPresets.add(preset.id);
    }
  }
  if (library.sheetMusic) {
    const repaired = uniqueSheetList(library.sheetMusic);
    if (repaired !== library.sheetMusic) library.sheetMusic = repaired;
  }
  const songs = new Set(library.songs.map((s) => s.id));
  const versions = new Set(library.versions.map((v) => v.id));
  for (const chart of library.charts) {
    if (!songs.has(chart.songId)) throw new Error('A chart references a missing song.');
    const seenSections = new Set<string>();
    for (const section of chart.content.sections) {
      if (seenSections.has(section.id)) throw new Error('Duplicate section IDs in a chart.');
      seenSections.add(section.id);
    }
    // Consolidate legacy cueLines / section.cueIds into chart-level pinnedLines on load.
    // Frozen ChartVersions remain immutable in storage and migrate on read in setlists.ts.
    migrateChartPinnedLines(chart);
    // Sheet identity is scoped to one arrangement. Repair a repeat rather than refuse the
    // library; frozen versions keep their saved IDs.
    ensureUniqueSheetIds(chart.content);
  }
  for (const setlist of library.setlists) {
    const seenEntries = new Set<string>();
    for (const entry of setlist.entries) {
      if (seenEntries.has(entry.id)) throw new Error('Duplicate setlist entry IDs.');
      seenEntries.add(entry.id);
      if (!versions.has(entry.versionId))
        throw new Error('A setlist references a missing chart version.');
    }
  }
  return library;
}

/**
 * Fast structural check for libraries already written by DrumCharter into local IndexedDB.
 * Falls back to full Zod validation (loaded lazily) whenever legacy defaults/coercions or anomalies appear.
 */
export function canFastPathLibrary(input: unknown): input is Library {
  if (!input || typeof input !== 'object') return false;
  const candidate = input as Partial<Library>;
  if (
    candidate.schemaVersion !== 1 ||
    typeof candidate.revision !== 'number' ||
    !Array.isArray(candidate.songs) ||
    !Array.isArray(candidate.charts) ||
    !Array.isArray(candidate.versions) ||
    (candidate.sheetMusic !== undefined && !Array.isArray(candidate.sheetMusic)) ||
    (candidate.scoreFolders !== undefined &&
      (!Array.isArray(candidate.scoreFolders) ||
        candidate.scoreFolders.some((name) => typeof name !== 'string'))) ||
    !Array.isArray(candidate.setlists)
  ) {
    return false;
  }
  for (const song of candidate.songs) {
    if (
      !song ||
      typeof song !== 'object' ||
      typeof song.id !== 'string' ||
      !('previewMatch' in song)
    )
      return false;
  }
  for (const chart of candidate.charts) {
    if (
      !chart ||
      typeof chart !== 'object' ||
      typeof chart.id !== 'string' ||
      !chart.source ||
      !Array.isArray(chart.source.warnings) ||
      !chart.content ||
      !Array.isArray(chart.content.sections)
    ) {
      return false;
    }
    for (const section of chart.content.sections) {
      const role = section?.role as string | undefined;
      if (
        !section ||
        typeof section.id !== 'string' ||
        role === 'refrain' ||
        role === 'interlude' ||
        !section.boundaryConfidence
      ) {
        return false;
      }
    }
  }
  for (const version of candidate.versions) {
    if (
      !version ||
      typeof version !== 'object' ||
      typeof version.id !== 'string' ||
      !Array.isArray(version.sourceWarnings) ||
      !version.song ||
      !('previewMatch' in version.song)
    ) {
      return false;
    }
  }
  return true;
}

function lookNeedsMigration(look: Record<string, unknown> | undefined) {
  if (!look || typeof look !== 'object') return false;
  return (
    typeof look.railWidth !== 'number' ||
    typeof look.formMarks !== 'boolean' ||
    typeof look.showTempo === 'boolean' ||
    look.layout === 'stand' ||
    look.layout === 'session' ||
    look.layout === 'stage' ||
    look.layout === 'roadmap'
  );
}

function editsNeedMigration(edits: Record<string, unknown> | undefined) {
  if (!edits || typeof edits !== 'object') return false;
  if (Object.values(edits).some((value) => value === undefined)) return true;
  return (
    typeof edits.showTempo === 'boolean' ||
    edits.layout === 'stand' ||
    edits.layout === 'session' ||
    edits.layout === 'stage' ||
    edits.layout === 'roadmap'
  );
}

async function normaliseTrustedLooks(library: Library): Promise<Library> {
  const needs =
    (library.looks?.presets ?? []).some((p) =>
      lookNeedsMigration(p.look as Record<string, unknown> | undefined),
    ) ||
    library.charts.some((c) =>
      editsNeedMigration(c.exportLook?.edits as Record<string, unknown> | undefined),
    ) ||
    library.setlists.some((s) =>
      editsNeedMigration(s.exportLook?.edits as Record<string, unknown> | undefined),
    ) ||
    editsNeedMigration(library.looks?.scoreLook?.edits as Record<string, unknown> | undefined) ||
    Object.values(library.looks?.scoreLooks ?? {}).some((choice) =>
      editsNeedMigration(choice.edits as Record<string, unknown> | undefined),
    );
  if (!needs) return library;
  const { ChartEditsSchema, ChartLookSchema, ScoreEditsSchema, ScoreLookSchema } =
    await import('./print/look');
  // Normalise export looks in place without touching immutable `versions`.
  for (const preset of library.looks?.presets ?? []) {
    if (preset.look) preset.look = ChartLookSchema.parse(preset.look);
    if (preset.score) preset.score = ScoreLookSchema.parse(preset.score);
  }
  for (const chart of library.charts) {
    if (chart.exportLook?.edits)
      chart.exportLook.edits = ChartEditsSchema.parse(chart.exportLook.edits);
  }
  for (const setlist of library.setlists) {
    if (setlist.exportLook?.edits)
      setlist.exportLook.edits = ChartEditsSchema.parse(setlist.exportLook.edits);
  }
  if (library.looks?.scoreLook?.edits) {
    library.looks.scoreLook.edits = ScoreEditsSchema.parse(library.looks.scoreLook.edits);
  }
  if (library.looks?.scoreLooks) {
    for (const choice of Object.values(library.looks.scoreLooks)) {
      if (choice.edits) choice.edits = ScoreEditsSchema.parse(choice.edits);
    }
  }
  return library;
}

async function parseTrustedLibrary(input: unknown): Promise<Library> {
  if (canFastPathLibrary(input)) {
    return normaliseTrustedLooks(checkLibraryIntegrity(input));
  }
  const { validateLibrary } = await import('./storage');
  return validateLibrary(input);
}

export async function readLibrary(): Promise<Library> {
  const db = await database();
  const saved = await db.get('library', 'root');
  return saved === undefined ? emptyLibrary() : parseTrustedLibrary(saved);
}

/**
 * Start reading the local library eagerly at client module load time so IndexedDB I/O
 * overlaps with React hydration instead of waiting for post-hydration effects.
 */
export function preloadLibrary(): Promise<Library> {
  if (!initialLoadPromise) {
    initialLoadPromise = readLibrary().catch((error) => {
      initialLoadPromise = undefined;
      throw error;
    });
  }
  return initialLoadPromise;
}

export function consumePreloadedLibrary(): Promise<Library> {
  const promise = initialLoadPromise ?? readLibrary();
  initialLoadPromise = undefined;
  return promise;
}

export async function saveLibrary(library: Library, expectedRevision: number): Promise<number> {
  const parsed = await parseTrustedLibrary(library);
  const db = await database();
  const tx = db.transaction('library', 'readwrite');
  const previous = (await tx.store.get('root')) as Library | undefined;
  if ((previous?.revision ?? 0) !== expectedRevision) {
    tx.abort();
    await tx.done.catch(() => {});
    throw new ConflictError();
  }
  if (previous && Array.isArray(previous.versions) && previous.versions.length > 0) {
    const previousVersions = new Map<string, ChartVersion>(previous.versions.map((v) => [v.id, v]));
    for (const version of parsed.versions) {
      const existing = previousVersions.get(version.id);
      if (existing && versionFingerprint(existing) !== versionFingerprint(version)) {
        tx.abort();
        await tx.done.catch(() => {});
        throw new Error('Saved chart versions are immutable. Save a new version instead.');
      }
    }
  }
  const revision = expectedRevision + 1;
  await tx.store.put({ ...parsed, revision }, 'root');
  await tx.done;
  return revision;
}

const UNSAVED_KEY = 'drumcharter:unsaved:v1';

/**
 * A page that is closed or reloaded takes its unfinished IndexedDB transaction with it, so
 * edits still being saved as it goes are left here too: localStorage is written before the
 * page can go. A library too big for it is simply not kept, as before.
 */
export function keepUnsaved(library: Library, revision: number) {
  try {
    localStorage.setItem(UNSAVED_KEY, JSON.stringify({ ...library, revision }));
  } catch {
    dropUnsaved();
  }
}

export function dropUnsaved() {
  try {
    localStorage.removeItem(UNSAVED_KEY);
  } catch {
    /* Nothing was kept where storage is blocked. */
  }
}

/**
 * The edits the last page left behind, once. Only over the very library they were made on: a
 * later revision means that their save finished, or that another tab has saved since.
 */
export async function takeUnsaved(saved: Library): Promise<Library | undefined> {
  try {
    const kept = localStorage.getItem(UNSAVED_KEY);
    if (!kept) return undefined;
    dropUnsaved();
    const library = JSON.parse(kept) as Partial<Library>;
    if (library.revision !== saved.revision) return undefined;
    const { validateLibrary } = await import('./storage');
    return validateLibrary(library);
  } catch {
    return undefined;
  }
}

export async function eraseLibrary(): Promise<void> {
  initialLoadPromise = undefined;
  dropUnsaved();
  const db = await database();
  await db.delete('library', 'root');
}

export function selectBackupLibrary(
  library: Library,
  only?: readonly string[],
  setlistId?: string,
): Library {
  if (!only && !setlistId) return library;
  const setlists = setlistId ? library.setlists.filter((s) => s.id === setlistId) : [];
  const versionIds = new Set(setlists.flatMap((s) => s.entries.map((e) => e.versionId)));
  const versions = library.versions.filter(
    (v) => only?.includes(v.chartId) || versionIds.has(v.id),
  );
  const chartIds = new Set([
    ...(only ?? []),
    ...versions.map((v) => v.chartId),
    ...setlists.flatMap((s) => s.entries.flatMap((e) => (e.chartId ? [e.chartId] : []))),
  ]);
  const charts = library.charts.filter((c) => chartIds.has(c.id));
  const songIds = new Set(charts.map((c) => c.songId));
  // A project includes attached notation, never the person's unrelated music collection.
  const selected = { ...library };
  delete selected.sheetMusic;
  delete selected.scoreFolders;
  delete selected.deleted;
  return {
    ...selected,
    songs: library.songs.filter((s) => songIds.has(s.id)),
    charts,
    versions,
    setlists,
  };
}

/** Build a v1 backup from an already-trusted local library without pulling Zod into initial bundles. */
export function buildLocalBackup(
  library: Library,
  chartIds?: readonly string[],
  setlistId?: string,
  preferences?: Backup['preferences'],
): Backup {
  const selected = checkLibraryIntegrity(selectBackupLibrary(library, chartIds, setlistId));
  return {
    format: 'drumcharter-project',
    schemaVersion: 1,
    exportedAt: now(),
    library: selected,
    ...(preferences ? { preferences } : {}),
  };
}

export function downloadFile(name: string, content: BlobPart, type = 'text/plain;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const fileSlug = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 80)
    .toLowerCase() || 'drumcharter';

export function safeExternalUrl(input: string): string | undefined {
  try {
    const url = new URL(input);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined;
  } catch {
    return undefined;
  }
}
