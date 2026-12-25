import { z } from 'zod';
import { matchLyricLineIndices, migrateChartPinnedLines, sectionLineRange } from './cut';
import { encodeHashes, lineHash, lineHashes } from './lyric-fingerprint';
import { isLrclibSource, isSameRecord, lrclibIdOf, pastLrclibLines } from './lrclib-source';
import { wordingWriter, type Wording } from './lyric-wording';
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

/** See `lyric-wording.ts`. */
const WordingSchema: z.ZodType<Wording> = z.union([
  index,
  z
    .array(
      z.union([
        z.string().max(MAX_LINE_CHARACTERS),
        z.tuple([index, count, count]),
        z.tuple([index, count, count, z.enum(['upper', 'lower'])]),
      ]),
    )
    .max(MAX_LINE_CHARACTERS * 2),
]);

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
   * Where the words came from. Only `lrclib` can have a reference, and has none when LRCLIB's words
   * are left in section copies with no record to fetch them from. `manual` words are all the
   * person's own and `demo` ones DrumCharter's: to send them, take `source.lines` and the section
   * lines from the original chart, never its `originalSource` or `pastLyrics`. `none` is an
   * instrumental or a chart with no words.
   */
  kind: 'lrclib' | 'manual' | 'demo' | 'none';
  /**
   * The chart with no lyric text anywhere in it. Its ranges, pins and written cues still count the
   * song's lines, so pass it through `hydrateChartLyrics` or `withoutLyrics` before showing it.
   */
  chart: Chart;
  lyrics: LyricReference | null;
  /** Lines of an `lrclib` chart left out because their words, or some of them, may be LRCLIB's. */
  withheldLines: number;
};

/** Describes lines against their originals. `as[i]` is the original that line `i` stands for. */
function describeLines(
  lines: readonly LyricLine[],
  originals: readonly LyricLine[],
  as: readonly (number | undefined)[],
  wording: (line: LyricLine, at: number) => Wording,
): LyricRows {
  const rows: LyricRows['rows'] = [];
  lines.forEach((line, i) => {
    const original = as[i];
    if (original === undefined || originals[original].text !== line.text) {
      rows.push({
        ...(original !== undefined && { as: original }),
        wording: wording(line, i),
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
  if (source.lines.length) {
    if (!isLrclibSource(source)) return null;
    // Without an ID in common the original could be another edition, whose words nobody typed.
    return original?.lines.length && isSameRecord(original, source) ? original : source;
  }
  // Finding an instrumental edition leaves the sections holding words from the one before it,
  // which is the original only if most of them are there.
  if (!original?.lines.length || !isLrclibSource(original)) return null;
  const known = new Set(original.lines.map((line) => lineHash(line.text)));
  const copied = chart.content.sections.flatMap((section) => section.lines);
  const found = copied.filter((line) => known.has(lineHash(line.text))).length;
  return found && found * 2 >= copied.length ? original : null;
}

export const withoutText = (section: Section): Section => ({ ...section, lines: [], cueIds: [] });

/** Take the words out of a chart, leaving what it takes to fetch LRCLIB's again. */
export function dehydrateChartLyrics(original: Chart): DehydratedChart {
  const chart = structuredClone(original);
  migrateChartPinnedLines(chart);
  const { source, content } = chart;
  const copied = content.sections.flatMap((section) => section.lines);
  const record = recordOf(chart);
  let kind: DehydratedChart['kind'] = 'lrclib';
  let described: ReturnType<typeof describeChart> = { lyrics: null, withheldLines: 0 };
  if (record) described = describeChart(chart, record);
  else if (!source.lines.length && !copied.length) kind = 'none';
  else {
    const write = wordingWriter([], pastLrclibLines(chart));
    if (copied.some((line) => write(line, [], 0) === null))
      described.withheldLines = source.lines.length + copied.length;
    else kind = source.provider === 'demo' ? 'demo' : 'manual';
  }

  // Every other place a chart keeps lyric text.
  delete chart.originalSource;
  delete chart.pastLyrics;
  delete chart.analysisBaseline;
  chart.workspace = null;
  chart.source = emptyLyricSource();
  content.sections = content.sections.map(withoutText);
  return { kind, chart, ...described };
}

/** The reference for a chart, whose sections keep a range only where it says all there is to say. */
function describeChart(
  chart: Chart,
  record: LyricSource,
): Pick<DehydratedChart, 'lyrics' | 'withheldLines'> {
  const { source, content, analysisBaseline } = chart;
  const known = new Set(record.lines.map((line) => line.text));
  const write = wordingWriter(
    record.lines,
    pastLrclibLines(chart).filter((line) => !known.has(line.text)),
  );
  let withheldLines = 0;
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
  const song = describeLines(source.lines, record.lines, standsFor, (line, i) => {
    const wording = write(line, standsFor, i);
    if (wording === null) withheldLines++;
    // The record's own line stands in for a withheld one. With none, no pieces mean no line.
    return wording ?? standsFor[i] ?? [];
  });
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

  const firstPlaces = (lines: readonly LyricLine[]) =>
    new Map(lines.map((line, i) => [line.id, i] as const).reverse());
  const places = firstPlaces(source.lines);
  // A copy can outlast its line in the song, and still have the ID the record gave it.
  const recordPlaces = firstPlaces(record.lines);
  const recordByText = new Map(record.lines.map((line, i) => [line.text, i] as const).reverse());
  for (const line of chart.pastLyrics ?? []) {
    if (recordPlaces.has(line.id)) continue;
    const place = recordByText.get(line.text);
    if (place !== undefined) recordPlaces.set(line.id, place);
  }
  const copies: NonNullable<LyricReference['copies']> = [];
  const recordLines = content.sections.map((section) =>
    section.lines.map((line) => {
      const place = places.get(line.id);
      return place === undefined ? recordPlaces.get(line.id) : standsFor[place];
    }),
  );
  // Sections run on from each other, so a copy with no line of the song's is still placed by them.
  const around = recordLines.flat();
  let covered = 0;
  content.sections.forEach((section, at) => {
    const first = recordLines.slice(0, at).reduce((sum, lines) => sum + lines.length, 0);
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
    const kept = section.lines.flatMap((line, i) => {
      const as = places.get(line.id);
      if (as !== undefined && source.lines[as].text === line.text) return { line, as, wording: 0 };
      const wording = write(line, around, first + i);
      if (wording === null) withheldLines++;
      const written = wording ?? recordLines[at][i];
      return written === undefined ? [] : { line, as, wording: written };
    });
    if (!kept.length) return;
    const lines = kept.map(({ line }) => line);
    const position = new Map(lines.map((line, i) => [line.id, i]));
    const pins = section.cueIds.flatMap((cue) => position.get(cue) ?? []);
    copies.push({
      section: at,
      ...describeLines(
        lines,
        source.lines,
        kept.map(({ as }) => as),
        (_, i) => kept[i].wording,
      ),
      ...(pins.length && { pins }),
    });
  });
  if (copies.length) reference.copies = copies;
  return { lyrics: reference, withheldLines };
}
