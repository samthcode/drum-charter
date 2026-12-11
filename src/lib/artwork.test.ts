import { describe, expect, it } from 'vitest';
import { appleArtwork, artworkAtSize, artworkCandidates } from './artwork';

describe('artwork', () => {
  it('accepts only https Apple artwork URLs', () => {
    expect(appleArtwork('https://is1-ssl.mzstatic.com/image/thumb/a/100x100bb.jpg')).toContain(
      'mzstatic.com',
    );
    expect(appleArtwork('http://is1-ssl.mzstatic.com/a.jpg')).toBe('');
    expect(appleArtwork('https://example.com/a.jpg')).toBe('');
    expect(appleArtwork(undefined)).toBe('');
  });

  it('asks Apple for a larger square cover', () => {
    expect(artworkAtSize('https://is1-ssl.mzstatic.com/image/thumb/a/100x100bb.jpg', 400)).toBe(
      'https://is1-ssl.mzstatic.com/image/thumb/a/400x400bb.jpg',
    );
    expect(artworkAtSize('https://is1-ssl.mzstatic.com/image/thumb/a/cover.jpg', 400)).toBe(
      'https://is1-ssl.mzstatic.com/image/thumb/a/cover.jpg',
    );
  });

  it('tries a sharper cover, then the stored URL, never the same URL twice', () => {
    const thumb = 'https://is1-ssl.mzstatic.com/image/thumb/a/100x100bb.jpg';
    const big = 'https://is1-ssl.mzstatic.com/image/thumb/a/400x400bb.jpg';
    expect(artworkCandidates(thumb, 400)).toEqual([big, thumb]);
    expect(artworkCandidates(thumb)).toEqual([thumb]);
    expect(artworkCandidates(big, 400)).toEqual([big]);
    expect(artworkCandidates('https://example.com/a.jpg', 400)).toEqual([]);
  });
});
