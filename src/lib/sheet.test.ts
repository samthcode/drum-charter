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
  SHEET_ROLES,
  applyBarText,
  applyCue,
  applyNoteText,
  applySectionEditDraft,
  applySheetRole,
  barText,
  blankSheetLine,
  chartHasLyrics,
  chartRowPaddingPx,
  confirmAllUncertainBars,
  confirmSectionBars,
  insertSheetLine,
  isUncertainBars,
  nextSheetHighlight,
  sheetHighlight,
  noteText,
  preferredView,
  redetectWithEdits,
  sectionTimingDraft,
  vocalEntryLabel,
  vocalEntryText,
  vocalOffset,
  withVocalOffset,
  followedEditSummary,
  sheetLabel,
  timelineTempoChanges,
  showAutoDetect,
} from './sheet';
import { analyzeStructure } from './sectioning';
import { DEMO_LYRICS } from './demo';

describe('timeline tempo changes', () => {
  it('only marks a new tempo and the return to the carried tempo after a scoped run', () => {
    const opening = { ...newSection(), bpm: 120 };
    const carried = { ...newSection(), bpm: 110, bpmScope: 'following' as const };
    const scoped = { ...newSection(), bpm: 98, bpmScope: 'section' as const };
    const repeat = { ...scoped, id: 'repeat' };
    const back = newSection();
    const sections = [opening, carried, newSection(), scoped, repeat, back, newSection()];
    const at = (bpm: number) => [{ bar: 1, tempo: { bpm, meter: '4/4' } }];
    expect([...timelineTempoChanges(sections, 120)]).toEqual([
      [carried.id, at(110)],
      [scoped.id, at(98)],
      [back.id, at(110)],
    ]);
  });

  it('uses the last played bar across cues, saying a metre again on the next row it reaches', () => {
    const verse = newSection();
    verse.bars = 8;
    verse.changes = [120, null, 132, 132, 140].map((bpm, i) => ({
      id: String(i),
      bar: 1 + 2 * i,
      bpm,
      meter: i === 1 ? '3/4' : '',
      note: '',
    }));
    const cue = { ...newSection(), cue: true, bpm: 100 };
    const next = newSection();
    const chorus = newSection();
    expect([...timelineTempoChanges([verse, next, cue, chorus], null)]).toEqual([
      [
        verse.id,
        [
          { bar: 1, tempo: { bpm: 120, meter: '4/4' } },
          { bar: 3, meter: '3/4' },
          { bar: 5, tempo: { bpm: 132, meter: '3/4' } },
        ],
      ],
      [next.id, [{ bar: 1, meter: '3/4' }]],
      [chorus.id, [{ bar: 1, tempo: { bpm: 100, meter: '3/4' } }]],
    ]);
    // Kept to its own section, only the way back needs saying.
    verse.changeScope = 'section';
    expect(timelineTempoChanges([verse, next], 110, '4/4').get(next.id)).toEqual([
      { bar: 1, tempo: { bpm: 110, meter: '4/4' }, meter: '4/4' },
    ]);
  });
});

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
    expect(doc.sections[0].bars).toBe(16);
    expect(doc.totalBars).toBe(16);
    // The count says how long the section is; the notes say what to play in it.
    expect(doc.sections[0].notes).toBe('kept in the backup');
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
    expect(section.bars).toBe(16);
    applyBarText(section, 'vamp');
    expect(section.bars).toBeNull();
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

  it('detects whether a chart already has lyrics before offering Add lyrics', () => {
    const empty = newChart('song');
    expect(chartHasLyrics(empty)).toBe(false);

    empty.source.raw = '   \n  ';
    expect(chartHasLyrics(empty)).toBe(false);

    const afterStartFresh = newChart('song', parseLyrics('Line one\nLine two'));
    afterStartFresh.content.sections = [];
    expect(chartHasLyrics(afterStartFresh)).toBe(true);

    const rawOnly = newChart('song');
    rawOnly.source.raw = 'Unparsed outline';
    expect(chartHasLyrics(rawOnly)).toBe(true);

    const sectionCopyOnly = newChart('song');
    sectionCopyOnly.content.sections = [
      newSection('Chorus 1', 'chorus', [
        { id: 'l1', text: 'Hold the groove', stanza: 0, time: null },
      ]),
    ];
    expect(chartHasLyrics(sectionCopyOnly)).toBe(true);
  });

  it('exposes Re-intro, Post-chorus, and Breakdown as core section types', () => {
    expect(SHEET_ROLES).toContainEqual(['re-intro', 'Re-intro']);
    expect(SHEET_ROLES).toContainEqual(['post-chorus', 'Post-chorus']);
    expect(SHEET_ROLES).toContainEqual(['breakdown', 'Breakdown']);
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
});

