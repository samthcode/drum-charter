import { z } from 'zod';
import { migrateChartPinnedLines, resolveSectionLines, syncChartRanges } from '../cut';
import { DrumSheetSchema } from '../drum-schema';
import type { DrumSheet, Expression, Point, Polyrhythm } from '../drums';
import { appleArtwork } from '../artwork';
import {
  dehydrateChartLyrics,
  LyricReferenceSchema,
  type DehydratedChart,
  type LyricReference,
} from '../lyric-reference';
import { withoutLyrics } from '../lyric-hydration';
import { ChartSchema, SetlistEntryViewSchema, SongSchema } from '../model';
import {
  defaultProfile,
  emptyLyricSource,
  MUSIC_CUE_TEXT,
  now,
  resolveSectionTitles,
  type Chart,
  type ChartContent,
  type LyricCue,
  type LyricLine,
  type LyricSource,
  type Section,
  type SectionChange,
  type Song,
} from '../model-core';
import { MAX_LYRIC_CHARACTERS } from '../sectioning';
import { MAX_SETLIST_SONGS, type SongView } from '../setlists';
import { packText, unpackText } from './bytes';
import {
  flag,
  list,
  oneOf,
  plain,
  read,
  readList,
  unsent,
  write,
  type Fields,
  type Sent,
} from './fields';
import { readBars, readHits, writeBars, writeHits } from './score-text';

/*
 * What follows the `#` of a share link: `1.` and then deflated JSON as base64url. A browser never
 * sends that part to a server.
 *
 * LRCLIB's words are never in it. A chart that has them carries a `LyricReference` to fetch them
 * again, and nothing here reads `originalSource`, `pastLyrics`, `analysisBaseline` or `workspace`.
 */
export const SHARE_VERSION = '1';

export type SharedChart = {
  song: Song;
  /**
   * With a reference, this has no words yet and is only fit for `hydrateChartLyrics` and
   * `withoutLyrics`. Without one it is ready to show.
   */
  chart: Chart;
  lyrics: LyricReference | null;
};
export type SharedEntry = { chart: number; note: string; pinnedView?: SongView };
/** `id` starts every ID in the item, and is the same each time its link is opened. */
export type SharedItem = { id: string } & (
  | { kind: 'chart'; charts: [SharedChart] }
  | { kind: 'score'; sheet: DrumSheet }
  | { kind: 'setlist'; name: string; notes: string; charts: SharedChart[]; entries: SharedEntry[] }
);

/** Why a link does not open. */
export class ShareLinkError extends Error {
  constructor(readonly reason: 'damaged' | 'newer' | 'browser') {
    super(`Share link: ${reason}`);
    this.name = 'ShareLinkError';
  }
}

/** Bars, hits and lyrics cost a link next to nothing when they repeat, so they are bounded here. */
const MAX_BARS = 5_000;
const MAX_HITS = 100_000;
const MAX_EXPRESSIONS = 5_000;
const MAX_POLYRHYTHMS = 1_000;
const MAX_SHEETS_PER_OWNER = 100;
const MAX_LINES = 800;
const MAX_MARKERS = 300;
const MAX_SECTIONS = 300;
const MAX_CHANGES = 100;
const MAX_CUES = 2 * MAX_LINES + 1;
const MAX_COPIED_LINES = 20_000;
const MAX_COPIED_CHARACTERS = MAX_LYRIC_CHARACTERS * 4;

/** IDs mean nothing in another library, so links leave them out and count instead. */
type Context = {
  id: () => string;
  /** Charts can have several placements of one score. Links number the scores. */
  links: string[];
  prefix: string;
  bars: number;
  hits: number;
  expressions: number;
  lines: number;
  characters: number;
};
const context = (prefix: string): Context => {
  let next = 0;
  return {
    id: () => `${prefix}-${next++}`,
    links: [],
    prefix,
    bars: 0,
    hits: 0,
    expressions: 0,
    lines: 0,
    characters: 0,
  };
};

