import { describe, expect, it } from 'vitest';
import {
  ChartSchema,
  newChart,
  newSection,
  newSong,
  resolveSectionTitles,
  SectionSchema,
  sourceAnalysisKey,
} from './model';
import { parseLyrics } from './sectioning';
import { buildRenderDocument } from './render';
import {
  CUSTOM_CURRENT_VALUE,
  SHEET_ROLES,
  applyBarText,
  applyCue,
  applyLineDetail,
  applyNoteText,
  applySheetRole,
  barText,
  blankSheetLine,
  cycleHighlight,
  insertSheetLine,
  nextSheetHighlight,
  sheetHighlight,
  groupMarks,
  lineDetail,
  noteText,
  pillLabel,
  preferredView,
  sheetDisplayRole,
  sheetLabel,
  sheetTypeOptions,
  showAutoDetect,
  toggleGroupWithPrevious,
} from './sheet';

describe('chart sheet lines', () => {
  it('cycles every highlight and returns to an unannotated section', () => {
    expect(nextSheetHighlight(undefined)).toBe('purple');
    expect(nextSheetHighlight('purple')).toBe('amber');
    expect(nextSheetHighlight('amber')).toBe('crimson');
    expect(nextSheetHighlight('crimson')).toBe('none');
    expect(nextSheetHighlight('none')).toBe('purple');
  });

  it('inserts on either side without changing existing occurrences or hidden candidates', () => {
    const first = blankSheetLine(),
      hidden = blankSheetLine(),
      last = blankSheetLine();
    hidden.candidate = true;
    const sections = [first, hidden, last];
    const above = insertSheetLine(sections, last.id, 'above');
    const below = insertSheetLine(sections, first.id, 'below');
    expect(sections).toEqual([first, below, hidden, above, last]);
    expect(new Set(sections.map((section) => section.id)).size).toBe(5);
    expect(insertSheetLine(Array.from({ length: 300 }, () => blankSheetLine()))).toBeNull();
  });

  it('keeps cue phrases in notes when changing back to a section', () => {
    const section = blankSheetLine();
    applySheetRole(section, 'chorus');
    applyBarText(section, '16');
    applyNoteText(section, 'Stop on one');
    applyCue(section);
    expect(noteText(section)).toBe('Stop on one');
    expect(barText(section)).toBe('');
    applySheetRole(section, 'verse');
    expect(noteText(section)).toBe('Stop on one');
    expect(barText(section)).toBe('');
    expect(section.cue).toBeUndefined();
  });

  it('keeps large numeric entries as valid freeform expressions', () => {
    const section = blankSheetLine();
    applyBarText(section, '1234');
    expect(barText(section)).toBe('1234');
    expect(SectionSchema.parse(section).expression).toBe('1234');
  });

  it('retains long performance notes when changing to a cue', () => {
    const section = blankSheetLine();
    section.notes = 'Keep this performance note. '.repeat(30);
    const notes = section.notes.trim();
    applyCue(section);
    expect(noteText(SectionSchema.parse(section))).toBe(notes);
    applySheetRole(section, 'verse');
    expect(noteText(SectionSchema.parse(section))).toBe(notes);
  });
  it('shows legacy bars and notes without new fields', () => {
    const section = newSection('Chorus', 'chorus');
    section.bars = 8;
    section.notes = 'Open hats. Build into the last two bars.';
    const parsed = SectionSchema.parse(JSON.parse(JSON.stringify(section)));
    expect(parsed.expression).toBeUndefined();
    expect(parsed.cue).toBeUndefined();
    expect(parsed.highlight).toBeUndefined();
    expect(lineDetail(parsed)).toBe('8 Open hats. Build into the last two bars.');
    expect(pillLabel(parsed, 'Chorus 1')).toBe('Chorus 1');
  });

  it('keeps a plain bar count on the existing bars field', () => {
    const section = newSection('Intro', 'intro');
    section.bars = 4;
    section.notes = 'Count it';
    applyLineDetail(section, '8');
    expect(section.bars).toBe(8);
    expect(section.expression).toBeUndefined();
    expect(section.notes).toBe('');
    expect(lineDetail(section)).toBe('8');
  });

  it('stores freeform expressions without dropping the previous count or note', () => {
    const section = newSection('Verse', 'verse');
    section.bars = 8;
    section.notes = 'Tight hats';
    applyLineDetail(section, '8 + 8');
    applyLineDetail(section, 'who cares');
    expect(section.expression).toBe('who cares');
    expect(section.bars).toBe(8);
    expect(section.notes).toBe('Tight hats');
    expect(lineDetail(section)).toBe('who cares');
    applyLineDetail(section, 'who cares');
    expect(section.notes).toBe('Tight hats');
  });

  it('clears a line without inventing a bar count', () => {
    const section = newSection('Outro', 'outro');
    section.bars = 16;
    applyLineDetail(section, '   ');
    expect(section.bars).toBeNull();
    expect(lineDetail(section)).toBe('');
  });

  it('hides the pill on a cue and numbers section chips', () => {
    const intro = blankSheetLine();
    applySheetRole(intro, 'intro');
    const verse = blankSheetLine();
    applySheetRole(verse, 'verse');
    const again = blankSheetLine();
    applySheetRole(again, 'verse');
    const cue = blankSheetLine();
    applyCue(cue);
    cue.expression = '1 - bang bang... "It\'s my life"';
    const [first, second, third, fourth] = resolveSectionTitles([intro, verse, again, cue]);
    expect(pillLabel(first, first.name)).toBe('Intro');
    expect(pillLabel(second, second.name)).toBe('Verse 1');
    expect(pillLabel(third, third.name)).toBe('Verse 2');
    expect(pillLabel(fourth, fourth.name)).toBeNull();
    expect(lineDetail(cue)).toContain('bang bang');
  });

  it('groups a line with the previous one and can undo that link', () => {
    const sections = [blankSheetLine(), blankSheetLine(), blankSheetLine()];
    toggleGroupWithPrevious(sections, sections[1].id);
    expect(sections[0].group).toBeTruthy();
    expect(sections[0].group).toBe(sections[1].group);
    expect(groupMarks(sections).get(sections[0].id)).toBe('start');
    expect(groupMarks(sections).get(sections[1].id)).toBe('end');
    toggleGroupWithPrevious(sections, sections[1].id);
    expect(sections[0].group).toBeUndefined();
    expect(sections[1].group).toBeUndefined();
    expect(groupMarks(sections).size).toBe(0);
  });

  it('toggles a highlight off when the same tint is chosen again', () => {
    expect(cycleHighlight(undefined, 'crimson')).toBe('crimson');
    expect(cycleHighlight('crimson', 'crimson')).toBe('none');
    expect(cycleHighlight('crimson', 'amber')).toBe('amber');
  });
});

