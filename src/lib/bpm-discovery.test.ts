import { describe, expect, it, vi } from 'vitest';
import {
  BPM_MISS_TTL_MS,
  bpmCacheKey,
  createBpmDiscovery,
  type KeyValueStorage,
} from './bpm-discovery';
import { newSong } from './model';

function memoryStorage(): KeyValueStorage {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value);
    },
  };
}

describe('client BPM cache and discovery', () => {
  it('normalizes artist and title keys across casing, accents, and punctuation', () => {
    expect(bpmCacheKey(newSong("Don't Stop Me Now!", 'Queen'))).toBe(
      bpmCacheKey(newSong('dont stop me now', '  QUEEN ')),
    );
    expect(bpmCacheKey(newSong('Café Del Mar', 'José Padilla'))).toBe(
      bpmCacheKey(newSong('cafe del mar', 'jose padilla')),
    );
  });

  it('reuses cached BPM after deleting and re-adding a song without spending quota', async () => {
    const storage = memoryStorage();
    const request = vi.fn().mockResolvedValue({ status: 'found', bpm: 156, source: 'freqblog' });

    const firstDiscovery = createBpmDiscovery({ request, storage });
    const song1 = newSong("Don't Stop Me Now", 'Queen');
    const first = await firstDiscovery.ensure(song1);
    expect(first).toMatchObject({ status: 'found', bpm: 156, source: 'freqblog' });
    expect(request).toHaveBeenCalledTimes(1);

    // Simulate deleting the song and creating a brand-new song record in a fresh session.
    const secondDiscovery = createBpmDiscovery({ request, storage });
    const song2 = newSong("don't stop me now!", 'queen');
    const second = await secondDiscovery.ensure(song2);
    expect(second).toMatchObject({ status: 'found', bpm: 156, source: 'freqblog' });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('caches misses for about a day and retries once expired', async () => {
    const storage = memoryStorage();
    let clock = 1_000_000;
    const request = vi
      .fn()
      .mockResolvedValueOnce({ status: 'miss', bpm: null, source: null })
      .mockResolvedValueOnce({ status: 'found', bpm: 128, source: 'freqblog' });

    const discovery = createBpmDiscovery({ request, storage, now: () => clock });
    const song = newSong('Obscure Track', 'Unknown Artist');

    expect((await discovery.ensure(song)).status).toBe('miss');
    expect(request).toHaveBeenCalledTimes(1);

    // 12 hours later: miss is still cached.
    clock += BPM_MISS_TTL_MS / 2;
    expect((await discovery.ensure(song)).status).toBe('miss');
    expect(request).toHaveBeenCalledTimes(1);

    // 25 hours later: miss expired, performs fresh lookup.
    clock += BPM_MISS_TTL_MS;
    const refreshed = await discovery.ensure(song);
    expect(refreshed).toMatchObject({ status: 'found', bpm: 128, source: 'freqblog' });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('keeps 202 pending in memory until explicitly retried, without caching it as a miss', async () => {
    const storage = memoryStorage();
    const request = vi
      .fn()
      .mockResolvedValueOnce({ status: 'pending', bpm: null, source: null, retryAfter: 15 })
      .mockResolvedValueOnce({ status: 'found', bpm: 132, source: 'freqblog' });

    const discovery = createBpmDiscovery({ request, storage });
    const song = newSong('Fresh Backfill Song', 'New Artist');

    const pending = await discovery.ensure(song);
    expect(pending).toMatchObject({ status: 'pending', bpm: null, retryAfter: 15 });

    // Repeated edits pass cloned song objects with no stored BPM; none should trigger extra requests.
    expect(await discovery.ensure(structuredClone(song))).toMatchObject({
      status: 'pending',
      bpm: null,
      retryAfter: 15,
    });
    expect(await discovery.ensure(structuredClone(song))).toMatchObject({
      status: 'pending',
      bpm: null,
      retryAfter: 15,
    });
    expect(request).toHaveBeenCalledTimes(1);

    // Pending was not persisted as a miss in localStorage, so a fresh session still retries.
    const freshSession = createBpmDiscovery({
      request: vi.fn().mockResolvedValue({ status: 'found', bpm: 132, source: 'freqblog' }),
      storage,
    });
    expect(await freshSession.ensure(song)).toMatchObject({ status: 'found', bpm: 132 });

    // An explicit/scheduled retry in the current session hits the API again and picks up the BPM.
    const found = await discovery.ensure(song, true);
    expect(found).toMatchObject({ status: 'found', bpm: 132, source: 'freqblog' });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('does not re-fetch on repeated edits after error or rate-limited responses until explicit retry', async () => {
    const storage = memoryStorage();
    const request = vi
      .fn()
      .mockRejectedValueOnce(new Error('Network down'))
      .mockResolvedValueOnce({ status: 'rate_limited', bpm: null, source: null, retryAfter: 60 })
      .mockResolvedValueOnce({ status: 'found', bpm: 118, source: 'deezer' });

    const discovery = createBpmDiscovery({ request, storage });
    const song = newSong('Unsteady Network Song', 'Test Band');

    expect((await discovery.ensure(song)).status).toBe('error');
    expect((await discovery.ensure(structuredClone(song))).status).toBe('error');
    expect((await discovery.ensure(structuredClone(song))).status).toBe('error');
    expect(request).toHaveBeenCalledTimes(1);

    // Explicit retry encounters rate_limited; subsequent edits still make no extra requests.
    expect(await discovery.ensure(song, true)).toMatchObject({
      status: 'rate_limited',
      retryAfter: 60,
    });
    expect((await discovery.ensure(structuredClone(song))).status).toBe('rate_limited');
    expect(request).toHaveBeenCalledTimes(2);

    // Explicit retry after cooldown succeeds.
    expect(await discovery.ensure(song, true)).toMatchObject({
      status: 'found',
      bpm: 118,
      source: 'deezer',
    });
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('collapses duplicate in-flight lookups for the same artist and title', async () => {
    const storage = memoryStorage();
    let resolveFetch!: (value: unknown) => void;
    const request = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve;
        }),
    );

    const discovery = createBpmDiscovery({ request, storage });
    const songA = newSong('Shut Up and Dance', 'WALK THE MOON');
    const songB = newSong('shut up and dance', 'walk the moon');

    const p1 = discovery.ensure(songA);
    const p2 = discovery.ensure(songB);
    expect(request).toHaveBeenCalledTimes(1);

    resolveFetch({ status: 'found', bpm: 128, source: 'freqblog' });
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1).toMatchObject({ status: 'found', bpm: 128 });
    expect(r2).toMatchObject({ status: 'found', bpm: 128 });
  });
});

it('retains validated FreqBlog details across sessions only for the same recording', async () => {
  const song = { ...newSong('Track', 'Artist'), duration: 190 };
  const storage = memoryStorage();
  const hit = {
    status: 'found',
    source: 'freqblog',
    bpm: 156,
    rawBpm: 155.82,
    bpmAlt: 77.91,
    bpmConfidence: 3.2,
    mbid: 'd4009c09-a339-4b89-bc45-d91ab649acb6',
  };
  const request = vi.fn().mockResolvedValue(hit);
  expect(await createBpmDiscovery({ request, storage }).ensure(song)).toMatchObject(hit);
  const fresh = createBpmDiscovery({ request, storage });
  expect(fresh.read(song)).toMatchObject(hit);
  for (const variant of [
    { version: 'Live' },
    { duration: 230 },
    { album: 'Alternate' },
    { providerId: 'other' },
  ]) {
    expect(fresh.read({ ...song, ...variant }).status).toBe('idle');
  }
});

it('ignores invalid optional metadata and cancelled results that arrive after retry', async () => {
  const song = newSong('Retry', 'Artist');
  const storage = memoryStorage();
  let finish!: (v: unknown) => void;
  const request = vi
    .fn()
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    )
    .mockResolvedValueOnce({
      status: 'found',
      bpm: 150,
      source: 'freqblog',
      rawBpm: -1,
      bpmAlt: Infinity,
      bpmConfidence: -1,
      mbid: 'bad',
    });
  const discovery = createBpmDiscovery({ request, storage });
  const obsolete = discovery.ensure(song);
  await discovery.ensure(song, true);
  finish({ status: 'miss', bpm: null, source: null });
  await obsolete;
  expect(createBpmDiscovery({ request, storage }).read(song)).toEqual({
    status: 'found',
    bpm: 150,
    source: 'freqblog',
    retryAfter: 0,
  });
});
