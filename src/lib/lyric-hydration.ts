import { normalizeLyricCues, remapRanges, resolveSectionLines, syncChartRanges } from './cut';
import {
  alignHashes,
  decodeHashes,
  lineHashes,
  matchStrength,
  type LineAlignment,
} from './lyric-fingerprint';
import { LRCLIB_ID } from './lrclib-source';
import {
  LyricReferenceSchema,
  MAX_LINE_CHARACTERS,
  withoutText,
  type DehydratedChart,
  type LyricReference,
  type LyricRows,
} from './lyric-reference';
import { lettered, readPiece, type LetteredLine, type Wording } from './lyric-wording';
import { matchSource, rankLyrics, type LyricsMatch } from './lyrics';
import {
  emptyLyricSource,
  sourceAnalysisKey,
  type Chart,
  type LyricCue,
  type LyricLine,
  type LyricMarker,
  type LyricRange,
  type LyricSource,
  type Section,
  type Song,
} from './model-core';
import { api } from './music-api';
import { MAX_LYRIC_CHARACTERS, MAX_LYRIC_LINES } from './sectioning';

/** What did not come through as it was. Nothing here is set by an exact match. */
export type LyricChanges = {
  /** Written cues that followed their line to a new place. */
  movedCues: number;
  /** Written cues whose line has gone, as they were. They may carry scores worth keeping. */
  droppedCues: LyricCue[];
  /** Pinned lines that have gone. */
  droppedPins: number;
  /** Edited lines whose own wording could not be rebuilt on the record found. */
  droppedEdits: number;
};

export type MatchSummary = {
  lrclibId: number;
  /** The share of both lyrics that is the same lines in the same order, from 0 to 1. */
  ratio: number;
  /** Lines of the shared chart's record, and how many of them are here word for word. */
  lines: number;
  matchedLines: number;
  /** Lines taken as corrections, because the lines around them are the same. */
  rewordedLines: number;
};

export type HydratedChart =
  | {
      /** `exact`: the same record, line for line. `matched`: the closest one good enough to trust. */
      status: 'exact' | 'matched';
      chart: Chart;
      match: MatchSummary;
      changes: LyricChanges;
    }
  | {
      status: 'fallback-no-lyrics';
      chart: Chart;
      /**
       * `unavailable` is worth another try later with the same dehydrated chart. `no-match` means
       * LRCLIB answered with nothing close enough, and `no-reference` that there was nothing to
       * look for, or nothing readable.
       */
      reason: 'unavailable' | 'no-match' | 'no-reference';
      changes: LyricChanges;
    };

/** A chart-only copy: every section, count, tempo, note, highlight and score, and no words. */
export function withoutLyrics(original: Chart): { chart: Chart; changes: LyricChanges } {
  const chart = structuredClone(original);
  const { content } = chart;
  const changes: LyricChanges = {
    movedCues: 0,
    droppedCues: content.lyricCues ?? [],
    droppedPins: new Set([...(content.pinnedLines ?? []), ...(content.cueLines ?? [])]).size,
    droppedEdits: 0,
  };
  chart.source = emptyLyricSource();
  chart.workspace = null;
  delete chart.originalSource;
  delete chart.pastLyrics;
  delete chart.analysisBaseline;
  delete content.pinnedLines;
  delete content.cueLines;
  delete content.lyricCues;
  content.sections = content.sections.map((section) => {
    const bare = withoutText(section);
    delete bare.lyricRange;
    return bare;
  });
  // There are no lyrics to open on.
  if (chart.view === 'lyrics') delete chart.view;
  if (chart.gigPinnedView === 'lyrics') delete chart.gigPinnedView;
  return { chart, changes };
}

export type MatchedRecord = {
  record: LyricSource;
  alignment: LineAlignment;
  exact: boolean;
  match: MatchSummary;
};

