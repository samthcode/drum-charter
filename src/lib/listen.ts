import type { Song } from './model-core';

/** Music services a song can be opened in, in the order the Listen on sheet lists them. */
export const LISTEN_PROVIDERS = [
  'apple-music',
  'spotify',
  'youtube-music',
  'youtube',
  'deezer',
  'tidal',
  'amazon-music',
  'soundcloud',
] as const;
export type ListenProvider = (typeof LISTEN_PROVIDERS)[number];

export const DEFAULT_LISTEN_PROVIDER: ListenProvider = 'apple-music';

export const LISTEN_PROVIDER_NAMES: Record<ListenProvider, string> = {
  'apple-music': 'Apple Music',
  spotify: 'Spotify',
  'youtube-music': 'YouTube Music',
  youtube: 'YouTube',
  deezer: 'Deezer',
  tidal: 'Tidal',
  'amazon-music': 'Amazon Music',
  soundcloud: 'SoundCloud',
};

export type ListenLink = {
  provider: ListenProvider;
  url: string;
  /** True when the link opens the song's own track page rather than a search. */
  exact: boolean;
};

type ListenSong = Pick<Song, 'title' | 'artist' | 'provider' | 'sourceUrl' | 'previewMatch'>;

function httpsUrl(input: string | undefined): URL | null {
  if (!input) return null;
  try {
    const url = new URL(input);
    return url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

/** The stored catalogue link when it is an Apple Music (or legacy iTunes) track page. */
function appleTrackUrl(song: ListenSong): URL | null {
  if (song.provider !== 'itunes') return null;
  const url = httpsUrl(song.sourceUrl);
  return url && /^(music|itunes)\.apple\.com$/.test(url.hostname) ? url : null;
}

function deezerTrackUrl(song: ListenSong): URL | null {
  const url = httpsUrl(song.previewMatch?.link);
  return url && /(^|\.)deezer\.com$/.test(url.hostname) && /\/track\/\d+/.test(url.pathname)
    ? url
    : null;
}

/** "Title Artist", the query every search link uses. */
export function listenQuery(song: Pick<Song, 'title' | 'artist'>): string {
  return [song.title, song.artist]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(' ');
}

export type ListenOptions = {
  /** A phone browser (see `isMobileUserAgent`); some services want a different search link. */
  mobile?: boolean;
};

/**
 * Whether a browser gets services' mobile websites. Spotify picks its mobile site by user agent
 * ("Mobile"), not by screen width or touch, so a narrow desktop window still gets the desktop
 * site and an iPad, which reports a desktop user agent by default, does too.
 */
export function isMobileUserAgent(userAgent: string): boolean {
  return /Mobi/i.test(userAgent);
}

/**
 * The link that opens `song` in `provider`: the exact track page when the song carries one
 * (an Apple Music catalogue match or a Deezer preview match), otherwise that service's search
 * for "title artist". Only builds a URL; nothing is fetched.
 */
export function listenLink(
  song: ListenSong,
  provider: ListenProvider,
  { mobile = false }: ListenOptions = {},
): ListenLink {
  const q = encodeURIComponent(listenQuery(song));
  // Services that take the query as a path segment trip over an encoded slash ("AC/DC").
  const path = encodeURIComponent(listenQuery(song).replace(/\//g, ' '));
  switch (provider) {
    case 'apple-music': {
      const track = appleTrackUrl(song);
      if (track) {
        // Old iTunes links still resolve, but the Music app claims music.apple.com directly.
        track.hostname = 'music.apple.com';
        track.searchParams.delete('uo');
        return { provider, url: track.href, exact: true };
      }
      return { provider, url: `https://music.apple.com/us/search?term=${q}`, exact: false };
    }
    case 'deezer': {
      const track = deezerTrackUrl(song);
      return track
        ? { provider, url: track.href, exact: true }
        : { provider, url: `https://www.deezer.com/search/${path}`, exact: false };
    }
    case 'spotify':
      // Spotify's mobile site sends /search/<query> to an empty /search/recent, and its desktop
      // site errors on /search/results/<query>, so each gets the form it keeps.
      return {
        provider,
        url: `https://open.spotify.com/search/${mobile ? 'results/' : ''}${path}`,
        exact: false,
      };
    case 'youtube-music':
      return { provider, url: `https://music.youtube.com/search?q=${q}`, exact: false };
    case 'youtube':
      return { provider, url: `https://www.youtube.com/results?search_query=${q}`, exact: false };
    case 'tidal':
      return { provider, url: `https://listen.tidal.com/search?q=${q}`, exact: false };
    case 'amazon-music':
      return { provider, url: `https://music.amazon.com/search/${path}`, exact: false };
    case 'soundcloud':
      return { provider, url: `https://soundcloud.com/search/sounds?q=${q}`, exact: false };
  }
}

/** Every service's link, in sheet order. */
export function listenLinks(song: ListenSong, options?: ListenOptions): ListenLink[] {
  return LISTEN_PROVIDERS.map((provider) => listenLink(song, provider, options));
}
