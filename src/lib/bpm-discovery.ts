import { bpmMetadata, recordingId, type BpmMetadata } from './bpm-metadata';
import type { Song } from './model-core';
import { api } from './music-api';

export const BPM_CACHE_STORAGE_KEY = 'drumcharter:bpm-cache:v1';
export const BPM_MISS_TTL_MS = 60 * 60 * 1000; // 1 hour: a tempo may be added to the source later
export const BPM_HIT_TTL_MS = 180 * 24 * 60 * 60 * 1000; // 180 days
const MAX_CACHE_ENTRIES = 500;

export type BpmSource = 'freqblog' | 'deezer';

export type BpmLookupSnapshot = BpmMetadata & {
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

export type BpmCacheEntry =
  | (BpmMetadata & { status: 'found'; bpm: number; source: BpmSource; cachedAt: number })
  | { status: 'miss'; bpm: null; source: null; cachedAt: number };

type BpmApiResponse =
  | (BpmMetadata & { status: 'found'; bpm: number; source: BpmSource })
  | { status: 'pending'; bpm: null; source: null; retryAfter: number }
  | { status: 'miss'; bpm: null; source: null }
  | { status: 'rate_limited'; bpm: null; source: null; retryAfter: number };

function isBpmSource(value: unknown): value is BpmSource {
  return value === 'freqblog' || value === 'deezer';
}

function parseBpmApiResponse(raw: unknown): BpmApiResponse | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (obj.status === 'found') {
    if (
      typeof obj.bpm === 'number' &&
      Number.isFinite(obj.bpm) &&
      obj.bpm > 0 &&
      obj.bpm <= 999 &&
      isBpmSource(obj.source)
    ) {
      return { status: 'found', bpm: obj.bpm, source: obj.source, ...bpmMetadata(obj) };
    }
    return null;
  }
  if (obj.status === 'miss' && obj.bpm === null && obj.source === null) {
    return { status: 'miss', bpm: null, source: null };
  }
  if (obj.status === 'pending' && obj.bpm === null && obj.source === null) {
    const retryAfter =
      obj.retryAfter === undefined
        ? 15
        : typeof obj.retryAfter === 'number' &&
            Number.isFinite(obj.retryAfter) &&
            obj.retryAfter >= 1 &&
            obj.retryAfter <= 300
          ? obj.retryAfter
          : NaN;
    if (Number.isNaN(retryAfter)) return null;
    return { status: 'pending', bpm: null, source: null, retryAfter };
  }
  if (obj.status === 'rate_limited' && obj.bpm === null && obj.source === null) {
    const retryAfter =
      obj.retryAfter === undefined
        ? 60
        : typeof obj.retryAfter === 'number' &&
            Number.isFinite(obj.retryAfter) &&
            obj.retryAfter >= 1 &&
            obj.retryAfter <= 86_400
          ? obj.retryAfter
          : NaN;
    if (Number.isNaN(retryAfter)) return null;
    return { status: 'rate_limited', bpm: null, source: null, retryAfter };
  }
  return null;
}

function parseBpmCacheStore(raw: unknown): Record<string, BpmCacheEntry> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, BpmCacheEntry> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') return {};
    const entry = value as Record<string, unknown>;
    if (typeof entry.cachedAt !== 'number' || !Number.isFinite(entry.cachedAt)) return {};
    if (
      entry.status === 'found' &&
      typeof entry.bpm === 'number' &&
      Number.isFinite(entry.bpm) &&
      entry.bpm > 0 &&
      entry.bpm <= 999 &&
      isBpmSource(entry.source)
    ) {
      out[key] = {
        status: 'found',
        bpm: entry.bpm,
        source: entry.source,
        ...bpmMetadata(entry),
        cachedAt: entry.cachedAt,
      };
    } else if (entry.status === 'miss' && entry.bpm === null && entry.source === null) {
      out[key] = { status: 'miss', bpm: null, source: null, cachedAt: entry.cachedAt };
    } else {
      return {};
    }
  }
  return out;
}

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
export function bpmCacheKey(song: Song): string {
  const name = `${normalizeText(song.artist)}::${normalizeText(song.title)}`;
  if (name === '::') return '';
  // Preview discovery can finish during BPM lookup. Its mutable match is not the song's identity.
  return JSON.stringify([
    name,
    song.provider,
    song.providerId,
    normalizeText(song.album),
    normalizeText(song.version),
    song.duration,
  ]);
}

