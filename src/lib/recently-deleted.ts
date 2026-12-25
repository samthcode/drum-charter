import { mainChart } from './chart-names';
import { relinkMusic, scoreFolders } from './drums';
import {
  chartImportKey,
  chartsForSong,
  deleteChart,
  deleteSong,
  deleteSetlist,
  now,
  uid,
  renumberChartNames,
  setMainChart,
  type Library,
  type DeletedItem,
} from './model-core';

/** Snapshot the exact working data before pruning. A removed setlist must remain
 * playable even if its charts and other setlists are later removed too. */
export function moveToDeleted(lib: Library, kind: DeletedItem['kind'], id: string) {
  const meta = { id: uid(), deletedAt: now() };
  let item: DeletedItem;
  if (kind === 'folder') {
    const folders = scoreFolders(lib);
    if (!folders.includes(id)) return;
    lib.scoreFolders = folders.filter((name) => name !== id);
    const scores: Extract<DeletedItem, { kind: 'folder' }>['scores'] = [];
    lib.sheetMusic = (lib.sheetMusic ?? []).filter((score, index) => {
      if (score.folder !== id) return true;
      scores.push({ index, score });
      return false;
    });
    item = { ...meta, kind, name: id, scores };
  } else if (kind === 'score') {
    const scores = lib.sheetMusic;
    const index = scores?.findIndex((s) => s.id === id) ?? -1;
    if (!scores || index < 0) return;
    if (scores[index].folder) lib.scoreFolders = scoreFolders(lib);
    item = { ...meta, kind, index, score: scores.splice(index, 1)[0] };
  } else if (kind === 'setlist') {
    const setlist = lib.setlists.find((s) => s.id === id);
    if (!setlist) return;
    const ids = new Set(setlist.entries.map((e) => e.versionId));
    item = { ...meta, kind, setlist, versions: lib.versions.filter((v) => ids.has(v.id)) };
    deleteSetlist(lib, id);
  } else {
    const charts = lib.charts.filter((c) => (kind === 'chart' ? c.id === id : c.songId === id));
    const song = lib.songs.find((s) => s.id === (kind === 'song' ? id : charts[0]?.songId));
    if (!song) return;
    const index = lib.charts.indexOf(charts[0]);
    const siblings = chartsForSong(lib.charts, song.id).map((c) => c.id);
    const versions = lib.versions;
    // deleteChart clears the main-arrangement preference on the live song.
    const snapshot = { ...song };
    if (kind === 'chart') deleteChart(lib, id);
    else deleteSong(lib, id);
    const kept = new Set(lib.versions.map((v) => v.id));
    item = {
      ...meta,
      kind,
      song: snapshot,
      charts,
      index: Math.max(index, 0),
      versions: versions.filter((v) => !kept.has(v.id)),
      ...(kind === 'chart' ? { siblings } : {}),
    };
  }
  (lib.deleted ??= []).unshift(item);
  return item.id;
}

export function forgetDeleted(lib: Library, id: string) {
  lib.deleted = lib.deleted?.filter((item) => item.id !== id);
  if (!lib.deleted?.length) delete lib.deleted;
}

/**
 * Where a deleted arrangement goes back: between the ones it stood between, whatever was added or
 * deleted since. `Library.charts` runs newest first and `siblings` oldest first.
 */
function restoredPlace(lib: Library, item: Extract<DeletedItem, { kind: 'song' | 'chart' }>) {
  const { siblings, song, index } = item;
  if (!siblings) return index;
  const place = siblings.indexOf(item.charts[0].id);
  const older = new Set(siblings.slice(0, place));
  const nextOlder = lib.charts.findIndex((chart) => older.has(chart.id));
  if (nextOlder >= 0) return nextOlder;
  const newer = new Set(siblings.slice(place + 1));
  const newest = lib.charts.findLastIndex((chart) => newer.has(chart.id));
  if (newest >= 0) return newest + 1;
  // Any others the song has were all added since.
  const added = lib.charts.findLastIndex((chart) => chart.songId === song.id);
  return added >= 0 ? added + 1 : index;
}

