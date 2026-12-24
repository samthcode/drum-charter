import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMusicApi } from './music-api';
const lyrics = { action: 'lyrics', title: 'Morning Road', artist: 'Test artist' };
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// Compare delays with the same rapid typing burst; no request should escape the quiet period.
describe.each([150, 250, 400])('search debounce at %i ms', (delay) => {
  it('sends only the final query after typing stops', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: ['match'] })));
    vi.stubGlobal('fetch', fetcher);
    const api = createMusicApi(delay);
    for (const title of ['M', 'Mor', 'Morning']) {
      const controller = new AbortController();
      const old = api({ ...lyrics, title }, controller.signal).catch(
        (reason: Error) => reason.name,
      );
      await vi.advanceTimersByTimeAsync(75);
      controller.abort();
      expect(await old).toBe('AbortError');
    }
    const final = api<string[]>({ ...lyrics, title: 'Morning Road' });
    await vi.advanceTimersByTimeAsync(delay - 1);
    expect(fetcher).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(await final).toEqual(['match']);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe('shared music searches', () => {
  it('looks a lyrics record up at once, and hands on null when it has been removed', async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: null })));
    vi.stubGlobal('fetch', fetcher);
    expect(await createMusicApi()({ action: 'lyrics-by-id', id: '42' })).toBeNull();
    expect(fetcher.mock.calls[0][0]).toBe('/api/music?action=lyrics-by-id&id=42');
  });
  it('waits through word-length pauses in a long catalog title while keeping lyric searches responsive', async () => {
    vi.useFakeTimers();
    const fetcher = vi
      .fn()
      .mockImplementation(() => Promise.resolve(new Response(JSON.stringify({ data: [] }))));
    vi.stubGlobal('fetch', fetcher);
    const api = createMusicApi();
    let previous: AbortController | undefined;
    for (const query of ['A very', 'A very long', 'A very long song', 'A very long song title']) {
      previous?.abort();
      previous = new AbortController();
      void api({ action: 'search', q: query }, previous.signal).catch(() => {});
      await vi.advanceTimersByTimeAsync(350);
    }
    expect(fetcher).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toContain('A+very+long+song+title');
    const lookup = api(lyrics);
    await vi.advanceTimersByTimeAsync(250);
    expect(await lookup).toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('shares identical searches while allowing one caller to cancel', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: [1] })));
    vi.stubGlobal('fetch', fetcher);
    const api = createMusicApi();
    const controller = new AbortController();
    const first = api(lyrics, controller.signal).catch((reason: Error) => reason.name);
    const second = api({ artist: lyrics.artist, title: lyrics.title, action: 'lyrics' });
    controller.abort();
    await vi.advanceTimersByTimeAsync(250);
    expect(await first).toBe('AbortError');
    expect(await second).toEqual([1]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('aborts an obsolete request after it has started', async () => {
    vi.useFakeTimers();
    const fetcher = vi
      .fn()
      .mockImplementation(
        (_url, { signal }: RequestInit) =>
          new Promise((_resolve, reject) =>
            signal?.addEventListener('abort', () => reject(signal.reason)),
          ),
      );
    vi.stubGlobal('fetch', fetcher);
    const api = createMusicApi();
    const controller = new AbortController();
    const work = api(lyrics, controller.signal).catch((reason: Error) => reason.name);
    await vi.advanceTimersByTimeAsync(250);
    controller.abort();
    expect(await work).toBe('AbortError');
    expect(fetcher.mock.calls[0][1].signal.aborted).toBe(true);
  });
  it('respects a temporary provider limit, retries automatically and keeps playback requests immediate', async () => {
    vi.useFakeTimers();
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Slow down' }), {
          status: 429,
          headers: { 'Retry-After': '3' },
        }),
      )
      .mockResolvedValue(new Response(JSON.stringify({ data: 'ready' })));
    vi.stubGlobal('fetch', fetcher);
    const api = createMusicApi();
    const retry = api(lyrics);
    await vi.advanceTimersByTimeAsync(250);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2999);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await retry).toBe('ready');
    fetcher.mockResolvedValueOnce(new Response(JSON.stringify({ data: 'audio' })));
    expect(await api({ action: 'preview', id: '1' })).toBe('audio');
  });
  it('cancels a rate-limit wait when its final subscriber leaves', async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ error: 'Busy' }), {
          status: 429,
          headers: { 'Retry-After': '2' },
        }),
      ),
    );
    vi.stubGlobal('fetch', fetcher);
    const api = createMusicApi();
    const controller = new AbortController();
    const work = api(lyrics, controller.signal).catch((error: Error) => error.name);
    await vi.advanceTimersByTimeAsync(250);
    controller.abort();
    expect(await work).toBe('AbortError');
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('honours a provider cooldown expressed as an HTTP date', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-29T12:00:00Z'));
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Busy' }), {
          status: 429,
          headers: { 'Retry-After': 'Sun, 29 Nov 2026 12:00:03 GMT' },
        }),
      )
      .mockResolvedValue(new Response(JSON.stringify({ data: 'ready' })));
    vi.stubGlobal('fetch', fetcher);
    const work = createMusicApi()(lyrics);
    await vi.advanceTimersByTimeAsync(2999);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await work).toBe('ready');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('stops after two transient retries and surfaces long provider cooldowns without retrying early', async () => {
    vi.useFakeTimers();
    const fetcher = vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(new Response(JSON.stringify({ error: 'Unavailable' }), { status: 503 })),
      );
    vi.stubGlobal('fetch', fetcher);
    const api = createMusicApi();
    const work = api(lyrics).catch((error: Error) => error.message);
    await vi.advanceTimersByTimeAsync(2500);
    expect(await work).toBe('Unavailable');
    expect(fetcher).toHaveBeenCalledTimes(3);
    fetcher.mockClear().mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ error: 'Slow down' }), {
          status: 429,
          headers: { 'Retry-After': '60' },
        }),
      ),
    );
    const limited = api(lyrics).catch((error: Error) => error.message);
    await vi.advanceTimersByTimeAsync(250);
    expect(await limited).toContain('Retry after 60 seconds');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('says why a lookup never got out', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const api = createMusicApi(0);
    for (const [onLine, message] of [
      [false, 'You’re offline'],
      [true, 'Check your connection'],
    ] as const) {
      vi.stubGlobal('navigator', { onLine });
      const work = api(lyrics).catch((error: Error) => error.message);
      await vi.advanceTimersByTimeAsync(0);
      expect(await work).toContain(message);
    }
  });
});
