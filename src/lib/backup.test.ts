import { beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadLibraryBackup, downloadProjectBackup, recoveryFiles } from './backup';
import { createDemo } from './demo';
import { downloadFile } from './library-store';
import { emptyLibrary, now, uid } from './model';
import { parseBackup } from './storage';

vi.mock('./library-store', async (original) => ({
  ...(await original<typeof import('./library-store')>()),
  downloadFile: vi.fn(),
}));

function demoLibrary() {
  const { song, chart } = createDemo();
  const version = {
    id: uid(),
    chartId: chart.id,
    number: 1,
    createdAt: now(),
    song: structuredClone(song),
    content: structuredClone(chart.content),
    lyricsPermitted: true,
    attribution: '',
    sourceWarnings: [],
  };
  const setlist = {
    id: uid(),
    name: 'Friday',
    notes: '',
    updatedAt: now(),
    entries: [{ id: uid(), chartId: chart.id, versionId: version.id, note: '' }],
  };
  return {
    ...emptyLibrary(),
    songs: [song],
    charts: [chart],
    versions: [version],
    setlists: [setlist],
  };
}

describe('backup downloads', () => {
  beforeEach(() => vi.mocked(downloadFile).mockClear());

  it('returns exactly what it saved, so the file itself can be checked', () => {
    const library = demoLibrary();
    const files = [
      downloadLibraryBackup(library),
      downloadProjectBackup(library, 'Friday', { setlistId: library.setlists[0].id }),
    ];
    expect(vi.mocked(downloadFile).mock.calls.map(([, json]) => json)).toEqual(files);
    for (const json of files) expect(parseBackup(json!).library.songs).toEqual(library.songs);
  });

  it('still hands over a library that is past repair, whole, though it cannot be opened', () => {
    const library = demoLibrary();
    // Two songs under one ID: neither copy may be dropped on the way out.
    library.songs.push({ ...library.songs[0], title: 'Second take' });
    const json = downloadLibraryBackup(library)!;
    expect(downloadFile).toHaveBeenCalledOnce();
    expect(JSON.parse(json).library.songs).toHaveLength(2);
    expect(() => parseBackup(json)).toThrow();
    expect(() => parseBackup(recoveryFiles(library).songs!)).toThrow();
  });

  it('saves nothing over the import limit', () => {
    const library = demoLibrary();
    library.songs[0].title = 'x'.repeat(20 * 1024 * 1024);
    expect(downloadLibraryBackup(library)).toBeNull();
    expect(downloadFile).not.toHaveBeenCalled();
  });
});