/** Prefer original IDs so surviving setlists reconnect. Never overwrite newer work. */
export function restoreDeleted(lib: Library, id: string) {
  const item = lib.deleted?.find((i) => i.id === id);
  if (!item) return;
  if (item.kind === 'score' || item.kind === 'folder') {
    const scores = (lib.sheetMusic ??= []);
    const ids = new Set(scores.map((s) => s.id));
    if (item.kind === 'folder') {
      lib.scoreFolders = [...new Set([...scoreFolders(lib), item.name])];
    }
    for (const { index, score } of item.kind === 'folder' ? item.scores : [item]) {
      if (ids.has(score.id)) score.id = uid();
      ids.add(score.id);
      if (item.kind === 'folder') score.folder = item.name;
      scores.splice(index, 0, score);
    }
  } else {
    const chartIds = new Map<string, string>();
    if (item.kind !== 'setlist') {
      let song = lib.songs.find((s) => s.id === item.song.id);
      if (!song) {
        song = { ...item.song };
        delete song.mainChartId;
        lib.songs.push(song);
      }
      // A song still in use keeps the main arrangement it has by now.
      const main = mainChart(lib.charts, song);
      const place = restoredPlace(lib, item);
      const additions = item.charts.filter((chart) => {
        const old = chart.id;
        const current = lib.charts.find((c) => c.id === old);
        if (current && chartImportKey(current) === chartImportKey(chart)) return false;
        if (current) chart.id = uid();
        chartIds.set(old, chart.id);
        if (main) song.mainChartId = main.id;
        else if (item.song.mainChartId === old) song.mainChartId = chart.id;
        return true;
      });
      for (const chart of additions) relinkMusic(lib, chart.content);
      lib.charts.splice(place, 0, ...additions);
      renumberChartNames(lib.charts);
    }
    const ids = new Map<string, string>();
    for (const version of item.versions) {
      version.chartId = chartIds.get(version.chartId) ?? version.chartId;
      const current = lib.versions.find((v) => v.id === version.id);
      if (current) {
        if (JSON.stringify(current) === JSON.stringify(version)) continue;
        const old = version.id;
        version.id = uid();
        ids.set(old, version.id);
      }
      lib.versions.push(version);
    }
    if (item.kind === 'setlist') {
      const setlist = item.setlist;
      if (lib.setlists.some((s) => s.id === setlist.id)) setlist.id = uid();
      for (const entry of setlist.entries)
        entry.versionId = ids.get(entry.versionId) ?? entry.versionId;
      lib.setlists.unshift(setlist);
    }
  }
  forgetDeleted(lib, id);
}

/** Undo a deletion just made: everything returns, including which arrangement was main.
 * Restoring later from Recently deleted leaves the song's main arrangement as it is by then.
 * `keptMusic` names the scores the deletion saved to Sheet Music, which go back out. */
export function undoDelete(
  lib: Library,
  ids: readonly string[],
  keptMusic: readonly string[] = [],
) {
  if (keptMusic.length)
    lib.sheetMusic = lib.sheetMusic?.filter((score) => !keptMusic.includes(score.id));
  for (const id of [...ids].reverse()) {
    const item = lib.deleted?.find((entry) => entry.id === id);
    if (!item) continue;
    if (item.kind !== 'chart') {
      restoreDeleted(lib, id);
      continue;
    }
    const chartId = item.charts[0].id;
    // A song's only arrangement is its main one without being stored as such.
    const wasMain = item.song.mainChartId === chartId || item.siblings?.length === 1;
    restoreDeleted(lib, id);
    if (wasMain && chartsForSong(lib.charts, item.song.id).length > 1)
      setMainChart(lib, item.song.id, chartId);
  }
}
