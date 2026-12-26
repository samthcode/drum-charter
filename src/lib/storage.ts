import { mainChart } from './chart-names';
import { importMusic } from './drums';
import {
  BackupSchema,
  LibrarySchema,
  VersionSchema,
  now,
  renumberChartNames,
  uid,
  type Backup,
  type ChartVersion,
  chartImportKey,
  type Library,
} from './model';
import { MAX_BACKUP_BYTES, checkLibraryIntegrity, selectBackupLibrary } from './library-store';

export {
  ConflictError,
  MAX_BACKUP_BYTES,
  consumePreloadedLibrary,
  downloadFile,
  eraseLibrary,
  fileSlug,
  preloadLibrary,
  readLibrary,
  safeExternalUrl,
  saveLibrary,
} from './library-store';

export function validateLibrary(input: unknown): Library {
  const library = LibrarySchema.parse(input);
  return checkLibraryIntegrity(library);
}

/** A saved version with the schema's defaults filled in, or undefined if it is not one. */
export function normaliseVersion(version: ChartVersion): ChartVersion | undefined {
  return VersionSchema.safeParse(version).data;
}

export function createBackup(
  library: Library,
  chartId?: string,
  setlistId?: string,
  preferences?: Backup['preferences'],
): Backup {
  const selected = selectBackupLibrary(library, chartId ? [chartId] : undefined, setlistId);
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
  return mergeBackupWithIds(current, backup).library;
}

