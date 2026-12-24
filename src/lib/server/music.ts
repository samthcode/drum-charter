import { bpmMetadata, recordingId, type BpmMetadata } from '../bpm-metadata';
import {
  SUBMISSION_LIMIT,
  beatSequences,
  matchedRecording,
  sameRecording,
} from './beat-recordings';
import { z } from 'zod';
import { LRCLIB_ID } from '../lrclib-source';
import type { PreviewMatch, Song } from '../model';
import {
  previewSearchQueries,
  rankPreviewMatches,
  type PreviewIdentity,
} from '../preview-matching';

export class ProviderError extends Error {
  constructor(
    message: string,
    public status = 502,
    public retryAfter = 0,
  ) {
    super(message);
  }
}
type State = {
  next: Map<string, number>;
  cache: Map<string, { until: number; value: unknown }>;
  pending: Map<string, { controller: AbortController; users: Set<symbol>; work: Promise<unknown> }>;
};
const globalMusic = globalThis as typeof globalThis & { drumcharterMusic?: State };
const state: State = (globalMusic.drumcharterMusic ??= {
  next: new Map(),
  cache: new Map(),
  pending: new Map(),
});
state.pending ??= new Map();
function configuredContact(): string {
  const contact =
    process.env.DRUMCHARTER_CONTACT?.trim() ||
    (process.env.NODE_ENV !== 'production' ? 'http://localhost:3000; local development' : '');
  return contact && !/[\r\n]/.test(contact) ? contact : '';
}
export function musicProvidersConfigured(): boolean {
  return Boolean(configuredContact());
}
function identity(): string {
  const contact = configuredContact();
  if (!contact)
    throw new ProviderError(
      'The host needs to configure DRUMCHARTER_CONTACT before enabling music providers. Manual charts still work.',
      503,
    );
  return `DrumCharter/0.1.0 (${contact})`;
}
function waitForSlot(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, ms);
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
  });
}

async function upstream(provider: string, url: URL, signal?: AbortSignal): Promise<unknown> {
  const started = Date.now();
  // Reserve a slot only when it is used. Abandoned queries must not book future slots.
  while (true) {
    signal?.throwIfAborted();
    const wait = Math.max(0, (state.next.get(provider) ?? 0) - Date.now());
    if (Date.now() - started + wait > 4000)
      throw new ProviderError(
        'This music source is busy. Please retry shortly.',
        429,
        Math.ceil(wait / 1000),
      );
    if (!wait) break;
    await waitForSlot(wait, signal);
  }
  const interval = { musicbrainz: 1100, lrclib: 800, itunes: 3100, deezer: 400 }[provider] ?? 1000;
  // The AcousticBrainz archive often takes 10–20 seconds, even for a small answer.
  const timeout = provider === 'acousticbrainz' ? 25_000 : 8000;
  state.next.set(provider, Date.now() + interval);
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { 'User-Agent': identity(), Accept: 'application/json' },
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(timeout)])
        : AbortSignal.timeout(timeout),
      cache: 'no-store',
      redirect: 'error',
    });
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    if (error instanceof ProviderError) throw error;
    throw new ProviderError(
      'The music source could not be reached. Retry, switch sources, or create a chart manually.',
    );
  }
  if (response.status === 404) return null;
  if (response.status === 429 || response.status === 503) {
    const retry = Math.min(3600, Math.max(1, Number(response.headers.get('Retry-After')) || 10));
    state.next.set(provider, Math.max(state.next.get(provider) ?? 0, Date.now() + retry * 1000));
    throw new ProviderError(
      'The music source asked us to slow down. Please retry later.',
      429,
      retry,
    );
  }
  if (!response.ok)
    throw new ProviderError(
      provider === 'lrclib'
        ? 'LRCLIB is unavailable or returned an error. Retry later, or continue without lyrics and paste your own in the editor.'
        : 'The music source returned an error. Your local charts are unaffected.',
    );
  return boundedJson(response);
}

