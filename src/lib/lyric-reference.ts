import { z } from 'zod';
import { matchLyricLineIndices, migrateChartPinnedLines, sectionLineRange } from './cut';
import { encodeHashes, lineHash, lineHashes } from './lyric-fingerprint';
import { isLrclibSource, lrclibIdOf } from './lyrics';
import { LrclibIdSchema, MarkerSchema } from './model';
import {
  emptyLyricSource,
  sourceAnalysisKey,
  type Chart,
  type LyricLine,
  type LyricSource,
  type Section,
} from './model-core';
import { MAX_LYRIC_CHARACTERS, MAX_LYRIC_LINES } from './sectioning';

/*
 * A chart without its LRCLIB words, and what is needed to put them back from LRCLIB.
 *
 * The record is what LRCLIB holds. The song is `chart.source`: the record, plus any edits. A
 * section's copy is `section.lines` where it is not simply a range of the song. Song and copies
 * are described against the record, so the only words written down are ones a person typed.
 */

export const MAX_LINE_CHARACTERS = 5000;
const index = z
  .number()
  .int()
  .min(0)
  .max(MAX_LYRIC_LINES - 1);
const count = z.number().int().min(0).max(MAX_LYRIC_CHARACTERS);

/**
 * A line's wording: a whole record line by its index, or the pieces it is made of. A piece is
 * either typed text or `[line, from, to]`, words `from` up to `to` of a record line.
 */
const WordingSchema = z.union([
  index,
  z.array(z.union([z.string().max(MAX_LINE_CHARACTERS), z.tuple([index, count, count])])).max(5000),
]);
export type Wording = z.infer<typeof WordingSchema>;

/**
 * Lines described against their originals: the record for the song, the song for a section's copy.
 * `[start, end)` is a run of originals as they are. Any other line gives its wording, and `as` when
 * it still stands for one of the originals.
 */
const LinesSchema = z.object({
  rows: z
    .array(
      z.union([
        z.tuple([index, z.number().int().min(0).max(MAX_LYRIC_LINES)]),
        z.object({ as: index.optional(), wording: WordingSchema }),
      ]),
    )
    .max(MAX_LYRIC_LINES),
  // Each line's own, only where they differ from its original's.
  stanzas: z.array(count).max(MAX_LYRIC_LINES).optional(),
  times: z
    .union([z.literal('none'), z.array(z.number().min(0).nullable()).max(MAX_LYRIC_LINES)])
    .optional(),
});
export type LyricRows = z.infer<typeof LinesSchema>;

export const LyricReferenceSchema = z.object({
  /** Absent on charts too old to name their record: they are found by title and artist. */
  lrclibId: LrclibIdSchema.optional(),
  /** Two bytes for each line of the record, base64url. See `lyric-fingerprint.ts`. */
  lineHashes: z
    .string()
    .max(Math.ceil((MAX_LYRIC_LINES * 8) / 3))
    .regex(/^[\w-]*$/),
  /** The matched recording's length in seconds, to choose between editions. */
  duration: z.number().positive().max(86400).optional(),
  /** How the song differs from the record. Absent when nobody has edited it. */
  edits: LinesSchema.extend({
    markers: z.array(MarkerSchema).max(300).optional(),
    warnings: z.array(z.string().max(1000)).max(100).optional(),
    untimed: z.literal(true).optional(),
  }).optional(),
  /** Sections whose words are a copy, not a range of the song. `pins` are places in the copy. */
  copies: z
    .array(
      LinesSchema.extend({
        section: z.number().int().min(0).max(299),
        pins: z.array(index).max(MAX_LYRIC_LINES).optional(),
      }),
    )
    .max(300)
    .optional(),
  /** The older "keep lyrics out of exports" flag. */
  unpermitted: z.literal(true).optional(),
  /** Section detection has already run on these words. */
  detected: z.literal(true).optional(),
});
export type LyricReference = z.infer<typeof LyricReferenceSchema>;

export type DehydratedChart = {
  /**
   * Where the words came from. Only `lrclib` has a reference. `manual` words are the person's own
   * and `demo` ones are DrumCharter's: carry them from the original chart, if at all. `none` is an
   * instrumental or a chart with no words.
   */
  kind: 'lrclib' | 'manual' | 'demo' | 'none';
  /**
   * The chart with no lyric text anywhere in it. Its ranges, pins and written cues still count the
   * song's lines, so pass it through `hydrateChartLyrics` or `withoutLyrics` before showing it.
   */
  chart: Chart;
  lyrics: LyricReference | null;
};

export type Word = { text: string; start: number; end: number };

/**
 * Words as the fingerprint counts them, each with the punctuation touching it, so a line that has
 * only been repunctuated since still has its words in the same places.
 */
