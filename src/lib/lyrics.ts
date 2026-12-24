import { LRCLIB_ID } from './lrclib-source';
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
      duration: match.duration > 0 && match.duration <= 86400 ? match.duration : null,
      emptyTimes: timed.timing?.emptyTimes ?? [],
    };
  }
  source.permitted = true;
  if (LRCLIB_ID.test(String(match.id))) source.lrclibId = match.id;
  // Attributions are capped at 300 characters, and the ID has to survive the longest title.
  source.attribution = `Lyrics: LRCLIB · ${match.title.slice(0, 260)} (${match.id})`;
  return source;
}

export function hasTimedLyrics(match: Pick<LyricsMatch, 'timedLyrics'>): boolean {
  return Boolean(match.timedLyrics.trim());
}

/** Rank lyric editions with timestamps first, breaking ties by closest recording duration. */
export function rankLyrics(
  matches: readonly LyricsMatch[],
  duration: number | null,
): LyricsMatch[] {
  return [...matches].sort(
    (a, b) =>
      Number(hasTimedLyrics(b)) - Number(hasTimedLyrics(a)) ||
      (duration === null ? 0 : Math.abs(a.duration - duration) - Math.abs(b.duration - duration)),
  );
}

export function bestLyrics(matches: readonly LyricsMatch[], duration: number | null) {
  return rankLyrics(
    matches.filter(
      (match) => match.lyrics.trim() || match.timedLyrics.trim() || match.instrumental,
    ),
    duration,
  )[0];
}
