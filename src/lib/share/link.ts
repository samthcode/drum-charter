import { chartDisplayNames } from '../chart-names';
import { allSheets, meterLabel, scoreName, type DrumSheet } from '../drums';
import { pluralize } from '../format';
import { dehydrateChartLyrics } from '../lyric-reference';
import { withoutLyrics } from '../lyric-hydration';
import type { Chart, Library, Setlist, Song } from '../model-core';
import { resolveSetlistEntry } from '../setlists';
import { sheetLines } from '../sheet';
import {
  decodeShare,
  dedupeSharedCharts,
  encodeShare,
  sendsTypedLyrics,
  type Sharing,
} from './codec';

/** The whole link, address and all. A phone reads a code of this size across a music stand. */
export const QR_LIMIT = 1_200;
/** Past this, messaging apps start to cut links short. */
export const LINK_LIMIT = 3_000;
export type ShareSize = 'qr' | 'link' | 'none';

export const shareSize = (url: string): ShareSize =>
  url.length <= QR_LIMIT ? 'qr' : url.length <= LINK_LIMIT ? 'link' : 'none';

/** A link that would not open again, or none at all, is no link. */
export type ShareLink = { size: 'qr' | 'link'; url: string } | { size: 'none' };

export const shareUrl = (origin: string, fragment: string) => `${origin}/s#${fragment}`;

/** Covers go along only where they cost nothing: not a QR code, and not the link itself. */
export async function makeShareLink(
  item: Sharing,
  { origin, lyrics }: { origin: string; lyrics: boolean },
): Promise<ShareLink> {
  const make = async (artwork: boolean) =>
    shareUrl(origin, await encodeShare(item, { lyrics, artwork }));
  let url = await make(true);
  let size = shareSize(url);
  if (size !== 'qr') {
    const bare = await make(false);
    if (shareSize(bare) !== size) {
      url = bare;
      size = shareSize(bare);
    }
  }
  if (size === 'none') return { size };
  await decodeShare(url.slice(url.indexOf('#') + 1));
  return { size, url };
}

/** Whose words an item has: to match from LRCLIB, typed in by somebody, or some of each. */
export type ShareLyrics = {
  kind: 'none' | 'matched' | 'typed' | 'mixed';
  /** Lines that no link can carry, because they may be LRCLIB's with nothing to match them to. */
  withheldLines: number;
  /** Something is left to send without the lyrics. */
  omittable: boolean;
  /** Written cues that hang on lyric lines, and so go when the lyrics do. */
  cues: Chart['content']['lyricCues'] & object;
};

const chartsOf = (item: Sharing): Chart[] =>
  item.kind === 'chart'
    ? [item.chart]
    : item.kind === 'setlist'
      ? dedupeSharedCharts(item.entries).unique.map(({ chart }) => chart)
      : [];

/** Unique songs inside an item being shared, in the order they appear. */
export function shareSongs(item: Sharing): Song[] {
  if (item.kind === 'score') return [];
  if (item.kind === 'chart') return [item.song];
  const seen = new Set<string>();
  const songs: Song[] = [];
  for (const { song } of item.entries) {
    if (seen.has(song.id)) continue;
    seen.add(song.id);
    songs.push(song);
  }
  return songs;
}

export type ShareMedia = {
  kind: Sharing['kind'];
  /** Unique songs with a local audio file kept on this device. */
  audio: number;
  /** Unique songs with a linked YouTube video. */
  youtube: number;
};

/**
 * Plain-language note for reference media that stays behind on this device.
 * Backups (`size === 'none'`) still carry YouTube links, so only local audio is noted there.
 */