const point = ({ bar, beat, tick }: Point) => `${bar}.${beat}.${tick}`;
const readPoint = (sent: unknown): Point => {
  const [bar, beat, tick] = String(sent).split('.').map(Number);
  return { bar, beat, tick };
};

function sheetFields(at: Context): Fields<DrumSheet> {
  return {
    revision: unsent(() => 1 as const),
    id: unsent(at.id),
    name: plain('n', undefined),
    meter: plain('m', '4/4'),
    meters: plain('x', undefined),
    bars: {
      key: 'b',
      usual: [],
      write: writeBars,
      read: (sent) => {
        const result = readBars(String(sent), {
          bars: MAX_BARS - at.bars,
          hits: MAX_HITS - at.hits,
        });
        at.bars += result.bars.length;
        at.hits += result.hits;
        return result.bars;
      },
    },
    signs: plain('s', undefined),
    rests: plain('r', undefined),
    passages: plain('p', undefined),
    jumps: plain('j', undefined),
    expressions: {
      key: 'e',
      usual: undefined,
      write: (expressions) =>
        expressions!.map((e) => ({
          ...e,
          at: point(e.at),
          ...('end' in e && { end: point(e.end) }),
        })),
      read: (sent) => {
        const expressions = readList(
          sent,
          (item) => {
            const e = item as Record<string, unknown>;
            return {
              ...e,
              at: readPoint(e.at),
              ...('end' in e && { end: readPoint(e.end) }),
            } as Expression;
          },
          MAX_EXPRESSIONS - at.expressions,
        );
        // Each is checked against the others.
        at.expressions += expressions.length;
        return expressions;
      },
    },
    polyrhythms: {
      key: 'y',
      usual: undefined,
      write: (polyrhythms) => polyrhythms!.map((p) => ({ ...p, hits: writeHits(p.hits) })),
      read: (sent) =>
        readList(
          sent,
          (item) => {
            const p = item as Sent;
            const hits = readHits(String(p.hits), Math.min(32 * 17, MAX_HITS - at.hits));
            at.hits += hits.length;
            return { ...p, hits } as Polyrhythm;
          },
          MAX_POLYRHYTHMS,
        ),
    },
    // Where a placement is kept and how big it is drawn belong to one device.
    folder: unsent(() => undefined),
    recovery: unsent(() => undefined),
    scale: unsent(() => undefined),
    hidden: flag('h', undefined),
    playsFrom: plain('f', undefined),
    sourceId: {
      key: 'l',
      usual: undefined,
      write: (id) => {
        const known = at.links.indexOf(id!);
        return known < 0 ? at.links.push(id!) - 1 : known;
      },
      read: (sent) => (Number.isInteger(sent) ? `${at.prefix}-link-${sent}` : undefined),
    },
  };
}

const songFields = (at: Context): Fields<Song> => ({
  id: unsent(at.id),
  title: plain('t', ''),
  artist: plain('a', ''),
  album: plain('b', ''),
  duration: plain('d', null),
  provider: oneOf('p', 'manual', { manual: 'm', musicbrainz: 'b', itunes: 'i', demo: 'd' }),
  providerId: plain('i', ''),
  artworkUrl: {
    key: 'w',
    usual: undefined,
    write: (url) => (url!.startsWith(ARTWORK) ? url!.slice(ARTWORK.length) : url),
    read: (sent) =>
      typeof sent === 'string'
        ? appleArtwork(sent.startsWith('https:') ? sent : ARTWORK + sent) || undefined
        : undefined,
  },
  version: plain('v', ''),
  instrumental: flag('n', false),
  bpm: plain('q', undefined),
  bpmSource: plain('u', undefined),
  // Looked up again when wanted, or one person's own choice.
  sourceUrl: unsent(() => ''),
  previewMatch: unsent(() => null),
  mainChartId: unsent(() => undefined),
  hideSheetMusic: unsent(() => undefined),
  youtubeId: unsent(() => undefined),
  youtubeOffset: unsent(() => undefined),
  mix: unsent(() => undefined),
  youtubeAnchor: unsent(() => undefined),
});
const ARTWORK = 'https://is1-ssl.mzstatic.com/image/thumb/';