describe('default and explicit section highlights', () => {
  it('starts choruses and bridges purple while preserving an explicit Off through v1 round trips', () => {
    for (const role of ['chorus', 'bridge'] as const) {
      const section = newSection(role, role);
      expect(sheetHighlight(section)).toBe('purple');
      section.highlight = 'none';
      expect(sheetHighlight(SectionSchema.parse(JSON.parse(JSON.stringify(section))))).toBe('none');
      applySheetRole(section, 'verse');
      applySheetRole(section, role);
      expect(sheetHighlight(section)).toBe('none');
    }
    expect(sheetHighlight(newSection('Verse', 'verse'))).toBe('none');
  });
});

describe('lyrics-only songs', () => {
  it('opens lyrics when a chart has lyrics and no sections, and still loads a v1 chart', () => {
    const song = newSong('Dakota');
    const chart = newChart(song.id);
    expect(ChartSchema.parse(JSON.parse(JSON.stringify(chart))).view).toBeUndefined();
    expect(preferredView(chart)).toBe('chart');
    chart.source = parseLyrics('One line\n\nAnother');
    chart.content.sections = [];
    expect(preferredView(chart)).toBe('lyrics');
    chart.view = 'chart';
    expect(preferredView(ChartSchema.parse(chart))).toBe('chart');
    chart.view = 'lyrics';
    expect(preferredView(chart)).toBe('lyrics');
  });

  it('prints a freeform expression instead of a missing bar count', () => {
    const song = newSong('Get Lucky');
    const chart = newChart(song.id);
    const section = newSection('Chorus', 'chorus');
    section.bars = null;
    section.expression = '14+[2 stop reintro]';
    section.notes = 'kept in the backup';
    chart.content.sections = [section];
    const doc = buildRenderDocument(song, chart.content);
    expect(doc.sections[0].count).toBe('14+[2 stop reintro]');
    expect(doc.sections[0].notes).toBe('');
    expect(doc.warnings.join(' ')).not.toContain('unknown bar');
    expect(section.notes).toBe('kept in the backup');
  });
});