export function shareMediaNote({ kind, audio, youtube }: ShareMedia, size: ShareSize): string {
  if (kind === 'score') return '';
  if (size === 'none') {
    if (!audio) return '';
    return kind === 'chart'
      ? 'The audio file isn’t included in backups.'
      : `${pluralize(audio, 'audio file')} ${audio === 1 ? 'isn’t' : 'aren’t'} included in backups.`;
  }
  if (!audio && !youtube) return '';
  if (kind === 'chart') {
    if (audio && youtube) return 'The audio file and YouTube link stay on this device.';
    return audio
      ? 'The audio file stays on this device.'
      : 'The YouTube link stays on this device.';
  }
  if (audio && youtube) {
    return `${pluralize(audio, 'audio file')} and ${pluralize(youtube, 'YouTube link')} stay on this device.`;
  }
  if (audio) {
    return `${pluralize(audio, 'audio file')} ${audio === 1 ? 'stays' : 'stay'} on this device.`;
  }
  return `${pluralize(youtube, 'YouTube link')} ${youtube === 1 ? 'stays' : 'stay'} on this device.`;
}

export function shareLyrics(item: Sharing): ShareLyrics {
  const kinds = new Set<'matched' | 'typed'>();
  const result: ShareLyrics = { kind: 'none', withheldLines: 0, omittable: false, cues: [] };
  for (const chart of chartsOf(item)) {
    const { kind, lyrics, withheldLines } = dehydrateChartLyrics(chart);
    if (kind === 'lrclib' && lyrics) kinds.add('matched');
    if (sendsTypedLyrics(kind, chart)) kinds.add('typed');
    result.withheldLines += withheldLines;
    result.omittable ||= sheetLines(chart.content.sections).length > 0;
    result.cues.push(...withoutLyrics(chart).changes.droppedCues);
  }
  const [only] = kinds;
  result.kind = kinds.size > 1 ? 'mixed' : (only ?? 'none');
  return result;
}

const grooves = (count: number) => (count ? [pluralize(count, 'groove')] : []);

export function shareTitle(item: Sharing): string {
  if (item.kind === 'score') return scoreName(item.sheet);
  if (item.kind === 'setlist') return item.name.trim() || 'Untitled setlist';
  return item.song.title.trim() || 'Untitled song';
}

/** The tempo a score starts at, when it is written. */
function startingBpm({ expressions }: DrumSheet) {
  const start = expressions?.find(
    (e) => e.kind === 'tempo' && !e.at.bar && !e.at.beat && !e.at.tick,
  );
  return start?.kind === 'tempo' ? [`${start.bpm} BPM`] : [];
}

/** What is in it, in a line. `arrangement` is the chart's name as its song lists it. */
export function shareSummary(item: Sharing, arrangement?: string): string {
  if (item.kind === 'score')
    return [
      'Drums',
      pluralize(item.sheet.bars.length, 'bar'),
      meterLabel(item.sheet),
      ...startingBpm(item.sheet),
    ].join(' · ');
  const charts = chartsOf(item);
  const scores = charts.reduce((sum, chart) => sum + allSheets(chart.content).length, 0);
  if (item.kind === 'setlist')
    return ['Setlist', pluralize(item.entries.length, 'song'), ...grooves(scores)].join(' · ');
  const { name, sections } = item.chart.content;
  return [
    arrangement ?? (name.trim() || 'Untitled chart'),
    pluralize(sheetLines(sections).filter((section) => !section.cue).length, 'section'),
    ...grooves(scores),
  ].join(' · ');
}

export const shareChart = (library: Library, chart: Chart, song: Song) => ({
  item: { kind: 'chart', song, chart } satisfies Sharing,
  arrangement: chartDisplayNames(library.charts.filter((c) => c.songId === song.id)).get(chart.id),
});

/** Songs whose chart and saved copy are both gone have nothing to send. */
export const shareSetlist = (library: Library, setlist: Setlist): Sharing => ({
  kind: 'setlist',
  name: setlist.name,
  notes: setlist.notes,
  entries: setlist.entries.flatMap((entry) => {
    const resolved = resolveSetlistEntry(library, entry);
    return resolved
      ? [
          {
            song: resolved.song,
            chart: resolved.chart,
            note: entry.note,
            ...(entry.pinnedView && { pinnedView: entry.pinnedView }),
          },
        ]
      : [];
  }),
});
