import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getLyrics,
  getPreview,
  lookupBpm,
  lookupBeats,
  musicProvidersConfigured,
  searchLyrics,
  searchPreviews,
  searchSongs,
} from './music';
import { SUBMISSION_LIMIT } from './beat-recordings';

const fetchMock = vi.fn<typeof fetch>();
// Requests to one provider are spaced out. The clock here jumps over those waits, and
// `music-cancellation.test.ts` checks them. Each test starts long after the last one.
let time = Date.UTC(2030, 0, 1);
beforeEach(() => {
  vi.useFakeTimers({ now: (time += 60_000), toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setTimerTickMode('nextTimerAsync');
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  vi.stubEnv('DRUMCHARTER_CONTACT', 'https://drumcharter.example.test');
  vi.stubEnv('DEEZER_PREVIEWS_ENABLED', 'true');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers });
const track = {
  id: 123,
  title: 'Original song',
  title_version: 'Studio',
  duration: 200,
  link: 'https://www.deezer.com/track/123',
  artist: { name: 'Original artist' },
  album: { title: 'Original album' },
  preview: 'https://cdnt-preview.dzcdn.net/example.mp3?expires=123',
};

describe('bounded provider adapters', () => {
  it('normalizes MusicBrainz search and identifies this client', async () => {
    fetchMock.mockResolvedValue(
      json({
        recordings: [
          {
            id: 'recording-1',
            title: 'Original song',
            length: 210000,
            disambiguation: 'live',
            'artist-credit': [{ name: 'Original artist' }],
            releases: [{ title: 'Original album' }],
          },
        ],
      }),
    );
    const songs = await searchSongs('unique metadata contract test', 'musicbrainz');
    expect(songs[0]).toMatchObject({
      provider: 'musicbrainz',
      duration: 210,
      version: 'live',
      artist: 'Original artist',
    });
    const [url, options] = fetchMock.mock.calls[0];
    expect(new URL(String(url)).hostname).toBe('musicbrainz.org');
    expect(new Headers(options?.headers).get('User-Agent')).toContain(
      'DrumCharter/0.1.0 (https://drumcharter.example.test)',
    );
    expect(options?.redirect).toBe('error');
    expect(options?.cache).toBe('no-store');
  });
  it('deduplicates concurrent identical metadata requests and caches only normalized metadata', async () => {
    fetchMock.mockImplementation(async () => json({ recordings: [] }));
    const values = await Promise.all([
      searchSongs('deduplicated contract query', 'musicbrainz'),
      searchSongs('deduplicated contract query', 'musicbrainz'),
    ]);
    expect(values).toEqual([[], []]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await searchSongs('deduplicated contract query', 'musicbrainz');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('normalizes Apple search without downloading artwork or audio', async () => {
    fetchMock.mockResolvedValue(
      json({
        results: [
          {
            trackId: 42,
            trackName: 'Original song',
            artistName: 'Original artist',
            trackTimeMillis: 200000,
            previewUrl: 'https://example.test/ignored.mp3',
            artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/example/100x100bb.jpg',
          },
        ],
      }),
    );
    const songs = await searchSongs('unique apple contract', 'itunes');
    expect(songs[0].duration).toBe(200);
    expect(songs[0]).not.toHaveProperty('previewUrl');
    expect(songs[0]).not.toHaveProperty('artworkUrl100');
    expect(songs[0].artworkUrl).toBe(
      'https://is1-ssl.mzstatic.com/image/thumb/example/100x100bb.jpg',
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('retrieves identified LRCLIB candidates with version-matching data and instrumental state', async () => {
    fetchMock.mockResolvedValue(
      json([
        {
          id: 9,
          trackName: 'Original song',
          artistName: 'Original artist',
          albumName: 'Album',
          duration: 200,
          instrumental: false,
          plainLyrics: 'Original test lyrics',
          syncedLyrics: '[00:02]Original test lyrics',
        },
        {
          id: 10,
          trackName: 'Original song instrumental',
          artistName: 'Original artist',
          duration: 200,
          instrumental: true,
          plainLyrics: null,
          syncedLyrics: null,
        },
      ]),
    );
    const results = await searchLyrics('Original song', 'Original artist');
    expect(results[0]).toMatchObject({
      lyrics: 'Original test lyrics',
      duration: 200,
      album: 'Album',
    });
    expect(results[1]).toMatchObject({ instrumental: true, lyrics: '' });
    const [url, options] = fetchMock.mock.calls[0];
    expect(new URL(String(url)).hostname).toBe('lrclib.net');
    expect(new Headers(options?.headers).get('User-Agent')).toContain('DrumCharter/');
  });
  it('explains an upstream LRCLIB failure without treating it as missing lyrics', async () => {
    fetchMock.mockResolvedValue(json({}, 502));
    await expect(searchLyrics('Unavailable upstream song', 'Artist')).rejects.toMatchObject({
      status: 502,
      message: expect.stringContaining('LRCLIB is unavailable'),
    });
  });
  it('fetches one LRCLIB record by ID through the identified adapter', async () => {
    const record = {
      id: 9,
      name: 'Original song',
      trackName: 'Original song',
      artistName: 'Original artist',
      albumName: 'Album',
      duration: 200,
      instrumental: false,
      plainLyrics: 'Original test lyrics',
      syncedLyrics: '[00:02]Original test lyrics',
    };
    // A new response each time: lyrics are never cached on the server.
    fetchMock.mockImplementation(async () => json(record));
    const expected = {
      id: 9,
      title: 'Original song',
      artist: 'Original artist',
      album: 'Album',
      duration: 200,
      instrumental: false,
      lyrics: 'Original test lyrics',
      timedLyrics: '[00:02]Original test lyrics',
    };
    expect(await getLyrics('9')).toEqual(expected);
    expect(await getLyrics('9')).toEqual(expected);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url, options] = fetchMock.mock.calls[0];
    expect(String(url)).toBe('https://lrclib.net/api/get/9');
    expect(new Headers(options?.headers).get('User-Agent')).toContain('DrumCharter/');
  });
  it('treats a removed LRCLIB record as null, and a failure or a surprise as an error', async () => {
    fetchMock.mockResolvedValueOnce(json({ name: 'TrackNotFound', statusCode: 404 }, 404));
    expect(await getLyrics('9')).toBeNull();
    fetchMock.mockResolvedValueOnce(json({}, 500));
    await expect(getLyrics('9')).rejects.toMatchObject({ status: 502 });
    fetchMock.mockResolvedValueOnce(json({ id: 9, plainLyrics: 4 }));
    await expect(getLyrics('9')).rejects.toMatchObject({
      status: 502,
      message: expect.stringContaining('unexpected data'),
    });
    fetchMock.mockRejectedValueOnce(new TypeError('network'));
    await expect(getLyrics('9')).rejects.toMatchObject({ status: 502 });
    fetchMock.mockClear();
    await expect(getLyrics('9/../../search')).rejects.toMatchObject({ status: 400 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('stops a lyrics request when its caller leaves', async () => {
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        }),
    );
    const controller = new AbortController();
    const work = getLyrics('9', controller.signal);
    controller.abort();
    await expect(work).rejects.toMatchObject({ name: 'AbortError' });
  });
  it('passes Retry-After through a typed, actionable provider error', async () => {
    fetchMock.mockResolvedValue(json({}, 429, { 'Retry-After': '3' }));
    await expect(searchLyrics('Throttled song', 'Artist')).rejects.toMatchObject({
      status: 429,
      retryAfter: 3,
    });
  });
  it('preview search returns choices, never transient media URLs in song metadata', async () => {
    fetchMock.mockResolvedValue(json({ data: [track] }));
    const result = await searchPreviews('Original song', 'Original artist');
    expect(result[0].id).toBe(123);
    expect(result[0]).not.toHaveProperty('preview');
    expect(result[0]).not.toHaveProperty('url');
  });
  it('finds the reported featured-credit song using one normalized request and caches only metadata', async () => {
    fetchMock.mockResolvedValue(
      json({
        data: [
          {
            ...track,
            id: 3129407,
            title: 'Feel Good Inc.',
            title_version: '',
            artist: { name: 'Gorillaz' },
            album: { title: 'Demon Days' },
            duration: 222,
          },
          {
            ...track,
            id: 2,
            title: 'Feel Good Inc. (Remix)',
            title_version: 'Remix',
            artist: { name: 'Gorillaz' },
          },
          {
            ...track,
            id: 3,
            title: 'Feel Good Inc. (Cover)',
            title_version: 'Cover',
            artist: { name: 'Sorab' },
          },
        ],
      }),
    );
    const title = 'Feel Good Inc. (feat. David Jolicoeur, Kelvin Mercer & Vincent Mason)';
    const matches = await searchPreviews(title, 'Gorillaz & De La Soul', {
      album: 'Demon Days',
      duration: 222,
    });
    expect(matches.map((m) => m.id)).toEqual([3129407]);
    expect(matches[0].automatic).toBe(true);
    expect(new URL(String(fetchMock.mock.calls[0][0])).searchParams.get('q')).toBe(
      'Feel Good Inc. Gorillaz',
    );
    await searchPreviews(title, 'Gorillaz & De La Soul', { album: 'Demon Days', duration: 222 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(matches)).not.toContain('dzcdn.net');
  });
  it('broadens an empty full-artist lookup to the primary artist with bounded requests', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ data: [] }))
      .mockResolvedValueOnce(json({ data: [track] }));
    const matches = await searchPreviews('Original song', 'Original artist & Guest');
    expect(matches[0].id).toBe(track.id);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(new URL(String(fetchMock.mock.calls[1][0])).searchParams.get('q')).toBe(
      'Original song Original artist',
    );
  });
  it('does not select tracks without available preview audio', async () => {
    fetchMock.mockImplementation(async () =>
      json({
        data: [
          { ...track, title: 'Unavailable original', preview: '' },
          { ...track, title: 'Unavailable original', id: 9, readable: false },
        ],
      }),
    );
    expect(await searchPreviews('Unavailable original', 'Original artist')).toEqual([]);
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(3);
  });
  it('resolves media on demand from a fixed upstream host', async () => {
    fetchMock.mockResolvedValue(json(track));
    const result = await getPreview('123');
    expect(result.url).toBe(track.preview);
    expect(String(fetchMock.mock.calls[0][0])).toBe('https://api.deezer.com/track/123');
  });
  it('rejects untrusted preview media hosts', async () => {
    fetchMock.mockResolvedValue(json({ ...track, preview: 'https://attacker.test/music.mp3' }));
    await expect(getPreview('124')).rejects.toThrow('unsupported media URL');
  });
  it('does not enable commercial production previews implicitly', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('DEEZER_PREVIEWS_ENABLED', 'false');
    await expect(searchPreviews('Any song', 'Artist')).rejects.toMatchObject({ status: 503 });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('requires an actual configured contact for production provider access', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(musicProvidersConfigured()).toBe(true);
    vi.stubEnv('DRUMCHARTER_CONTACT', '');
    expect(musicProvidersConfigured()).toBe(false);
    await expect(searchSongs('production contact missing', 'musicbrainz')).rejects.toMatchObject({
      status: 503,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('automatic BPM lookup (FreqBlog primary, Deezer fallback)', () => {
  it('calls FreqBlog server-side with X-Api-Key and ?wait=15 and returns snapped BPM', async () => {
    vi.stubEnv('FREQBLOG_API_KEY', 'fb_live_test_key');
    fetchMock.mockResolvedValueOnce(
      json({
        bpm: 155.82,
        bpm_snapped: 156,
        bpm_alt: 77.91,
        bpm_confidence: 3.2,
        mbid,
        track_name: 'Don’t Stop Me Now',
        artist_name: 'Queen',
        duration_ms: 209500,
      }),
    );

    const result = await lookupBpm("Don't Stop Me Now", 'Queen');
    expect(result).toEqual({
      status: 'found',
      bpm: 156,
      source: 'freqblog',
      rawBpm: 155.82,
      bpmAlt: 77.91,
      bpmConfidence: 3.2,
      mbid,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, options] = fetchMock.mock.calls[0];
    const parsedUrl = new URL(String(url));
    expect(parsedUrl.origin).toBe('https://api.freqblog.com');
    expect(parsedUrl.pathname).toBe('/lookup');
    expect(parsedUrl.searchParams.get('track')).toBe("Don't Stop Me Now");
    expect(parsedUrl.searchParams.get('artist')).toBe('Queen');
    expect(parsedUrl.searchParams.get('wait')).toBe('15');
    expect(new Headers(options?.headers).get('X-Api-Key')).toBe('fb_live_test_key');
  });

  it('treats FreqBlog 202 backfill as pending (retry later) without caching it as a miss', async () => {
    vi.stubEnv('FREQBLOG_API_KEY', 'fb_live_test_key');
    vi.stubEnv('DEEZER_PREVIEWS_ENABLED', 'false');
    fetchMock
      .mockResolvedValueOnce(json({ status: 'queued' }, 202, { 'Retry-After': '15' }))
      .mockResolvedValueOnce(json({ bpm: 124.1, bpm_snapped: 124 }));

    const first = await lookupBpm('Backfill Track', 'Artist One');
    expect(first).toEqual({ status: 'pending', bpm: null, source: null, retryAfter: 15 });

    // Second call must hit FreqBlog again because 202 is never cached as a miss.
    const second = await lookupBpm('Backfill Track', 'Artist One');
    expect(second).toEqual({ status: 'found', bpm: 124, source: 'freqblog', rawBpm: 124.1 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('reports a failed FreqBlog request as an error to retry, never a cached miss', async () => {
    vi.stubEnv('FREQBLOG_API_KEY', 'fb_live_test_key');
    vi.stubEnv('DEEZER_PREVIEWS_ENABLED', 'false');
    fetchMock
      .mockResolvedValueOnce(json({ error: 'upstream' }, 500))
      .mockResolvedValueOnce(json({ bpm: 98, bpm_snapped: 98 }));

    const first = await lookupBpm('Flaky Track', 'Artist One');
    expect(first).toMatchObject({ status: 'error', bpm: null, source: null });
    const second = await lookupBpm('Flaky Track', 'Artist One');
    expect(second).toMatchObject({ status: 'found', bpm: 98, source: 'freqblog' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('falls back to Deezer track BPM when FreqBlog misses or is unconfigured, ignoring Deezer bpm=0', async () => {
    vi.stubEnv('FREQBLOG_API_KEY', '');
    fetchMock.mockResolvedValueOnce(
      json({ ...track, title: 'Deezer Fallback Song', id: 555, bpm: 132 }),
    );

    const found = await lookupBpm('Deezer Fallback Song', 'Original artist', { deezerId: '555' });
    expect(found).toEqual({ status: 'found', bpm: 132, source: 'deezer' });

    // Deezer bpm: 0 is treated as unknown -> miss.
    fetchMock.mockResolvedValueOnce(json({ ...track, title: 'Zero Bpm Song', id: 556, bpm: 0 }));
    const zero = await lookupBpm('Zero Bpm Song', 'Original artist', { deezerId: '556' });
    expect(zero).toEqual({ status: 'miss', bpm: null, source: null });
  });

  it('keeps server results separate by duration and version, rejecting an incompatible hit', async () => {
    vi.stubEnv('FREQBLOG_API_KEY', 'test');
    vi.stubEnv('DEEZER_PREVIEWS_ENABLED', 'false');
    fetchMock.mockImplementation(async () =>
      json({ track_name: 'Track', artist_name: 'Artist', duration_ms: 190000, bpm: 135 }),
    );
    expect(await lookupBpm('Track', 'Artist', { duration: 190 })).toMatchObject({ bpm: 135 });
    expect(await lookupBpm('Track', 'Artist', { duration: 250 })).toMatchObject({ status: 'miss' });
    expect(await lookupBpm('Track', 'Artist', { duration: 190, version: 'Live' })).toMatchObject({
      status: 'miss',
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('sends an exact recording ID alone and rejects contradictory IDs', async () => {
    vi.stubEnv('FREQBLOG_API_KEY', 'test');
    vi.stubEnv('DEEZER_PREVIEWS_ENABLED', 'false');
    fetchMock.mockResolvedValueOnce(
      json({ mbid: '5b11f4ce-a62d-471e-81fc-a69a8278c7da', bpm: 120 }),
    );
    expect(await lookupBpm(target.title, target.artist, { mbid })).toMatchObject({
      status: 'miss',
    });
    const query = new URL(String(fetchMock.mock.calls[0][0])).searchParams;
    expect(query.get('mbid')).toBe(mbid);
    expect(query.has('track')).toBe(false);
  });

  it('falls back cleanly to Deezer when FreqBlog returns 429 over quota', async () => {
    vi.stubEnv('FREQBLOG_API_KEY', 'fb_live_test_key');
    fetchMock
      .mockResolvedValueOnce(json({ error: 'quota exceeded' }, 429, { 'Retry-After': '30' }))
      .mockResolvedValueOnce(
        json({
          ...track,
          title: 'Quota Fallback Track',
          artist: { name: 'Artist Two' },
          id: 777,
          bpm: 118,
        }),
      );

    const result = await lookupBpm('Quota Fallback Track', 'Artist Two', { deezerId: '777' });
    expect(result).toEqual({ status: 'found', bpm: 118, source: 'deezer' });
  });
});

const mbid = 'd4009c09-a339-4b89-bc45-d91ab649acb6';
const target = { title: "Don't Stop Me Now", artist: 'Queen', duration: 210 };
const submission = (beats: number[], length = 210) => ({
  metadata: { audio_properties: { length } },
  rhythm: { beats_position: beats },
});
const recording = {
  id: mbid,
  title: target.title,
  'artist-credit': [{ name: 'Queen' }],
  length: 209900,
};

describe('recording beat positions', () => {
  it('uses one bulk request for an exact UUID, discarding duplicate, invalid and wrong-length submissions', async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        [mbid]: {
          0: submission([0, 0.5, 1]),
          1: submission([0, 0.5, 1]),
          2: submission([0, 0.5, 211]),
          3: submission([0, 1], 250),
        },
      }),
    );
    expect(await lookupBeats({ ...target, mbid })).toEqual({ mbid, sequences: [[0, 0.5, 1]] });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const ids = Array.from({ length: SUBMISSION_LIMIT }, (_, i) => `${mbid}:${i}`).join(';');
    expect(String(fetchMock.mock.calls[0][0])).toBe(
      `https://acousticbrainz.org/api/v1/low-level?recording_ids=${ids}`,
    );
  });
  it('drops unordered beats and reads no submission past the limit', async () => {
    // A different recording, so the lookup above is not reused.
    const id = '0f3b8a52-6a8e-4c3e-9d1a-2b7e5c4d1f60';
    fetchMock.mockResolvedValueOnce(
      json({ [id]: { 0: submission([1, 1]), [SUBMISSION_LIMIT]: submission([0, 0.5, 1]) } }),
    );
    expect(await lookupBeats({ ...target, mbid: id })).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('uses only the unique matching studio recording', async () => {
    const id = '5b11f4ce-a62d-471e-81fc-a69a8278c7da';
    fetchMock
      .mockResolvedValueOnce(
        json({
          recordings: [
            recording,
            { ...recording, id, disambiguation: 'live' },
            { ...recording, id, title: target.title + ' (Remix)' },
            { ...recording, id, length: 230000 },
            { ...recording, id, 'artist-credit': [{ name: 'Other' }] },
          ],
        }),
      )
      .mockResolvedValueOnce(json({ [mbid]: { 0: submission([1, 2]) } }));
    expect(await lookupBeats(target)).toEqual({ mbid, sequences: [[1, 2]] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it('resolves compilation duplicates with a unique album match', async () => {
    fetchMock
      .mockResolvedValueOnce(
        json({
          recordings: [
            { ...recording, releases: [{ title: 'Jazz' }] },
            {
              ...recording,
              id: '5b11f4ce-a62d-471e-81fc-a69a8278c7da',
              releases: [{ title: 'Other' }],
            },
          ],
        }),
      )
      .mockResolvedValueOnce(json({ [mbid]: { 0: submission([1, 2]) } }));
    expect(
      await lookupBeats({ ...target, title: 'Don’t Stop Me Now', album: 'Jazz (Deluxe Edition)' }),
    ).toMatchObject({
      mbid,
    });
    expect(new URL(String(fetchMock.mock.calls[0][0])).searchParams.get('query')).toContain(
      target.title,
    );
  });
  it('stops at an ambiguous match', async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        recordings: [recording, { ...recording, id: '5b11f4ce-a62d-471e-81fc-a69a8278c7da' }],
      }),
    );
    expect(await lookupBeats({ ...target, duration: 209 })).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