async function boundedJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new ProviderError('The source returned an empty response.');
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 3_000_000) {
      await reader.cancel();
      throw new ProviderError('The source response is too large. Try a more specific search.');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new ProviderError('The music source returned an unreadable response.');
  }
}
async function metadata<T>(
  key: string,
  get: (signal: AbortSignal) => Promise<T>,
  signal?: AbortSignal,
  shouldCache: (value: T) => boolean = () => true,
): Promise<T> {
  signal?.throwIfAborted();
  const cached = state.cache.get(key);
  if (cached && cached.until > Date.now()) return structuredClone(cached.value) as T;
  let pending = state.pending.get(key);
  if (!pending) {
    const controller = new AbortController();
    const entry = {
      controller,
      users: new Set<symbol>(),
      work: Promise.resolve()
        .then(() => get(controller.signal))
        .then((value) => {
          controller.signal.throwIfAborted();
          if (shouldCache(value)) {
            if (state.cache.size >= 100) state.cache.delete(state.cache.keys().next().value!);
            state.cache.set(key, {
              until: Date.now() + (Array.isArray(value) && value.length === 0 ? 30_000 : 600_000),
              value,
            });
          }
          return value;
        })
        .finally(() => {
          if (state.pending.get(key) === entry) state.pending.delete(key);
        }),
    };
    state.pending.set(key, entry);
    pending = entry;
  }
  const entry = pending;
  return new Promise<T>((resolve, reject) => {
    const user = Symbol();
    const cleanup = () => {
      signal?.removeEventListener('abort', abort);
      entry.users.delete(user);
    };
    const abort = () => {
      cleanup();
      if (!entry.users.size) {
        entry.controller.abort();
        if (state.pending.get(key) === entry) state.pending.delete(key);
      }
      reject(signal?.reason);
    };
    entry.users.add(user);
    signal?.addEventListener('abort', abort, { once: true });
    entry.work.then(
      (value) => {
        cleanup();
        resolve(structuredClone(value) as T);
      },
      (error) => {
        cleanup();
        reject(error);
      },
    );
    if (signal?.aborted) abort();
  });
}
const clean = (s: string | undefined) => (s ?? '').slice(0, 300);
const emptySong = {
  id: '',
  title: '',
  artist: '',
  album: '',
  duration: null,
  provider: 'manual',
  providerId: '',
  sourceUrl: '',
  version: '',
  instrumental: false,
  previewMatch: null,
} satisfies Song;
export async function searchSongs(
  query: string,
  provider: 'musicbrainz' | 'itunes',
  signal?: AbortSignal,
): Promise<Song[]> {
  return metadata(
    `${provider}:${query.toLowerCase()}`,
    async (sharedSignal) => {
      if (provider === 'musicbrainz') {
        const url = new URL('https://musicbrainz.org/ws/2/recording/');
        // Escape Lucene operators: queries are text searches, not caller-provided query programs.
        const words = query
          .replace(/[+\-!(){}\[\]^"~*?:\\/]/g, ' ')
          .split(/\s+/)
          .filter(Boolean)
          .map((word) => `"${word}"`)
          .join(' ');
        if (!words) throw new ProviderError('Enter a song title or artist name.', 400);
        url.search = new URLSearchParams({
          query: `(recording:(${words}) OR artist:(${words}))`,
          fmt: 'json',
          limit: '15',
        }).toString();
        const schema = z.object({
          recordings: z.array(
            z.object({
              id: z.string(),
              title: z.string(),
              length: z.number().optional(),
              disambiguation: z.string().optional(),
              'artist-credit': z
                .array(z.object({ name: z.string(), joinphrase: z.string().optional() }))
                .optional(),
              releases: z.array(z.object({ title: z.string() })).optional(),
            }),
          ),
        });
        const result = schema.safeParse(await upstream(provider, url, sharedSignal));
        if (!result.success)
          throw new ProviderError(
            'MusicBrainz returned unexpected data. Try Apple search or manual entry.',
          );
        return result.data.recordings.slice(0, 15).map((r) => ({
          ...emptySong,
          id: `mb-${r.id}`,
          provider: 'musicbrainz',
          providerId: r.id,
          title: clean(r.title),
          artist: clean(r['artist-credit']?.map((a) => a.name + (a.joinphrase ?? '')).join('')),
          album: clean(r.releases?.[0]?.title),
          duration: r.length ? r.length / 1000 : null,
          version: clean(r.disambiguation),
          sourceUrl: `https://musicbrainz.org/recording/${encodeURIComponent(r.id)}`,
        }));
      }
      const url = new URL('https://itunes.apple.com/search');
      url.search = new URLSearchParams({ term: query, entity: 'song', limit: '15' }).toString();
      const schema = z.object({
        results: z.array(
          z.object({
            trackId: z.number(),
            trackName: z.string(),
            artistName: z.string(),
            collectionName: z.string().optional(),
            trackTimeMillis: z.number().optional(),
            trackViewUrl: z.string().optional(),
            artworkUrl100: z.string().optional(),
          }),
        ),
      });
      const result = schema.safeParse(await upstream(provider, url, sharedSignal));
      if (!result.success)
        throw new ProviderError(
          'Apple search returned unexpected data. Try another source or manual entry.',
        );
      return result.data.results.slice(0, 15).map((r) => ({
        ...emptySong,
        id: `apple-${r.trackId}`,
        provider: 'itunes',
        providerId: String(r.trackId),
        title: clean(r.trackName),
        artist: clean(r.artistName),
        album: clean(r.collectionName),
        duration: r.trackTimeMillis ? r.trackTimeMillis / 1000 : null,
        sourceUrl: r.trackViewUrl ?? '',
        artworkUrl: r.artworkUrl100 ?? '',
      }));
    },
    signal,
  );
}
const LyricResultSchema = z.object({
  id: z.number(),
  trackName: z.string(),
  artistName: z.string(),
  albumName: z.string().optional(),
  duration: z.number(),
  instrumental: z.boolean(),
  plainLyrics: z.string().nullable(),
  syncedLyrics: z.string().nullable().optional(),
});
const lyricEdition = (r: z.infer<typeof LyricResultSchema>) => ({
  id: r.id,
  title: clean(r.trackName),
  artist: clean(r.artistName),
  album: clean(r.albumName),
  duration: r.duration,
  instrumental: r.instrumental,
  lyrics: (r.plainLyrics ?? r.syncedLyrics ?? '').slice(0, 60_000),
  timedLyrics: (r.syncedLyrics ?? '').slice(0, 60_000),
});
const unexpectedLyrics = () =>
  new ProviderError(
    'LRCLIB returned unexpected data. You can still paste lyrics or start with sections only.',
  );
/** One LRCLIB record, or null when it has been removed. Lyrics are passed on, never cached. */
export async function getLyrics(id: string, signal?: AbortSignal) {
  if (!LRCLIB_ID.test(id)) throw new ProviderError('Invalid LRCLIB lyrics ID.', 400);
  const found = await upstream('lrclib', new URL(`https://lrclib.net/api/get/${id}`), signal);
  if (found === null) return null;
  const result = LyricResultSchema.safeParse(found);
  if (!result.success) throw unexpectedLyrics();
  return lyricEdition(result.data);
}
export async function searchLyrics(title: string, artist: string, signal?: AbortSignal) {
  const url = new URL('https://lrclib.net/api/search');
  url.search = new URLSearchParams({
    track_name: title,
    ...(artist ? { artist_name: artist } : {}),
  }).toString();
  const result = z.array(LyricResultSchema).safeParse(await upstream('lrclib', url, signal));
  if (!result.success) throw unexpectedLyrics();
  return result.data.slice(0, 12).map(lyricEdition);
}
function deezerEnabled(): boolean {
  return !(
    process.env.DEEZER_PREVIEWS_ENABLED !== 'true' &&
    (process.env.NODE_ENV === 'production' || process.env.DEEZER_PREVIEWS_ENABLED === 'false')
  );
}
function requireDeezer() {
  if (!deezerEnabled())
    throw new ProviderError(
      'Deezer previews are not enabled by this host. Use the external listening link. The host must review Deezer terms before enabling this feature.',
      503,
    );
}
const DeezerTrackSchema = z.object({
  id: z.number(),
  title: z.string(),
  title_version: z.string().optional(),
  duration: z.number(),
  link: z.string(),
  artist: z.object({ name: z.string() }),
  album: z.object({ title: z.string() }),
  preview: z.string().optional(),
  bpm: z.number().min(0).max(999).optional(),
  isrc: z.string().optional(),
  readable: z.boolean().optional(),
});
function isPreviewMediaUrl(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname.endsWith('.dzcdn.net');
  } catch {
    return false;
  }
}
export async function searchPreviews(
  title: string,
  artist: string,
  options: Omit<PreviewIdentity, 'title' | 'artist'> = {},
  signal?: AbortSignal,
) {
  requireDeezer();
  const target: PreviewIdentity = {
    title,
    artist,
    album: options.album ?? '',
    duration: options.duration ?? null,
    version: options.version ?? '',
  };
  return metadata(
    `deezer-preview-v3:${JSON.stringify(target)}`,
    async (sharedSignal) => {
      const candidates = new Map<number, PreviewMatch>();
      let ranked = rankPreviewMatches(target, []);
      for (const query of previewSearchQueries(target)) {
        const url = new URL('https://api.deezer.com/search');
        url.search = new URLSearchParams({ q: query, limit: '20' }).toString();
        const result = z
          .object({ data: z.array(DeezerTrackSchema) })
          .safeParse(await upstream('deezer', url, sharedSignal));
        if (!result.success)
          throw new ProviderError(
            'Deezer previews are unavailable. Continue editing or use the external listening link.',
          );
        for (const r of result.data.data.slice(0, 20)) {
          if (r.readable === false || !isPreviewMediaUrl(r.preview)) continue;
          candidates.set(r.id, {
            id: r.id,
            title: clean(r.title),
            artist: clean(r.artist.name),
            album: clean(r.album.title),
            duration: r.duration,
            version: clean(r.title_version),
            link: r.link,
          });
        }
        ranked = rankPreviewMatches(target, [...candidates.values()]);
        // Usually one normalized query is enough. Broaden only when evidence is weak/missing.
        if (ranked[0]?.automatic && (ranked[0].matchScore ?? 0) >= (target.album ? 0.95 : 0.9))
          break;
      }
      return ranked.slice(0, 12);
    },
    signal,
  );
}
export async function getPreview(trackId: string) {
  if (!/^\d{1,18}$/.test(trackId)) throw new ProviderError('Invalid Deezer recording ID.', 400);
  requireDeezer();
  const data = DeezerTrackSchema.safeParse(
    await upstream('deezer', new URL(`https://api.deezer.com/track/${trackId}`)),
  );
  if (!data.success || !data.data.preview)
    throw new ProviderError('There is no preview available for this recording.', 404);
  const url = new URL(data.data.preview);
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.dzcdn.net'))
    throw new ProviderError('Deezer returned an unsupported media URL.');
  return {
    url: url.href,
    title: clean(data.data.title),
    artist: clean(data.data.artist.name),
    link: data.data.link,
  };
}

export type BpmLookupResult =
  | (BpmMetadata & { status: 'found'; bpm: number; source: 'freqblog' | 'deezer' })
  | { status: 'pending'; bpm: null; source: null; retryAfter: number }
  | { status: 'miss'; bpm: null; source: null }
  | { status: 'rate_limited'; bpm: null; source: null; retryAfter: number }
  /** The source failed this time. Never cached: ask again shortly. */
  | { status: 'error'; bpm: null; source: null };

const FreqBlogLookupSchema = z.object({
  bpm: z.number().nullable().optional(),
  track_name: z.string().nullish(),
  artist_name: z.string().nullish(),
  duration_ms: z.number().nullish(),
  is_remix: z.boolean().nullish(),
  mbid: z.unknown().optional(),
  bpm_alt: z.unknown().optional(),
  bpm_confidence: z.unknown().optional(),
  bpm_snapped: z.number().nullable().optional(),
});

function configuredFreqBlogKey(): string {
  const key = process.env.FREQBLOG_API_KEY?.trim() ?? '';
  return key && !/[\r\n]/.test(key) ? key : '';
}

function validBpmValue(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 20 || value > 400)
    return null;
  return Math.round(value);
}

