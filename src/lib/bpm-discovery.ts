import { z } from 'zod';
import type { Song } from './model';
import { api } from './music-api';

export const BPM_CACHE_STORAGE_KEY = 'drumcharter:bpm-cache:v1';
export const BPM_MISS_TTL_MS = 24 * 60 * 60 * 1000; // 1 day
export const BPM_HIT_TTL_MS = 180 * 24 * 60 * 60 * 1000; // 180 days
const MAX_CACHE_ENTRIES = 500;

export type BpmSource = 'freqblog' | 'deezer';

export type BpmLookupSnapshot = {
  status: 'idle' | 'loading' | 'found' | 'pending' | 'miss' | 'rate_limited' | 'error';
  bpm: number | null;
  source: BpmSource | null;
  retryAfter: number;
};

export const idleBpm: BpmLookupSnapshot = {
  status: 'idle',
  bpm: null,
  source: null,
  retryAfter: 0,
};

const BpmApiResponseSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('found'),
    bpm: z.number().positive().max(999),
    source: z.enum(['freqblog', 'deezer']),
  }),
  z.object({
    status: z.literal('pending'),
    bpm: z.null(),
    source: z.null(),
    retryAfter: z.number().min(1).max(300).default(15),
  }),
  z.object({
    status: z.literal('miss'),
    bpm: z.null(),
    source: z.null(),
  }),
  z.object({
    status: z.literal('rate_limited'),
    bpm: z.null(),
    source: z.null(),
    retryAfter: z.number().min(1).max(86_400).default(60),
  }),
]);

const CacheEntrySchema = z.union([
  z.object({
    status: z.literal('found'),
    bpm: z.number().positive().max(999),
    source: z.enum(['freqblog', 'deezer']),
    cachedAt: z.number().finite(),
  }),
  z.object({
    status: z.literal('miss'),
    bpm: z.null(),
    source: z.null(),
    cachedAt: z.number().finite(),
  }),
]);

export type BpmCacheEntry = z.infer<typeof CacheEntrySchema>;

const CacheStoreSchema = z.record(z.string(), CacheEntrySchema);

export type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem'>;