const TEMPO_UNITS = { 'dotted-quarter': 'd', quarter: 'q', eighth: 'e', half: 'h' };

const changeFields = (at: Context): Fields<SectionChange> => ({
  id: unsent(at.id),
  bar: plain('b', 1),
  toBar: plain('tb', undefined),
  bpm: plain('q', null),
  meter: plain('m', ''),
  tempoUnit: oneOf('u', undefined, TEMPO_UNITS),
  note: plain('n', ''),
});

const sectionFields = (at: Context): Fields<Section> => ({
  id: unsent(at.id),
  name: plain('n', ''),
  // Older sections have neither, which is not the same as `auto`.
  titleMode: {
    key: 't',
    usual: 'auto',
    write: (mode) => (mode === 'custom' ? 1 : 0),
    read: (sent) => (sent === 1 ? 'custom' : undefined),
  },
  role: oneOf('r', 'unknown', {
    unknown: 'u',
    intro: 'i',
    're-intro': 'ri',
    verse: 'v',
    'pre-chorus': 'pc',
    chorus: 'c',
    'post-chorus': 'qc',
    bridge: 'b',
    breakdown: 'd',
    instrumental: 'n',
    solo: 's',
    outro: 'o',
    custom: 'x',
  }),
  lyricRange: {
    key: 'l',
    usual: undefined,
    write: (range) => [range!.start, range!.end],
    read: (sent) => (Array.isArray(sent) ? { start: sent[0], end: sent[1] } : undefined),
  },
  bars: plain('b', null),
  barsAuto: flag('ba', undefined),
  barsConfident: flag('bc', undefined),
  spotKey: plain('k', undefined),
  bpm: plain('q', null),
  bpmScope: oneOf('qs', undefined, { section: 's', following: 'f' }),
  meter: plain('m', ''),
  meterScope: oneOf('ms', undefined, { section: 's' }),
  changeScope: oneOf('gs', undefined, { section: 's' }),
  tempoUnit: oneOf('u', undefined, TEMPO_UNITS),
  fermata: flag('fm', undefined),
  fermataUntil: plain('fu', undefined),
  fermataCountIn: flag('fc', undefined),
  pickupBeats: plain('pb', undefined),
  vocalDelayBeats: plain('vd', undefined),
  pickup: plain('pu', ''),
  notes: plain('o', ''),
  changes: list('g', [], () => changeFields(at), MAX_CHANGES),
  lyricMode: oneOf('lm', 'inherit', {
    inherit: 'i',
    all: 'a',
    opening: 'o',
    selected: 's',
    none: 'n',
  }),
  locked: flag('x', false),
  boundaryLocked: flag('xb', false),
  candidate: flag('z', false),
  provenance: oneOf('pv', 'manual', {
    manual: 'm',
    'source-heading': 'h',
    'lyric-repeat': 'r',
    'lyric-timing': 't',
    template: 'p',
  }),
  expression: plain('e', undefined),
  highlight: oneOf('h', undefined, { crimson: 'c', amber: 'a', purple: 'p', none: 'n' }),
  cue: flag('c', undefined),
  sheets: list('s', undefined, () => sheetFields(at), MAX_SHEETS_PER_OWNER),
  // Words travel on their own terms: see `writeWords`.
  lines: unsent(() => []),
  cueIds: unsent(() => []),
  // How detection got here, and older fields that no page shows.
  family: unsent(() => null),
  confidence: unsent(() => 'low' as const),
  boundaryConfidence: unsent(() => 'low' as const),
  evidence: unsent(() => ''),
  group: unsent(() => undefined),
  scriptLine: unsent(() => undefined),
});

const cueFields = (at: Context): Fields<LyricCue> => ({
  line: plain('l', 0),
  placement: oneOf('p', 'after', { before: 'b', end: 'e', after: 'a' }),
  text: plain('t', MUSIC_CUE_TEXT),
  sheets: list('s', undefined, () => sheetFields(at), MAX_SHEETS_PER_OWNER),
});

