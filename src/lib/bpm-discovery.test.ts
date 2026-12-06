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
    expect(bpmCacheKey("Don't Stop Me Now!", 'Queen')).toBe(
      bpmCacheKey('dont stop me now', '  QUEEN '),
    );
    expect(bpmCacheKey('Café Del Mar', 'José Padilla')).toBe(
      bpmCacheKey('cafe del mar', 'jose padilla'),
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

  it('treats 202 pending responses as retry later, never caching them as misses', async () => {
    const storage = memoryStorage();
    const request = vi
      .fn()
      .mockResolvedValueOnce({ status: 'pending', bpm: null, source: null, retryAfter: 15 })
      .mockResolvedValueOnce({ status: 'found', bpm: 132, source: 'freqblog' });

    const discovery = createBpmDiscovery({ request, storage });
    const song = newSong('Fresh Backfill Song', 'New Artist');

    const pending = await discovery.ensure(song);
    expect(pending).toMatchObject({ status: 'pending', bpm: null, retryAfter: 15 });

    // A later lookup hits the API again (not blocked by a miss cache) and picks up the backfilled BPM.
    const found = await discovery.ensure(song);
    expect(found).toMatchObject({ status: 'found', bpm: 132, source: 'freqblog' });
    expect(request).toHaveBeenCalledTimes(2);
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