/** Records cross the network, and one in the wrong shape is no candidate. */
const isRecord = (match: LyricsMatch) =>
  [match?.title, match?.lyrics, match?.timedLyrics].every((text) => typeof text === 'string') &&
  typeof match.id === 'number' &&
  LRCLIB_ID.test(String(match.id)) &&
  Number.isFinite(match.duration);

/** A record's lines as the app reads them, or null when it has none or cannot be read. */
function readRecord(match: LyricsMatch): LyricSource | null {
  try {
    const source = matchSource(match);
    return source.lines.length ? source : null;
  } catch {
    return null;
  }
}

/**
 * The record a reference was made from, or the closest edition that is clearly the same song.
 * Equally close editions go by timestamps, then recording length, as in Find lyrics.
 */
export function matchRecord(
  reference: LyricReference,
  records: readonly LyricsMatch[],
  duration: number | null = null,
): MatchedRecord | null {
  const wanted = decodeHashes(reference.lineHashes);
  if (!wanted?.length || wanted.length > MAX_LYRIC_LINES) return null;
  let best: MatchedRecord | null = null;
  for (const candidate of rankLyrics(records.filter(isRecord), reference.duration ?? duration)) {
    const record = readRecord(candidate);
    if (!record) continue;
    const hashes = lineHashes(record.lines);
    const alignment = alignHashes(wanted, hashes);
    const { ratio, confident } = matchStrength(wanted, hashes, alignment);
    const exact = ratio === 1 && candidate.id === reference.lrclibId;
    if (!exact && (!confident || (best && best.match.ratio >= ratio))) continue;
    const matchedLines = alignment.same.filter(Boolean).length;
    best = {
      record,
      alignment,
      exact,
      match: {
        lrclibId: candidate.id,
        ratio,
        lines: wanted.length,
        matchedLines,
        rewordedLines: alignment.to.filter((to) => to !== null).length - matchedLines,
      },
    };
    if (exact) return best;
  }
  return best;
}

/** Reads wordings back. A line that needs words the record no longer has comes back as null. */
function wordingReader(record: readonly LyricLine[], { to, same }: LineAlignment) {
  const lines = new Map<number, LetteredLine>();
  return (wording: Wording): string | null => {
    if (typeof wording === 'number') {
      const at = to[wording] ?? null;
      return at === null ? null : record[at].text;
    }
    let text = '';
    for (const piece of wording) {
      if (typeof piece === 'string') text += piece;
      else {
        // Positions hold only for a line with the same words as before.
        const at = same[piece[0]] ? to[piece[0]]! : null;
        if (at === null) return null;
        if (!lines.has(at)) lines.set(at, lettered(record[at].text));
        const read = readPiece(lines.get(at)!, piece);
        if (read === null) return null;
        text += read;
      }
      if (text.length > MAX_LINE_CHARACTERS) return null;
    }
    return text;
  };
}

type Row = { at: number; as?: number; wording?: Wording };

/** One entry a line, with runs written out. Runs past the originals are cut short. */
function expandRows(rows: LyricRows['rows'], originals: number): Row[] {
  const list: Row[] = [];
  for (const row of rows) {
    if (!Array.isArray(row)) list.push({ at: list.length, ...row });
    else
      for (let as = row[0]; as < Math.min(row[1], originals); as++)
        list.push({ at: list.length, as });
    if (list.length >= MAX_LYRIC_LINES) break;
  }
  return list.slice(0, MAX_LYRIC_LINES);
}

/** Lyrics as they would be typed, so that opening and saving them changes nothing. */
function typedLyrics(lines: readonly LyricLine[], markers: readonly LyricMarker[]): string {
  const typed: string[] = [];
  let stanza = 0;
  for (let at = 0; at <= lines.length; at++) {
    const headings = markers.filter((marker) => marker.at === at);
    const next = lines[at]?.stanza ?? stanza + headings.length;
    // A heading starts a stanza too. The cap only bounds nonsense: nobody leaves 20 blank lines.
    const blanks = Math.min(20, Math.max(0, next - stanza - headings.length));
    typed.push(...Array<string>(blanks).fill(''), ...headings.map(({ name }) => `[${name}]`));
    if (lines[at]) typed.push(lines[at].text);
    stanza = next;
  }
  return typed.join('\n').slice(0, MAX_LYRIC_CHARACTERS);
}

