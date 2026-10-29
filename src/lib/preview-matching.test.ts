import { describe, expect, it } from 'vitest';
import { newSong, type PreviewMatch } from './model';
import {
  corePreviewTitle,
  normalizePreviewText,
  previewArtistAliases,
  previewSearchQueries,
  rankPreviewMatches,
  stablePreviewMatch,
  stripFeaturedCredits,
} from './preview-matching';

const target = {
  title: 'Feel Good Inc. (feat. David Jolicoeur, Kelvin Mercer & Vincent Mason)',
  artist: 'Gorillaz & De La Soul',
  album: 'Demon Days',
  duration: 222,
  version: '',
};
const original: PreviewMatch = {
  id: 3129407,
  title: 'Feel Good Inc.',
  artist: 'Gorillaz',
  album: 'Demon Days',
  duration: 222,
  version: '',
  link: 'https://www.deezer.com/track/3129407',
};

describe('preview identity normalization', () => {
  it('removes featured credits for lookup without mutating saved titles/artists', () => {
    const saved = structuredClone(target);
    expect(corePreviewTitle(target.title)).toBe('Feel Good Inc.');
    expect(previewArtistAliases(target.artist)).toEqual(['Gorillaz & De La Soul', 'Gorillaz']);
    expect(previewSearchQueries(target)[0]).toBe('Feel Good Inc. Gorillaz');
    expect(target).toEqual(saved);
  });
  it.each([
    'Song (feat. A Guest)',
    'Song [ft. A Guest]',
    'Song featuring A Guest',
    'Song feat A Guest',
  ])('understands featuring forms: %s', (title) => {
    expect(stripFeaturedCredits(title)).toBe('Song');
  });
  it('preserves meaningful parenthetical titles and full band names with separators', () => {
    expect(corePreviewTitle('Sweet Dreams (Are Made of This)')).toBe(
      'Sweet Dreams (Are Made of This)',
    );
    expect(previewSearchQueries({ title: 'September', artist: 'Earth, Wind & Fire' })[0]).toBe(
      'September Earth, Wind & Fire',
    );
    expect(
      previewSearchQueries({ title: 'Dreams', artist: 'Florence + The Machine' })[0],
    ).toContain('Florence + The Machine');
  });
  it('folds punctuation/diacritics and bounds the search plan', () => {
    expect(normalizePreviewText('Beyoncé & JAY-Z')).toBe('beyonce and jay z');
    expect(previewSearchQueries(target).length).toBeLessThanOrEqual(3);
    expect(previewSearchQueries({ title: 'Song" \\ name', artist: 'An Artist' })[0]).not.toContain(
      '\\',
    );
  });
});

describe('original-recording preference', () => {
  it('ranks the Demon Days original first and excludes the reported cover/remix results', () => {
    const candidates: PreviewMatch[] = [
      {
        ...original,
        id: 3164568,
        title: 'Feel Good Inc. (Stanton Warriors Remix)',
        version: '(Stanton Warriors Remix)',
        album: 'D-Sides (Special Edition)',
        duration: 444,
      },
      {
        ...original,
        id: 639369022,
        title: 'Feel Good Inc. (Gorillaz Cover)',
        artist: 'Sorab',
        album: 'Feel Good Inc. (Gorillaz Cover)',
        duration: 202,
      },
      { ...original, id: 999, album: 'Greatest Hits' },
      original,
    ];
    const matches = rankPreviewMatches(target, candidates);
    expect(matches.map((m) => m.id)).toEqual([original.id, 999]);
    expect(matches[0]).toMatchObject({ automatic: true, matchScore: 1 });
  });
  it('does not silently substitute a live, acoustic, karaoke, instrumental, sped-up or slowed version', () => {
    const candidates = ['Live', 'Acoustic', 'Karaoke', 'Instrumental', 'Sped Up', 'Slowed'].map(
      (version, i) => ({ ...original, id: i + 1, title: `Feel Good Inc. (${version})`, version }),
    );
    expect(rankPreviewMatches(target, candidates)).toEqual([]);
  });
  it('respects an explicitly requested recording version instead of pretending a studio track is live', () => {
    const live = {
      ...original,
      id: 7,
      title: 'Feel Good Inc. (Live)',
      version: 'Live',
      album: 'Live in Manchester',
    };
    expect(
      rankPreviewMatches({ ...target, title: 'Feel Good Inc. (Live)', album: live.album }, [
        original,
        live,
      ]).map((m) => m.id),
    ).toEqual([7]);
    const remix = {
      ...original,
      id: 8,
      title: 'Feel Good Inc. (Stanton Warriors Remix)',
      version: 'Stanton Warriors Remix',
      duration: 444,
    };
    expect(
      rankPreviewMatches({ ...target, title: remix.title, duration: 444 }, [original, remix]).map(
        (m) => m.id,
      ),
    ).toEqual([8]);
  });
  it('allows a remaster of the original but prefers the matching original album', () => {
    const remaster = {
      ...original,
      id: 4,
      title: 'Feel Good Inc. (2015 Remaster)',
      version: '2015 Remaster',
      album: 'The Singles',
    };
    expect(rankPreviewMatches(target, [remaster, original]).map((m) => m.id)).toEqual([
      original.id,
      4,
    ]);
  });
  it('rejects the wrong artist even if the song title is identical', () => {
    expect(rankPreviewMatches(target, [{ ...original, artist: 'A Different Band' }])).toEqual([]);
  });
  it('marks large duration differences as requiring a manual choice', () => {
    const result = rankPreviewMatches({ ...target, duration: 150 }, [original]);
    expect(result).toHaveLength(1);
    expect(result[0].automatic).toBe(false);
    expect(result[0].matchReason).toContain('duration differs');
  });
  it('does not mistake a song whose main title contains Live for a live performance', () => {
    const song = { ...original, title: 'Live Forever', artist: 'Oasis', album: 'Definitely Maybe' };
    expect(rankPreviewMatches({ ...song, duration: null }, [song])).toHaveLength(1);
  });
  it('persists only stable match identity, never scoring state or preview media URLs', () => {
    const ranked = {
      ...original,
      matchScore: 1,
      automatic: true,
      mediaUrl: 'https://cdnt-preview.dzcdn.net/private.mp3',
    };
    const song = newSong('Feel Good Inc.');
    song.previewMatch = stablePreviewMatch(ranked);
    expect(song.previewMatch).toEqual(original);
    expect(JSON.stringify(song)).not.toContain('dzcdn.net');
    expect(song.previewMatch).not.toHaveProperty('matchScore');
  });
});