function normalizeText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase()
    .replace(/['’‘`]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Stable cache key independent of song record IDs, punctuation, and casing. */
export function bpmCacheKey(title: string, artist: string): string {
  return `${normalizeText(artist)}::${normalizeText(title)}`;
}

export function canLookupBpm(song: Pick<Song, 'provider' | 'title'>): boolean {
  return song.provider !== 'demo' && !!song.title.trim() && song.title !== 'Untitled song';
}

export function bpmParams(song: Song): Record<string, string> {
  return {
    action: 'bpm',
    title: song.title.trim(),
    artist: song.artist.trim(),
    album: song.album,
    version: song.version,
    ...(song.duration !== null ? { duration: String(song.duration) } : {}),
    ...(song.previewMatch ? { deezerId: String(song.previewMatch.id) } : {}),
  };
}

function defaultStorage(): KeyValueStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readBpmCacheStore(
  storage: KeyValueStorage | null = defaultStorage(),
): Record<string, BpmCacheEntry> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(BPM_CACHE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = CacheStoreSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

export function writeBpmCacheStore(
  entries: Record<string, BpmCacheEntry>,
  storage: KeyValueStorage | null = defaultStorage(),
  nowMs = Date.now(),
): void {
  if (!storage) return;
  try {
    // Prune expired entries and cap size by oldest cachedAt.
    const valid = Object.entries(entries).filter(([, entry]) => {
      const ttl = entry.status === 'found' ? BPM_HIT_TTL_MS : BPM_MISS_TTL_MS;
      return nowMs - entry.cachedAt < ttl;
    });
    if (valid.length > MAX_CACHE_ENTRIES) {
      valid.sort((a, b) => b[1].cachedAt - a[1].cachedAt);
      valid.length = MAX_CACHE_ENTRIES;
    }
    storage.setItem(BPM_CACHE_STORAGE_KEY, JSON.stringify(Object.fromEntries(valid)));
  } catch {
    /* Stay functional in memory when browser storage is restricted or full. */
  }
}

export function readCachedBpm(
  title: string,
  artist: string,
  options?: { storage?: KeyValueStorage | null; now?: () => number },
): BpmCacheEntry | null {
  const key = bpmCacheKey(title, artist);
  if (!key || key === '::') return null;
  const store = readBpmCacheStore(options?.storage ?? defaultStorage());
  const entry = store[key];
  if (!entry) return null;
  const nowMs = (options?.now ?? Date.now)();
  const ttl = entry.status === 'found' ? BPM_HIT_TTL_MS : BPM_MISS_TTL_MS;
  if (nowMs - entry.cachedAt >= ttl) return null;
  return entry;
}

export function writeCachedBpm(
  title: string,
  artist: string,
  entry: Omit<BpmCacheEntry, 'cachedAt'>,
  options?: { storage?: KeyValueStorage | null; now?: () => number },
): void {
  const key = bpmCacheKey(title, artist);
  if (!key || key === '::') return;
  const storage = options?.storage ?? defaultStorage();
  const nowMs = (options?.now ?? Date.now)();
  const store = readBpmCacheStore(storage);
  store[key] = { ...entry, cachedAt: nowMs } as BpmCacheEntry;
  writeBpmCacheStore(store, storage, nowMs);
}

type InFlightEntry = {
  snapshot: BpmLookupSnapshot;
  controller: AbortController;
  promise: Promise<BpmLookupSnapshot>;
};

/**
 * Shared client BPM lookup coordinator:
 * - Caches hits and misses in localStorage keyed by normalized artist + title (separate from songs).
 * - Never caches 202 pending responses as misses; allows retrying later.
 * - Collapses duplicate in-flight requests for the same artist + title.
 */
export function createBpmDiscovery(options?: {
  request?: typeof api;
  storage?: KeyValueStorage | null;
  now?: () => number;
}) {
  const request = options?.request ?? api;
  const getStorage = () => (options && 'storage' in options ? options.storage! : defaultStorage());
  const now = options?.now ?? Date.now;
  const snapshots = new Map<string, BpmLookupSnapshot>();
  const inFlight = new Map<string, InFlightEntry>();
  const listeners = new Set<() => void>();
  const publish = () => listeners.forEach((notify) => notify());

  return {
    subscribe(notify: () => void) {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
      };
    },
    read(song: Pick<Song, 'provider' | 'title' | 'artist'>): BpmLookupSnapshot {
      if (!canLookupBpm(song)) return idleBpm;
      const key = bpmCacheKey(song.title, song.artist);
      const mem = snapshots.get(key);
      if (mem) return mem;
      const cached = readCachedBpm(song.title, song.artist, { storage: getStorage(), now });
      if (!cached) return idleBpm;
      const hydrated: BpmLookupSnapshot =
        cached.status === 'found'
          ? { status: 'found', bpm: cached.bpm, source: cached.source, retryAfter: 0 }
          : { status: 'miss', bpm: null, source: null, retryAfter: 0 };
      snapshots.set(key, hydrated);
      return hydrated;
    },
    ensure(song: Song, retry = false): Promise<BpmLookupSnapshot> {
      if (!canLookupBpm(song)) return Promise.resolve(idleBpm);
      const key = bpmCacheKey(song.title, song.artist);

      // Collapse duplicate lookups already in flight.
      const existingFlight = inFlight.get(key);
      if (existingFlight && !retry) return existingFlight.promise;

      // Reuse persistent cache (separate from the song record) unless forced retry.
      if (!retry) {
        const cached = readCachedBpm(song.title, song.artist, { storage: getStorage(), now });
        if (cached) {
          const snapshot: BpmLookupSnapshot =
            cached.status === 'found'
              ? { status: 'found', bpm: cached.bpm, source: cached.source, retryAfter: 0 }
              : { status: 'miss', bpm: null, source: null, retryAfter: 0 };
          snapshots.set(key, snapshot);
          return Promise.resolve(snapshot);
        }
      }

      existingFlight?.controller.abort();
      const controller = new AbortController();
      const loading: BpmLookupSnapshot = {
        status: 'loading',
        bpm: null,
        source: null,
        retryAfter: 0,
      };
      snapshots.set(key, loading);

      const entry: InFlightEntry = {
        snapshot: loading,
        controller,
        promise: Promise.resolve(loading),
      };
      inFlight.set(key, entry);

      entry.promise = request<unknown>(bpmParams(song), controller.signal)
        .then((raw): BpmLookupSnapshot => {
          const parsed = BpmApiResponseSchema.safeParse(raw);
          if (!parsed.success) {
            return { status: 'error', bpm: null, source: null, retryAfter: 0 };
          }
          const data = parsed.data;
          if (data.status === 'found') {
            writeCachedBpm(
              song.title,
              song.artist,
              { status: 'found', bpm: data.bpm, source: data.source },
              { storage: getStorage(), now },
            );
            return { status: 'found', bpm: data.bpm, source: data.source, retryAfter: 0 };
          }
          if (data.status === 'miss') {
            writeCachedBpm(
              song.title,
              song.artist,
              { status: 'miss', bpm: null, source: null },
              { storage: getStorage(), now },
            );
            return { status: 'miss', bpm: null, source: null, retryAfter: 0 };
          }
          if (data.status === 'pending') {
            // 202 backfill: explicitly NOT cached as a miss.
            return { status: 'pending', bpm: null, source: null, retryAfter: data.retryAfter };
          }
          return { status: 'rate_limited', bpm: null, source: null, retryAfter: data.retryAfter };
        })
        .catch((): BpmLookupSnapshot => ({
          status: 'error',
          bpm: null,
          source: null,
          retryAfter: 0,
        }))
        .then((result) => {
          if (inFlight.get(key) === entry) {
            inFlight.delete(key);
          }
          if (!controller.signal.aborted) {
            entry.snapshot = result;
            snapshots.set(key, result);
            publish();
          }
          return result;
        });

      publish();
      return entry.promise;
    },
    dispose() {
      inFlight.forEach((entry) => entry.controller.abort());
      inFlight.clear();
    },
  };
}
