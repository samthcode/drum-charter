import { attachLyricTiming, parseLyrics } from './sectioning';

export type LyricsMatch = {
  id: number;
  title: string;
  artist: string;
  album: string;
  duration: number;
  instrumental: boolean;
  lyrics: string;
  timedLyrics: string;
};

export function plainLyrics(raw: string) {
  return raw
    .replace(/\[\d+:\d+(?:[.:]\d+)?\]/g, '')
    .replace(/^\[(?:ar|ti|al|by|offset|length):[^\]]*\]\s*$/gim, '')
    .trim();
}

export function matchSource(
  match: LyricsMatch,
  raw = plainLyrics(match.lyrics || match.timedLyrics),
) {
  const source = attachLyricTiming(
    parseLyrics(plainLyrics(raw), 'lrclib'),
    match.timedLyrics,
    match.duration,
  );
  // Preserve the received timing edition even when text alignment cannot be established.
  if (!source.timing && match.timedLyrics.trim()) {
    const timed = parseLyrics(match.timedLyrics, 'lrclib');
    source.timing = {
      raw: match.timedLyrics,
      duration: match.duration,
      emptyTimes: timed.timing?.emptyTimes ?? [],
    };
  }
  source.permitted = true;
  source.attribution = `Lyrics: LRCLIB · ${match.title} (${match.id})`;
  return source;
}

export function bestLyrics(matches: LyricsMatch[], duration: number | null) {
  return matches
    .filter((match) => match.lyrics.trim() || match.timedLyrics.trim() || match.instrumental)
    .sort(
      (a, b) =>
        (duration === null
          ? 0
          : Math.abs(a.duration - duration) - Math.abs(b.duration - duration)) ||
        Number(Boolean(b.timedLyrics)) - Number(Boolean(a.timedLyrics)),
    )[0];
}
