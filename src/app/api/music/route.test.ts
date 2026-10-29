import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { searchSongs } from '@/lib/server/music';
import { GET } from './route';

vi.mock('@/lib/server/music', () => ({
  searchSongs: vi.fn(),
  searchLyrics: vi.fn(),
  searchPreviews: vi.fn(),
  getPreview: vi.fn(),
  guardRequest: vi.fn(),
  ProviderError: class extends Error {},
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(searchSongs).mockResolvedValue([]);
});

describe('song-search provider selection', () => {
  it('defaults to Apple when the caller omits the provider', async () => {
    const response = await GET(
      new NextRequest('http://localhost/api/music?action=search&q=Original+song'),
    );
    expect(response.status).toBe(200);
    expect(searchSongs).toHaveBeenCalledWith('Original song', 'itunes');
    expect(await response.json()).toEqual({ data: [] });
  });

  it('keeps MusicBrainz available when explicitly selected', async () => {
    const response = await GET(
      new NextRequest(
        'http://localhost/api/music?action=search&q=Original+song&provider=musicbrainz',
      ),
    );
    expect(response.status).toBe(200);
    expect(searchSongs).toHaveBeenCalledWith('Original song', 'musicbrainz');
  });

  it('rejects an unsupported provider without making an upstream request', async () => {
    const response = await GET(
      new NextRequest('http://localhost/api/music?action=search&q=Original+song&provider=unknown'),
    );
    expect(response.status).toBe(400);
    expect(searchSongs).not.toHaveBeenCalled();
  });
});