type FreqBlogOutcome =
  | { kind: 'found'; bpm: number; details: BpmMetadata }
  | { kind: 'pending'; retryAfter: number }
  | { kind: 'rate_limited'; retryAfter: number }
  | { kind: 'miss' }
  | { kind: 'unconfigured' }
  | { kind: 'error' };

async function lookupFreqBlogBpm(
  target: PreviewIdentity & { mbid?: string },
  signal?: AbortSignal,
): Promise<FreqBlogOutcome> {
  const apiKey = configuredFreqBlogKey();
  if (!apiKey) return { kind: 'unconfigured' };
  const nowMs = Date.now();
  const nextAllowed = state.next.get('freqblog') ?? 0;
  if (nextAllowed - nowMs > 4000) {
    return { kind: 'rate_limited', retryAfter: Math.ceil((nextAllowed - nowMs) / 1000) };
  }
  const wait = Math.max(0, nextAllowed - nowMs);
  if (wait > 0) await waitForSlot(wait, signal);
  signal?.throwIfAborted();
  state.next.set('freqblog', Date.now() + 350);

  const url = new URL('https://api.freqblog.com/lookup');
  url.search = new URLSearchParams({
    ...(target.mbid
      ? { mbid: target.mbid }
      : {
          track: target.version ? `${target.title} (${target.version})` : target.title,
          ...(target.artist ? { artist: target.artist } : {}),
        }),
    wait: '15',
  }).toString();

  const contact = configuredContact();
  let response: Response;
  try {
    response = await fetch(url, {
      headers: {
        'X-Api-Key': apiKey,
        Accept: 'application/json',
        'User-Agent': contact ? `DrumCharter/0.1.0 (${contact})` : 'DrumCharter/0.1.0',
      },
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(20_000)])
        : AbortSignal.timeout(20_000),
      cache: 'no-store',
      redirect: 'error',
    });
  } catch (error) {
    if (signal?.aborted) throw signal.reason;
    if (error instanceof ProviderError) throw error;
    return { kind: 'error' };
  }

  if (response.status === 202) {
    const retryAfter = Math.min(60, Math.max(5, Number(response.headers.get('Retry-After')) || 15));
    return { kind: 'pending', retryAfter };
  }
  if (response.status === 404) return { kind: 'miss' };
  if (response.status === 429) {
    const retryAfter = Math.min(
      86_400,
      Math.max(10, Number(response.headers.get('Retry-After')) || 60),
    );
    state.next.set(
      'freqblog',
      Math.max(state.next.get('freqblog') ?? 0, Date.now() + retryAfter * 1000),
    );
    return { kind: 'rate_limited', retryAfter };
  }
  if (!response.ok) return { kind: 'error' };

  try {
    const payload = await boundedJson(response);
    const parsed = FreqBlogLookupSchema.safeParse(payload);
    if (!parsed.success) return { kind: 'miss' };
    const bpm = validBpmValue(parsed.data.bpm_snapped) ?? validBpmValue(parsed.data.bpm);
    const row = parsed.data;
    if (bpm === null || (target.mbid && row.mbid && recordingId(row.mbid) !== target.mbid))
      return { kind: 'miss' };
    if (row.is_remix && !/\bremix\b/i.test(target.title + ' ' + target.version))
      return { kind: 'miss' };
    if (
      !sameRecording(target, {
        title: row.track_name ?? target.title,
        artist: row.artist_name ?? target.artist,
        duration: row.duration_ms == null ? null : row.duration_ms / 1000,
        version: target.mbid ? target.version : undefined,
      })
    )
      return { kind: 'miss' };
    return {
      kind: 'found',
      bpm,
      details: bpmMetadata({
        rawBpm: row.bpm,
        bpmAlt: row.bpm_alt,
        bpmConfidence: row.bpm_confidence,
        mbid: row.mbid ?? target.mbid,
      }),
    };
  } catch {
    signal?.throwIfAborted();
    return { kind: 'error' };
  }
}