describe('unified in-place section editing and recalculation', () => {
  it('applies bar, note, custom title, cue, and explicit highlight edits cleanly', () => {
    const chart = newChart('song-1');
    const verse = newSection('Verse 1', 'verse');
    verse.bars = 8;
    verse.barsAuto = true;
    verse.barsConfident = false;
    chart.content.sections = [verse];

    // Confirm bars, add note, and set explicit highlight
    const edit1 = applySectionEditDraft(chart, verse.id, {
      role: 'verse',
      roleTouched: false,
      isCue: false,
      customTitle: '',
      useCustomTitle: false,
      barsText: '8',
      barsConfirmed: true,
      notes: 'Cross-stick on 2 & 4',
      highlight: 'amber',
      highlightTouched: true,
    });
    expect(edit1.changed).toBe(true);
    expect(edit1.updatedIds).toEqual([]);
    expect(edit1.snapshots).toHaveLength(1);
    expect(isUncertainBars(verse)).toBe(false);
    expect(noteText(verse)).toBe('Cross-stick on 2 & 4');
    expect(verse.highlight).toBe('amber');

    // No-op draft produces no undo snapshot
    const noop = applySectionEditDraft(chart, verse.id, {
      role: 'verse',
      roleTouched: false,
      isCue: false,
      customTitle: '',
      useCustomTitle: false,
      barsText: '8',
      barsConfirmed: false,
      notes: 'Cross-stick on 2 & 4',
      highlight: 'amber',
      highlightTouched: false,
    });
    expect(noop.changed).toBe(false);
    expect(noop.snapshots).toHaveLength(0);

    // Custom title retains musical role and explicit Off highlight
    const edit2 = applySectionEditDraft(chart, verse.id, {
      role: 'chorus',
      roleTouched: true,
      isCue: false,
      customTitle: 'Big hook',
      useCustomTitle: true,
      barsText: '4 + 4',
      barsConfirmed: true,
      notes: 'Open hats',
      highlight: 'none',
      highlightTouched: true,
    });
    expect(edit2.changed).toBe(true);
    expect(verse.role).toBe('chorus');
    expect(verse.titleMode).toBe('custom');
    expect(verse.name).toBe('Big hook');
    expect(barText(verse)).toBe('4 + 4');
    expect(sheetHighlight(verse)).toBe('none');

    // Converting to Cue preserves phrase in cue notes and clears bars
    const edit3 = applySectionEditDraft(chart, verse.id, {
      role: 'chorus',
      roleTouched: false,
      isCue: true,
      customTitle: '',
      useCustomTitle: false,
      barsText: '',
      barsConfirmed: false,
      notes: 'Full stop on beat 1',
      highlight: 'crimson',
      highlightTouched: true,
    });
    expect(edit3.changed).toBe(true);
    expect(verse.cue).toBe(true);
    expect(barText(verse)).toBe('');
    expect(noteText(verse)).toBe('Full stop on beat 1');
  });

  it('recalculates sibling section roles (#35) when relabelling in place without altering bars or notes', () => {
    const source = parseLyrics(DEMO_LYRICS, 'manual');
    const chart = newChart('song-2', source);
    chart.content.sections = analyzeStructure(source).filter((section) => !section.candidate);
    chart.content.sections.forEach((section, index) => {
      section.bars = index === 1 ? 4 : 8;
      section.notes = `Keep note ${index}`;
    });

    const target = chart.content.sections[1]; // Pre-Chorus 1
    const result = applySectionEditDraft(chart, target.id, {
      role: 'chorus',
      roleTouched: true,
      isCue: false,
      customTitle: '',
      useCustomTitle: false,
      barsText: '4',
      barsConfirmed: false,
      notes: 'Keep note 1',
      highlightTouched: false,
    });

    expect(result.changed).toBe(true);
    expect(result.updatedIds.length).toBeGreaterThan(0);
    // Two snapshots: beforeUserEdit and afterUserEdit so Undo steps cleanly.
    expect(result.snapshots).toHaveLength(2);
    expect(chart.content.sections[1].role).toBe('chorus');
    expect(chart.content.sections[1].locked).toBe(true);
    expect(chart.content.sections.map((section) => section.bars)).toEqual([8, 4, 8, 8, 8, 8, 8, 8]);
    expect(chart.content.sections.map((section) => section.notes)).toEqual(
      chart.content.sections.map((_, index) => `Keep note ${index}`),
    );
  });
});

describe('chartRowPaddingPx', () => {
  it('scales monotonically with size and stays tighter in compact mode', () => {
    const sizes = [14, 16, 18, 24, 30];
    for (let i = 1; i < sizes.length; i++) {
      expect(chartRowPaddingPx(sizes[i], 'standard')).toBeGreaterThan(
        chartRowPaddingPx(sizes[i - 1], 'standard'),
      );
      expect(chartRowPaddingPx(sizes[i], 'compact')).toBeGreaterThan(
        chartRowPaddingPx(sizes[i - 1], 'compact'),
      );
    }
    for (const size of sizes) {
      expect(chartRowPaddingPx(size, 'compact')).toBeLessThan(chartRowPaddingPx(size, 'standard'));
    }
  });

  it('clamps out-of-range and non-finite inputs safely', () => {
    expect(chartRowPaddingPx(8, 'standard')).toBe(chartRowPaddingPx(14, 'standard'));
    expect(chartRowPaddingPx(48, 'compact')).toBe(chartRowPaddingPx(30, 'compact'));
    expect(chartRowPaddingPx(Number.NaN, 'standard')).toBe(chartRowPaddingPx(18, 'standard'));
  });
});