const contentFields = (at: Context): Fields<ChartContent> => ({
  name: plain('n', 'Main chart'),
  bpm: plain('q', null),
  bpmAuto: flag('qa', undefined),
  tempoUnit: oneOf('u', undefined, TEMPO_UNITS),
  meter: plain('m', '4/4'),
  notes: plain('o', ''),
  sections: list('s', [], () => sectionFields(at), MAX_SECTIONS),
  lyricCues: list('c', undefined, () => cueFields(at), MAX_CUES),
  pinnedLines: plain('p', undefined),
  dismissedSpots: plain('ds', undefined),
  beatUnit: unsent(() => 'quarter' as const),
  // Sizes and styles are the reader's own.
  lyricSize: unsent(() => undefined),
  chartSize: unsent(() => undefined),
  profile: unsent(defaultProfile),
  // `migrateChartPinnedLines` has moved these into `pinnedLines`.
  cueLines: unsent(() => undefined),
});

const chartFields = (at: Context, songId: () => string): Fields<Omit<Chart, 'content'>> => ({
  id: unsent(at.id),
  songId: unsent(songId),
  automaticName: oneOf('an', undefined, { main: 'm', arrangement: 'a', custom: 'c' }),
  reviewed: flag('rv', true),
  updatedAt: unsent(now),
  source: unsent(emptyLyricSource),
  // Any of these can hold LRCLIB's words.
  originalSource: unsent(() => undefined),
  pastLyrics: unsent(() => undefined),
  analysisBaseline: unsent(() => undefined),
  workspace: unsent(() => null),
  // What was going on, open or chosen on one device.
  initialTimingPending: unsent(() => undefined),
  view: unsent(() => undefined),
  gigPinnedView: unsent(() => undefined),
  exportLook: unsent(() => undefined),
  heardBeats: unsent(() => undefined),
});

/* Lyrics somebody typed or pasted in themselves, sent only when they choose to. */

/** Whole milliseconds since the last timed line. */
function writeTimes(times: readonly (number | null)[]) {
  let previous = 0;
  return times.map((time) => {
    if (time === null) return null;
    const at = Math.round(time * 1000);
    const step = at - previous;
    previous = at;
    return step;
  });
}
function readTimes(sent: unknown): (number | null)[] {
  let at = 0;
  return readList(
    sent,
    (step) => {
      if (step === null) return null;
      at += Number(step);
      return at / 1000;
    },
    MAX_LINES,
  );
}

const lyricFields: Fields<Omit<LyricSource, 'raw' | 'lines'>> = {
  markers: {
    key: 'm',
    usual: [],
    write: (markers) => markers,
    read: (sent) =>
      readList(sent, (marker) => marker as LyricSource['markers'][number], MAX_MARKERS),
  },
  attribution: plain('a', ''),
  timing: {
    key: 'g',
    usual: undefined,
    write: (timing) => [timing!.duration, writeTimes(timing!.emptyTimes)],
    read: (sent) => {
      const [duration, empty] = readList(sent, (item) => item, 2);
      return {
        raw: '',
        duration: duration as number | null,
        emptyTimes: readTimes(empty).filter((time) => time !== null),
      };
    },
  },
  provider: unsent(() => 'manual' as const),
  lrclibId: unsent(() => undefined),
  permitted: unsent(() => true),
  url: unsent(() => ''),
  warnings: unsent(() => []),
};

function writeSource(source: LyricSource): Sent {
  const { lines } = source;
  return {
    l: lines.map((line) => line.text),
    ...(lines.some((line) => line.stanza) && {
      s: lines.map((line, i) => line.stanza - (lines[i - 1]?.stanza ?? 0)),
    }),
    ...(lines.some((line) => line.time !== null) && { t: writeTimes(lines.map((l) => l.time)) }),
    ...write(lyricFields, source),
  };
}

const clock = (time: number) =>
  `[${String(Math.floor(time / 60)).padStart(2, '0')}:${(time % 60).toFixed(2).padStart(5, '0')}]`;