async function lookupDeezerBpm(
  title: string,
  artist: string,
  options: Omit<PreviewIdentity, 'title' | 'artist'> & { deezerId?: string },
  signal?: AbortSignal,
): Promise<number | null> {
  if (!deezerEnabled() || !musicProvidersConfigured()) return null;
  try {
    let trackId = options.deezerId;
    if (!trackId) {
      const matches = await searchPreviews(
        title,
        artist,
        { album: options.album, duration: options.duration, version: options.version },
        signal,
      );
      const top = matches.find((match) => match.automatic);
      if (!top) return null;
      trackId = String(top.id);
    }
    if (!/^\d{1,18}$/.test(trackId)) return null;
    const raw = await upstream(
      'deezer',
      new URL(`https://api.deezer.com/track/${trackId}`),
      signal,
    );
    const parsed = DeezerTrackSchema.safeParse(raw);
    if (!parsed.success) return null;
    const track = parsed.data;
    if (
      String(track.id) !== trackId ||
      !sameRecording(
        { title, artist, ...options },
        {
          title: track.title,
          artist: track.artist.name,
          duration: track.duration,
          version: track.title_version === 'Studio' ? '' : track.title_version,
        },
      )
    )
      return null;
    // Deezer commonly returns 0 when BPM is unknown.
    return validBpmValue(parsed.data.bpm);
  } catch {
    if (signal?.aborted) throw signal.reason;
    return null;
  }
}

