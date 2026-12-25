import { describe, expect, it } from 'vitest';
import {
  addSection,
  canMerge,
  duplicateSection,
  linesBefore,
  mergeWithNext,
  moveSection,
  removeSection,
  splitSection,
  unplacedTempo,
} from './arrange';
import { sectionBars } from './bar-count';
import { newChart, newSection, type Chart, type Section } from './model-core';
import { sectionTimings } from './section-tempo';
import { ChartSchema } from './model';

/** Four lines a section, two seconds a line: at 120 in 4/4 each line is a bar. */
function chart(...names: string[]): Chart {
  const lines = names.flatMap((name, s) =>
    [0, 1, 2, 3].map((i) => ({
      id: `${name}${i}`,
      text: `${name} line ${i + 1}`,
      stanza: s,
      time: (s * 4 + i) * 2,
    })),
  );
  const made = newChart('song', {
    raw: lines.map((line) => line.text).join('\n'),
    lines,
    markers: [],
    provider: 'manual',
    attribution: '',
    url: '',
    permitted: true,
    warnings: [],
  });
  made.content.bpm = 120;
  made.content.sections = names.map((name, s) => ({
    ...newSection(name, 'verse', structuredClone(lines.slice(s * 4, s * 4 + 4))),
    id: name,
    titleMode: 'custom' as const,
    lyricRange: { start: s * 4, end: s * 4 + 4 },
    bars: 4,
    barsAuto: false,
  }));
  return made;
}
const section = (made: Chart, id: string) => made.content.sections.find((s) => s.id === id)!;
const order = (made: Chart) => made.content.sections.map((s) => s.id);
const words = (made: Chart) =>
  made.content.sections.flatMap((s) => s.lines.map((line) => line.id)).join();
const tempos = (made: Chart, ids: string[]) => {
  const { sections, bpm, meter, tempoUnit } = made.content;
  const timings = sectionTimings(sections, bpm, meter, tempoUnit);
  return ids.map((id) => timings.get(id)!.runs[0].bpm);
};
const empty = (extra: Partial<Section> = {}) => ({
  ...newSection('Break', 'instrumental'),
  ...extra,
});

