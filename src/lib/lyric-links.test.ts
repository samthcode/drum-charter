import { describe, expect, it } from 'vitest';
import { ChartSchema, newChart, newSection, type Chart, type Section } from './model';
import { parseLyrics } from './sectioning';
import {
  cueLyrics,
  copySourceLines,
  editLyricCopy,
  editLyricCopyLine,
  lyricCopyText,
  toggleLyricCue,
} from './lyric-links';
import { remapLyricsAndCues } from './cut';

function copyIntoSection(chart: Chart, section: Section, ids: readonly string[]) {
  const selected = new Set(ids);
  section.lines = copySourceLines(chart.source, ids);
  section.cueIds = section.cueIds.filter((id) => selected.has(id));
  section.boundaryLocked = true;
}

function applyCopyEdit(section: Section, raw: string) {
  const edited = editLyricCopy(section, raw);
  section.lines = edited.lines;
  section.cueIds = edited.cueIds;
}

function fixture() {
  const chart = newChart(
    'song',
    parseLyrics('[Chorus]\nWe drive into the morning\nKeep the rhythm moving on'),
  );
  const first = newSection('Chorus 1', 'chorus');
  const second = newSection('Chorus 2', 'chorus');
  chart.content.sections = [first, second];
  copyIntoSection(
    chart,
    first,
    chart.source.lines.map((line) => line.id),
  );
  copyIntoSection(
    chart,
    second,
    chart.source.lines.map((line) => line.id),
  );
  return { chart, first, second };
}