describe('re-detection with current edits', () => {
  it('uses local lyrics and pinned roles while keeping cuts, manual counts and cues', () => {
    const chart = newChart('test', parseLyrics('A\nB\nC\nD'));
    const sections = (chart.content.sections = chart.source.lines.map((line) =>
      newSection('', 'verse', [line]),
    ));
    const [first, second, third, fourth] = sections;
    first.lyricRange = { start: 0, end: 1 };
    first.lines = [];
    const hook = parseLyrics('Repeat the rhythm\nFollow the drum').lines;
    second.lines = hook;
    fourth.lines = structuredClone(hook);
    applySheetRole(second, 'chorus');
    Object.assign(second, {
      bpm: 112,
      bpmScope: 'section',
      bars: 9,
      barsAuto: false,
      vocalDelayBeats: 4,
      notes: 'Let it ring',
    });
    third.titleMode = 'custom';
    third.name = 'Drum break';
    chart.content.lyricCues = [{ line: 0, placement: 'end', text: 'Pause' }];
    chart.content.pinnedLines = [0];
    chart.content.dismissedSpots = ['intro'];
    const before = structuredClone(chart);
    redetectWithEdits(chart, 80);
    expect(fourth.role).toBe('chorus');
    expect(fourth.lines).toEqual(hook);
    expect(second).toEqual(before.content.sections[1]);
    expect(third).toEqual(before.content.sections[2]);
    expect(first.lines).toEqual([chart.source.lines[0]]);
    expect(first.cueIds).toEqual([chart.source.lines[0].id]);
    expect(chart.content.sections.map((s) => s.id)).toEqual(
      before.content.sections.map((s) => s.id),
    );
    expect(chart.content.lyricCues).toEqual(before.content.lyricCues);
    expect(chart.content.dismissedSpots).toEqual(['intro']);
    expect(chart.source).toEqual(before.source);
  });
});

describe('vocal entry', () => {
  it('reads one signed offset from the stored pickup and delay', () => {
    expect(vocalOffset({ pickupBeats: undefined, vocalDelayBeats: undefined })).toBeUndefined();
    expect(vocalOffset({ pickupBeats: 0, vocalDelayBeats: undefined })).toBe(0);
    expect(vocalOffset({ pickupBeats: 2, vocalDelayBeats: undefined })).toBe(-2);
    expect(vocalOffset({ pickupBeats: undefined, vocalDelayBeats: 4 })).toBe(4);
    for (const offset of [undefined, 0, -2, 4, 1.5])
      expect(vocalOffset(withVocalOffset(offset))).toBe(offset);
    expect(withVocalOffset(0)).toEqual({ pickupBeats: 0, vocalDelayBeats: undefined });
  });

  it('says whole bars as bars in the section metre', () => {
    expect(vocalEntryText(0)).toBe('vocal on the 1');
    expect(vocalEntryLabel(0)).toBe('Vocal on the 1');
    expect(vocalEntryText(-2)).toBe('2-beat pickup');
    expect(vocalEntryText(4)).toBe('1-bar delay');
    expect(vocalEntryText(8)).toBe('2-bar delay');
    expect(vocalEntryText(-4)).toBe('1-bar pickup');
    expect(vocalEntryText(4, '3/4')).toBe('4-beat delay');
    expect(vocalEntryText(-1)).toBe('1-beat pickup');
  });

  it('announces a changed vocal entry once saved', () => {
    const chart = newChart('test', parseLyrics('[00:02.00]A\n[00:10.00]B\n[00:18.00]C'));
    chart.content.bpm = 120;
    chart.content.sections = chart.source.lines.map((line) => newSection('', 'verse', [line]));
    const target = chart.content.sections[1];
    const draft = {
      timing: { ...sectionTimingDraft(target), ...withVocalOffset(4) },
      role: target.role,
      roleTouched: false,
      isCue: false,
      customTitle: '',
      useCustomTitle: false,
      barsText: barText(target),
      barsConfirmed: false,
      notes: '',
      highlightTouched: false,
    };
    const result = applySectionEditDraft(chart, target.id, draft);
    expect(result.vocalChanged).toBe(true);
    expect(target.vocalDelayBeats).toBe(4);
    expect(followedEditSummary(chart, target.id, result)).toBe('Verse 2 · 1-bar delay');
  });
});
