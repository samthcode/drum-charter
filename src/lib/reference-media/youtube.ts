import { listenExtraLink, listenLink } from '../listen';
import type { Song } from '../model-core';

export type YouTubeReference = {
  id: string;
  /** Where the link says to start, in seconds, when it says so. */
  start?: number;
};

const VIDEO_ID = /^[\w-]{11}$/;
const HOSTS = /^(?:(?:www|m|music)\.)?(?:youtube\.com|youtube-nocookie\.com)$/;

export const isYouTubeId = (id: string) => VIDEO_ID.test(id);

/** `90`, `90s` or `1h2m3s`, as YouTube writes a start time. */
export function parseStart(text: string | null): number | undefined {
  const value = text?.trim().toLowerCase();
  if (!value) return undefined;
  if (/^\d+(?:\.\d+)?s?$/.test(value)) return parseFloat(value) || undefined;
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value);
  if (!match) return undefined;
  const [, hours, minutes, seconds] = match.map((part) => Number(part ?? 0));
  return hours * 3600 + minutes * 60 + seconds || undefined;
}

/** The video a pasted link (or a bare 11-character ID) names, or null when it names none. */
export function parseYouTube(input: string): YouTubeReference | null {
  const text = input.trim();
  if (isYouTubeId(text)) return { id: text };
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  const path = url.pathname.split('/').filter(Boolean);
  let id: string | null | undefined;
  if (host === 'youtu.be' || host === 'www.youtu.be') id = path[0];
  else if (HOSTS.test(host))
    id = ['shorts', 'live', 'embed', 'v'].includes(path[0])
      ? path[1]
      : path[0] === 'watch'
        ? url.searchParams.get('v')
        : null;
  if (!id || !isYouTubeId(id)) return null;
  const start = parseStart(
    url.searchParams.get('t') ??
      url.searchParams.get('start') ??
      new URLSearchParams(url.hash.slice(1)).get('t'),
  );
  return { id, ...(start !== undefined && { start }) };
}

export function youTubeWatchUrl(id: string, start = 0) {
  const from = Math.floor(start);
  return `https://www.youtube.com/watch?v=${encodeURIComponent(id)}${from > 0 ? `&t=${from}s` : ''}`;
}

type Named = Pick<Song, 'title' | 'artist' | 'provider' | 'sourceUrl' | 'previewMatch'>;

/** YouTube searches for the song, to copy a link from. */
export const youTubeSearches = (song: Named) => [
  { label: 'Find on YouTube', url: listenLink(song, 'youtube').url },
  { label: 'Drum covers', url: listenExtraLink(song, 'drum-covers') },
  { label: 'Drum cams', url: listenExtraLink(song, 'drum-cams') },
];

/** What a player error code means for the person looking at it. */
export function youTubeFailure(code: number): string {
  if (code === 2) return 'That link doesn’t point to a video.';
  if (code === 100) return 'This video has been removed or is private.';
  if (code === 101 || code === 150) return 'Its owner doesn’t let this video play on other sites.';
  return 'This video couldn’t be played here.';
}
