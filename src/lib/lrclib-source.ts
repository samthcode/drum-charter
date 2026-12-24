import type { Chart, LyricLine, LyricSource } from './model-core';

/** LRCLIB record IDs, as `/api/music` takes them and as charts store them. */
export const LRCLIB_ID = /^[1-9]\d{0,11}$/;
export const MAX_LRCLIB_ID = 999_999_999_999;

/** The words came from LRCLIB. Older saved versions know that only by their attribution. */
export function isLrclibSource(source: Pick<LyricSource, 'provider' | 'attribution'>): boolean {
  return (
    source.provider === 'lrclib' || /^Lyrics(?::| supplied by) LRCLIB\b/.test(source.attribution)
  );
}

/** The LRCLIB record a source came from, read from the attribution on charts older than the field. */
export function lrclibIdOf(
  source: Pick<LyricSource, 'provider' | 'attribution' | 'lrclibId'>,
): number | undefined {
  if (!isLrclibSource(source)) return undefined;
  const id = source.lrclibId ?? /^Lyrics: LRCLIB · .*\((\d+)\)$/s.exec(source.attribution)?.[1];
  return LRCLIB_ID.test(String(id)) ? Number(id) : undefined;
}

/** Whether `original` is known to be the record that `source` is, or was edited from. */
export function isSameRecord(original: LyricSource | undefined, source: LyricSource): boolean {
  const id = lrclibIdOf(source);
  return id !== undefined && original !== undefined && lrclibIdOf(original) === id;
}

export type PastLine = Pick<LyricLine, 'id' | 'text'>;
/** Three full editions, with no line the same. */
export const MAX_PAST_LYRICS = 2400;

function sectionCopyIds(content: Chart['content']): Set<string> {
  return new Set(content.sections.flatMap((section) => section.lines.map((line) => line.id)));
}

const pairKey = ({ id, text }: PastLine) => JSON.stringify([id, text]);

function uniqueLines(lines: readonly PastLine[], heldIds?: ReadonlySet<string>): PastLine[] {
  const seenPairs = new Set<string>();
  const seenText = new Set<string>();
  return lines.flatMap(({ id, text }) => {
    const pair = pairKey({ id, text });
    if (seenPairs.has(pair)) return [];
    if (seenText.has(text) && !heldIds?.has(id)) return [];
    seenPairs.add(pair);
    seenText.add(text);
    return { id, text };
  });
}

/**
 * LRCLIB lines a chart's section copies may still hold from before its present lyrics. Finding new
 * lyrics leaves the copies alone, and `originalSource` stays at the first edition, so the ones in
 * between are only known from `pastLyrics`.
 *
 * A chart that changed edition before `pastLyrics` was kept cannot say where a copy's words came
 * from. There, any line that is neither the song's nor the first edition's counts as LRCLIB's.
 */
export function pastLrclibLines(
  chart: Pick<Chart, 'source' | 'originalSource' | 'pastLyrics' | 'content'>,
): PastLine[] {
  const { source, originalSource: original, pastLyrics, content } = chart;
  const first = original && isLrclibSource(original) ? original.lines : [];
  const lines: PastLine[] = [...(pastLyrics ?? []), ...first];
  if (!pastLyrics && isLrclibSource(source)) {
    const changed = original ? !isSameRecord(original, source) : !source.lines.length;
    const old = source.lrclibId === undefined;
    const known = [...source.lines, ...first];
    const ids = new Set(known.map((line) => line.id));
    const pairs = new Set(known.map(pairKey));
    for (const section of content.sections) {
      // An old chart may have changed edition too, but most have not. Typed lines have no time,
      // and join a passage that is otherwise the song's.
      const typed = section.lines.some((line) => ids.has(line.id));
      for (const line of section.lines) {
        const fromChanged = changed && !pairs.has(pairKey(line));
        const fromOld = old && !ids.has(line.id) && (line.time !== null || !typed);
        if (fromChanged || fromOld) lines.push(line);
      }
    }
  }
  return uniqueLines(lines, sectionCopyIds(content));
}

/** The LRCLIB lines section copies may hold once `source` is replaced or edited. */
export function leavingLrclibLines(chart: Chart): PastLine[] {
  const { source, originalSource } = chart;
  // Where the untouched record is known, only its lines are LRCLIB's: the rest were typed.
  const present =
    isLrclibSource(source) && !isSameRecord(originalSource, source) ? source.lines : [];
  return uniqueLines([...pastLrclibLines(chart), ...present], sectionCopyIds(chart.content));
}

/**
 * What to keep of `lines` as `pastLyrics`: those the song no longer has (or whose ID a section
 * copy still holds), while any section still holds words that the song does not.
 */
export function keptPastLines(
  { source, content }: Pick<Chart, 'source' | 'content'>,
  lines: readonly PastLine[],
): PastLine[] {
  const heldIds = sectionCopyIds(content);
  const present = new Set(source.lines.map((line) => line.text));
  const sourceIds = new Set(source.lines.map((line) => line.id));
  const copied = uniqueLines(
    content.sections.flatMap((section) => section.lines),
    heldIds,
  ).filter((line) => !present.has(line.text));
  const past = uniqueLines(lines, heldIds).filter((line) =>
    copied.length
      ? !present.has(line.text) || heldIds.has(line.id)
      : heldIds.has(line.id) && !sourceIds.has(line.id),
  );
  if (!past.length || past.length <= MAX_PAST_LYRICS) return past;
  // Past the limit, lines that can be seen in a copy matter most, then the latest.
  const isHeld = ({ id, text }: PastLine) =>
    copied.some((copy) => copy.id === id || copy.text.includes(text) || text.includes(copy.text));
  const held = new Set(past.filter(isHeld));
  const rest = past.filter((line) => !held.has(line)).reverse();
  return [...held, ...rest].slice(0, MAX_PAST_LYRICS);
}
