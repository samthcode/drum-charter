import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { searchSongs } from './music';

const fetcher = vi.fn<typeof fetch>();
const empty = () => new Response(JSON.stringify({ results: [] }));
let time = Date.UTC(2030, 0, 1);
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime((time += 60_000));
  vi.stubEnv('DRUMCHARTER_CONTACT', 'https://drumcharter.example.test');
  vi.stubGlobal('fetch', fetcher);
  fetcher.mockReset().mockImplementation(async () => empty());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('provider search cancellation', () => {
  it('removes an abandoned queued query so the final title uses the next available slot', async () => {
    await searchSongs('first word starts', 'itunes');
    const controller = new AbortController();
    const obsolete = searchSongs('obsolete middle of title', 'itunes', controller.signal).catch(
      (error: Error) => error.name,
    );
    await vi.advanceTimersByTimeAsync(300);
    controller.abort();
    expect(await obsolete).toBe('AbortError');
    const final = searchSongs('the full long song title', 'itunes');
    await vi.advanceTimersByTimeAsync(2799);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await final).toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(new URL(String(fetcher.mock.calls[1][0])).searchParams.get('term')).toBe(
      'the full long song title',
    );
  });

  it('keeps shared work for another caller and caches the completed result', async () => {
    let complete!: (response: Response) => void;
    fetcher.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          complete = resolve;
        }),
    );
    const controller = new AbortController();
    const first = searchSongs('shared title survives', 'itunes', controller.signal).catch(
      (error: Error) => error.name,
    );
    const second = searchSongs('shared title survives', 'itunes');
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    expect(await first).toBe('AbortError');
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(false);
    complete(empty());
    expect(await second).toEqual([]);
    expect(await searchSongs('shared title survives', 'itunes')).toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('cancels upstream fetch when the last caller abandons it', async () => {
    fetcher.mockImplementation(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
            once: true,
          });
        }),
    );
    const firstController = new AbortController(),
      secondController = new AbortController();
    const first = searchSongs('all callers leave', 'itunes', firstController.signal).catch(
      (error: Error) => error.name,
    );
    const second = searchSongs('all callers leave', 'itunes', secondController.signal).catch(
      (error: Error) => error.name,
    );
    await vi.advanceTimersByTimeAsync(0);
    firstController.abort();
    expect(await first).toBe('AbortError');
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(false);
    secondController.abort();
    expect(await second).toBe('AbortError');
    expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });

  it('preserves provider spacing and bounds live queue waits', async () => {
    await searchSongs('prime quota for live queue', 'itunes');
    const next = searchSongs('next live query', 'itunes');
    const overflow = searchSongs('another live query', 'itunes').catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(3100);
    expect(await next).toEqual([]);
    expect(await overflow).toMatchObject({ status: 429 });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
