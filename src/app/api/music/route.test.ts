import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  getLyrics,
  lookupBpm,
  lookupBeats,
  ProviderError,
  searchPreviews,
  searchSongs,
} from '@/lib/server/music';
import { DEFAULT_RATE_LIMIT_CONFIG, resetMusicApiRateLimit } from '@/lib/server/rate-limit';
import { GET } from './route';

vi.mock('@/lib/server/music', () => ({
  searchSongs: vi.fn(),
  searchLyrics: vi.fn(),
  getLyrics: vi.fn(),
  searchPreviews: vi.fn(),
  getPreview: vi.fn(),
  lookupBpm: vi.fn(),
  lookupBeats: vi.fn(),
  ProviderError: class extends Error {
    constructor(
      message: string,
      public status = 502,
      public retryAfter = 0,
    ) {
      super(message);
    }
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  resetMusicApiRateLimit();
  vi.mocked(searchSongs).mockResolvedValue([]);
  vi.mocked(searchPreviews).mockResolvedValue([]);
  vi.mocked(lookupBpm).mockResolvedValue({ status: 'miss', bpm: null, source: null });
});

describe('preview matching metadata', () => {
  it('accepts full credits and forwards album, duration, and version for ranking', async () => {
    const title = `Song (feat. ${'Long Guest Name '.repeat(12)})`;
    const params = new URLSearchParams({
      action: 'preview-search',
      title,
      artist: 'Gorillaz & De La Soul',
      album: 'Demon Days',
      duration: '222',
      version: '',
    });
    const response = await GET(new NextRequest(`http://localhost/api/music?${params}`));
    expect(response.status).toBe(200);
    expect(searchPreviews).toHaveBeenCalledWith(
      title,
      'Gorillaz & De La Soul',
      {
        album: 'Demon Days',
        duration: 222,
        version: '',
      },
      expect.any(AbortSignal),
    );
  });
  it('rejects invalid matching durations without contacting Deezer', async () => {
    const response = await GET(
      new NextRequest('http://localhost/api/music?action=preview-search&title=Song&duration=-1'),
    );
    expect(response.status).toBe(400);
    expect(searchPreviews).not.toHaveBeenCalled();
  });
});

describe('lyrics by LRCLIB ID', () => {
  const lookup = (id: string) =>
    GET(
      new NextRequest(
        `http://localhost/api/music?${new URLSearchParams({ action: 'lyrics-by-id', id })}`,
      ),
    );
  it('answers with the record, or null once LRCLIB has removed it', async () => {
    const lyrics = {
      id: 42,
      title: 'Original song',
      artist: 'Original artist',
      album: '',
      duration: 200,
      instrumental: false,
      lyrics: 'Original test lyrics',
      timedLyrics: '',
    };
    vi.mocked(getLyrics).mockResolvedValueOnce(lyrics).mockResolvedValueOnce(null);
    const found = await lookup('42');
    expect(found.status).toBe(200);
    expect(found.headers.get('Cache-Control')).toBe('no-store');
    expect(await found.json()).toEqual({ data: lyrics });
    expect(getLyrics).toHaveBeenCalledWith('42', expect.any(AbortSignal));
    const removed = await lookup('43');
    expect(removed.status).toBe(200);
    expect(await removed.json()).toEqual({ data: null });
  });
  it('rejects anything but a positive whole number without contacting LRCLIB', async () => {
    for (const id of ['', '0', '-1', '1.5', '1e3', ' 42', '42/../search', '1234567890123'])
      expect((await lookup(id)).status, id).toBe(400);
    expect(getLyrics).not.toHaveBeenCalled();
  });
  it('passes on an upstream failure with its status and retry time', async () => {
    vi.mocked(getLyrics).mockRejectedValue(new ProviderError('Slow down.', 429, 7));
    const response = await lookup('42');
    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('7');
    expect(await response.json()).toEqual({ error: 'Slow down.' });
  });
});

describe('song-search provider selection', () => {
  it('defaults to Apple when the caller omits the provider', async () => {
    const response = await GET(
      new NextRequest('http://localhost/api/music?action=search&q=Original+song'),
    );
    expect(response.status).toBe(200);
    expect(searchSongs).toHaveBeenCalledWith('Original song', 'itunes', expect.any(AbortSignal));
    expect(await response.json()).toEqual({ data: [] });
  });

  it('keeps MusicBrainz available when explicitly selected', async () => {
    const response = await GET(
      new NextRequest(
        'http://localhost/api/music?action=search&q=Original+song&provider=musicbrainz',
      ),
    );
    expect(response.status).toBe(200);
    expect(searchSongs).toHaveBeenCalledWith(
      'Original song',
      'musicbrainz',
      expect.any(AbortSignal),
    );
  });

  it('rejects an unsupported provider without making an upstream request', async () => {
    const response = await GET(
      new NextRequest('http://localhost/api/music?action=search&q=Original+song&provider=unknown'),
    );
    expect(response.status).toBe(400);
    expect(searchSongs).not.toHaveBeenCalled();
  });
  it('forwards request cancellation to the provider and ends abandoned work quietly', async () => {
    const controller = new AbortController();
    const request = new NextRequest('http://localhost/api/music?action=search&q=Long+song+title', {
      signal: controller.signal,
    });
    vi.mocked(searchSongs).mockImplementation(async (_query, _provider, signal) => {
      expect(signal).toBe(request.signal);
      controller.abort();
      signal!.throwIfAborted();
      return [];
    });
    expect((await GET(request)).status).toBe(499);
  });
});

describe('automatic BPM route', () => {
  it('forwards validated title, artist, and optional deezerId to lookupBpm', async () => {
    vi.mocked(lookupBpm).mockResolvedValue({ status: 'found', bpm: 156, source: 'freqblog' });
    const params = new URLSearchParams({
      action: 'bpm',
      title: "Don't Stop Me Now",
      artist: 'Queen',
      deezerId: '12345',
    });
    const response = await GET(new NextRequest(`http://localhost/api/music?${params}`));
    expect(response.status).toBe(200);
    expect(lookupBpm).toHaveBeenCalledWith(
      "Don't Stop Me Now",
      'Queen',
      { deezerId: '12345', album: '', duration: undefined, version: '' },
      expect.any(AbortSignal),
    );
    expect(await response.json()).toEqual({
      data: { status: 'found', bpm: 156, source: 'freqblog' },
    });
  });

  it('rejects empty titles or invalid deezerId for BPM lookups', async () => {
    expect((await GET(new NextRequest('http://localhost/api/music?action=bpm'))).status).toBe(400);
    expect(
      (await GET(new NextRequest('http://localhost/api/music?action=bpm&title=Song&deezerId=bad')))
        .status,
    ).toBe(400);
    expect(lookupBpm).not.toHaveBeenCalled();
  });
});

describe('API rate limiting', () => {
  it('attaches rate-limit headers and stops excessive requests before query validation', async () => {
    const headers = { 'x-forwarded-for': '203.0.113.42' };
    const first = await GET(
      new NextRequest('http://localhost/api/music?action=search&q=Original+song', { headers }),
    );
    expect(first.status).toBe(200);
    expect(first.headers.get('X-RateLimit-Limit')).toBe(
      String(DEFAULT_RATE_LIMIT_CONFIG.burst.limit),
    );
    expect(first.headers.get('X-RateLimit-Remaining')).toBe(
      String(DEFAULT_RATE_LIMIT_CONFIG.burst.limit - 1),
    );
    expect(Number(first.headers.get('X-RateLimit-Reset'))).toBeGreaterThan(0);

    // Exhaust the rest of the burst budget, including invalid requests so floods are bounded.
    for (let i = 1; i < DEFAULT_RATE_LIMIT_CONFIG.burst.limit; i++) {
      const res = await GET(
        new NextRequest('http://localhost/api/music?action=invalid', { headers }),
      );
      expect(res.status).toBe(400);
    }

    vi.mocked(searchSongs).mockClear();
    const blocked = await GET(
      new NextRequest('http://localhost/api/music?action=search&q=Original+song', { headers }),
    );
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('Cache-Control')).toBe('no-store');
    expect(blocked.headers.get('X-RateLimit-Remaining')).toBe('0');
    expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1);
    expect(await blocked.json()).toEqual({ error: 'Too many requests. Please slow down.' });
    expect(searchSongs).not.toHaveBeenCalled();
  });
});

it('validates a recording UUID before forwarding a cancellable beats request', async () => {
  const url =
    'http://localhost/api/music?action=beats&title=Track&artist=Artist&duration=210&version=&mbid=';
  expect((await GET(new NextRequest(url + 'bad'))).status).toBe(400);
  expect(lookupBeats).not.toHaveBeenCalled();
  const mbid = 'd4009c09-a339-4b89-bc45-d91ab649acb6';
  vi.mocked(lookupBeats).mockResolvedValueOnce(null);
  const response = await GET(new NextRequest(url + mbid));
  expect(await response.json()).toEqual({ data: null });
  expect(lookupBeats).toHaveBeenCalledWith(
    expect.objectContaining({ title: 'Track', artist: 'Artist', duration: 210, version: '', mbid }),
    expect.any(AbortSignal),
  );
});