export function wordsOf(text: string): Word[] {
  return Array.from(text.matchAll(/\S+/g), (match) => ({
    text: match[0],
    start: match.index,
    end: match.index + match[0].length,
  })).filter((word) => /[\p{L}\p{M}\p{N}]/u.test(word.text.normalize('NFKC')));
}

/** Shorter runs of words than this are common to unrelated lines, and may as well be typed. */
const SHARED_RUN = 3;
const MAX_RUNS_TRIED = 50;

/** Writes lines down as references to the record, spelling out only what the record does not say. */
function wordingWriter(record: readonly LyricLine[]) {
  const whole = new Map<string, number>();
  const words = record.map((line) => wordsOf(line.text));
  const runs = new Map<string, [line: number, word: number][]>();
  const runKey = (list: readonly Word[], at: number) =>
    list
      .slice(at, at + SHARED_RUN)
      .map((word) => word.text)
      .join(' ');
  record.forEach((line, i) => {
    if (!whole.has(line.text)) whole.set(line.text, i);
    for (let at = 0; at + SHARED_RUN <= words[i].length; at++) {
      const key = runKey(words[i], at);
      const found = runs.get(key);
      if (!found) runs.set(key, [[i, at]]);
      else if (found.length < MAX_RUNS_TRIED) found.push([i, at]);
    }
  });

  return (text: string, original?: number): Wording => {
    if (original !== undefined && record[original].text === text) return original;
    const same = whole.get(text);
    if (same !== undefined) return same;

    const mine = wordsOf(text);
    /** How many words from `at` read exactly as the record's do, spaces between them included. */
    const shared = (at: number, line: number, from: number) => {
      const theirs = words[line];
      let length = 0;
      while (
        at + length < mine.length &&
        from + length < theirs.length &&
        mine[at + length].text === theirs[from + length].text &&
        (!length ||
          text.slice(mine[at + length - 1].end, mine[at + length].start) ===
            record[line].text.slice(theirs[from + length - 1].end, theirs[from + length].start))
      )
        length++;
      return length;
    };
    const pieces: Exclude<Wording, number> = [];
    let typed = 0;
    for (let at = 0; at < mine.length;) {
      let best = { line: 0, from: 0, length: 0 };
      const consider = (line: number, from: number, least: number) => {
        const length = shared(at, line, from);
        if (length >= least && length > best.length) best = { line, from, length };
      };
      if (original !== undefined)
        for (let from = 0; from < words[original].length; from++) consider(original, from, 1);
      for (const [line, from] of runs.get(runKey(mine, at)) ?? []) consider(line, from, SHARED_RUN);
      if (!best.length) {
        at++;
        continue;
      }
      if (mine[at].start > typed) pieces.push(text.slice(typed, mine[at].start));
      pieces.push([best.line, best.from, best.from + best.length]);
      at += best.length;
      typed = mine[at - 1].end;
    }
    if (typed < text.length) pieces.push(text.slice(typed));
    return pieces;
  };
}

/** Describes lines against their originals. `as[i]` is the original that line `i` stands for. */
function describeLines(
  lines: readonly LyricLine[],
  originals: readonly LyricLine[],
  as: readonly (number | undefined)[],
  wording: (line: LyricLine, as?: number) => Wording,
): LyricRows {
  const rows: LyricRows['rows'] = [];
  lines.forEach((line, i) => {
    const original = as[i];
    if (original === undefined || originals[original].text !== line.text) {
      rows.push({
        ...(original !== undefined && { as: original }),
        wording: wording(line, original),
      });
      return;
    }
    const run = rows.at(-1);
    if (Array.isArray(run) && run[1] === original) run[1]++;
    else rows.push([original, original + 1]);
  });
  const from = (i: number) => (as[i] === undefined ? undefined : originals[as[i]]);
  const stanzas = lines.some(
    (line, i) => line.stanza !== (from(i)?.stanza ?? lines[i - 1]?.stanza ?? 0),
  );
  const times = lines.some((line, i) => line.time !== (from(i)?.time ?? null));
  return {
    rows,
    ...(stanzas && { stanzas: lines.map((line) => line.stanza) }),
    ...(times && {
      times: lines.every((line) => line.time === null)
        ? ('none' as const)
        : lines.map((line) => line.time),
    }),
  };
}

/** The LRCLIB edition the chart's words were last taken from, before any edits to them. */
function recordOf(chart: Chart): LyricSource | null {
  const { source, originalSource: original } = chart;
  const pristine = original && isLrclibSource(original) && original.lines.length > 0;
  if (!source.lines.length) {
    // Finding an instrumental edition leaves the sections holding words from the one before it.
    return pristine && chart.content.sections.some((section) => section.lines.length)
      ? original
      : null;
  }
  if (!isLrclibSource(source)) return null;
  // Without an ID in common the original could be another edition, whose words nobody typed.
  const id = lrclibIdOf(source);
  return pristine && id !== undefined && lrclibIdOf(original) === id ? original : source;
}