type RebuiltSong = {
  source: LyricSource;
  to: (number | null)[];
  mapped: ReadonlySet<number>;
  droppedEdits: number;
};

/** The song: the record with the chart's own edits made again, and where each of its lines went. */
function rebuildSong(
  reference: LyricReference,
  { record, alignment, exact }: MatchedRecord,
): RebuiltSong {
  const { edits } = reference;
  if (!edits) {
    return {
      source: record,
      to: alignment.to,
      mapped: new Set(alignment.to.filter((line): line is number => line !== null)),
      droppedEdits: 0,
    };
  }

  const read = wordingReader(record.lines, alignment);
  const rows = expandRows(edits.rows, alignment.to.length);
  const standing = new Set(rows.map((row) => row.as));
  // Lines the record gained belong in the song. Lines taken out of the song stay out.
  const removed = new Set(alignment.to.filter((_, line) => !standing.has(line)));
  const lines: LyricLine[] = [];
  const to: (number | null)[] = [];
  let droppedEdits = 0;
  let next = 0;
  const addGained = (end: number) => {
    for (; next < end; next++) if (!removed.has(next)) lines.push({ ...record.lines[next] });
  };
  for (const { at, as, wording } of rows) {
    const place = as === undefined ? null : (alignment.to[as] ?? null);
    // Out of order only in a damaged reference: each record line is used once.
    if (place !== null && place < next) {
      to.push(null);
      continue;
    }
    const original = place === null ? undefined : record.lines[place];
    const own = wording === undefined ? null : read(wording);
    if (wording !== undefined && own === null) droppedEdits++;
    const text = own ?? original?.text;
    // Nothing at all is a line that could not be sent.
    if (!text) {
      to.push(null);
      continue;
    }
    if (place !== null) {
      addGained(place);
      next = place + 1;
    }
    const time = edits.times === 'none' ? null : edits.times?.[at];
    to.push(lines.length);
    lines.push({
      // As after an edit in the app, a line with other words is another line.
      id: original?.text === text ? original.id : `own-${at}`,
      text,
      stanza: edits.stanzas?.[at] ?? original?.stanza ?? lines.at(-1)?.stanza ?? 0,
      // Times from another edition would be out by its difference in length.
      time: time === null || (time !== undefined && exact) ? time : (original?.time ?? null),
    });
  }
  addGained(record.lines.length);
  lines.length = Math.min(lines.length, MAX_LYRIC_LINES);
  const placed = to.map((line) => (line !== null && line < lines.length ? line : null));
  const markers = (edits.markers ?? []).map((marker) => ({
    ...marker,
    at: placed.slice(marker.at).find((line) => line !== null) ?? lines.length,
  }));
  const source: LyricSource = {
    ...record,
    raw: typedLyrics(lines, markers),
    lines,
    markers,
    ...(edits.warnings && { warnings: edits.warnings }),
  };
  if (edits.untimed) delete source.timing;
  return {
    source,
    to: placed,
    mapped: new Set(placed.filter((line): line is number => line !== null)),
    droppedEdits,
  };
}

