import { describe, expect, it, vi } from 'vitest';
import { newSong } from './model';
import { createPreviewDiscovery } from './preview-discovery';
import { api } from './music-api';

type Request = (params: Record<string, string>, signal?: AbortSignal) => Promise<unknown>;

const match = {
  id: 42,
  title: 'Night Drive',
  artist: 'Example Artist',
  album: 'Studio',
  duration: 200,
  version: '',
  link: 'https://www.deezer.com/track/42',
};

describe('preview discovery', () => {
  it('shares a creation lookup with opening the chart and retains only recording metadata', async () => {
    let finish!: (value: unknown) => void;
    const request = vi.fn<Request>().mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const discovery = createPreviewDiscovery(request as typeof api),
      song = newSong('Night Drive', 'Example Artist');
    const creation = discovery.ensure(song),
      opening = discovery.ensure(structuredClone(song));
    expect(opening).toBe(creation);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request.mock.calls[0][0]).toMatchObject({
      action: 'preview-search',
      title: song.title,
      artist: song.artist,
    });
    expect(discovery.read(song).status).toBe('loading');
    finish([{ ...match, url: 'https://audio.test/temporary.mp3', automatic: true }]);
    const results = await opening;
    expect(results[0]).toMatchObject(match);
    expect(JSON.stringify(discovery.read(song))).not.toContain('temporary.mp3');
    await discovery.ensure(song);
    expect(request).toHaveBeenCalledTimes(1);
    discovery.dispose();
  });
  it('keeps saved choices and skips unnamed charts and original demos', async () => {
    const request = vi.fn(),
      discovery = createPreviewDiscovery(request as typeof api);
    const song = newSong('Night Drive', 'Example Artist');
    song.previewMatch = match;
    await discovery.ensure(song);
    await discovery.ensure(newSong('Untitled song'));
    await discovery.ensure({ ...newSong('Original demo'), provider: 'demo' });
    expect(request).not.toHaveBeenCalled();
  });
  it('surfaces a failed lookup once, and permits an explicit retry', async () => {
    const request = vi
      .fn()
      .mockRejectedValueOnce(new Error('Unavailable'))
      .mockResolvedValue([match]);
    const discovery = createPreviewDiscovery(request as typeof api),
      song = newSong('Night Drive');
    const first = discovery.ensure(song);
    expect(discovery.read(song).retrying).toBeFalsy();
    await first;
    expect(discovery.read(song)).toMatchObject({ status: 'error', error: 'Unavailable' });
    await discovery.ensure(song);
    expect(request).toHaveBeenCalledTimes(1);
    const retry = discovery.ensure(song, true);
    expect(discovery.read(song).retrying).toBe(true);
    await retry;
    expect(discovery.read(song)).toMatchObject({
      status: 'ready',
      matches: [expect.objectContaining(match)],
    });
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('ignores invalid catalog-shaped results and keeps uncertain matches available for explicit choice', async () => {
    const request = vi
      .fn()
      .mockResolvedValue([newSong('Unrelated song'), { ...match, automatic: false }]);
    const discovery = createPreviewDiscovery(request as typeof api),
      song = newSong('Night Drive');
    const matches = await discovery.ensure(song);
    expect(matches).toEqual([{ ...match, automatic: false }]);
    expect(matches.find((item) => item.automatic !== false)).toBeUndefined();
  });
  it('aborts outstanding metadata lookups when the session ends and ignores their late result', async () => {
    let finish!: (value: unknown) => void;
    const request = vi.fn<Request>().mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const discovery = createPreviewDiscovery(request as typeof api),
      song = newSong('Night Drive');
    const work = discovery.ensure(song);
    const signal = request.mock.calls[0][1];
    discovery.dispose();
    expect(signal?.aborted).toBe(true);
    finish([match]);
    await work;
    expect(discovery.read(song).status).toBe('idle');
  });
});
