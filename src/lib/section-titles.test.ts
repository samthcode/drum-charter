import { describe, expect, it } from 'vitest';
import {
  enableLegacyAutomaticTitles,
  newSection,
  resolveSectionTitles,
  roleLabel,
  setSectionCustomTitle,
  setSectionRole,
  SectionSchema,
} from './model';
import { buildRenderDocument, serializeDocument } from './render';
import { newChart, newSong } from './model';

describe('automatic section titles', () => {
  it('numbers occurrences by type, including custom-titled sections, in current order', () => {
    const intro = newSection('Intro', 'intro');
    const first = newSection('Chorus', 'chorus');
    const second = newSection('Chorus', 'chorus');
    const last = newSection('Verse', 'verse');
    setSectionCustomTitle(first, 'Big refrain');
    const sections = [intro, first, second, last];
    expect(resolveSectionTitles(sections).map((s) => s.name)).toEqual([
      'Intro',
      'Big refrain',
      'Chorus 2',
      'Verse 1',
    ]);
    expect(resolveSectionTitles([intro, second, first, last]).map((s) => s.name)).toEqual([
      'Intro',
      'Chorus 1',
      'Big refrain',
      'Verse 1',
    ]);
    expect(resolveSectionTitles([intro, second, last]).map((s) => s.name)).toEqual([
      'Intro',
      'Chorus 1',
      'Verse 1',
    ]);
    expect(second.name).toBe('Chorus');
  });
  it('updates with type changes, duplicate types, and confirmed candidates', () => {
    const first = newSection('Intro', 'intro');
    const second = { ...newSection('Intro?', 'intro'), candidate: true };
    expect(resolveSectionTitles([first, second]).map((s) => s.name)).toEqual(['Intro', 'Intro?']);
    second.candidate = false;
    expect(resolveSectionTitles([first, second]).map((s) => s.name)).toEqual([
      'Intro 1',
      'Intro 2',
    ]);
    setSectionRole(first, 'chorus');
    expect(resolveSectionTitles([first, second]).map((s) => s.name)).toEqual(['Chorus 1', 'Intro']);
    setSectionCustomTitle(first, 'Final hit');
    setSectionRole(first, 'bridge');
    expect(resolveSectionTitles([first, second])[0].name).toBe('Final hit');
    setSectionCustomTitle(first, '');
    expect(resolveSectionTitles([first, second])[0].name).toBe('Bridge');
  });
  it('preserves old saved titles and only converts legacy standard titles when changing type', () => {
    const old = { ...newSection('Chorus 7', 'chorus'), titleMode: undefined };
    const custom = { ...newSection('Big finish', 'chorus'), titleMode: undefined };
    expect(SectionSchema.parse(old).titleMode).toBeUndefined();
    expect(resolveSectionTitles([old, custom]).map((s) => s.name)).toEqual([
      'Chorus 7',
      'Big finish',
    ]);
    const snapshot = structuredClone([old, custom]);
    enableLegacyAutomaticTitles([old, custom]);
    expect(resolveSectionTitles([old, custom]).map((s) => s.name)).toEqual([
      'Chorus 1',
      'Big finish',
    ]);
    expect(resolveSectionTitles(snapshot).map((s) => s.name)).toEqual(['Chorus 7', 'Big finish']);
    setSectionRole(old, 'verse');
    setSectionRole(custom, 'verse');
    expect(resolveSectionTitles([old, custom]).map((s) => s.name)).toEqual([
      'Verse 1',
      'Big finish',
    ]);
  });
  it('treats re-intros as a distinct type with automatic titles and occurrence numbering', () => {
    const intro = newSection('Intro', 'intro');
    const first = newSection('Re-Intro', 're-intro');
    const second = newSection('Re-Intro', 're-intro');
    expect(roleLabel('re-intro')).toBe('Re-Intro');
    expect(SectionSchema.parse(first).role).toBe('re-intro');
    expect(resolveSectionTitles([intro, first]).map((s) => s.name)).toEqual(['Intro', 'Re-Intro']);
    expect(resolveSectionTitles([intro, first, second]).map((s) => s.name)).toEqual([
      'Intro',
      'Re-Intro 1',
      'Re-Intro 2',
    ]);
    setSectionCustomTitle(first, 'Back to the opening groove');
    expect(resolveSectionTitles([intro, first, second]).map((s) => s.name)).toEqual([
      'Intro',
      'Back to the opening groove',
      'Re-Intro 2',
    ]);
    setSectionRole(intro, 're-intro');
    expect(resolveSectionTitles([intro, second]).map((s) => s.name)).toEqual([
      'Re-Intro 1',
      'Re-Intro 2',
    ]);
  });
  it('retains re-intro titles in frozen rendering and text exports', () => {
    const song = newSong('Test');
    const chart = newChart(song.id);
    chart.content.sections = [newSection('Re-Intro', 're-intro')];
    const saved = structuredClone(chart.content);
    setSectionRole(chart.content.sections[0], 'intro');
    const document = buildRenderDocument(song, saved);
    expect(document.sections[0].title).toBe('Re-Intro');
    expect(serializeDocument(document, false)).toContain('Re-Intro');
    expect(serializeDocument(document, true)).toContain('## Re\\-Intro');
  });
  it('renders snapshot titles from the frozen section order', () => {
    const song = newSong('Test', 'Artist');
    const chart = newChart(song.id);
    chart.content.sections = [newSection('Chorus', 'chorus'), newSection('Chorus', 'chorus')];
    const saved = structuredClone(chart.content);
    chart.content.sections.reverse();
    setSectionRole(chart.content.sections[0], 'verse');
    expect(buildRenderDocument(song, saved).sections.map((s) => s.title)).toEqual([
      'Chorus 1',
      'Chorus 2',
    ]);
    expect(buildRenderDocument(song, chart.content).sections.map((s) => s.title)).toEqual([
      'Verse 1',
      'Chorus 1',
    ]);
  });
});