/** A section's own copy of its words, with its pins. */
function rebuildCopy(
  copy: NonNullable<LyricReference['copies']>[number],
  song: RebuiltSong,
  { record, alignment, exact }: MatchedRecord,
): Pick<Section, 'lines' | 'cueIds'> & { droppedEdits: number } {
  const read = wordingReader(record.lines, alignment);
  const { lines: originals } = song.source;
  const lines: LyricLine[] = [];
  const used = new Set<string>();
  const ids = new Map<number, string>();
  let droppedEdits = 0;
  let previous: number | null = null;
  const add = (line: LyricLine) => {
    used.add(line.id);
    lines.push(line);
  };
  for (const { at, as, wording } of expandRows(copy.rows, song.to.length)) {
    if (lines.length >= MAX_LYRIC_LINES) break;
    const place = as === undefined ? null : (song.to[as] ?? null);
    const own = wording === undefined ? null : read(wording);
    if (wording !== undefined && own === null) droppedEdits++;
    const original = place === null ? undefined : originals[place];
    const text = own ?? original?.text;
    if (text === undefined) continue;
    // Lines the record gained in the middle of a passage belong to every copy of the passage.
    if (place !== null && previous !== null && wording === undefined && !exact)
      for (let gained = previous + 1; gained < place; gained++) {
        if (lines.length >= MAX_LYRIC_LINES) break;
        if (!song.mapped.has(gained)) {
          const line = originals[gained];
          // A passage can be in a copy more than once.
          const id = used.has(line.id) ? `own-${copy.section}-${at}-${gained}` : line.id;
          add({ ...line, id });
        }
      }
    if (lines.length >= MAX_LYRIC_LINES) break;
    if (wording === undefined) previous = place;
    else previous = null;
    const id = original && !used.has(original.id) ? original.id : `own-${copy.section}-${at}`;
    const time = copy.times === 'none' ? null : copy.times?.[at];
    ids.set(at, id);
    add({
      id,
      text,
      stanza: copy.stanzas?.[at] ?? original?.stanza ?? lines.at(-1)?.stanza ?? 0,
      time: time === null || (time !== undefined && exact) ? time : (original?.time ?? null),
    });
  }
  lines.length = Math.min(lines.length, MAX_LYRIC_LINES);
  const held = new Set(lines.map((line) => line.id));
  const cueIds = (copy.pins ?? []).flatMap((pin) => ids.get(pin) ?? []);
  return { lines, cueIds: [...new Set(cueIds)].filter((id) => held.has(id)), droppedEdits };
}

/** Put a matched record's words back into a dehydrated chart. */
export function attachLyrics(
  dehydrated: Chart,
  reference: LyricReference,
  matched: MatchedRecord,
): { chart: Chart; changes: LyricChanges } {
  const chart = structuredClone(dehydrated);
  const { content } = chart;
  const song = rebuildSong(reference, matched);
  const { to } = song;
  const changes: LyricChanges = {
    movedCues: 0,
    droppedCues: [],
    droppedPins: 0,
    droppedEdits: song.droppedEdits,
  };
  const source = {
    ...structuredClone(song.source),
    ...(reference.unpermitted && { permitted: false }),
  };
  chart.source = source;
  chart.originalSource = {
    ...structuredClone(matched.record),
    permitted: source.permitted,
  };
  chart.workspace = null;

  if (content.pinnedLines || content.cueLines) {
    const pinned = new Set([...(content.pinnedLines ?? []), ...(content.cueLines ?? [])]);
    const pins = [...pinned].map((line) => to[line] ?? null);
    changes.droppedPins = pins.filter((line) => line === null).length;
    content.pinnedLines = pins.filter((line) => line !== null).sort((a, b) => a - b);
    delete content.cueLines;
  }
  if (content.lyricCues) {
    const kept: LyricCue[] = [];
    for (const cue of content.lyricCues) {
      const line = to[cue.line] ?? null;
      if (line === null) changes.droppedCues.push(cue);
      else {
        if (line !== cue.line) changes.movedCues++;
        kept.push({ ...cue, line });
      }
    }
    // A cue before the first line sits after the line now ahead of it, where the app looks for it.
    const settled = normalizeLyricCues(kept, source.lines.length);
    if (settled.length) content.lyricCues = settled;
    else delete content.lyricCues;
  }

  const clip = ({ start, end }: LyricRange) => {
    const from = Math.min(start, to.length);
    return { start: from, end: Math.max(from, Math.min(end, to.length)) };
  };
  const place = (ranged: Section[]) =>
    remapRanges(
      ranged.map((section) => clip(section.lyricRange!)),
      to,
      source.lines.length,
    ).forEach((range, at) => {
      ranged[at].lyricRange = range;
    });
  const ranged = content.sections.filter((section) => section.lyricRange);
  place(ranged.filter((section) => !section.cue && !section.candidate));
  // Rows outside the running order may point anywhere in the song.
  for (const section of ranged) {
    if (!section.cue && !section.candidate) continue;
    place([section]);
    section.lines = resolveSectionLines(section, source).map((line) => ({ ...line }));
  }

  for (const copy of reference.copies ?? []) {
    const section = content.sections[copy.section];
    if (!section) continue;
    const { lines, cueIds, droppedEdits } = rebuildCopy(copy, { ...song, source }, matched);
    section.lines = lines;
    section.cueIds = cueIds;
    changes.droppedEdits += droppedEdits;
  }
  syncChartRanges(chart);
  if (reference.detected)
    chart.analysisBaseline = {
      sourceKey: sourceAnalysisKey(source),
      sections: structuredClone(content.sections),
    };
  return { chart, changes };
}

