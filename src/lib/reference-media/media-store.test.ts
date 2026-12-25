import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyLibrary, newChart, newSong } from '../model';
import { forgetDeleted, moveToDeleted } from '../recently-deleted';
import {
  clearAudio,
  countAudio,
  dropAudio,
  dropAudioOf,
  isTemporary,
  keepAudio,
  MAX_AUDIO_BYTES,
  readAudio,
  readAudioFile,
  refuseAudio,
  updateAudio,
} from './media-store';

const details = { id: 'file 1', name: 'take.wav', size: 4, offset: 0 };
const file = () => new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/wav' });

beforeEach(clearAudio);
afterEach(() => vi.restoreAllMocks());

describe('audio files beside the library', () => {
  it('keeps a file and what is learnt of it, by song', async () => {
    expect(await keepAudio('a', { details, file: file() })).toBe(true);
    await updateAudio('a', 'file 1', { offset: 2.4 });
    expect(await readAudio('a')).toEqual({ ...details, offset: 2.4 });
    expect((await readAudioFile('a'))?.size).toBe(4);
    expect(await readAudio('b')).toBeNull();
    await dropAudio('a');
    expect(await readAudio('a')).toBeNull();
    expect(await readAudioFile('a')).toBeNull();
  });

  it('counts unique songs with kept or temporary audio files', async () => {
    expect(await countAudio([])).toBe(0);
    await keepAudio('a', { details, file: file() });
    expect(await countAudio(['a', 'a', 'missing'])).toBe(1);

    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError');
    });
    expect(await keepAudio('b', { details, file: file() })).toBe(false);
    vi.restoreAllMocks();

    expect(await countAudio(['a', 'b', 'b', 'missing'])).toBe(2);
    expect(await countAudio(['b'])).toBe(1);
    await dropAudio('b');
    expect(await countAudio(['a', 'b'])).toBe(1);
  });

  it('starts afresh over files an earlier build kept another way', async () => {
    const old = 'drumcharter-media';
    vi.resetModules();
    vi.stubGlobal('indexedDB', new IDBFactory());
    const db = await openDB(old, 1, {
      upgrade(db) {
        db.createObjectStore('details').put(details, 'a');
        db.createObjectStore('files').put(file(), 'a');
      },
    });
    db.close();
    const store = await import('./media-store');
    expect(await store.readAudio('a')).toBeNull();
    expect(await store.readAudioFile('a')).toBeNull();
    expect(await store.keepAudio('a', { details, file: file() })).toBe(true);
    expect((await store.readAudioFile('a'))?.size).toBe(4);
    vi.unstubAllGlobals();
  });

  it('never brings back details of a file that has gone', async () => {
    await updateAudio('gone', 'file 1', { offset: 1 });
    expect(await readAudio('gone')).toBeNull();
  });

  it('drops what was learnt of a file the song has since replaced', async () => {
    await keepAudio('a', { details, file: file() });
    const newer = { ...details, id: 'file 2', name: 'second take.wav' };
    await keepAudio('a', { details: newer, file: file() });
    await updateAudio('a', 'file 1', { offset: 9 });
    expect(await readAudio('a')).toEqual(newer);
  });

  it('holds a file there is no room for until the page goes', async () => {
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError');
    });
    expect(await keepAudio('a', { details, file: file() })).toBe(false);
    expect(isTemporary('a')).toBe(true);
    await updateAudio('a', 'file 1', { offset: 3 });
    await updateAudio('a', 'file 0', { offset: 7 });
    expect((await readAudio('a'))?.offset).toBe(3);
    expect((await readAudioFile('a'))?.size).toBe(4);
    vi.restoreAllMocks();
    expect(await keepAudio('a', { details, file: file() })).toBe(true);
    expect(isTemporary('a')).toBe(false);
  });

  it('goes with its song for good, but not while the song can be restored', async () => {
    const library = emptyLibrary();
    const song = newSong('Lanterns', 'The Fixtures');
    library.songs.push(song);
    library.charts.push(newChart(song.id));
    await keepAudio(song.id, { details, file: file() });
    await keepAudio('other', { details, file: file() });

    moveToDeleted(library, 'song', song.id);
    await dropAudioOf([song.id], library);
    expect(await readAudio(song.id)).not.toBeNull();

    forgetDeleted(library, library.deleted![0].id);
    await dropAudioOf([song.id], library);
    expect(await readAudio(song.id)).toBeNull();
    // Only what was deleted here is touched: another tab may know songs this one doesn't.
    expect(await readAudio('other')).not.toBeNull();
  });

  it('turns away what is not audio, is empty or is far too big', () => {
    expect(refuseAudio({ name: 'a.mp3', type: 'audio/mpeg', size: 10 })).toBeNull();
    expect(refuseAudio({ name: 'a.FLAC', type: '', size: 10 })).toBeNull();
    expect(refuseAudio({ name: 'a.txt', type: 'text/plain', size: 10 })).not.toBeNull();
    expect(refuseAudio({ name: 'a.mp3', type: 'audio/mpeg', size: 0 })).not.toBeNull();
    expect(
      refuseAudio({ name: 'a.wav', type: 'audio/wav', size: MAX_AUDIO_BYTES + 1 }),
    ).not.toBeNull();
  });
});