/**
 * Automatic BPM lookup: FreqBlog first (holding for backfill via ?wait=),
 * then Deezer track BPM fallback (ignoring 0). Treats FreqBlog 202 as pending
 * ("retry later") rather than caching a miss.
 */
export async function lookupBpm(
  title: string,
  artist: string,
  options: Omit<PreviewIdentity, 'title' | 'artist'> & { deezerId?: string; mbid?: string } = {},
  signal?: AbortSignal,
): Promise<BpmLookupResult> {
  const mbid = recordingId(options.mbid);
  const key = `bpm-v2:${JSON.stringify({
    title: title.trim().toLowerCase(),
    artist: artist.trim().toLowerCase(),
    deezerId: options.deezerId ?? '',
    mbid,
    version: options.version,
    album: options.album,
    duration: options.duration,
  })}`;
  return metadata(
    key,
    async (sharedSignal): Promise<BpmLookupResult> => {
      const freqblog = await lookupFreqBlogBpm({ title, artist, ...options, mbid }, sharedSignal);
      if (freqblog.kind === 'found') {
        return { status: 'found', bpm: freqblog.bpm, source: 'freqblog', ...freqblog.details };
      }

      const deezerBpm = await lookupDeezerBpm(title, artist, options, sharedSignal);
      if (deezerBpm !== null) {
        return { status: 'found', bpm: deezerBpm, source: 'deezer' };
      }

      if (freqblog.kind === 'pending') {
        return { status: 'pending', bpm: null, source: null, retryAfter: freqblog.retryAfter };
      }
      if (freqblog.kind === 'rate_limited') {
        return {
          status: 'rate_limited',
          bpm: null,
          source: null,
          retryAfter: freqblog.retryAfter,
        };
      }
      // A failed request is not a miss: caching it would leave the song with no tempo.
      if (freqblog.kind === 'error') return { status: 'error', bpm: null, source: null };
      if (freqblog.kind === 'unconfigured' && !deezerEnabled())
        console.warn('BPM lookup has no source: set FREQBLOG_API_KEY.');
      return { status: 'miss', bpm: null, source: null };
    },
    signal,
    (value) => value.status === 'found' || value.status === 'miss',
  );
}

