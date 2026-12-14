import { describe, expect, it } from 'vitest';
import {
  LISTEN_PROVIDERS,
  isMobileUserAgent,
  listenExtraLink,
  listenLink,
  listenOrder,
  listenQuery,
  moveListenProvider,
  parseListenProviders,
  withListenDefault,
} from './listen';

const base = {
  title: 'Mr. Brightside',
  artist: 'The Killers',
  provider: 'manual' as const,
  sourceUrl: '',
  previewMatch: null,
};

describe('listenLink', () => {
  it('opens the exact Apple Music track for a catalogue song', () => {
    const link = listenLink(
      {
        ...base,
        provider: 'itunes',
        sourceUrl: 'https://music.apple.com/us/album/mr-brightside/1?i=2&uo=4',
      },
      'apple-music',
    );
    expect(link).toEqual({
      provider: 'apple-music',
      url: 'https://music.apple.com/us/album/mr-brightside/1?i=2',
      exact: true,
    });
  });

  it('moves legacy iTunes track links to music.apple.com', () => {
    const link = listenLink(
      { ...base, provider: 'itunes', sourceUrl: 'https://itunes.apple.com/gb/album/x/1?i=2' },
      'apple-music',
    );
    expect(link.url).toBe('https://music.apple.com/gb/album/x/1?i=2');
    expect(link.exact).toBe(true);
  });

  it('searches Apple Music when the song has no Apple track', () => {
    const manual = listenLink(base, 'apple-music');
    expect(manual.exact).toBe(false);
    expect(manual.url).toBe(
      'https://music.apple.com/us/search?term=Mr.%20Brightside%20The%20Killers',
    );

    // A MusicBrainz page, or a non-Apple URL claiming to be iTunes, is never treated as Apple.
    for (const song of [
      {
        ...base,
        provider: 'musicbrainz' as const,
        sourceUrl: 'https://musicbrainz.org/recording/1',
      },
      { ...base, provider: 'itunes' as const, sourceUrl: 'https://evil.example/apple.com' },
      { ...base, provider: 'itunes' as const, sourceUrl: 'javascript:alert(1)' },
    ]) {
      expect(listenLink(song, 'apple-music').exact).toBe(false);
    }
  });

  it('opens the Deezer track the preview matched, else searches', () => {
    const matched = listenLink(
      {
        ...base,
        previewMatch: {
          id: 3135556,
          title: 'Mr. Brightside',
          artist: 'The Killers',
          album: 'Hot Fuss',
          duration: 222,
          version: '',
          link: 'https://www.deezer.com/track/3135556',
        },
      },
      'deezer',
    );
    expect(matched).toEqual({
      provider: 'deezer',
      url: 'https://www.deezer.com/track/3135556',
      exact: true,
    });
    expect(listenLink(base, 'deezer')).toEqual({
      provider: 'deezer',
      url: 'https://www.deezer.com/search/Mr.%20Brightside%20The%20Killers',
      exact: false,
    });
  });

  it('builds an https search link for every service', () => {
    const song = { ...base, title: 'Rock & Roll', artist: 'Led Zeppelin' };
    const links = LISTEN_PROVIDERS.map((provider) => listenLink(song, provider));
    for (const link of links) {
      expect(new URL(link.url).protocol).toBe('https:');
      expect(link.url).toContain('Rock%20%26%20Roll%20Led%20Zeppelin');
    }
  });
  it('keeps a slash out of path-based search links but in query-string ones', () => {
    const song = { ...base, title: 'Thunderstruck', artist: 'AC/DC' };
    for (const provider of ['spotify', 'deezer', 'amazon-music'] as const) {
      const url = listenLink(song, provider).url;
      expect(url).not.toContain('%2F');
      expect(url).toMatch(/Thunderstruck%20AC%20DC$/);
    }
    expect(listenLink(song, 'youtube').url).toContain('Thunderstruck%20AC%2FDC');
  });
});