export const withoutText = (section: Section): Section => ({ ...section, lines: [], cueIds: [] });

/** Take the words out of a chart, leaving what it takes to fetch LRCLIB's again. */
export function dehydrateChartLyrics(original: Chart): DehydratedChart {
  const chart = structuredClone(original);
  migrateChartPinnedLines(chart);
  const { source, content } = chart;
  const record = recordOf(chart);
  const words =
    source.lines.length > 0 || content.sections.some((section) => section.lines.length > 0);
  const lyrics = record && describeChart(chart, record);

  // Every other place a chart keeps lyric text.
  delete chart.originalSource;
  delete chart.analysisBaseline;
  chart.workspace = null;
  chart.source = emptyLyricSource();
  content.sections = content.sections.map(withoutText);
  return {
    kind: record ? 'lrclib' : !words ? 'none' : source.provider === 'demo' ? 'demo' : 'manual',
    chart,
    lyrics,
  };
}

/** The reference for a chart, whose sections keep a range only where it says all there is to say. */
function describeChart(chart: Chart, record: LyricSource): LyricReference {
  const { source, content, originalSource, analysisBaseline } = chart;
  const write = wordingWriter(record.lines);
  const id = lrclibIdOf(record);
  const duration = record.timing?.duration ?? undefined;
  const reference: LyricReference = {
    ...(id !== undefined && { lrclibId: id }),
    lineHashes: encodeHashes(lineHashes(record.lines)),
    ...(duration !== undefined && { duration }),
    ...(!source.permitted && { unpermitted: true as const }),
    ...(analysisBaseline?.sourceKey === sourceAnalysisKey(source) && { detected: true as const }),
  };

  const standsFor: (number | undefined)[] = Array(source.lines.length).fill(undefined);
  if (record === source) standsFor.forEach((_, i) => (standsFor[i] = i));
  else
    matchLyricLineIndices(record.lines, source.lines).forEach((to, from) => {
      if (to !== null) standsFor[to] = from;
    });
  const song = describeLines(source.lines, record.lines, standsFor, (line, as) =>
    write(line.text, as),
  );
  const markers = source.markers;
  const warnings = source.warnings;
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const untimed = !source.timing && record.timing !== undefined;
  const { rows, stanzas, times } = song;
  if (
    !same(rows, [[0, record.lines.length]]) ||
    stanzas ||
    times ||
    untimed ||
    !same(markers, record.markers) ||
    !same(warnings, record.warnings)
  )
    reference.edits = {
      ...song,
      ...(markers.length && { markers }),
      ...(!same(warnings, record.warnings) && { warnings }),
      ...(untimed && { untimed: true as const }),
    };

  // A copy may still hold words from an edition the song has since left. Nobody typed those, and
  // this record does not have them, so say which line they stood for, if any, and not the words.
  const known = new Set(record.lines.map((line) => lineHash(line.text)));
  const left = new Set(
    originalSource && isLrclibSource(originalSource)
      ? originalSource.lines.map((line) => lineHash(line.text)).filter((hash) => !known.has(hash))
      : [],
  );
  const places = new Map<string, number>();
  source.lines.forEach((line, i) => {
    if (!places.has(line.id)) places.set(line.id, i);
  });
  const copies: NonNullable<LyricReference['copies']> = [];
  let covered = 0;
  content.sections.forEach((section, at) => {
    const range = section.lyricRange && sectionLineRange(section, source)!;
    if (range) section.lyricRange = range;
    if (range && !section.cue && !section.candidate) {
      if (range.start >= covered) {
        covered = range.end;
        return;
      }
      // Charts saved before overlaps were refused: the later section keeps its words as a copy.
      delete section.lyricRange;
      section.lines = structuredClone(source.lines.slice(range.start, range.end));
    } else if (
      range &&
      !section.cueIds.length &&
      same(section.lines, source.lines.slice(range.start, range.end))
    )
      return;
    const recordLine = (line: LyricLine) => standsFor[places.get(line.id) ?? -1];
    const lines = section.lines.filter(
      (line) => !left.has(lineHash(line.text)) || recordLine(line) !== undefined,
    );
    if (!lines.length) return;
    const as = lines.map((line) => places.get(line.id));
    const position = new Map(lines.map((line, i) => [line.id, i]));
    const pins = section.cueIds.flatMap((cue) => position.get(cue) ?? []);
    copies.push({
      section: at,
      ...describeLines(lines, source.lines, as, (line) =>
        left.has(lineHash(line.text)) ? recordLine(line)! : write(line.text, recordLine(line)),
      ),
      ...(pins.length && { pins }),
    });
  });
  if (copies.length) reference.copies = copies;
  return reference;
}
