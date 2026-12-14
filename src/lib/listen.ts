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

/**
 * A stored list of services, tidied: known services only, each once, in the order given. Anything
 * that is not a list (a preference saved before services could be chosen) means every service.
 */
export function parseListenProviders(input: unknown): ListenProvider[] {
  if (!Array.isArray(input)) return [...LISTEN_PROVIDERS];
  return LISTEN_PROVIDERS.filter((provider) => input.includes(provider)).sort(
    (a, b) => input.indexOf(a) - input.indexOf(b),
  );
}

type ListenChoice = { listenProvider: ListenProvider; listenProviders: readonly ListenProvider[] };

/** The services the Listen on sheet shows, in order: the default always first, then the rest. */
export function listenOrder({ listenProvider, listenProviders }: ListenChoice): ListenProvider[] {
  return [listenProvider, ...listenProviders.filter((provider) => provider !== listenProvider)];
}

/**
 * Makes `provider` the default: it moves to the top and the old default stays shown, just below
 * it. A service that was switched off is switched on.
 */
export function withListenDefault(
  choice: ListenChoice,
  provider: ListenProvider,
): { listenProvider: ListenProvider; listenProviders: ListenProvider[] } {
  const order = listenOrder(choice).filter((item) => item !== provider);
  return { listenProvider: provider, listenProviders: [provider, ...order] };
}

/**
 * Moves `from` to where `to` stands in the sheet order. The default keeps the top, so neither
 * can move it or take its place.
 */
export function moveListenProvider(
  choice: ListenChoice,
  from: ListenProvider,
  to: ListenProvider,
): ListenProvider[] {
  const order = listenOrder(choice);
  const fromIndex = order.indexOf(from);
  const toIndex = Math.max(1, order.indexOf(to));
  if (fromIndex < 1 || order.indexOf(to) < 0 || fromIndex === toIndex) return order;
  order.splice(fromIndex, 1);
  order.splice(toIndex, 0, from);
  return order;
}

/** Drum videos the Listen on sheet can search for, beside the services. */
export const LISTEN_EXTRAS = ['drum-covers', 'drum-cams'] as const;
export type ListenExtra = (typeof LISTEN_EXTRAS)[number];

export const LISTEN_EXTRA_NAMES: Record<ListenExtra, string> = {
  'drum-covers': 'Drum covers',
  'drum-cams': 'Drum cams',
};

const LISTEN_EXTRA_TERMS: Record<ListenExtra, string> = {
  'drum-covers': 'drum cover',
  'drum-cams': 'drum cam',
};

/** A YouTube search for "title artist drum cover" (or "drum cam"). */
export function listenExtraLink(song: Pick<Song, 'title' | 'artist'>, extra: ListenExtra): string {
  const q = encodeURIComponent([listenQuery(song), LISTEN_EXTRA_TERMS[extra]].join(' ').trim());
  return `https://www.youtube.com/results?search_query=${q}`;
}