describe('arranging sections', () => {
  it('moves details past a sung section and leaves the words in song order', () => {
    const made = chart('A', 'B', 'C');
    const before = words(made);
    section(made, 'B').notes = 'Rim';
    expect(moveSection(made, 'B', 'up')).toBe(true);
    expect(order(made)).toEqual(['B', 'A', 'C']);
    expect(section(made, 'B')).toMatchObject({ notes: 'Rim', lyricRange: { start: 0, end: 4 } });
    expect(words(made)).toBe(before);
    expect(moveSection(made, 'B', 'up')).toBe(false);
    ChartSchema.parse(made);
  });

  it('moves a break or a cue past anything without touching words', () => {
    const made = chart('A', 'B');
    const rest = empty({ id: 'rest', lyricRange: { start: 4, end: 4 } });
    made.content.sections.splice(1, 0, rest, { ...empty({ id: 'cue' }), cue: true });
    moveSection(made, 'rest', 'down');
    moveSection(made, 'rest', 'down');
    expect(order(made)).toEqual(['A', 'cue', 'B', 'rest']);
    expect(section(made, 'rest').lyricRange).toEqual({ start: 8, end: 8 });
    expect(section(made, 'B').lines).toHaveLength(4);
  });

  it('duplicates the details under new identities, without the words', () => {
    const made = chart('A', 'B');
    Object.assign(section(made, 'A'), {
      notes: 'Open hats',
      changes: [{ id: 'x', bar: 3, bpm: 130, meter: '', note: '' }],
    });
    const id = duplicateSection(made, 'A')!;
    expect(order(made)).toEqual(['A', id, 'B']);
    expect(section(made, id)).toMatchObject({ notes: 'Open hats', bars: 4, lines: [] });
    expect(section(made, id).changes[0].id).not.toBe('x');
    expect(sectionBars(section(made, 'B'))).toBe(4);
  });

  it('splits by bars, giving each half the lines sung in it', () => {
    const made = chart('A', 'B');
    const before = words(made);
    Object.assign(section(made, 'A'), {
      bpm: 60,
      bpmScope: 'section',
      changes: [{ id: 'x', bar: 4, bpm: null, meter: '3/4', note: 'Short bar' }],
    });
    section(made, 'A').bpm = 120;
    expect(linesBefore(made, 'A', 3)).toBe(3);
    const id = splitSection(made, 'A', 3)!;
    expect([section(made, 'A').bars, section(made, id).bars]).toEqual([3, 1]);
    expect(section(made, id)).toMatchObject({
      bpm: 120,
      bpmScope: 'section',
      meter: '3/4',
      notes: 'Short bar',
    });
    expect(section(made, id).lines.map((line) => line.id)).toEqual(['A3']);
    expect(words(made)).toBe(before);
    expect(splitSection(made, id, 1)).toBeNull();
    ChartSchema.parse(made);
  });

  it('merges bars, words and notes, and keeps a tempo change where it was', () => {
    const made = chart('A', 'B', 'C');
    const before = words(made);
    Object.assign(section(made, 'A'), { notes: 'Rim' });
    Object.assign(section(made, 'B'), { notes: 'Open hats', bpm: 100, bpmScope: 'section' });
    expect(mergeWithNext(made, 'A')).toBe(true);
    expect(order(made)).toEqual(['A', 'C']);
    expect(section(made, 'A')).toMatchObject({
      bars: 8,
      notes: 'Rim\nOpen hats',
      lyricRange: { start: 0, end: 8 },
      changes: [{ bar: 5, bpm: 100 }],
    });
    expect(words(made)).toBe(before);
    expect(tempos(made, ['A', 'C'])).toEqual([120, 120]);
  });

  it('keeps words edited in a section when it is merged or split', () => {
    for (const edited of ['A', 'B']) {
      const made = chart('A', 'B');
      section(made, edited).lines[0].text = 'My own words';
      delete section(made, edited).lyricRange;
      const both = made.content.sections.flatMap((s) => s.lines.map((line) => line.text));
      mergeWithNext(made, 'A');
      expect(section(made, 'A').lines.map((line) => line.text)).toEqual(both);
      const half = splitSection(made, 'A', 3)!;
      expect(
        [section(made, 'A'), section(made, half)].flatMap((s) => s.lines.map((l) => l.text)),
      ).toEqual(both);
      expect(made.source.lines.map((line) => line.text)).not.toContain('My own words');
    }
  });

  it('merges written counts without losing a total it knew', () => {
    const made = chart('A', 'B');
    Object.assign(section(made, 'A'), { bars: 8, expression: '4 x 2' });
    Object.assign(section(made, 'B'), { bars: 8 });
    mergeWithNext(made, 'A');
    expect(sectionBars(section(made, 'A'))).toBe(16);
  });

  it('does not wake a change left past the end, but keeps its note', () => {
    const made = chart('A', 'B');
    section(made, 'A').changes = [{ id: 'x', bar: 6, bpm: 60, meter: '3/4', note: 'Half-time' }];
    mergeWithNext(made, 'A');
    expect(section(made, 'A')).toMatchObject({ bars: 8, changes: [], notes: 'Half-time' });
  });

  it('refuses a merge too big to keep whole', () => {
    const made = chart('A', 'B');
    for (const id of ['A', 'B']) section(made, id).notes = id.repeat(6000);
    const before = structuredClone(made);
    expect(canMerge(section(made, 'A'), section(made, 'B'))).toBe(false);
    expect(mergeWithNext(made, 'A')).toBe(false);
    expect(made).toEqual(before);
  });

  it('says which tempo a merge had nowhere to put', () => {
    const made = chart('A', 'B', 'C');
    section(made, 'A').bars = null;
    Object.assign(section(made, 'B'), { bpm: 90, bpmScope: 'following' });
    expect(unplacedTempo(made, 'A')).toMatchObject({ bpm: 90 });
    mergeWithNext(made, 'A');
    expect(tempos(made, ['A', 'C'])).toEqual([120, 90]);
  });

  it('moves a section past others without changing how they play', () => {
    const made = chart('A', 'B', 'C', 'D');
    Object.assign(section(made, 'A'), { bpm: 90, bpmScope: 'following' });
    Object.assign(section(made, 'B'), { bpm: 140, bpmScope: 'following' });
    moveSection(made, 'A', 'down');
    expect(tempos(made, ['A', 'B', 'C', 'D'])).toEqual([90, 140, 140, 140]);
  });

  it('keeps a tempo past a section with one of its own', () => {
    const made = chart('A', 'B', 'C');
    Object.assign(section(made, 'A'), { bpm: 140, bpmScope: 'following' });
    Object.assign(section(made, 'B'), { bpm: 90, bpmScope: 'section' });
    removeSection(made, 'A');
    expect(tempos(made, ['B', 'C'])).toEqual([90, 140]);
  });

  it('starts a duplicate where the original started', () => {
    const made = chart('A', 'B');
    Object.assign(section(made, 'A'), {
      bpm: 60,
      bpmScope: 'following',
      changes: [{ id: 'x', bar: 2, bpm: 77, meter: '', note: '' }],
    });
    const copy = duplicateSection(made, 'A')!;
    expect(tempos(made, ['A', copy, 'B'])).toEqual([60, 60, 77]);
  });

  it('never turns an unknown count into a total', () => {
    const made = chart('A', 'B');
    Object.assign(section(made, 'B'), { bars: null });
    mergeWithNext(made, 'A');
    expect(section(made, 'A').expression).toBe('4 + ?');
    expect(sectionBars(section(made, 'A'))).toBeNull();
  });

  it('deletes a section without slowing the ones after it', () => {
    const made = chart('A', 'B', 'C');
    Object.assign(section(made, 'B'), { bpm: 90, bpmScope: 'following' });
    removeSection(made, 'B');
    expect(order(made)).toEqual(['A', 'C']);
    expect(tempos(made, ['A', 'C'])).toEqual([120, 90]);
    expect(section(made, 'C').lines[0].id).toBe('C0');
    expect(made.source.lines).toHaveLength(12);
  });

  it('adds a blank section on either side', () => {
    const made = chart('A', 'B');
    const above = addSection(made, 'B', 'above')!;
    expect(order(made)).toEqual(['A', above, 'B']);
  });
});