export async function lookupBeats(
  target: PreviewIdentity & { mbid?: string },
  signal?: AbortSignal,
) {
  return metadata(
    `beats:${JSON.stringify(target)}`,
    async (sharedSignal) => {
      let mbid = recordingId(target.mbid);
      if (!mbid) {
        if (target.mbid || !target.artist || !target.duration) return null;
        const url = new URL('https://musicbrainz.org/ws/2/recording/');
        const quote = (s: string) => '"' + s.replace(/[’‘]/g, "'").replace(/["\\\r\n]/g, ' ') + '"';
        url.search = new URLSearchParams({
          query: `recording:${quote(target.title)} AND artist:${quote(target.artist)}`,
          fmt: 'json',
          limit: '100',
        }).toString();
        mbid = matchedRecording(target, await upstream('musicbrainz', url, sharedSignal));
        if (!mbid) return null;
      }
      // A features filter omits beats_position. Fetch multiple submissions in one bounded request.
      const url = new URL('https://acousticbrainz.org/api/v1/low-level');
      url.search =
        'recording_ids=' +
        Array.from({ length: SUBMISSION_LIMIT }, (_, i) => `${mbid}:${i}`).join(';');
      const sequences = beatSequences(
        await upstream('acousticbrainz', url, sharedSignal),
        mbid,
        target.duration,
      );
      return sequences.length ? { mbid, sequences } : null;
    },
    signal,
  );
}