export function canLookupBpm(song: Pick<Song, 'provider' | 'title'>): boolean {
  return song.provider !== 'demo' && !!song.title.trim() && song.title !== 'Untitled song';
}

export function bpmParams(song: Song): Record<string, string> {
  return {
    action: 'bpm',
    ...(song.provider === 'musicbrainz' && recordingId(song.providerId)
      ? { mbid: song.providerId }
      : {}),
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
    return parseBpmCacheStore(JSON.parse(raw));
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
  song: Song,
  options?: { storage?: KeyValueStorage | null; now?: () => number },
): BpmCacheEntry | null {
  const key = bpmCacheKey(song);
  if (!key) return null;
  const store = readBpmCacheStore(options?.storage ?? defaultStorage());
  const entry = store[key];
  if (!entry) return null;
  const nowMs = (options?.now ?? Date.now)();
  const ttl = entry.status === 'found' ? BPM_HIT_TTL_MS : BPM_MISS_TTL_MS;
  if (nowMs - entry.cachedAt >= ttl) return null;
  return entry;
}

export function writeCachedBpm(
  song: Song,
  entry: Extract<BpmApiResponse, { status: 'found' | 'miss' }>,
  options?: { storage?: KeyValueStorage | null; now?: () => number },
): void {
  const key = bpmCacheKey(song);
  if (!key) return;
  const storage = options?.storage ?? defaultStorage();
  const nowMs = (options?.now ?? Date.now)();
  const store = readBpmCacheStore(storage);
  store[key] = { ...entry, cachedAt: nowMs };
  writeBpmCacheStore(store, storage, nowMs);
}

function cachedSnapshot(entry: BpmCacheEntry): BpmLookupSnapshot {
  return {
    status: entry.status,
    bpm: entry.bpm,
    source: entry.source,
    ...bpmMetadata(entry),
    retryAfter: 0,
  };
}

type InFlightEntry = {
  snapshot: BpmLookupSnapshot;
  controller: AbortController;
  promise: Promise<BpmLookupSnapshot>;
};

/**
 * Shared client BPM lookup coordinator:
 * - Caches hits and misses in localStorage keyed by recording (separate from songs).
 * - Never caches 202 pending responses as misses; allows retrying later.
 * - Collapses duplicate in-flight requests for the same recording.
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
    read(song: Song): BpmLookupSnapshot {
      if (!canLookupBpm(song)) return idleBpm;
      const key = bpmCacheKey(song);
      const mem = snapshots.get(key);
      if (mem) return mem;
      const cached = readCachedBpm(song, { storage: getStorage(), now });
      if (!cached) return idleBpm;
      const hydrated = cachedSnapshot(cached);
      snapshots.set(key, hydrated);
      return hydrated;
    },
    ensure(song: Song, retry = false): Promise<BpmLookupSnapshot> {
      if (!canLookupBpm(song)) return Promise.resolve(idleBpm);
      const key = bpmCacheKey(song);

      // Collapse duplicate lookups already in flight.
      const existingFlight = inFlight.get(key);
      if (existingFlight && !retry) return existingFlight.promise;

      // Reuse transient in-memory outcomes (pending, error, rate_limited) unless explicitly retried.
      if (!retry) {
        const existingSnapshot = snapshots.get(key);
        if (
          existingSnapshot &&
          (existingSnapshot.status === 'pending' ||
            existingSnapshot.status === 'error' ||
            existingSnapshot.status === 'rate_limited')
        ) {
          return Promise.resolve(existingSnapshot);
        }

        // Reuse persistent cache (separate from the song record) unless forced retry.
        const cached = readCachedBpm(song, { storage: getStorage(), now });
        if (cached) {
          const snapshot = cachedSnapshot(cached);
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
          const data = parseBpmApiResponse(raw);
          if (!data) {
            return { status: 'error', bpm: null, source: null, retryAfter: 0 };
          }
          if (data.status === 'found' || data.status === 'miss') {
            if (!controller.signal.aborted)
              writeCachedBpm(song, data, { storage: getStorage(), now });
            return { ...data, retryAfter: 0 };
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