describe('Spotify search links', () => {
  const song = { ...base, title: 'Thunderstruck', artist: 'AC/DC' };

  it('keeps the query on both Spotify websites', () => {
    expect(listenLink(song, 'spotify').url).toBe(
      'https://open.spotify.com/search/Thunderstruck%20AC%20DC',
    );
    expect(listenLink(song, 'spotify', { mobile: true }).url).toBe(
      'https://open.spotify.com/search/results/Thunderstruck%20AC%20DC',
    );
    // Only Spotify needs the mobile form.
    expect(listenLink(song, 'deezer', { mobile: true })).toEqual(listenLink(song, 'deezer'));
  });

  it('tells phone browsers from desktops and iPads by user agent', () => {
    const iPhone =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
    const android =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
    const iPadDesktopMode =
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
    const windows =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
    expect(isMobileUserAgent(iPhone)).toBe(true);
    expect(isMobileUserAgent(android)).toBe(true);
    expect(isMobileUserAgent(iPadDesktopMode)).toBe(false);
    expect(isMobileUserAgent(windows)).toBe(false);
  });
});

describe('listenQuery', () => {
  it('leaves out a missing artist', () => {
    expect(listenQuery({ title: ' Hey Jude ', artist: '  ' })).toBe('Hey Jude');
  });
});

describe('chosen services', () => {
  it('reads every service from a preference saved before they could be chosen', () => {
    expect(parseListenProviders(undefined)).toEqual([...LISTEN_PROVIDERS]);
    expect(parseListenProviders(['tidal', 'napster', 'spotify', 'tidal'])).toEqual([
      'tidal',
      'spotify',
    ]);
    expect(parseListenProviders([])).toEqual([]);
  });

  it('always lists the default first, even when it was switched off', () => {
    expect(
      listenOrder({ listenProvider: 'deezer', listenProviders: ['spotify', 'deezer', 'tidal'] }),
    ).toEqual(['deezer', 'spotify', 'tidal']);
    expect(listenOrder({ listenProvider: 'deezer', listenProviders: ['spotify'] })).toEqual([
      'deezer',
      'spotify',
    ]);
  });

  it('keeps the old default just below a new one', () => {
    expect(
      withListenDefault({ listenProvider: 'apple-music', listenProviders: ['spotify'] }, 'tidal'),
    ).toEqual({ listenProvider: 'tidal', listenProviders: ['tidal', 'apple-music', 'spotify'] });
  });

  it('reorders below the default and never moves the default', () => {
    const choice = {
      listenProvider: 'apple-music' as const,
      listenProviders: ['apple-music', 'spotify', 'youtube', 'deezer'] as const,
    };
    expect(moveListenProvider(choice, 'deezer', 'spotify')).toEqual([
      'apple-music',
      'deezer',
      'spotify',
      'youtube',
    ]);
    expect(moveListenProvider(choice, 'spotify', 'deezer')).toEqual([
      'apple-music',
      'youtube',
      'deezer',
      'spotify',
    ]);
    // Dropping on the default lands just below it; the default itself stays put.
    expect(moveListenProvider(choice, 'youtube', 'apple-music')).toEqual([
      'apple-music',
      'youtube',
      'spotify',
      'deezer',
    ]);
    expect(moveListenProvider(choice, 'apple-music', 'deezer')[0]).toBe('apple-music');
  });
});

describe('listenExtraLink', () => {
  it('searches YouTube for drum covers and drum cams of the song', () => {
    const song = { title: 'Dakota', artist: 'Stereophonics' };
    expect(listenExtraLink(song, 'drum-covers')).toBe(
      'https://www.youtube.com/results?search_query=Dakota%20Stereophonics%20drum%20cover',
    );
    expect(listenExtraLink(song, 'drum-cams')).toBe(
      'https://www.youtube.com/results?search_query=Dakota%20Stereophonics%20drum%20cam',
    );
  });
});