/** Lyrics as somebody would type them, so that opening and saving them changes nothing. */
function typed({ lines, markers }: Pick<LyricSource, 'lines' | 'markers'>): string {
  const byLine = new Map<number, typeof markers>();
  for (const marker of markers) {
    const bucket = byLine.get(marker.at);
    if (bucket) bucket.push(marker);
    else byLine.set(marker.at, [marker]);
  }
  const rows: string[] = [];
  let stanza = 0;
  for (let at = 0; at <= lines.length; at++) {
    const headings = byLine.get(at) ?? [];
    const next = lines[at]?.stanza ?? stanza + headings.length;
    const blanks = Math.min(20, Math.max(0, next - stanza - headings.length));
    rows.push(...Array<string>(blanks).fill(''), ...headings.map(({ name }) => `[${name}]`));
    if (lines[at]) rows.push(lines[at].text);
    stanza = next;
  }
  return rows.join('\n').slice(0, MAX_LYRIC_CHARACTERS);
}

function readSource(sent: Sent): LyricSource {
  const texts = readList(sent.l, String, MAX_LINES);
  const steps = sent.s === undefined ? [] : readList(sent.s, Number, MAX_LINES);
  const times = sent.t === undefined ? [] : readTimes(sent.t);
  let stanza = 0;
  const lines = texts.map((text, i) => ({
    id: `line-${i}`,
    text,
    stanza: (stanza += steps[i] ?? 0),
    time: times[i] ?? null,
  }));
  const source: LyricSource = { ...read(lyricFields, sent), lines, raw: '' };
  source.raw = typed(source);
  if (source.timing)
    source.timing.raw = lines
      .filter((line) => line.time !== null)
      .map((line) => clock(line.time!) + line.text)
      .join('\n')
      .slice(0, MAX_LYRIC_CHARACTERS);
  return source;
}

/** Whether a section shows its range of the song and nothing else, so that the range says it all. */
const isRange = (section: Section) => !!section.lyricRange && !section.cue && !section.candidate;

/** A section's own copy of the words: lines of the song by number, and any others in full. */
function writeWords(section: Section, source: LyricSource): Sent {
  if (isRange(section) || !section.lines.length) return {};
  const places = new Map(source.lines.map((line, i) => [JSON.stringify(line), i]));
  const pins = section.lines.flatMap((line, i) => (section.cueIds.includes(line.id) ? [i] : []));
  return {
    w: section.lines.map(
      (line) => places.get(JSON.stringify(line)) ?? [line.text, line.stanza, line.time],
    ),
    ...(pins.length && { wp: pins }),
  };
}

function chargeLines(ctx: Context, count: number) {
  ctx.lines += count;
  if (ctx.lines > MAX_COPIED_LINES) throw new Error('Too many copied lyrics.');
}

function chargeCharacters(ctx: Context, lines: readonly LyricLine[]) {
  for (const line of lines) ctx.characters += String(line.text).length;
  if (ctx.characters > MAX_COPIED_CHARACTERS) throw new Error('Too many copied lyrics.');
}

function readWords(ctx: Context, section: Section, sent: Sent, source: LyricSource, at: number) {
  if (sent.w === undefined) {
    const resolved = resolveSectionLines(section, source);
    chargeLines(ctx, resolved.length);
    chargeCharacters(ctx, resolved);
    section.lines = structuredClone(resolved);
    return;
  }
  const used = new Set<string>();
  const remaining = Math.min(MAX_LINES, Math.max(0, MAX_COPIED_LINES - ctx.lines));
  section.lines = readList(
    sent.w,
    (item, i): LyricLine => {
      const own = `own-${at}-${i}`;
      if (typeof item === 'number') {
        const line = source.lines[item];
        if (!line) throw new Error('A copied line is missing.');
        const id = used.has(line.id) ? own : line.id;
        used.add(id);
        return { ...line, id };
      }
      const [text, stanza, time] = readList(item, (value) => value, 3);
      return { id: own, text, stanza, time } as LyricLine;
    },
    remaining,
  );
  chargeLines(ctx, section.lines.length);
  chargeCharacters(ctx, section.lines);
  section.cueIds =
    sent.wp === undefined
      ? []
      : readList(sent.wp, Number, MAX_LINES).map((i) => section.lines[i]?.id);
}

