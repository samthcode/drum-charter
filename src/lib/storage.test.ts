import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { moveToDeleted, restoreDeleted } from './recently-deleted';
import { resolveSetlistEntry } from './setlists';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDemo } from './demo';
import { newDrumSheet } from './drums';
import { backupJson } from './backup';
import { MAX_BACKUP_BYTES, selectBackupLibrary } from './library-store';
import {
  deleteChart,
  deleteSong,
  duplicateChart,
  emptyLibrary,
  now,
  uid,
  type ChartVersion,
  type Library,
} from './model';
import {
  ConflictError,
  createBackup,
  eraseLibrary,
  mergeBackup,
  mergeBackupWithIds,
  parseBackup,
  readLibrary,
  safeExternalUrl,
  saveLibrary,
  validateLibrary,
} from './storage';

function fixture(): Library {
  const { song, chart } = createDemo();
  const lib = emptyLibrary();
  const version: ChartVersion = {
    id: uid(),
    chartId: chart.id,
    song: structuredClone(song),
    number: 1,
    createdAt: now(),
    content: structuredClone(chart.content),
    lyricsPermitted: true,
    attribution: chart.source.attribution,
    sourceWarnings: [],
  };
  lib.songs.push(song);
  lib.charts.push(chart);
  lib.versions.push(version);
  lib.setlists.push({
    id: uid(),
    name: 'Friday show',
    notes: '',
    updatedAt: now(),
    entries: [{ id: uid(), versionId: version.id, note: 'No gap' }],
  });
  return lib;
}
beforeEach(async () => {
  await eraseLibrary();
});
describe('local transactional repository', () => {
  it('exports compact, importable JSON and checks the file size in UTF-8 bytes', () => {
    const library = fixture();
    library.versions[0].content.sections[0].sheets = [newDrumSheet('12/8')];
    const backup = createBackup(library);
    const json = backupJson(backup)!;
    expect(json).toBe(JSON.stringify(backup));
    expect(parseBackup(json).library.versions).toEqual(backup.library.versions);
    backup.library.versions[0].content.notes = 'é'.repeat(MAX_BACKUP_BYTES / 2);
    expect(backupJson(backup)).toBeNull();
  });
  it('saves a preferred main chart without editing charts or prepared setlists', async () => {
    const library = fixture();
    const original = structuredClone(library);
    library.songs[0].mainChartId = library.charts[0].id;
    await saveLibrary(library, 0);
    const restored = parseBackup(JSON.stringify(createBackup(await readLibrary()))).library;
    expect(restored.songs[0].mainChartId).toBe(library.charts[0].id);
    expect(restored.charts).toEqual(original.charts);
    expect(restored.versions).toEqual(original.versions);
    expect(restored.setlists).toEqual(original.setlists);
    deleteChart(restored, library.charts[0].id);
    expect(restored.songs[0].mainChartId).toBeUndefined();
    expect(restored.setlists).toEqual(original.setlists);
    expect(restored.versions).toEqual(original.versions);
  });

  it('remaps imported main preferences with colliding song and chart IDs', () => {
    const current = fixture();
    const incoming = structuredClone(current);
    incoming.songs[0].title = 'A different song';
    incoming.songs[0].mainChartId = incoming.charts[0].id;
    incoming.charts[0].content.notes = 'Imported arrangement';
    const result = mergeBackup(current, createBackup(incoming));
    const imported = result.songs.find((song) => song.title === 'A different song')!;
    const chart = result.charts.find((chart) => chart.songId === imported.id)!;
    expect(chart.id).not.toBe(current.charts[0].id);
    expect(imported.mainChartId).toBe(chart.id);
    const emptyRestore = mergeBackup(emptyLibrary(), createBackup(incoming));
    expect(mergeBackup(emptyRestore, createBackup(incoming))).toEqual(emptyRestore);
  });

  it('keeps the local main preference when merging a backup with another preference', () => {
    const current = fixture();
    const alternative = duplicateChart(current.charts[0], 'Live');
    current.charts.unshift(alternative);
    current.songs[0].mainChartId = current.charts[1].id;
    const incoming = structuredClone(current);
    incoming.songs[0].mainChartId = alternative.id;
    const result = mergeBackup(current, createBackup(incoming));
    expect(result.songs).toHaveLength(1);
    expect(result.charts).toHaveLength(2);
    expect(result.songs[0].mainChartId).toBe(current.songs[0].mainChartId);
  });
  it('round-trips working lyric-size preferences without changing a prepared setlist snapshot', () => {
    const library = fixture();
    const snapshot = structuredClone(library.versions[0]);
    library.charts[0].content.lyricSize = 26;
    library.charts[0].content.chartSize = 20;
    const restored = parseBackup(JSON.stringify(createBackup(library)));
    expect(restored.schemaVersion).toBe(1);
    expect(restored.library.charts[0].content.lyricSize).toBe(26);
    expect(restored.library.charts[0].content.chartSize).toBe(20);
    expect(restored.library.versions[0]).toEqual(snapshot);
  });
  it('starts empty without an account and restores complete saved data', async () => {
    expect(await readLibrary()).toEqual(emptyLibrary());
    const lib = fixture();
    const revision = await saveLibrary(lib, 0);
    expect(revision).toBe(1);
    expect(await readLibrary()).toEqual({ ...lib, revision: 1 });
  });
  it('rejects stale-tab writes without replacing newer data', async () => {
    const lib = fixture();
    await saveLibrary(lib, 0);
    const stale = structuredClone(lib);
    stale.songs[0].title = 'Stale overwrite';
    await expect(saveLibrary(stale, 0)).rejects.toBeInstanceOf(ConflictError);
    expect((await readLibrary()).songs[0].title).not.toBe('Stale overwrite');
  });
  it('rejects mutation of an already saved version under the same ID', async () => {
    const library = fixture();
    await saveLibrary(library, 0);
    library.versions[0].content.notes = 'Unexpected version rewrite';
    await expect(saveLibrary(library, 1)).rejects.toThrow('immutable');
    expect((await readLibrary()).versions[0].content.notes).not.toBe('Unexpected version rewrite');
  });
  it('saves on after opening repairs an older library, and leaves its saved versions as stored', async () => {
    const library = fixture();
    // Versions made in the app and in older releases have their keys in other orders, and
    // lack fields added since.
    const { content, ...rest } = library.versions[0];
    const stored = { content, ...rest } as Partial<ChartVersion>;
    delete stored.sourceWarnings;
    library.versions[0] = stored as ChartVersion;
    delete (library.charts[0].content.sections[0] as { boundaryConfidence?: unknown })
      .boundaryConfidence;
    const db = await openDB('drumcharter', 1);
    await db.put('library', { ...library, revision: 1 }, 'root');
    const opened = await readLibrary();
    opened.charts[0].content.notes = 'Brushes';
    // Telling a filled-in version from a changed one starts the save over: once, not every time.
    const abort = vi.spyOn(IDBTransaction.prototype, 'abort');
    expect(await saveLibrary(structuredClone(opened), 1)).toBe(2);
    expect(await saveLibrary(structuredClone(opened), 2)).toBe(3);
    expect(abort).toHaveBeenCalledTimes(1);
    abort.mockRestore();
    const after = (await db.get('library', 'root')) as Library;
    db.close();
    expect(after.charts[0].content.notes).toBe('Brushes');
    expect(JSON.stringify(after.versions[0])).toBe(JSON.stringify(stored));
    opened.versions[0].content.notes = 'Unexpected version rewrite';
    await expect(saveLibrary(opened, 3)).rejects.toThrow('immutable');
  });
  it('can still save after importing beside a frozen version containing named sheet music', async () => {
    const library = fixture();
    const sheet = newDrumSheet('4/4');
    sheet.name = 'Late entry';
    sheet.bars[0][0].hits.push({ tick: 0, drum: 'kick' });
    library.versions[0].content.sections[0].sheets = [sheet];
    const revision = await saveLibrary(library, 0);
    const merged = mergeBackup(await readLibrary(), createBackup(fixture()));
    expect(merged.versions).toHaveLength(2);
    expect(JSON.stringify(merged.versions[0])).toBe(JSON.stringify(library.versions[0]));
    await expect(saveLibrary(merged, revision)).resolves.toBe(2);
    expect((await readLibrary()).versions).toEqual(merged.versions);
  });
  it('serializes racing writes so exactly one wins', async () => {
    const results = await Promise.allSettled([
      saveLibrary(fixture(), 0),
      saveLibrary(fixture(), 0),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
  });
  it('keeps frozen version/setlist content unchanged after a draft edit', async () => {
    const lib = fixture();
    const snapshot = structuredClone(lib.versions[0]);
    lib.charts[0].content.sections[1].notes = 'Changed later';
    lib.charts[0].content.profile.lyricMode = 'none';
    await saveLibrary(lib, 0);
    const restored = await readLibrary();
    expect(restored.versions[0]).toEqual(snapshot);
    expect(restored.setlists[0].entries[0].versionId).toBe(snapshot.id);
  });
});
describe('deleting working charts', () => {
  it('removes only the selected variant and its unpinned versions, keeping songs and other charts', () => {
    const library = fixture();
    library.setlists = [];
    const otherVariant = duplicateChart(library.charts[0]);
    const otherSong = createDemo();
    library.charts.push(otherVariant, otherSong.chart);
    library.songs.push(otherSong.song);
    const otherVersion = {
      ...structuredClone(library.versions[0]),
      id: uid(),
      chartId: otherVariant.id,
    };
    library.versions.push(otherVersion);
    const songs = structuredClone(library.songs);
    deleteChart(library, library.charts[0].id);
    expect(library.charts).toEqual([otherVariant, otherSong.chart]);
    expect(library.versions).toEqual([otherVersion]);
    expect(library.songs).toEqual(songs);
    expect(validateLibrary(library)).toEqual(library);
  });
  it('preserves immutable snapshots pinned by any setlist and persists the deletion', async () => {
    const library = fixture();
    const chartId = library.charts[0].id;
    const secondPinned = { ...structuredClone(library.versions[0]), id: uid(), number: 2 };
    const unpinned = { ...structuredClone(secondPinned), id: uid(), number: 3 };
    library.versions.push(secondPinned, unpinned);
    library.setlists.push({
      ...structuredClone(library.setlists[0]),
      id: uid(),
      entries: [{ id: uid(), versionId: secondPinned.id, note: '' }],
    });
    const pinnedVersions = structuredClone(library.versions.slice(0, 2));
    const setlists = structuredClone(library.setlists);
    await saveLibrary(library, 0);
    deleteChart(library, chartId);
    await saveLibrary(library, 1);
    const restored = await readLibrary();
    expect(restored.charts).toEqual([]);
    expect(restored.versions).toEqual(pinnedVersions);
    expect(restored.setlists).toEqual(setlists);
    expect(restored.songs).toEqual(library.songs);
  });
  it('does nothing if the working chart is already gone', () => {
    const library = fixture();
    library.charts = [];
    const previous = structuredClone(library);
    deleteChart(library, library.versions[0].chartId);
    expect(library).toEqual(previous);
  });
  it('can restore a deleted chart from a pre-deletion project without changing setlists', () => {
    const library = fixture();
    const chart = structuredClone(library.charts[0]);
    const project = createBackup(library, chart.id);
    const previous = structuredClone(library);
    deleteChart(library, chart.id);
    const restored = mergeBackup(library, parseBackup(JSON.stringify(project)));
    expect(restored).toEqual(previous);
  });
  it('packs several chosen songs into one project and nothing else', () => {
    const library = fixture();
    const copies = ['One', 'Two', 'Three'].map((title) => {
      const song = { ...structuredClone(library.songs[0]), id: `song-${title}`, title };
      const chart = duplicateChart(library.charts[0], 'Main chart');
      chart.songId = song.id;
      library.songs.push(song);
      library.charts.push(chart);
      return chart;
    });
    const chosen = selectBackupLibrary(library, [copies[0].id, copies[2].id]);
    expect(chosen.songs.map((song) => song.title)).toEqual(['One', 'Three']);
    expect(chosen.charts).toHaveLength(2);
    expect(chosen.setlists).toEqual([]);
    expect(selectBackupLibrary(library, []).songs).toEqual([]);
  });
  it('exports and restores setlist dependencies even when the source chart has been deleted', () => {
    const library = fixture();
    deleteChart(library, library.charts[0].id);
    const project = createBackup(library, undefined, library.setlists[0].id);
    const restored = mergeBackup(emptyLibrary(), parseBackup(JSON.stringify(project)));
    expect(restored.charts).toEqual([]);
    expect(restored.versions).toEqual(library.versions);
    expect(restored.setlists).toEqual(library.setlists);
    expect(restored.versions[0].song.title).toBe('Northbound');
  });
});
describe('removing library songs', () => {
  it('removes all variants of the selected song without removing another recording of the same title', () => {
    const library = fixture();
    const songId = library.songs[0].id;
    const secondVariant = duplicateChart(library.charts[0]);
    const other = createDemo();
    library.songs.push(other.song);
    library.charts.push(secondVariant, other.chart);
    const pinned = structuredClone(library.versions[0]);
    const unpinned = { ...structuredClone(pinned), id: uid(), chartId: secondVariant.id };
    // Imported immutable snapshots can retain an older song ID; a live chart's relation wins.
    const unrelated = { ...structuredClone(pinned), id: uid(), chartId: other.chart.id };
    const orphan = { ...structuredClone(pinned), id: uid(), chartId: uid() };
    library.versions.push(unpinned, unrelated, orphan);
    const setlists = structuredClone(library.setlists);
    deleteSong(library, songId);
    expect(library.songs).toEqual([other.song]);
    expect(library.charts).toEqual([other.chart]);
    expect(library.versions).toEqual([pinned, unrelated]);
    expect(library.setlists).toEqual(setlists);
    expect(validateLibrary(library)).toEqual(library);
  });
  it('can remove a saved song with no charts and ignores a missing song', () => {
    const library = fixture();
    library.charts = [];
    library.setlists = [];
    deleteSong(library, library.songs[0].id);
    expect(library).toEqual(emptyLibrary());
    deleteSong(library, 'already-removed');
    expect(library).toEqual(emptyLibrary());
  });
  it('persists song removal and restores a portable setlist without the source song or chart', async () => {
    const library = fixture();
    const snapshot = structuredClone(library.versions[0]);
    await saveLibrary(library, 0);
    deleteSong(library, library.songs[0].id);
    await saveLibrary(library, 1);
    const saved = await readLibrary();
    expect(saved.songs).toEqual([]);
    expect(saved.charts).toEqual([]);
    expect(saved.versions).toEqual([snapshot]);
    const backup = createBackup(saved, undefined, saved.setlists[0].id);
    const restored = mergeBackup(emptyLibrary(), parseBackup(JSON.stringify(backup)));
    expect(restored.versions).toEqual([snapshot]);
    expect(restored.setlists).toEqual(library.setlists);
    expect(restored.versions[0].song.title).toBe('Northbound');
  });
});
describe('editable backups and safe imports', () => {
  it('round-trips the complete library and setlist dependency closure', () => {
    const lib = fixture();
    const backup = parseBackup(JSON.stringify(createBackup(lib)));
    expect(backup.library).toEqual(lib);
    const project = createBackup(lib, undefined, lib.setlists[0].id);
    expect(project.library.versions[0].id).toBe(lib.versions[0].id);
    expect(project.library.charts).toHaveLength(1);
    expect(validateLibrary(project.library)).toEqual(lib);
  });
  it('loads existing backups with no preview preference without a migration or data loss', () => {
    const backup = createBackup(fixture());
    const withoutPreview = (song: (typeof backup.library.songs)[number]) => {
      const copy: Partial<typeof song> = { ...song };
      delete copy.previewMatch;
      return copy;
    };
    const legacy = {
      ...backup,
      library: {
        ...backup.library,
        songs: backup.library.songs.map(withoutPreview),
        versions: backup.library.versions.map((v) => ({ ...v, song: withoutPreview(v.song) })),
      },
    };
    const restored = parseBackup(JSON.stringify(legacy));
    expect(restored.library.songs[0].previewMatch).toBeNull();
    expect(restored.library.versions[0].song.previewMatch).toBeNull();
    expect(restored.library.charts[0].content).toEqual(backup.library.charts[0].content);
  });
  it('round-trips a chosen preview ID/metadata without changing frozen song snapshots', async () => {
    const library = fixture();
    await saveLibrary(library, 0);
    library.songs[0].previewMatch = {
      id: 3129407,
      title: 'Feel Good Inc.',
      artist: 'Gorillaz',
      album: 'Demon Days',
      duration: 222,
      version: '',
      link: 'https://www.deezer.com/track/3129407',
    };
    await saveLibrary(library, 1);
    const backup = parseBackup(JSON.stringify(createBackup(await readLibrary())));
    expect(backup.library.songs[0].previewMatch?.id).toBe(3129407);
    expect(backup.library.versions[0].song.previewMatch).toBeNull();
    expect(JSON.stringify(backup)).not.toContain('dzcdn.net');
  });
  it('single-chart projects omit unrelated charts and keep saved versions', () => {
    const lib = fixture(),
      other = createDemo();
    lib.songs.push(other.song);
    lib.charts.push(other.chart);
    const project = createBackup(lib, lib.charts[0].id);
    expect(project.library.charts).toHaveLength(1);
    expect(project.library.versions).toHaveLength(1);
    expect(project.library.setlists).toEqual([]);
  });
  it('skips identical records on repeated import', () => {
    const lib = fixture();
    expect(mergeBackup(lib, createBackup(lib))).toEqual(lib);
  });
  it('remaps colliding songs/charts/versions and setlist references together', () => {
    const lib = fixture();
    const incoming = structuredClone(lib);
    incoming.songs[0].title = 'Different imported song';
    incoming.charts[0].content.notes = 'Different source';
    incoming.versions[0].content.notes = 'Frozen imported notes';
    const result = mergeBackup(lib, createBackup(incoming));
    expect(result.songs).toHaveLength(2);
    expect(result.charts).toHaveLength(2);
    expect(result.versions).toHaveLength(2);
    expect(result.setlists).toHaveLength(2);
    const importedChart = result.charts.find((chart) => chart.songId === result.songs[1].id)!;
    expect(importedChart).toBeDefined();
    expect(result.versions[1].chartId).toBe(importedChart.id);
    expect(result.setlists[1].entries[0].versionId).toBe(result.versions[1].id);
    expect(lib).toHaveProperty('songs.0.title', 'Northbound');
  });
  it('reports the ID each imported setlist ended up with', () => {
    const lib = fixture();
    const same = mergeBackupWithIds(lib, createBackup(lib));
    expect(same.setlistIds.get(lib.setlists[0].id)).toBe(lib.setlists[0].id);
    const incoming = structuredClone(lib);
    incoming.setlists[0].name = 'Renamed elsewhere';
    const { library, setlistIds } = mergeBackupWithIds(lib, createBackup(incoming));
    const id = setlistIds.get(lib.setlists[0].id)!;
    expect(id).not.toBe(lib.setlists[0].id);
    expect(library.setlists.find((setlist) => setlist.id === id)?.name).toBe('Renamed elsewhere');
  });
  it('rejects malformed/unknown-format JSON and dangling references', () => {
    expect(() => parseBackup('not json')).toThrow('valid JSON');
    expect(() => parseBackup('{"schemaVersion":99}')).toThrow('supported');
    const lib = fixture();
    lib.setlists[0].entries[0].versionId = 'missing';
    expect(() => validateLibrary(lib)).toThrow('missing chart version');
    const other = fixture();
    other.charts[0].songId = 'missing';
    expect(() => validateLibrary(other)).toThrow('missing song');
  });
  it('rejects duplicate record IDs', () => {
    const lib = fixture();
    lib.songs.push(structuredClone(lib.songs[0]));
    expect(() => validateLibrary(lib)).toThrow('Duplicate songs');
  });
  it('does not store generated files, audio URLs or app credentials', () => {
    const backup = JSON.stringify(createBackup(fixture()));
    expect(backup).not.toContain('previewUrl');
    expect(backup).not.toContain('pdfBlob');
    expect(backup).not.toContain('apiKey');
  });
  it('migrates legacy cueLines and section.cueIds on v1 backup import and library load while keeping versions immutable', async () => {
    const lib = fixture();
    const chart = lib.charts[0];
    // Simulate a pre-consolidation v1 backup where pins live in legacy cueLines + section.cueIds.
    delete chart.content.pinnedLines;
    chart.content.cueLines = [1, 5];
    chart.content.sections.forEach((section, index) => {
      section.cueIds = index === 0 ? [chart.source.lines[0].id] : [];
    });
    const legacyVersion = structuredClone(lib.versions[0]);
    delete legacyVersion.content.pinnedLines;
    legacyVersion.content.cueLines = [2];
    lib.versions = [legacyVersion];

    const rawBackup = JSON.stringify({
      format: 'drumcharter-project',
      schemaVersion: 1,
      exportedAt: now(),
      library: lib,
    });
    const parsed = parseBackup(rawBackup);
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.library.charts[0].content.cueLines).toBeUndefined();
    expect(parsed.library.charts[0].content.pinnedLines).toEqual([0, 1, 5]);
    // Frozen ChartVersion stays untouched in storage so saveLibrary immutability check succeeds.
    expect(parsed.library.versions[0]).toEqual(legacyVersion);

    const rev = await saveLibrary(parsed.library, 0);
    expect(rev).toBe(1);
    const reloaded = await readLibrary();
    expect(reloaded.charts[0].content.pinnedLines).toEqual([0, 1, 5]);
    expect(reloaded.charts[0].content.cueLines).toBeUndefined();
    expect(reloaded.versions[0]).toEqual(legacyVersion);
  });
  it('never treats javascript or data URLs as safe external links', () => {
    expect(safeExternalUrl('javascript:alert(1)')).toBeUndefined();
    expect(safeExternalUrl('data:text/html,hello')).toBeUndefined();
    expect(safeExternalUrl('https://musicbrainz.org')).toBe('https://musicbrainz.org/');
  });
});

describe('Recently deleted', () => {
  it('backs up empty folders and restores a deleted folder in score order', () => {
    const library = fixture();
    const folder = 'Practice';
    const original = [
      { ...newDrumSheet('4/4'), folder },
      newDrumSheet('3/4'),
      { ...newDrumSheet('6/8'), folder },
    ];
    library.sheetMusic = [...original];
    library.scoreFolders = ['Empty'];
    const id = moveToDeleted(library, 'folder', folder)!;
    expect(library.sheetMusic).toEqual([original[1]]);
    expect(createBackup(library, library.charts[0].id).library.scoreFolders).toBeUndefined();
    const imported = mergeBackup(
      emptyLibrary(),
      parseBackup(JSON.stringify(createBackup(library))),
    );
    expect(imported.scoreFolders).toEqual(['Empty']);
    restoreDeleted(imported, id);
    expect(imported.sheetMusic).toEqual(original);
    const empty = moveToDeleted(imported, 'folder', 'Empty')!;
    expect(imported.scoreFolders).not.toContain('Empty');
    restoreDeleted(imported, empty);
    expect(imported.scoreFolders).toContain('Empty');
  });
  it('keeps a shared setlist when importing a song deleted only on another device', () => {
    const library = fixture();
    const other = structuredClone(library);
    const id = moveToDeleted(other, 'song', other.songs[0].id)!;
    const merged = mergeBackup(library, createBackup(other));
    expect(merged.setlists).toEqual(library.setlists);
    expect(merged.versions).toEqual(library.versions);
    restoreDeleted(merged, id);
    expect(merged.songs).toEqual(library.songs);
    expect(merged.charts).toEqual(library.charts);
  });
  it('restores a deleted set after its song goes, then reconnects the original chart', async () => {
    const library = fixture();
    const { id } = library.charts[0];
    library.songs[0].mainChartId = id;
    const set = moveToDeleted(library, 'setlist', library.setlists[0].id)!;
    const song = moveToDeleted(library, 'song', library.songs[0].id)!;
    expect(library.versions).toHaveLength(0);
    const backup = parseBackup(JSON.stringify(createBackup(library)));
    const imported = mergeBackup(mergeBackup(emptyLibrary(), backup), backup);
    expect(imported.deleted).toHaveLength(2);
    restoreDeleted(imported, set);
    const entry = imported.setlists[0].entries[0];
    expect(resolveSetlistEntry(imported, entry)?.archived).toBe(true);
    await saveLibrary(imported, 0);
    restoreDeleted(imported, song);
    expect(imported.songs[0].mainChartId).toBe(id);
    expect(resolveSetlistEntry(imported, entry)?.archived).toBe(false);
    expect(imported.versions).toHaveLength(1);
    await saveLibrary(imported, 1);
    expect((await readLibrary()).deleted).toBeUndefined();
  });
  it('keeps a deleted arrangement private in scoped backups and preserves newer work on restore', () => {
    const library = fixture();
    const chart = structuredClone(library.charts[0]);
    const deletion = moveToDeleted(library, 'chart', chart.id)!;
    expect(
      createBackup(library, undefined, library.setlists[0].id).library.deleted,
    ).toBeUndefined();
    library.charts.push({ ...chart, content: { ...chart.content, notes: 'A later edit' } });
    restoreDeleted(library, deletion);
    expect(library.charts).toHaveLength(2);
    expect(library.charts.find((c) => c.id === chart.id)?.content.notes).toBe('A later edit');
    expect(library.charts.find((c) => c.id !== chart.id)?.content.notes).toBe(chart.content.notes);
  });
});