export type LyricFetcher = {
  /** The record, or null when LRCLIB no longer has it. */
  byId: (id: number, signal?: AbortSignal) => Promise<LyricsMatch | null>;
  search: (title: string, artist: string, signal?: AbortSignal) => Promise<LyricsMatch[]>;
};

/** `/api/music`, which cuts searches off at 160 characters. */
const musicApi: LyricFetcher = {
  byId: (id, signal) => api({ action: 'lyrics-by-id', id: String(id) }, signal),
  search: (title, artist, signal) =>
    api(
      {
        action: 'lyrics',
        title: title.trim().slice(0, 160),
        artist: artist.trim().slice(0, 160),
      },
      signal,
    ),
};

/**
 * Give a dehydrated chart its lyrics back: from the same record when it still says the same, else
 * from the closest edition LRCLIB has, else as a chart without words. Rejects only when `signal`
 * is aborted. LRCLIB is asked at most twice a chart, so take a setlist's charts one at a time.
 */
export async function hydrateChartLyrics(
  { chart, lyrics }: Pick<DehydratedChart, 'chart' | 'lyrics'>,
  song: Pick<Song, 'title' | 'artist' | 'duration'>,
  { fetcher = musicApi, signal }: { fetcher?: LyricFetcher; signal?: AbortSignal } = {},
): Promise<HydratedChart> {
  signal?.throwIfAborted();
  const reference = LyricReferenceSchema.safeParse(lyrics).data;
  if (!reference || !decodeHashes(reference.lineHashes)?.length)
    return { status: 'fallback-no-lyrics', reason: 'no-reference', ...withoutLyrics(chart) };

  let unavailable = false;
  const ask = async <T>(request: () => Promise<T>): Promise<T | null> => {
    let answer: T | null = null;
    try {
      answer = await request();
    } catch {
      unavailable = true;
    }
    signal?.throwIfAborted();
    return answer;
  };
  const attach = (matched: MatchedRecord): HydratedChart => ({
    status: matched.exact ? 'exact' : 'matched',
    match: matched.match,
    ...attachLyrics(chart, reference, matched),
  });

  const { lrclibId } = reference;
  const record = lrclibId === undefined ? null : await ask(() => fetcher.byId(lrclibId, signal));
  const same = record && matchRecord(reference, [record], song.duration);
  if (same?.exact) return attach(same);

  const found = song.title.trim()
    ? await ask(() => fetcher.search(song.title, song.artist, signal))
    : null;
  const records = [...(record ? [record] : []), ...(found ?? [])];
  const matched = matchRecord(reference, records, song.duration);
  if (matched) return attach(matched);
  return {
    status: 'fallback-no-lyrics',
    reason: unavailable ? 'unavailable' : 'no-match',
    ...withoutLyrics(chart),
  };
}