/** Older charts can ask for their lyrics to stay out of anything that leaves the app. */
export const sendsTypedLyrics = (kind: DehydratedChart['kind'], { source }: Chart) =>
  kind === 'manual' && source.permitted;

/** A chart ready to send, with its lyrics or with nothing that depends on them. */
function writeChart(at: Context, original: Chart, withLyrics: boolean): Sent {
  const dehydrated = dehydrateChartLyrics(original);
  const lyrics = withLyrics ? dehydrated.lyrics : null;
  const typedIn = withLyrics && sendsTypedLyrics(dehydrated.kind, original);
  const words = typedIn ? structuredClone(original) : null;
  if (words) migrateChartPinnedLines(words);
  const chart = lyrics || words ? dehydrated.chart : withoutLyrics(dehydrated.chart).chart;
  const { content } = chart;
  // Automatic names follow from the order, and every page works them out for itself.
  const titled = resolveSectionTitles(content.sections.map((s) => ({ ...s, name: '' })));
  content.sections.forEach((section, i) => {
    if (section.titleMode === 'auto' && section.name === titled[i].name) section.name = '';
  });
  const sent: Sent = {
    ...write(
      chartFields(at, () => ''),
      chart,
    ),
    ...write(contentFields(at), content),
  };
  if (lyrics) sent.y = lyrics;
  if (words) {
    sent.w = writeSource(words.source);
    if (sent.s)
      sent.s = (sent.s as Sent[]).map((section, i) => ({
        ...section,
        ...writeWords(words.content.sections[i], words.source),
      }));
  }
  return sent;
}

function readChart(at: Context, sent: unknown, songs: readonly Song[]): SharedChart {
  const record = sent as Sent;
  const song = songs[Number(record.f ?? 0)];
  if (!song) throw new Error('A chart has no song.');
  const chart: Chart = {
    ...read(
      chartFields(at, () => song.id),
      record,
    ),
    content: read(contentFields(at), record),
  };
  const { content } = chart;
  if (record.w !== undefined) {
    chart.source = readSource(record.w as Sent);
    const sections = readList(record.s ?? [], (section) => section as Sent, MAX_SECTIONS);
    content.sections.forEach((section, i) => {
      readWords(at, section, sections[i], chart.source, i);
    });
    syncChartRanges(chart);
  }
  return {
    song,
    chart: ChartSchema.parse(chart),
    lyrics: record.y === undefined ? null : LyricReferenceSchema.parse(record.y),
  };
}

/** What to send, straight from the library. */
export type Sharing =
  | { kind: 'chart'; song: Song; chart: Chart }
  | { kind: 'score'; sheet: DrumSheet }
  | {
      kind: 'setlist';
      name: string;
      notes: string;
      entries: { song: Song; chart: Chart; note: string; pinnedView?: SongView }[];
    };

export type ShareOptions = {
  /** Lyrics that were typed in, and where to find LRCLIB's. LRCLIB's own are never sent. */
  lyrics: boolean;
  /** Song covers, which are long addresses that no deflating shortens. */
  artwork: boolean;
};

const SetlistSchema = z.object({
  name: z.string().max(300),
  notes: z.string().max(10_000),
  entries: z
    .array(
      z.object({
        chart: z.number().int().min(0),
        note: z.string().max(5000),
        pinnedView: SetlistEntryViewSchema.optional(),
      }),
    )
    .max(MAX_SETLIST_SONGS),
});
const entryFields: Fields<SharedEntry> = {
  chart: plain('c', 0),
  note: plain('n', ''),
  pinnedView: oneOf('v', undefined, { chart: 'c', lyrics: 'l' }),
};

/** Dedupe key that keeps distinct frozen versions of a deleted chart separate. */
export function dedupeSharedCharts<T extends { song: Song; chart: Chart }>(
  items: readonly T[],
): { unique: T[]; places: number[] } {
  const unique: T[] = [];
  const seen = new Map<string, number>();
  const places = items.map((item) => {
    const key = `${item.chart.id}\0${JSON.stringify([item.song, item.chart])}`;
    let place = seen.get(key);
    if (place === undefined) {
      place = unique.push(item) - 1;
      seen.set(key, place);
    }
    return place;
  });
  return { unique, places };
}

