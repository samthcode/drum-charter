import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { createDemo } from './demo';
import { emptyLibrary, now, uid, type ChartVersion, type Library } from './model';
import {
  ConflictError,
  createBackup,
  eraseLibrary,
  mergeBackup,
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
    expect(result.charts[1].songId).toBe(result.songs[1].id);
    expect(result.versions[1].chartId).toBe(result.charts[1].id);
    expect(result.setlists[1].entries[0].versionId).toBe(result.versions[1].id);
    expect(lib).toHaveProperty('songs.0.title', 'Northbound');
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
  it('never treats javascript or data URLs as safe external links', () => {
    expect(safeExternalUrl('javascript:alert(1)')).toBeUndefined();
    expect(safeExternalUrl('data:text/html,hello')).toBeUndefined();
    expect(safeExternalUrl('https://musicbrainz.org')).toBe('https://musicbrainz.org/');
  });
});