describe('chart sheet columns', () => {
  it('splits bars and notes and normalizes legacy refrain and interlude roles in v1 backups', () => {
    const section = newSection('Verse', 'verse');
    section.bars = 8;
    section.notes = 'Tight hats';
    applyBarText(section, '8 + 8');
    applyNoteText(section, 'Open hats');
    expect(barText(section)).toBe('8 + 8');
    expect(noteText(section)).toBe('Open hats');
    expect(section.bars).toBe(8);
    const legacyRefrain = SectionSchema.parse({
      ...newSection('Refrain', 'chorus'),
      role: 'refrain',
    });
    const legacyInterlude = SectionSchema.parse({
      ...newSection('Interlude', 'instrumental'),
      role: 'interlude',
    });
    const chorus = newSection('Chorus', 'chorus');
    expect(legacyRefrain.role).toBe('chorus');
    expect(legacyInterlude.role).toBe('instrumental');
    expect(sheetLabel(legacyRefrain, [legacyRefrain, chorus])).toBe('Chorus 1');
    expect(sheetLabel(chorus, [legacyRefrain, chorus])).toBe('Chorus 2');
  });

  it('offers auto-detect only before a chart has been detected', () => {
    const empty = newChart('song');
    expect(showAutoDetect(empty)).toBe(true);
    empty.view = 'lyrics';
    expect(showAutoDetect(empty)).toBe(false);
    const detected = newChart('song', parseLyrics('[Chorus]\nCarry the light home'));
    detected.view = 'chart';
    detected.analysisBaseline = {
      sourceKey: sourceAnalysisKey(detected.source),
      sections: detected.content.sections,
    };
    expect(showAutoDetect(detected)).toBe(false);
    detected.analysisBaseline = null;
    detected.content.sections[0].notes = 'Already charted';
    expect(showAutoDetect(detected)).toBe(false);
  });

  it('exposes Re-intro, Post-chorus, and Breakdown as core section types', () => {
    expect(SHEET_ROLES).toContainEqual(['re-intro', 'Re-intro']);
    expect(SHEET_ROLES).toContainEqual(['post-chorus', 'Post-chorus']);
    expect(SHEET_ROLES).toContainEqual(['breakdown', 'Breakdown']);
    expect(sheetDisplayRole('re-intro')).toBe('re-intro');
    expect(sheetDisplayRole('post-chorus')).toBe('post-chorus');
    expect(sheetDisplayRole('breakdown')).toBe('breakdown');
    const intro = newSection('Intro', 'intro');
    const first = newSection('Re-Intro', 're-intro');
    const second = newSection('Re-Intro', 're-intro');
    expect(sheetLabel(intro, [intro, first])).toBe('Intro');
    expect(sheetLabel(first, [intro, first])).toBe('Re-intro');
    expect(sheetLabel(first, [intro, first, second])).toBe('Re-intro 1');
    expect(sheetLabel(second, [intro, first, second])).toBe('Re-intro 2');
    const chorus = newSection('Chorus', 'chorus');
    const post = newSection('Post-Chorus', 'post-chorus');
    const post2 = newSection('Post-Chorus', 'post-chorus');
    expect(sheetLabel(chorus, [chorus, post])).toBe('Chorus 1');
    expect(sheetLabel(post, [chorus, post])).toBe('Post-chorus');
    expect(sheetLabel(post, [chorus, post, post2])).toBe('Post-chorus 1');
    expect(sheetLabel(post2, [chorus, post, post2])).toBe('Post-chorus 2');
    const breakdown = newSection('Breakdown', 'breakdown');
    expect(sheetLabel(breakdown, [breakdown])).toBe('Breakdown');
  });

  it('adds a custom title as its own dropdown option without overwriting the current section type', () => {
    const chorus = newSection('Chorus', 'chorus');
    chorus.name = 'Big hook';
    chorus.titleMode = 'custom';
    const { value, options } = sheetTypeOptions(chorus, [chorus]);
    expect(value).toBe(CUSTOM_CURRENT_VALUE);
    expect(options).toContainEqual({ value: 'chorus', label: 'Chorus' });
    expect(options).toContainEqual({ value: 're-intro', label: 'Re-intro' });
    expect(options).toContainEqual({ value: CUSTOM_CURRENT_VALUE, label: 'Big hook' });
    expect(options).toContainEqual({ value: 'custom-title', label: 'Custom title…' });

    const blank = blankSheetLine();
    blank.name = 'Breakdown';
    blank.titleMode = 'custom';
    const blankSelect = sheetTypeOptions(blank, [blank]);
    expect(blankSelect.value).toBe(CUSTOM_CURRENT_VALUE);
    expect(blankSelect.options).toContainEqual({ value: 'unknown', label: 'Section' });
    expect(blankSelect.options).toContainEqual({ value: CUSTOM_CURRENT_VALUE, label: 'Breakdown' });

    applySheetRole(chorus, 'chorus');
    const reverted = sheetTypeOptions(chorus, [chorus]);
    expect(reverted.value).toBe('chorus');
    expect(reverted.options).toContainEqual({ value: 'chorus', label: 'Chorus 1' });
    expect(reverted.options.some((option) => option.value === CUSTOM_CURRENT_VALUE)).toBe(false);
  });
});
