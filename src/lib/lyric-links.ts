import { uid, type Chart, type LyricLine, type LyricSource, type Section } from './model';
import { MAX_LYRIC_CHARACTERS, MAX_LYRIC_LINES } from './sectioning';

export function cueLyrics(section: Section): LyricLine[] {
  const selected = new Set(section.cueIds);
  return section.lines.filter((line) => selected.has(line.id));
}

export function toggleLyricCue(section: Section, lineId: string): void {
  if (!section.lines.some((line) => line.id === lineId)) return;
  section.cueIds = section.cueIds.includes(lineId)
    ? section.cueIds.filter((id) => id !== lineId)
    : [...section.cueIds, lineId];
}

export function copySourceLines(source: LyricSource, ids: readonly string[]): LyricLine[] {
  const selected = new Set(ids);
  const lines = source.lines.filter((line) => selected.has(line.id));
  if (lines.length !== selected.size)
    throw new Error('Some selected lyrics have changed. Choose them again.');
  return structuredClone(lines);
}

export function lyricCopyText(lines: readonly LyricLine[]): string {
  return lines
    .map(
      (line, index) =>
        `${index && line.stanza !== lines[index - 1].stanza ? '\n' : ''}${line.text}`,
    )
    .join('\n');
}

/** Copy source lines into one occurrence. Never retain shared mutable line objects. */
export function linkSectionLyrics(chart: Chart, sectionId: string, ids: readonly string[]): void {
  const section = chart.content.sections.find((item) => item.id === sectionId);
  if (!section) throw new Error('This section is no longer available.');
  const selected = new Set(ids);
  section.lines = copySourceLines(chart.source, ids);
  section.cueIds = section.cueIds.filter((id) => selected.has(id));
  section.boundaryLocked = true;
}

/** A bounded text diff keeps cues on their own occurrence when lines are inserted or removed. */
function editedLines(before: readonly LyricLine[], after: readonly LyricLine[]): LyricLine[] {
  const beforeCount = new Map<string, number>();
  const afterCount = new Map<string, number>();
  before.forEach((line) => beforeCount.set(line.text, (beforeCount.get(line.text) ?? 0) + 1));
  after.forEach((line) => afterCount.set(line.text, (afterCount.get(line.text) ?? 0) + 1));
  const uncertainRepeat = (text: string) =>
    Math.max(beforeCount.get(text) ?? 0, afterCount.get(text) ?? 0) > 1 &&
    beforeCount.get(text) !== afterCount.get(text);
  const width = after.length + 1;
  const table = new Uint16Array((before.length + 1) * width);
  for (let i = before.length - 1; i >= 0; i--)
    for (let j = after.length - 1; j >= 0; j--)
      table[i * width + j] =
        before[i].text === after[j].text && !uncertainRepeat(before[i].text)
          ? 1 + table[(i + 1) * width + j + 1]
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
  const anchors: [number, number][] = [[-1, -1]];
  let i = 0,
    j = 0;
  while (i < before.length && j < after.length) {
    if (before[i].text === after[j].text && !uncertainRepeat(before[i].text)) {
      anchors.push([i++, j++]);
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) i++;
    else j++;
  }
  anchors.push([before.length, after.length]);
  const identities = new Map<number, string>();
  for (let at = 1; at < anchors.length; at++) {
    const [leftOld, leftNew] = anchors[at - 1];
    const [rightOld, rightNew] = anchors[at];
    if (rightOld < before.length) identities.set(rightNew, before[rightOld].id);
    if (rightOld - leftOld === rightNew - leftNew)
      for (let k = 1; k < rightOld - leftOld; k++)
        identities.set(leftNew + k, before[leftOld + k].id);
  }
  return after.map((line, index) => ({ ...line, id: identities.get(index) ?? `lyric-${uid()}` }));
}

/** Edit only the arrangement's section copy. Source text and other copies stay unchanged. */
export function editSectionLyrics(chart: Chart, sectionId: string, raw: string): void {
  const section = chart.content.sections.find((item) => item.id === sectionId);
  if (!section) throw new Error('This section is no longer available.');
  const edited = editLyricCopy(section, raw);
  section.lines = edited.lines;
  section.cueIds = edited.cueIds;
}

/** Build a local draft; canceling it cannot mutate the chart. */
export function editLyricCopy(section: Section, raw: string): Section {
  if (raw.length > MAX_LYRIC_CHARACTERS)
    throw new Error('Please use section lyrics shorter than 60,000 characters.');
  const parsed: LyricLine[] = [];
  let stanza = 0;
  for (const text of raw.replace(/\r\n?/g, '\n').split('\n')) {
    if (!text.trim()) {
      stanza++;
      continue;
    }
    if (text.length > 5000) throw new Error('Use lyric lines shorter than 5,000 characters.');
    parsed.push({ id: `draft-${parsed.length}`, text, stanza, time: null });
  }
  if (parsed.length > MAX_LYRIC_LINES) throw new Error('Use at most 800 lyric lines per section.');
  const before = new Map(section.lines.map((line) => [line.id, line]));
  const lines = editedLines(section.lines, parsed).map((line) => {
    const original = before.get(line.id);
    return original?.text === line.text ? { ...line, time: original.time } : line;
  });
  const retained = new Set(lines.map((line) => line.id));
  return { ...section, lines, cueIds: section.cueIds.filter((id) => retained.has(id)) };
}

/** Edit an identified draft row, including pasted/new lyric lines, without losing its cue. */
export function editLyricCopyLine(section: Section, lineId: string, text: string): Section {
  const index = section.lines.findIndex((line) => line.id === lineId);
  if (index < 0) throw new Error('This lyric line is no longer in the copy.');
  const original = section.lines[index];
  const pieces = text.replace(/\r\n?/g, '\n').split('\n');
  const retained = Math.max(
    0,
    pieces.findIndex((piece) => piece === original.text),
  );
  const replacements = pieces.map((piece, at) => ({
    id: at === retained ? original.id : `lyric-${uid()}`,
    text: piece,
    stanza: original.stanza,
    time: at === retained && piece === original.text ? original.time : null,
  }));
  const lines = [
    ...section.lines.slice(0, index),
    ...replacements,
    ...section.lines.slice(index + 1),
  ];
  if (lines.length > MAX_LYRIC_LINES) throw new Error('Use at most 800 lyric lines per section.');
  if (pieces.some((piece) => piece.length > 5000))
    throw new Error('Use lyric lines shorter than 5,000 characters.');
  if (lyricCopyText(lines).length > MAX_LYRIC_CHARACTERS)
    throw new Error('Please use section lyrics shorter than 60,000 characters.');
  return { ...section, lines };
}

/** Source editing does not silently refresh arrangement-specific section copies. */
export function replaceSongLyrics(chart: Chart, parsed: LyricSource): void {
  const old = chart.source;
  chart.originalSource ??= structuredClone(old);
  chart.source = {
    ...parsed,
    lines: editedLines(old.lines, parsed.lines),
    permitted: old.permitted || parsed.permitted,
    attribution: old.attribution || parsed.attribution,
    url: old.url || parsed.url,
  };
}
