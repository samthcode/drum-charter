import type { PreviewMatch } from './model';

export interface PreviewIdentity {
  title: string;
  artist: string;
  album?: string;
  duration?: number | null;
  version?: string;
}
export type PreviewCandidate = PreviewMatch & {
  matchScore?: number;
  matchReason?: string;
  automatic?: boolean;
};
const featuring = /\b(?:feat(?:uring)?\.?|ft\.?)\s+/i;
const edition =
  /\b(?:live|remix|remaster(?:ed)?|mix|edit|version|acoustic|instrumental|karaoke|cover|tribute|sped|slowed|re[- ]?recorded)\b/i;

/** Search normalization only: never rewrites the song title/credits saved in a chart. */
export function stripFeaturedCredits(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/\s*[([]\s*(?:feat(?:uring)?\.?|ft\.?)\s+[^)\]]*[)\]]/gi, '')
    .replace(/\s+(?:[-–—]\s*)?(?:feat(?:uring)?\.?|ft\.?)\s+.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}
export function corePreviewTitle(value: string): string {
  return stripFeaturedCredits(value)
    .replace(/\s*[([]([^\])]+)[)\]]/g, (whole, label: string) => (edition.test(label) ? '' : whole))
    .replace(/\s+[-–—]\s+(.+)$/, (whole, label: string) => (edition.test(label) ? '' : whole))
    .replace(/\s+/g, ' ')
    .trim();
}
export function normalizePreviewText(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
export function previewArtistAliases(value: string): string[] {
  const full = stripFeaturedCredits(value);
  const primary = full.split(/\s*(?:&|;|,)\s*|\s+(?:and|x|×)\s+/i)[0]?.trim() ?? '';
  return [...new Set([full, primary].filter(Boolean))];
}
const quote = (value: string) => `"${value.replace(/["\\\r\n]/g, ' ').trim()}"`;
export function previewSearchQueries(target: PreviewIdentity): string[] {
  const title = corePreviewTitle(target.title);
  const artists = previewArtistAliases(target.artist);
  // Featured credits usually denote several performers, not the primary artist name.
  if (featuring.test(target.title) && artists.length > 1) artists.reverse();
  const plain = (artist = '') =>
    `${title} ${artist}`
      .replace(/["\\\r\n]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  // Deezer's exact track: syntax can miss punctuation-heavy titles that plain search finds.
  const queries = [plain(artists[0])];
  if (artists.length > 1) queries.push(plain(artists[1]));
  else if (artists[0]) queries.push(`track:${quote(title)} artist:${quote(artists[0])}`);
  queries.push(plain());
  return [...new Set(queries)].slice(0, 3);
}
function dice(a: string[], b: string[]): number {
  const x = new Set(a),
    y = new Set(b);
  if (!x.size || !y.size) return 0;
  return (2 * [...x].filter((t) => y.has(t)).length) / (x.size + y.size);
}
function similarity(a: string, b: string): number {
  if (a === b) return a ? 1 : 0;
  const x = a.split(' ').filter(Boolean),
    y = b.split(' ').filter(Boolean);
  const pairs = (words: string[]) => words.slice(1).map((w, i) => `${words[i]} ${w}`);
  return 0.75 * dice(x, y) + 0.25 * dice(pairs(x), pairs(y));
}
function versionKinds(target: PreviewIdentity): Set<string> {
  const title = stripFeaturedCredits(target.title);
  const labels = [...title.matchAll(/[([]([^\])]+)[)\]]/g)]
    .map((m) => m[1])
    .filter((t) => edition.test(t));
  const suffix = title.match(/\s+[-–—]\s+(.+)$/)?.[1];
  if (suffix && edition.test(suffix)) labels.push(suffix);
  labels.push(target.version ?? '');
  if (/^live\b|\blive (?:at|in|from)\b/i.test(target.album ?? '')) labels.push('live');
  if (/\bkaraoke\b/i.test(`${target.artist} ${target.album ?? ''}`)) labels.push('karaoke');
  if (/\btribute\b/i.test(`${target.artist} ${target.album ?? ''}`)) labels.push('cover');
  const text = normalizePreviewText(labels.join(' '));
  const kinds = new Set<string>();
  for (const kind of ['live', 'remix', 'acoustic', 'instrumental', 'karaoke', 'cover']) {
    if (new RegExp(`\\b${kind}\\b`).test(text)) kinds.add(kind);
  }
  if (/\bsped(?: up)?\b/.test(text)) kinds.add('sped-up');
  if (/\bslowed\b/.test(text)) kinds.add('slowed');
  if (/\bre recorded\b|\btaylor s version\b/.test(text)) kinds.add('rerecording');
  return kinds;
}

/** Original artist/studio performance first. Covers/remixes are never silent fallbacks. */
export function rankPreviewMatches(
  target: PreviewIdentity,
  candidates: PreviewMatch[],
): PreviewCandidate[] {
  const title = normalizePreviewText(corePreviewTitle(target.title));
  const artists = previewArtistAliases(target.artist).map(normalizePreviewText);
  const wantedVersions = versionKinds(target);
  const ranked: PreviewCandidate[] = [];
  for (const candidate of candidates) {
    const actualVersions = versionKinds(candidate);
    if (
      [...actualVersions].some((kind) => !wantedVersions.has(kind)) ||
      [...wantedVersions].some((kind) => !actualVersions.has(kind))
    )
      continue;
    const titleMatch = similarity(title, normalizePreviewText(corePreviewTitle(candidate.title)));
    const artistName = normalizePreviewText(candidate.artist);
    const artistMatch = artists.length
      ? Math.max(...artists.map((a) => similarity(a, artistName)))
      : 1;
    if (titleMatch < 0.72 || artistMatch < 0.55) continue;
    const albumMatch = target.album
      ? similarity(normalizePreviewText(target.album), normalizePreviewText(candidate.album))
      : 0.5;
    const difference =
      target.duration && candidate.duration ? Math.abs(target.duration - candidate.duration) : null;
    const durationMatch =
      difference === null
        ? 0.5
        : difference <= 3
          ? 1
          : difference <= 10
            ? 0.8
            : difference <= 30
              ? 0.35
              : 0;
    const largeDurationDifference =
      difference !== null && difference > Math.max(20, (target.duration ?? 0) * 0.12);
    const score = Math.max(
      0,
      0.6 * titleMatch +
        0.25 * artistMatch +
        0.08 * albumMatch +
        0.07 * durationMatch -
        (largeDurationDifference ? 0.15 : 0),
    );
    const reasons = [
      titleMatch === 1 ? 'Same core title' : 'Similar title',
      artists.length
        ? artistMatch >= 0.95
          ? 'Original artist matches'
          : 'Artist credits overlap'
        : 'Check the artist',
      albumMatch > 0.85 ? 'album matches' : '',
      difference !== null && difference <= 3
        ? 'duration matches'
        : largeDurationDifference
          ? 'duration differs—check this version'
          : '',
    ].filter(Boolean);
    ranked.push({
      ...candidate,
      matchScore: Number(score.toFixed(4)),
      matchReason: reasons.join(' · '),
      automatic:
        titleMatch >= 0.84 && artistMatch >= 0.72 && !largeDurationDifference && score >= 0.8,
    });
  }
  return ranked.sort((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0));
}

/** Persist only stable identity, never a CDN URL or transient ranking state. */
export function stablePreviewMatch(candidate: PreviewMatch): PreviewMatch {
  const { id, title, artist, album, duration, version, link } = candidate;
  return { id, title, artist, album, duration, version, link };
}
