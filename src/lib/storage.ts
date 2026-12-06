import { openDB, type IDBPDatabase } from 'idb';
import { migrateChartPinnedLines } from './cut';
import {
  BackupSchema,
  LibrarySchema,
  emptyLibrary,
  now,
  renumberChartNames,
  uid,
  type Backup,
  type Chart,
  type Library,
} from './model';

export const MAX_BACKUP_BYTES = 20 * 1024 * 1024;
export class ConflictError extends Error {
  constructor() {
    super('A newer library was saved in another tab. Your edits are still in this tab.');
    this.name = 'ConflictError';
  }
}
let dbPromise: Promise<IDBPDatabase> | undefined;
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
export function validateLibrary(input: unknown): Library {
  const library = LibrarySchema.parse(input);
  for (const key of ['songs', 'charts', 'versions', 'setlists'] as const) {
    const ids = library[key].map((x) => x.id);
    if (new Set(ids).size !== ids.length) throw new Error(`Duplicate ${key} IDs in project.`);
  }
  const presetIds = library.looks?.presets.map((preset) => preset.id) ?? [];
  if (new Set(presetIds).size !== presetIds.length) throw new Error('Duplicate look preset IDs.');
  const songs = new Set(library.songs.map((s) => s.id));
  const versions = new Set(library.versions.map((v) => v.id));
  for (const chart of library.charts) {
    if (!songs.has(chart.songId)) throw new Error('A chart references a missing song.');
    const ids = chart.content.sections.map((s) => s.id);
    if (new Set(ids).size !== ids.length) throw new Error('Duplicate section IDs in a chart.');
    // Consolidate legacy cueLines / section.cueIds into chart-level pinnedLines on load.
    // Frozen ChartVersions remain immutable in storage and migrate on read in setlists.ts.
    migrateChartPinnedLines(chart);
  }
  for (const setlist of library.setlists) {
    if (new Set(setlist.entries.map((e) => e.id)).size !== setlist.entries.length)
      throw new Error('Duplicate setlist entry IDs.');
    if (setlist.entries.some((e) => !versions.has(e.versionId)))
      throw new Error('A setlist references a missing chart version.');
  }
  return library;
}
export async function readLibrary(): Promise<Library> {
  const db = await database();
  const saved = await db.get('library', 'root');
  return saved === undefined ? emptyLibrary() : validateLibrary(saved);
}
export async function saveLibrary(library: Library, expectedRevision: number): Promise<number> {
  const parsed = validateLibrary(library);
  const db = await database();
  const tx = db.transaction('library', 'readwrite');
  const previous = await tx.store.get('root');
  if ((previous?.revision ?? 0) !== expectedRevision) {
    tx.abort();
    await tx.done.catch(() => {});
    throw new ConflictError();
  }
  if (previous) {
    const previousVersions = new Map(validateLibrary(previous).versions.map((v) => [v.id, v]));
    for (const version of parsed.versions) {
      const existing = previousVersions.get(version.id);
      if (existing && JSON.stringify(existing) !== JSON.stringify(version)) {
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
export async function eraseLibrary(): Promise<void> {
  const db = await database();
  await db.delete('library', 'root');
}
export function createBackup(
  library: Library,
  chartId?: string,
  setlistId?: string,
  preferences?: Backup['preferences'],
): Backup {
  let selected = library;
  if (chartId || setlistId) {
    const setlists = setlistId ? library.setlists.filter((s) => s.id === setlistId) : [];
    const versionIds = new Set(setlists.flatMap((s) => s.entries.map((e) => e.versionId)));
    const versions = library.versions.filter((v) => v.chartId === chartId || versionIds.has(v.id));
    const chartIds = new Set([
      ...(chartId ? [chartId] : []),
      ...versions.map((v) => v.chartId),
      ...setlists.flatMap((s) => s.entries.flatMap((e) => (e.chartId ? [e.chartId] : []))),
    ]);
    const charts = library.charts.filter((c) => chartIds.has(c.id));
    const songIds = new Set(charts.map((c) => c.songId));
    selected = {
      ...library,
      songs: library.songs.filter((s) => songIds.has(s.id)),
      charts,
      versions,
      setlists,
    };
  }
  return {
    format: 'drumcharter-project',
    schemaVersion: 1,
    exportedAt: now(),
    library: validateLibrary(selected),
    ...(preferences ? { preferences } : {}),
  };
}
export function parseBackup(raw: string): Backup {
  if (new TextEncoder().encode(raw).byteLength > MAX_BACKUP_BYTES)
    throw new Error('Backups must be smaller than 20 MB.');
  let input: unknown;
  try {
    input = JSON.parse(raw);
  } catch {
    throw new Error('That file is not valid JSON. Choose a DrumCharter project or library backup.');
  }
  const result = BackupSchema.safeParse(input);
  if (!result.success)
    throw new Error(
      'This is not a supported DrumCharter v1 backup, or it contains invalid data. Your library has not changed.',
    );
  const library = validateLibrary(result.data.library);
  return { ...result.data, library };
}
export function mergeBackup(current: Library, backup: Backup): Library {
  const incoming = validateLibrary(backup.library);
  const merged = validateLibrary(structuredClone(current));
  const songMap = new Map<string, string>(),
    chartMap = new Map<string, string>(),
    versionMap = new Map<string, string>();
  function add<T extends { id: string }>(
    list: T[],
    value: T,
    key = (item: T) => JSON.stringify(item),
    prepend = false,
  ): string {
    const existing = list.find((x) => x.id === value.id);
    if (existing && key(existing) === key(value)) return existing.id;
    const copy = { ...value, id: existing ? uid() : value.id };
    if (prepend) list.unshift(copy);
    else list.push(copy);
    return copy.id;
  }
  // A local shortcut preference is not a conflicting edit of the song's identity.
  // Resolve its chart reference after chart IDs have been mapped on import.
  const songKey = (song: (typeof incoming.songs)[number]) => {
    const record = { ...song };
    delete record.mainChartId;
    return JSON.stringify(record);
  };
  for (const song of incoming.songs) {
    const record = { ...song };
    delete record.mainChartId;
    songMap.set(song.id, add(merged.songs, record, songKey));
  }
  // An automatic number is positional, so renumbering alone is not a conflicting edit.
  const chartKey = (chart: Chart) => {
    const { automaticName, ...record } = chart;
    const generated =
      automaticName === 'arrangement' ||
      (!automaticName && /^Arrangement [1-9]\d*$/.test(chart.content.name));
    return JSON.stringify({
      ...record,
      content: { ...chart.content, name: generated ? '' : chart.content.name },
    });
  };
  for (const chart of [...incoming.charts].reverse())
    chartMap.set(
      chart.id,
      add(merged.charts, { ...chart, songId: songMap.get(chart.songId)! }, chartKey, true),
    );
  for (const song of incoming.songs) {
    const stored = merged.songs.find((item) => item.id === songMap.get(song.id))!;
    const preferredId = song.mainChartId && chartMap.get(song.mainChartId);
    if (
      !stored.mainChartId &&
      preferredId &&
      merged.charts.some((chart) => chart.id === preferredId && chart.songId === stored.id)
    )
      stored.mainChartId = preferredId;
  }
  const orphanCharts = new Map<string, string>();
  const importedChartId = (id: string) => {
    const mapped = chartMap.get(id);
    if (mapped) return mapped;
    if (!orphanCharts.has(id))
      orphanCharts.set(id, merged.charts.some((chart) => chart.id === id) ? uid() : id);
    return orphanCharts.get(id)!;
  };
  for (const version of incoming.versions)
    versionMap.set(
      version.id,
      add(merged.versions, {
        ...version,
        chartId: importedChartId(version.chartId),
        song: { ...version.song, id: songMap.get(version.song.id) ?? version.song.id },
      }),
    );
  for (const setlist of incoming.setlists)
    add(merged.setlists, {
      ...setlist,
      entries: setlist.entries.map((e) => ({
        ...e,
        versionId: versionMap.get(e.versionId)!,
        ...(e.chartId ? { chartId: importedChartId(e.chartId) } : {}),
      })),
    });
  if (incoming.looks) {
    merged.looks ??= { defaultProfile: null, presets: [] };
    // Restoring into an empty setup recovers the default; an existing preference wins.
    merged.looks.defaultProfile ??= structuredClone(incoming.looks.defaultProfile);
    for (const preset of incoming.looks.presets) add(merged.looks.presets, preset);
  }
  renumberChartNames(merged.charts);
  return validateLibrary(merged);
}
export function downloadFile(name: string, content: string, type = 'text/plain;charset=utf-8') {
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