/** Merges a backup and reports the ID each of its setlists ended up with. */
export function mergeBackupWithIds(
  current: Library,
  backup: Backup,
): { library: Library; setlistIds: Map<string, string> } {
  const incoming = validateLibrary(backup.library);
  const merged = validateLibrary(structuredClone(current));
  const songMap = new Map<string, string>(),
    chartMap = new Map<string, string>(),
    versionMap = new Map<string, string>(),
    presetMap = new Map<string, string>();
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
  const droppedPresets = new Set<string>();
  const remapPresetId = (presetId: string) =>
    droppedPresets.has(presetId) ? undefined : (presetMap.get(presetId) ?? presetId);
  const remapChoice = <T extends { preset: string }>(choice: T | undefined): T | undefined => {
    if (!choice) return undefined;
    const mapped = remapPresetId(choice.preset);
    return mapped ? { ...choice, preset: mapped } : undefined;
  };
  // Merge presets first so any ID reallocated on collision remaps dependent export choices.
  if (incoming.looks) {
    merged.looks ??= { defaultProfile: null, presets: [] };
    merged.looks.defaultProfile ??= structuredClone(incoming.looks.defaultProfile);
    for (const preset of incoming.looks.presets) {
      const existing = merged.looks.presets.find((x) => x.id === preset.id);
      if (existing && JSON.stringify(existing) === JSON.stringify(preset)) {
        presetMap.set(preset.id, existing.id);
        continue;
      }
      if (merged.looks.presets.length >= 100) {
        droppedPresets.add(preset.id);
        continue;
      }
      presetMap.set(preset.id, add(merged.looks.presets, preset));
    }
    if (!merged.looks.defaultPreset && incoming.looks.defaultPreset) {
      const mapped = remapPresetId(incoming.looks.defaultPreset);
      if (mapped) merged.looks.defaultPreset = mapped;
    }
    if (!merged.looks.defaultScorePreset && incoming.looks.defaultScorePreset) {
      const mapped = remapPresetId(incoming.looks.defaultScorePreset);
      if (mapped) merged.looks.defaultScorePreset = mapped;
    }
    if (!merged.looks.scoreLook && incoming.looks.scoreLook) {
      const mapped = remapChoice(structuredClone(incoming.looks.scoreLook));
      if (mapped) merged.looks.scoreLook = mapped;
    }
  }
  // Local shortcut and reading preferences are not conflicting edits of the song's identity:
  // a matching song keeps the local choices. Resolve the chart reference after chart IDs
  // have been mapped on import.
  const songKey = (song: (typeof incoming.songs)[number]) => {
    const record = { ...song };
    delete record.mainChartId;
    delete record.hideSheetMusic;
    delete record.youtubeId;
    delete record.youtubeOffset;
    delete record.mix;
    delete record.youtubeAnchor;
    return JSON.stringify(record);
  };
  for (const song of incoming.songs) {
    const record = { ...song };
    delete record.mainChartId;
    songMap.set(song.id, add(merged.songs, record, songKey));
  }
  for (const chart of [...incoming.charts].reverse())
    chartMap.set(
      chart.id,
      add(
        merged.charts,
        {
          ...chart,
          songId: songMap.get(chart.songId)!,
          ...(chart.exportLook ? { exportLook: remapChoice(chart.exportLook) } : {}),
        },
        chartImportKey,
        true,
      ),
    );
  for (const song of incoming.songs) {
    const stored = merged.songs.find((item) => item.id === songMap.get(song.id))!;
    const local = current.songs.find((item) => item.id === stored.id);
    // Even a lone arrangement here is already the main one, so an import never replaces it.
    const preferredId =
      song.mainChartId &&
      ((local && mainChart(current.charts, local)?.id) ?? chartMap.get(song.mainChartId));
    if (
      !stored.mainChartId &&
      preferredId &&
      merged.charts.some((chart) => chart.id === preferredId && chart.songId === stored.id)
    )
      stored.mainChartId = preferredId;
    if (!stored.youtubeId && song.youtubeId) {
      stored.youtubeId = song.youtubeId;
      stored.youtubeOffset = song.youtubeOffset;
      if (song.youtubeAnchor) stored.youtubeAnchor = song.youtubeAnchor;
      // A chart that was here already takes its names for the video's known beat too.
      for (const { id, songId, heardBeats } of incoming.charts) {
        const chart = merged.charts.find((item) => item.id === chartMap.get(id));
        if (chart && songId === song.id && heardBeats)
          chart.heardBeats = { ...heardBeats, ...chart.heardBeats };
      }
    }
    if (!stored.mix && song.mix) stored.mix = song.mix;
  }
  // A deleted song may be absent from the live part of a full backup.
  // Reserve one new identity for its arrangements and all frozen references
  // if another recording already occupies the old ID here.
  for (const item of incoming.deleted ?? []) {
    if (item.kind !== 'song' && item.kind !== 'chart') continue;
    const id = item.song.id;
    const live = merged.songs.find((s) => s.id === id);
    if (!songMap.has(id) && live && songKey(live) !== songKey(item.song)) songMap.set(id, uid());
    // The other device may still have the very same chart. Its frozen
    // versions and setlists must keep matching the local ones on import.
    for (const chart of item.charts) {
      const current = merged.charts.find((c) => c.id === chart.id);
      if (
        current &&
        !chartMap.has(chart.id) &&
        chartImportKey(current) === chartImportKey({ ...chart, songId: songMap.get(id) ?? id })
      )
        chartMap.set(chart.id, current.id);
    }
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
  const setlistIds = new Map<string, string>();
  // As with charts, a setlist styled differently for export is still the same setlist.
  const setlistKey = (setlist: (typeof incoming.setlists)[number]) => {
    const record = { ...setlist };
    delete record.exportLook;
    return JSON.stringify(record);
  };
  for (const setlist of incoming.setlists)
    setlistIds.set(
      setlist.id,
      add(
        merged.setlists,
        {
          ...setlist,
          ...(setlist.exportLook ? { exportLook: remapChoice(setlist.exportLook) } : {}),
          entries: setlist.entries.map((e) => ({
            ...e,
            versionId: versionMap.get(e.versionId)!,
            ...(e.chartId ? { chartId: importedChartId(e.chartId) } : {}),
          })),
        },
        setlistKey,
      ),
    );
  const scoreMap = importMusic(merged, incoming);
  const takeMix = (from: string, to = from) => {
    const mix = incoming.scoreMixes?.[from];
    if (mix) merged.scoreMixes = { [to]: mix, ...merged.scoreMixes };
  };
  for (const [from, to] of scoreMap) takeMix(from, to);
  if (incoming.looks?.scoreLooks) {
    merged.looks ??= { defaultProfile: null, presets: [] };
    merged.looks.scoreLooks ??= {};
    for (const [scoreId, choice] of Object.entries(incoming.looks.scoreLooks)) {
      const resolvedId = scoreMap.get(scoreId);
      if (!resolvedId || resolvedId in merged.looks.scoreLooks) continue;
      const mapped = remapChoice(structuredClone(choice));
      if (mapped) merged.looks.scoreLooks[resolvedId] = mapped;
    }
  }
  const usedScoreIds = new Set<string>((merged.sheetMusic ?? []).map((s) => s.id));
  for (const existing of merged.deleted ?? []) {
    if (existing.kind === 'score') usedScoreIds.add(existing.score.id);
    else if (existing.kind === 'folder')
      for (const entry of existing.scores) usedScoreIds.add(entry.score.id);
  }
  const preserveDeletedScoreLook = (score: { id: string }) => {
    const originalId = score.id;
    if (usedScoreIds.has(score.id)) score.id = uid();
    usedScoreIds.add(score.id);
    takeMix(originalId, score.id);
    const choice = incoming.looks?.scoreLooks?.[originalId];
    if (!choice) return;
    merged.looks ??= { defaultProfile: null, presets: [] };
    merged.looks.scoreLooks ??= {};
    if (score.id in merged.looks.scoreLooks) return;
    const mapped = remapChoice(structuredClone(choice));
    if (mapped) merged.looks.scoreLooks[score.id] = mapped;
  };
  for (const item of incoming.deleted ?? []) {
    if (merged.deleted?.some((d) => d.id === item.id)) continue;
    if (item.kind === 'score') {
      preserveDeletedScoreLook(item.score);
    } else if (item.kind === 'folder') {
      for (const entry of item.scores) preserveDeletedScoreLook(entry.score);
    } else {
      // Keep references to live records and remapped presets aligned with this import.
      for (const version of item.versions) {
        version.song.id = songMap.get(version.song.id) ?? version.song.id;
        version.chartId = importedChartId(version.chartId);
      }
      if (item.kind === 'setlist') {
        if (item.setlist.exportLook) {
          const mapped = remapChoice(item.setlist.exportLook);
          if (mapped) item.setlist.exportLook = mapped;
          else delete item.setlist.exportLook;
        }
        for (const entry of item.setlist.entries)
          if (entry.chartId) entry.chartId = importedChartId(entry.chartId);
      } else {
        item.song.id = songMap.get(item.song.id) ?? item.song.id;
        if (item.song.mainChartId) item.song.mainChartId = importedChartId(item.song.mainChartId);
        if (item.siblings) item.siblings = item.siblings.map(importedChartId);
        for (const chart of item.charts) {
          chart.songId = item.song.id;
          chart.id = importedChartId(chart.id);
          if (chart.exportLook) {
            const mapped = remapChoice(chart.exportLook);
            if (mapped) chart.exportLook = mapped;
            else delete chart.exportLook;
          }
        }
      }
    }
    (merged.deleted ??= []).push(item);
  }
  merged.deleted?.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  renumberChartNames(merged.charts);
  const library = validateLibrary(merged);
  // Validation can reorder keys, but IndexedDB compares frozen versions byte
  // for byte. Imports only append versions. Keep every local snapshot intact.
  library.versions = [
    ...structuredClone(current.versions),
    ...library.versions.slice(current.versions.length),
  ];
  return { library, setlistIds };
}
