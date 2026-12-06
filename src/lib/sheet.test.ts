import { describe, expect, it } from 'vitest';
import {
  ChartSchema,
  newChart,
  newSection,
  newSong,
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
  applyNoteText,
  applySheetRole,
  barText,
  blankSheetLine,
  confirmAllUncertainBars,
  confirmSectionBars,
  insertSheetLine,
  isUncertainBars,
  nextSheetHighlight,
  sheetHighlight,
  noteText,
  preferredView,
  sheetDisplayRole,
  sheetLabel,
  sheetTypeOptions,
  showAutoDetect,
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
    expect(barText(parsed)).toBe('8');
    expect(noteText(parsed)).toBe('Open hats. Build into the last two bars.');
    expect(sheetLabel(parsed, [parsed])).toBe('Chorus 1');
  });

  it('clears bar counts without inventing a number', () => {
    const section = newSection('Outro', 'outro');
    section.bars = 16;
    applyBarText(section, '   ');
    expect(section.bars).toBeNull();
    expect(barText(section)).toBe('');
  });

  it('confirms uncertain auto bar counts individually, in bulk, or when re-applying the same number', () => {
    const intro = newSection('Intro', 'intro');
    intro.bars = 2;
    intro.barsAuto = true;
    intro.barsConfident = false;

    const verse = newSection('Verse', 'verse');
    verse.bars = 8;
    verse.barsAuto = true;
    verse.barsConfident = true;

    const outro = newSection('Outro', 'outro');
    outro.bars = 10;
    outro.barsAuto = true;
    outro.barsConfident = false;

    expect(isUncertainBars(intro)).toBe(true);
    expect(isUncertainBars(verse)).toBe(false);
    expect(isUncertainBars(outro)).toBe(true);

    // Re-applying the same text confirms an uncertain count instead of no-oping.
    applyBarText(intro, '2');
    expect(intro.bars).toBe(2);
    expect(intro.barsAuto).toBe(false);
    expect(intro.barsConfident).toBeUndefined();
    expect(isUncertainBars(intro)).toBe(false);

    // Bulk confirmation clears remaining uncertain sections without disturbing confident auto ones.
    expect(confirmAllUncertainBars([intro, verse, outro])).toBe(1);
    expect(outro.barsAuto).toBe(false);
    expect(outro.barsConfident).toBeUndefined();
    expect(verse.barsAuto).toBe(true);
    expect(confirmSectionBars(outro)).toBe(false);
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
