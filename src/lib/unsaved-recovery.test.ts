import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDemo } from './demo';
import { eraseLibrary, readLibrary, saveLibrary } from './library-store';
import { emptyLibrary, newVersion, type Library } from './model-core';
import { dropUnsaved, keepUnsaved, listUnsaved } from './unsaved';
import { recoverUnsaved } from './unsaved-recovery';

/** A library as the app makes it: its saved version has its keys in the app's order. */
function fixture(): Library {
  const { song, chart } = createDemo();
  const library = { ...emptyLibrary(), songs: [song], charts: [chart] };
  Object.assign(chart.content.sections[0], { barsAuto: true, barsConfident: true, cue: 'Hats' });
  library.versions = [newVersion(library, chart.id)!];
  return library;
}
const withNote = (library: Library, notes: string) => {
  const next = structuredClone(library);
  next.charts[0].content.notes = notes;
  return next;
};
const recover = async () => recoverUnsaved(await readLibrary(), () => {});
const notes = (library: Library) => library.charts[0].content.notes;

let quota = Infinity;
beforeEach(async () => {
  await eraseLibrary();
  quota = Infinity;
  const items = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    get length() {
      return items.size;
    },
    key: (index: number) => [...items.keys()][index] ?? null,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (value.length > quota) throw new DOMException('Full', 'QuotaExceededError');
      items.set(key, value);
    },
    removeItem: (key: string) => void items.delete(key),
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('edits a closing page could not finish saving', () => {
  it('go back over the library they were made on, saved versions and all, once', async () => {
    const revision = await saveLibrary(fixture(), 0);
    const versions = JSON.stringify((await readLibrary()).versions);
    keepUnsaved(withNote(await readLibrary(), 'Brushes'), { page: 'a', edit: 1, revision });

    const { library, leftBehind } = await recover();
    expect(notes(library)).toBe('Brushes');
    expect(leftBehind).toEqual([]);
    expect(await readLibrary()).toEqual(library);
    expect(JSON.stringify(library.versions)).toBe(versions);
    expect(listUnsaved()).toEqual([]);
    // Work carries on from there, and the next opening has nothing to put back.
    await saveLibrary(withNote(library, 'Sticks'), library.revision);
    expect(notes((await recover()).library)).toBe('Sticks');
  });

  it('are let go without a word once the save they were waiting for has landed', async () => {
    const first = withNote(fixture(), 'one');
    keepUnsaved(first, { page: 'a', edit: 1, revision: 0 });
    const revision = await saveLibrary(first, 0, { page: 'a', edit: 1 });
    // Another tab has saved since, which must not make them look lost.
    await saveLibrary(withNote(first, 'two'), revision, { page: 'b', edit: 4 });
    const { library, leftBehind } = await recover();
    expect(notes(library)).toBe('two');
    expect(leftBehind).toEqual([]);
    expect(listUnsaved()).toEqual([]);
  });

  it('include an edit made while an earlier save was still running', async () => {
    const first = withNote(fixture(), 'one');
    const running = saveLibrary(first, 0, { page: 'a', edit: 1 });
    keepUnsaved(withNote(first, 'two'), { page: 'a', edit: 2, revision: 0 });
    await running;
    expect(notes((await recover()).library)).toBe('two');
    expect(notes(await readLibrary())).toBe('two');
  });

  it('are offered, not applied, over a newer library, until they are let go', async () => {
    const revision = await saveLibrary(fixture(), 0);
    const saved = await readLibrary();
    keepUnsaved(withNote(saved, 'old'), { page: 'a', edit: 1, revision });
    await saveLibrary(withNote(saved, 'newer'), revision, { page: 'b', edit: 1 });
    for (let opening = 0; opening < 2; opening++) {
      const { library, leftBehind } = await recover();
      expect(notes(library)).toBe('newer');
      expect(leftBehind.map((edits) => notes(edits.library))).toEqual(['old']);
    }
    dropUnsaved('a');
    expect((await recover()).leftBehind).toEqual([]);
  });

  it('from two tabs are both kept: one goes back and the other is offered', async () => {
    const revision = await saveLibrary(fixture(), 0);
    const saved = await readLibrary();
    vi.spyOn(Date.prototype, 'toISOString')
      .mockReturnValueOnce('2026-01-01T10:00:00.000Z')
      .mockReturnValueOnce('2026-01-01T10:00:01.000Z');
    keepUnsaved(withNote(saved, 'first tab'), { page: 'a', edit: 1, revision });
    keepUnsaved(withNote(saved, 'second tab'), { page: 'b', edit: 1, revision });
    const { library, leftBehind } = await recover();
    expect(notes(library)).toBe('second tab');
    expect(leftBehind.map((edits) => notes(edits.library))).toEqual(['first tab']);
  });

  it('go back once when two tabs open together', async () => {
    const revision = await saveLibrary(fixture(), 0);
    keepUnsaved(withNote(await readLibrary(), 'Brushes'), { page: 'a', edit: 1, revision });
    for (const { library, leftBehind } of await Promise.all([recover(), recover()])) {
      expect(notes(library)).toBe('Brushes');
      expect(library.revision).toBe(revision + 1);
      expect(leftBehind).toEqual([]);
    }
  });

  it('never keep the library from opening when they cannot be saved', async () => {
    const revision = await saveLibrary(fixture(), 0);
    const saved = await readLibrary();
    const rewritten = withNote(saved, 'Brushes');
    rewritten.versions[0].content.notes = 'A saved version changed';
    keepUnsaved(rewritten, { page: 'a', edit: 1, revision });
    keepUnsaved({ ...saved, charts: 'broken' } as unknown as Library, {
      page: 'b',
      edit: 1,
      revision,
    });
    const { library, leftBehind } = await recover();
    expect(library).toEqual(saved);
    expect(leftBehind.map((edits) => edits.page).sort()).toEqual(['a', 'b']);
    expect(await saveLibrary(withNote(library, 'Working on'), library.revision)).toBe(2);
  });

  it('are still found beside a copy that cannot be read', async () => {
    const revision = await saveLibrary(fixture(), 0);
    keepUnsaved(withNote(await readLibrary(), 'Brushes'), { page: 'a', edit: 1, revision });
    localStorage.setItem('drumcharter:unsaved:v1:b', '{"page":"b","edi');
    localStorage.setItem('drumcharter:unsaved:v1:c', 'null');
    expect(notes((await recover()).library)).toBe('Brushes');
  });

  it('wait for room when the device is full, and go back once there is some', async () => {
    const revision = await saveLibrary(fixture(), 0);
    const saved = await readLibrary();
    keepUnsaved(withNote(saved, 'Brushes'), { page: 'a', edit: 1, revision });
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError');
    });
    const full = await recover();
    expect(full.library).toEqual(saved);
    expect(full.leftBehind).toHaveLength(1);
    put.mockRestore();
    expect(notes((await recover()).library)).toBe('Brushes');
  });

  it('keep the earlier copy when a later one has no room', async () => {
    const saved = fixture();
    keepUnsaved(withNote(saved, 'one'), { page: 'a', edit: 1, revision: 0 });
    quota = 10;
    keepUnsaved(withNote(saved, 'two'), { page: 'a', edit: 2, revision: 0 });
    expect(notes((await recover()).library)).toBe('one');
  });
});
