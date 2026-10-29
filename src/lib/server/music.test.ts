import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPreview, guardRequest, searchLyrics, searchPreviews, searchSongs } from './music';

const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  vi.stubEnv('DRUMCHARTER_CONTACT', 'https://drumcharter.example.test');
  vi.stubEnv('DEEZER_PREVIEWS_ENABLED', 'true');
});
afterEach(() => {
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
            artworkUrl100: 'https://example.test/ignored.jpg',
          },
        ],
      }),
    );
    const songs = await searchSongs('unique apple contract', 'itunes');
    expect(songs[0].duration).toBe(200);
    expect(songs[0]).not.toHaveProperty('previewUrl');
    expect(songs[0]).not.toHaveProperty('artworkUrl100');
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
  it('passes Retry-After through a typed, actionable provider error', async () => {
    fetchMock.mockResolvedValue(json({}, 429, { 'Retry-After': '3' }));
    await expect(searchLyrics('Throttled song', 'Artist')).rejects.toMatchObject({
      status: 429,
      retryAfter: 3,
    });
  });
  it('preview search returns choices, never transient media URLs in song metadata', async () => {
    fetchMock.mockResolvedValue(json({ data: [track] }));
    const result = await searchPreviews('Original song', 'Artist');
    expect(result[0].id).toBe(123);
    expect(result[0]).not.toHaveProperty('preview');
    expect(result[0]).not.toHaveProperty('url');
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
    vi.stubEnv('DRUMCHARTER_CONTACT', '');
    await expect(searchSongs('production contact missing', 'musicbrainz')).rejects.toMatchObject({
      status: 503,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('bounds public requests even without user accounts', () => {
    const client = crypto.randomUUID();
    for (let i = 0; i < 40; i++) guardRequest(client);
    expect(() => guardRequest(client)).toThrow('Too many requests');
  });
});
