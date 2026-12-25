import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Library } from '../model-core';
import type { Analysis } from './analysis';
import type { Peaks } from './peaks';

/*
 * Audio files kept beside the library, never in it: a database of their own, one file to a song.
 * Nothing here is part of a backup or a share link, and losing it costs no chart.
 */

export type LocalAudio = {
  /** Tells this file from another one the song has had. */
  id: string;
  name: string;
  size: number;
  /** Where bar 1 falls in this file, in seconds. */
  offset: number;
  duration?: number;
  /** Worked out once from the file. */
  analysis?: Analysis;
  peaks?: Peaks;
};
export type Kept = { details: LocalAudio; file: Blob };

interface MediaDatabase extends DBSchema {
  details: { key: string; value: LocalAudio };
  /** Bytes, not a Blob: private windows in Safari refuse one, and never let the store go again. */
  files: { key: string; value: { bytes: ArrayBuffer; type: string } };
}

export const MAX_AUDIO_BYTES = 100 * 1024 * 1024;

const AUDIO_NAME = /\.(?:mp3|m4a|aac|mp4|wav|wave|flac|ogg|oga|opus|weba|webm|aif|aiff|caf)$/i;

/** Why a file can't be used, or null when it can be tried. */
export function refuseAudio(file: Pick<File, 'name' | 'type' | 'size'>): string | null {
  if (!file.size) return 'That file is empty.';
  if (file.size > MAX_AUDIO_BYTES)
    return `Choose a file smaller than ${MAX_AUDIO_BYTES / 1024 / 1024} MB. An MP3 or M4A of a song is far smaller.`;
  if (!/^(?:audio|video)\//.test(file.type) && !AUDIO_NAME.test(file.name))
    return 'That isn’t an audio file.';
  return null;
}

let opened: Promise<IDBPDatabase<MediaDatabase>> | undefined;
function database() {
  opened ??= openDB<MediaDatabase>('drumcharter-media', 2, {
    upgrade(db) {
      // The first version kept files another way. It never left development, so they just go.
      for (const name of db.objectStoreNames) db.deleteObjectStore(name);
      db.createObjectStore('details');
      db.createObjectStore('files');
    },
    blocking() {
      void opened?.then((db) => db.close());
      opened = undefined;
    },
    terminated() {
      opened = undefined;
    },
  }).catch((error) => {
    opened = undefined;
    throw error;
  });
  return opened;
}

/** Files there was no room for, kept until the page goes. */
const unsaved = new Map<string, Kept>();

export const isTemporary = (songId: string) => unsaved.has(songId);

export async function readAudio(songId: string): Promise<LocalAudio | null> {
  const held = unsaved.get(songId);
  if (held) return held.details;
  return (await (await database()).get('details', songId)) ?? null;
}

/** How many of these songs have a kept audio file on this device. */
export async function countAudio(songIds: readonly string[]): Promise<number> {
  const unique = [...new Set(songIds)];
  if (!unique.length) return 0;
  let kept = 0;
  const remaining: string[] = [];
  for (const id of unique) {
    if (unsaved.has(id)) kept++;
    else remaining.push(id);
  }
  if (!remaining.length) return kept;
  const tx = (await database()).transaction('details', 'readonly');
  const keys = await Promise.all(remaining.map((id) => tx.store.getKey(id)));
  await tx.done;
  return kept + keys.filter((key) => key !== undefined).length;
}

export async function readAudioFile(songId: string): Promise<Blob | null> {
  const held = unsaved.get(songId);
  if (held) return held.file;
  const stored = await (await database()).get('files', songId);
  return stored ? new Blob([stored.bytes], { type: stored.type }) : null;
}

/** Keep a song's file. False when there was no room, and it lasts only as long as the page. */
export async function keepAudio(songId: string, kept: Kept): Promise<boolean> {
  try {
    const bytes = await kept.file.arrayBuffer();
    const tx = (await database()).transaction(['details', 'files'], 'readwrite');
    await Promise.all([
      tx.objectStore('details').put(kept.details, songId),
      tx.objectStore('files').put({ bytes, type: kept.file.type }, songId),
      tx.done,
    ]);
    unsaved.delete(songId);
    return true;
  } catch {
    unsaved.set(songId, kept);
    return false;
  }
}

/** Change what is known of a file, if it is still the one the song has. */
export async function updateAudio(
  songId: string,
  id: string,
  patch: Partial<Omit<LocalAudio, 'id'>>,
): Promise<void> {
  const held = unsaved.get(songId);
  if (held) {
    if (held.details.id === id) held.details = { ...held.details, ...patch };
    return;
  }
  const tx = (await database()).transaction('details', 'readwrite');
  const details = await tx.store.get(songId);
  if (details?.id === id) await tx.store.put({ ...details, ...patch }, songId);
  await tx.done;
}

export async function dropAudio(songId: string): Promise<void> {
  unsaved.delete(songId);
  const tx = (await database()).transaction(['details', 'files'], 'readwrite');
  await Promise.all([
    tx.objectStore('details').delete(songId),
    tx.objectStore('files').delete(songId),
    tx.done,
  ]);
}

/** Delete the files of these songs, less any the library still has, Recently deleted included. */
export async function dropAudioOf(
  songIds: readonly string[],
  library: Pick<Library, 'songs' | 'deleted'>,
) {
  const kept = new Set([
    ...library.songs.map((song) => song.id),
    ...(library.deleted ?? []).flatMap((item) => ('song' in item ? [item.song.id] : [])),
  ]);
  await Promise.all(songIds.filter((id) => !kept.has(id)).map(dropAudio));
}

/** Delete every file, along with the library they belonged to. */
export async function clearAudio() {
  unsaved.clear();
  const tx = (await database()).transaction(['details', 'files'], 'readwrite');
  await Promise.all([tx.objectStore('details').clear(), tx.objectStore('files').clear(), tx.done]);
}