/** Each song and chart once, however many entries play them. */
function writeCharts(
  at: Context,
  items: readonly { song: Song; chart: Chart }[],
  { lyrics, artwork }: ShareOptions,
) {
  const { unique, places } = dedupeSharedCharts(items);
  const songs: Sent[] = [];
  const songPlaces = new Map<string, number>();
  const charts = unique.map(({ song, chart }) => {
    const key = JSON.stringify(song);
    let from = songPlaces.get(key);
    if (from === undefined) {
      const artworkUrl = artwork ? appleArtwork(song.artworkUrl) || undefined : undefined;
      from = songs.push(write(songFields(at), { ...song, artworkUrl })) - 1;
      songPlaces.set(key, from);
    }
    return { ...(from && { f: from }), ...writeChart(at, chart, lyrics) };
  });
  return { songs, charts, places };
}

export async function encodeShare(item: Sharing, options: ShareOptions): Promise<string> {
  const at = context('');
  let sent: Sent;
  if (item.kind === 'score') {
    // As it is in Sheet Music, not as it was placed in one chart.
    const { hidden, playsFrom, sourceId, ...sheet } = item.sheet;
    void [hidden, playsFrom, sourceId];
    sent = { k: 'd', d: write(sheetFields(at), sheet) };
  } else if (item.kind === 'chart') {
    const { songs, charts } = writeCharts(at, [item], options);
    sent = { k: 'c', s: songs, c: charts };
  } else {
    const { songs, charts, places } = writeCharts(at, item.entries, options);
    sent = {
      k: 'l',
      n: item.name,
      ...(item.notes && { o: item.notes }),
      s: songs,
      c: charts,
      e: item.entries.map(({ note, pinnedView }, i) =>
        write(entryFields, { chart: places[i], note, pinnedView }),
      ),
    };
  }
  return `${SHARE_VERSION}.${await packText(JSON.stringify(sent))}`;
}

function sharePrefix(fragment: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < fragment.length; i++) {
    const code = fragment.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  const part = (value: number) => (value >>> 0).toString(16).padStart(8, '0');
  return `shared-${part(a)}${part(b)}`;
}

/** Everything in a link, checked. Rejects with a `ShareLinkError`. */
export async function decodeShare(fragment: string): Promise<SharedItem> {
  const [, version, packed] = /^(\d+)\.(.*)$/s.exec(fragment) ?? [];
  if (!version) throw new ShareLinkError('damaged');
  if (version !== SHARE_VERSION) throw new ShareLinkError('newer');
  if (typeof DecompressionStream === 'undefined') throw new ShareLinkError('browser');
  try {
    const sent = JSON.parse(await unpackText(packed)) as Sent;
    const id = sharePrefix(fragment);
    const at = context(id);
    if (sent.k === 'd')
      return { id, kind: 'score', sheet: DrumSheetSchema.parse(read(sheetFields(at), sent.d)) };
    const songs = readList(
      sent.s,
      (song) => SongSchema.parse(read(songFields(at), song)),
      MAX_SETLIST_SONGS,
    );
    const charts = readList(sent.c, (chart) => readChart(at, chart, songs), MAX_SETLIST_SONGS);
    if (sent.k === 'c' && charts.length === 1) return { id, kind: 'chart', charts: [charts[0]] };
    if (sent.k !== 'l') throw new Error('Nothing this app shares.');
    const setlist = SetlistSchema.parse({
      name: sent.n,
      notes: sent.o ?? '',
      entries: readList(sent.e, (entry) => read(entryFields, entry), MAX_SETLIST_SONGS),
    });
    if (setlist.entries.some((entry) => !charts[entry.chart]))
      throw new Error('A song is missing.');
    return { id, kind: 'setlist', charts, ...setlist };
  } catch {
    throw new ShareLinkError('damaged');
  }
}