describe('independent section lyric copies', () => {
  it('edits individual copy rows and retains their cue identity when adding lines before them', () => {
    const { chart, first, second } = fixture();
    const source = structuredClone(chart.source),
      sibling = structuredClone(second);
    const original = structuredClone(first);
    const line = first.lines[0];
    first.cueIds = [line.id];
    const draft = editLyricCopyLine(first, line.id, `A pickup\n${line.text}`);
    expect(draft.lines[1].id).toBe(line.id);
    expect(draft.lines[0].id).not.toBe(line.id);
    expect(draft.cueIds).toEqual([line.id]);
    const changed = editLyricCopyLine(draft, line.id, 'A corrected cue');
    expect(changed.lines[1].id).toBe(line.id);
    expect(changed.cueIds).toEqual([line.id]);
    expect(editLyricCopy(changed, lyricCopyText(changed.lines)).cueIds).toEqual([line.id]);
    expect(first.lines).toEqual(original.lines);
    expect(chart.source).toEqual(source);
    expect(second).toEqual(sibling);
    expect(() => editLyricCopyLine(first, line.id, 'x'.repeat(5001))).toThrow('5,000');
  });
  it('treats local text literally and retains timing only on unchanged lines', () => {
    const { first } = fixture();
    first.lines[0].time = 12;
    const edited = editLyricCopy(first, '[Chorus]\nWe drive into the morning\n[00:18] A local cue');
    expect(edited.lines.map((line) => line.text)).toEqual([
      '[Chorus]',
      'We drive into the morning',
      '[00:18] A local cue',
    ]);
    expect(edited.lines[1].time).toBe(12);
    expect(edited.lines[2].time).toBeNull();
    expect(first.lines).toHaveLength(2);
    expect(() => editLyricCopy(first, 'x'.repeat(5001))).toThrow('5,000');
    expect(() =>
      editLyricCopy(first, Array.from({ length: 801 }, () => 'line').join('\n')),
    ).toThrow('800');
  });
  it('toggles several pinned lines independently and preserves them through edits', () => {
    const { first } = fixture();
    const [a, b] = first.lines.map((line) => line.id);
    toggleLyricCue(first, a);
    toggleLyricCue(first, b);
    expect(first.cueIds).toEqual([a, b]);
    const draft = editLyricCopy(
      first,
      'A count-in\nWe drive into the morning\nKeep the rhythm moving on',
    );
    expect(draft.cueIds).toEqual([a, b]);
    toggleLyricCue(draft, a);
    expect(draft.cueIds).toEqual([b]);
    expect(first.cueIds).toEqual([a, b]);
  });
  it('copies ranges across source boundaries in song order and retains stanza breaks', () => {
    const source = parseLyrics('[Verse]\nOne\nTwo\n\n[Chorus]\nThree\nFour');
    const copy = copySourceLines(source, [source.lines[2].id, source.lines[1].id]);
    expect(lyricCopyText(copy)).toBe('Two\n\nThree');
    copy[0].text = 'Local edit';
    expect(source.lines[1].text).toBe('Two');
  });
  it('copies source lines by value into separate occurrences', () => {
    const { chart, first, second } = fixture();
    const source = structuredClone(chart.source);
    first.lines[0].text = 'A local performance change';
    expect(chart.source).toEqual(source);
    expect(second.lines[0].text).toBe('We drive into the morning');
    expect(first.lines[0]).not.toBe(chart.source.lines[0]);
    expect(first.lines[0]).not.toBe(second.lines[0]);
  });
  it('edits one section without changing source, original text, other sections or saved snapshots', () => {
    const { chart, first, second } = fixture();
    chart.originalSource = structuredClone(chart.source);
    const source = structuredClone(chart.source),
      original = structuredClone(chart.originalSource);
    const other = structuredClone(second),
      snapshot = structuredClone(chart.content);
    toggleLyricCue(first, first.lines[1].id);
    applyCopyEdit(first, 'We drive into the sunrise\nKeep the rhythm moving on');
    expect(first.lines[0].text).toBe('We drive into the sunrise');
    expect(chart.source).toEqual(source);
    expect(chart.originalSource).toEqual(original);
    expect(second).toEqual(other);
    expect(snapshot.sections[0].lines[0].text).toBe('We drive into the morning');
    expect(cueLyrics(first).map((line) => line.text)).toEqual(['Keep the rhythm moving on']);
  });
  it('retains the pinned occurrence when lines are inserted above it', () => {
    const { chart, first } = fixture();
    const pinned = first.lines[1].id;
    toggleLyricCue(first, pinned);
    applyCopyEdit(first, 'Take a breath\nWe drive into the morning\nKeep the rhythm moving on');
    expect(first.cueIds).toEqual([pinned]);
    expect(cueLyrics(first)[0].text).toBe('Keep the rhythm moving on');
    expect(first.lines[2].id).toBe(pinned);
    expect(chart.source.lines).toHaveLength(2);
  });
  it('updates an edited cue locally and removes a deleted cue without pinning another line', () => {
    const { chart, first } = fixture();
    toggleLyricCue(first, first.lines[0].id);
    applyCopyEdit(first, 'We drive into the sunrise\nKeep the rhythm moving on');
    expect(cueLyrics(first)[0].text).toBe('We drive into the sunrise');
    applyCopyEdit(first, 'Keep the rhythm moving on');
    expect(first.cueIds).toEqual([]);
    expect(chart.source.lines[0].text).toBe('We drive into the morning');
  });
  it('lets repeated choruses pin different cues even when copied from the same passage', () => {
    const { chart, first, second } = fixture();
    toggleLyricCue(first, first.lines[0].id);
    toggleLyricCue(second, second.lines[1].id);
    expect(cueLyrics(first)[0].text).toBe('We drive into the morning');
    expect(cueLyrics(second)[0].text).toBe('Keep the rhythm moving on');
    expect(chart.source.lines).toHaveLength(2);
  });
  it('changes main song lyrics without silently refreshing section copies', () => {
    const { chart, first, second } = fixture();
    applyCopyEdit(first, 'Our local chorus');
    const local = structuredClone(first),
      other = structuredClone(second),
      oldSource = structuredClone(chart.source);
    remapLyricsAndCues(chart, parseLyrics('A different source edition'));
    expect(first).toEqual(local);
    expect(second).toEqual(other);
    expect(chart.originalSource).toEqual(oldSource);
    expect(chart.source.lines[0].text).toBe('A different source edition');
  });
  it('refreshes only the explicitly chosen section and remains a valid v1 chart', () => {
    const { chart, first, second } = fixture();
    applyCopyEdit(first, 'Local ending');
    const other = structuredClone(second);
    copyIntoSection(chart, first, [chart.source.lines[1].id]);
    expect(first.lines.map((line) => line.text)).toEqual(['Keep the rhythm moving on']);
    expect(second).toEqual(other);
    expect(ChartSchema.parse(chart)).toEqual(chart);
  });
  it('rejects missing source IDs atomically', () => {
    const { chart, first } = fixture();
    const previous = structuredClone(first);
    expect(() => copyIntoSection(chart, first, ['not-in-the-source'])).toThrow('changed');
    expect(first).toEqual(previous);
  });
});
