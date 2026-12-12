import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CUT_BARS,
  applyRedetectedSections,
  applySectionLyricsCopy,
  buildCutSegments,
  canMoveBoundary,
  canonicalCueSlot,
  clearAllCuts,
  copySectionMetadata,
  cutAtLine,
  cutSections,
  ensureCutRanges,
  extractPinnedLines,
  insertEmptyCutSection,
  lyricCuesForSection,
  migrateChartPinnedLines,
  moveBoundary,
  normalizeLyricCues,
  pasteSectionMetadata,
  remapLyricsAndCues,
  removeLyricCue,
  removeSectionHeading,
  resolveSectionLines,
  shouldOfferCutPrompt,
  stampQuickSection,
  syncChartRanges,
  toggleChartPinnedLine,
  upsertLyricCue,
} from './cut';
import { cueLyrics } from './lyric-links';
import {
  BackupSchema,
  emptyLibrary,
  newChart,
  newSection,
  newSong,
  now,
  sourceAnalysisKey,
} from './model';
import { analyzeStructure, parseLyrics, recalculateSectionRoles } from './sectioning';
import { applySheetRole } from './sheet';
import { DEMO_LYRICS } from './demo';

function sampleChart(rawLyrics: string) {
  const source = parseLyrics(rawLyrics, 'manual');
  const song = newSong('Midnight Neon', 'The Night Owls');
  const chart = newChart(song.id, source);
  return { song, chart };
}

describe('cut-to-section range model', () => {
  const LYRICS = [
    'Streetlights hum along the empty lane',
    'Raindrops tapping on the windowpane',
    'Kick drum breathing in the dead of night',
    'Waiting for the green to turn the light',
    '',
    'Turn it up into the midnight neon',
    'Ride the crash until the dark is gone',
    'Four on the floor, we keep the pocket tight',
    'Driving through the static till the morning light',
    '',
    'Second gear and now the highway bends',
    'Shadows stretching where the concrete ends',
    '',
    'Turn it up into the midnight neon',
    'Ride the crash until the dark is gone',
    'Four on the floor, we keep the pocket tight',
    'Driving through the static till the morning light',
  ].join('\n');

  it('cuts inside an existing section with default 8 bars, auto role suggestion, and intact pins', () => {
    const { chart } = sampleChart(LYRICS);
    ensureCutRanges(chart);
    chart.content.pinnedLines = [2, 5];
    chart.content.sections[0].role = 'verse';
    chart.content.sections[0].bars = 16;
    chart.content.sections[0].notes = 'Cross-stick';
    chart.content.sections[0].locked = true;

    const cutId = cutAtLine(chart, 4);
    expect(cutId).toBeTruthy();

    const sections = cutSections(chart.content.sections);
    expect(sections).toHaveLength(2);
    expect(sections[0].lyricRange).toEqual({ start: 0, end: 4 });
    expect(sections[0].bars).toBe(16);
    expect(sections[0].notes).toBe('Cross-stick');
    expect(sections[0].cueIds).toEqual([chart.source.lines[2].id]);

    expect(sections[1].id).toBe(cutId);
    expect(sections[1].lyricRange).toEqual({ start: 4, end: 14 });
    expect(sections[1].bars).toBe(DEFAULT_CUT_BARS);
    expect(sections[1].barsAuto).toBe(true);
    expect(sections[1].cueIds).toEqual([chart.source.lines[5].id]);

    // Cutting further discovers repeated Chorus passages via suggestSectionRoles.
    cutAtLine(chart, 8);
    cutAtLine(chart, 10);
    const updated = cutSections(chart.content.sections);
    expect(updated.map((s) => s.lyricRange)).toEqual([
      { start: 0, end: 4 },
      { start: 4, end: 8 },
      { start: 8, end: 10 },
      { start: 10, end: 14 },
    ]);
    expect(updated[3].role).toBe('chorus');
    expect(extractPinnedLines(chart)).toEqual([2, 5]);
  });

  it('supports pluggable bar-count suggestion for future automatic detection (#36)', () => {
    const { chart } = sampleChart(LYRICS);
    clearAllCuts(chart);
    cutAtLine(chart, 4, {
      barSuggester: (section) => (section.lyricRange!.end - section.lyricRange!.start) * 4,
    });
    const sections = cutSections(chart.content.sections);
    expect(sections).toHaveLength(2);
    expect(sections[0].bars).toBe(16);
    expect(sections[1].bars).toBe(40);
  });

  it('starts from scratch cleanly, clears stale pinned lines, and cuts unassigned lyrics into two sections', () => {
    const { chart } = sampleChart(LYRICS);
    chart.content.pinnedLines = [1, 6];
    clearAllCuts(chart);

    expect(chart.content.sections).toEqual([]);
    expect(chart.content.pinnedLines).toEqual([]);
    expect(chart.content.cueLines).toBeUndefined();
    expect(buildCutSegments(chart.content.sections, chart.source)).toEqual([
      { kind: 'unassigned', start: 0, end: 14 },
    ]);

    cutAtLine(chart, 4);
    const sections = cutSections(chart.content.sections);
    expect(sections).toHaveLength(2);
    expect(sections[0].lyricRange).toEqual({ start: 0, end: 4 });
    expect(sections[1].lyricRange).toEqual({ start: 4, end: 14 });
    expect(sections[0].cueIds).toEqual([]);
    expect(sections[1].cueIds).toEqual([]);
  });

  it('removes a section heading and merges its lyrics into the neighbouring section without unassigned gaps', () => {
    const { chart } = sampleChart(LYRICS);
    ensureCutRanges(chart);
    chart.content.pinnedLines = [1, 5];
    cutAtLine(chart, 4);
    const [verse, chorus] = cutSections(chart.content.sections);
    verse.role = 'verse';
    verse.bars = 16;
    verse.notes = 'Dry kick';
    chorus.role = 'chorus';
    chorus.bars = 8;
    chorus.notes = 'Open hats';

    // Removing Chorus merges its lyrics UP into Verse without disturbing Verse's metadata or cues.
    expect(removeSectionHeading(chart, chorus.id)).toBe(true);

    const remaining = cutSections(chart.content.sections);
    expect(remaining).toHaveLength(1);
    expect(remaining[0].id).toBe(verse.id);
    expect(remaining[0].role).toBe('verse');
    expect(remaining[0].bars).toBe(16);
    expect(remaining[0].notes).toBe('Dry kick');
    expect(remaining[0].lyricRange).toEqual({ start: 0, end: 14 });
    expect(remaining[0].cueIds).toEqual([chart.source.lines[1].id, chart.source.lines[5].id]);

    // Sole lyric-bearing section cannot be removed into unassigned lyrics.
    expect(removeSectionHeading(chart, verse.id)).toBe(false);
  });

  it('merges the first section into the next section when removed, and deletes lyric-free intros cleanly', () => {
    const { chart } = sampleChart(LYRICS);
    ensureCutRanges(chart);
    chart.content.pinnedLines = [1, 5];
    cutAtLine(chart, 4);
    const [verse, chorus] = cutSections(chart.content.sections);
    chorus.role = 'chorus';
    chorus.bars = 8;
    chorus.notes = 'Open hats';

    expect(removeSectionHeading(chart, verse.id)).toBe(true);
    const afterFirstRemoved = cutSections(chart.content.sections);
    expect(afterFirstRemoved).toHaveLength(1);
    expect(afterFirstRemoved[0].id).toBe(chorus.id);
    expect(afterFirstRemoved[0].bars).toBe(8);
    expect(afterFirstRemoved[0].notes).toBe('Open hats');
    expect(afterFirstRemoved[0].lyricRange).toEqual({ start: 0, end: 14 });
    expect(afterFirstRemoved[0].cueIds).toEqual([
      chart.source.lines[1].id,
      chart.source.lines[5].id,
    ]);

    // Inserting a lyric-free Intro at index 0 and removing it deletes it cleanly.
    const introId = insertEmptyCutSection(chart, { atIndex: 0, role: 'intro', bars: 4 })!;
    expect(removeSectionHeading(chart, introId)).toBe(true);
    expect(cutSections(chart.content.sections)).toHaveLength(1);
  });

  it('moves lyrics up and down across boundaries without disturbing metadata or cues', () => {
    const { chart } = sampleChart(LYRICS);
    ensureCutRanges(chart);
    chart.content.pinnedLines = [3, 4];
    cutAtLine(chart, 4);
    const [upper, lower] = cutSections(chart.content.sections);
    upper.role = 'verse';
    upper.bars = 16;
    upper.notes = 'Rim';
    lower.role = 'chorus';
    lower.bars = 8;
    lower.notes = 'Open hats';

    expect(canMoveBoundary(chart.content.sections, chart.source, lower.id)).toEqual({
      up: true,
      down: true,
    });

    // Move Chorus header DOWN one line (leaving line 4, which has a cue, in Verse).
    expect(moveBoundary(chart, lower.id, 'down')).toBe(true);
    expect(upper.lyricRange).toEqual({ start: 0, end: 5 });
    expect(lower.lyricRange).toEqual({ start: 5, end: 14 });
    expect(upper.bars).toBe(16);
    expect(upper.notes).toBe('Rim');
    expect(lower.bars).toBe(8);
    expect(lower.notes).toBe('Open hats');
    expect(upper.cueIds).toEqual([chart.source.lines[3].id, chart.source.lines[4].id]);
    expect(lower.cueIds).toEqual([]);

    // Move Chorus header UP two lines (pulling indices 4 and 3 into Chorus).
    expect(moveBoundary(chart, lower.id, 'up')).toBe(true);
    expect(moveBoundary(chart, lower.id, 'up')).toBe(true);
    expect(upper.lyricRange).toEqual({ start: 0, end: 3 });
    expect(lower.lyricRange).toEqual({ start: 3, end: 14 });
    expect(upper.cueIds).toEqual([]);
    expect(lower.cueIds).toEqual([chart.source.lines[3].id, chart.source.lines[4].id]);
  });

  it('inserts lyric-free sections and moves lines cleanly around them', () => {
    const { chart } = sampleChart(LYRICS);
    ensureCutRanges(chart);
    const introId = insertEmptyCutSection(chart, { atIndex: 0, role: 'intro', bars: 4 });
    expect(introId).toBeTruthy();

    const sections = cutSections(chart.content.sections);
    expect(sections[0].role).toBe('intro');
    expect(sections[0].lyricRange).toEqual({ start: 0, end: 0 });
    expect(resolveSectionLines(sections[0], chart.source)).toEqual([]);
    expect(sections[1].lyricRange).toEqual({ start: 0, end: 14 });

    // Moving section 1's header down gives empty Intro line 0.
    expect(moveBoundary(chart, sections[1].id, 'down')).toBe(true);
    expect(sections[0].lyricRange).toEqual({ start: 0, end: 1 });
    expect(sections[1].lyricRange).toEqual({ start: 1, end: 14 });
  });

  it('copies and pastes section metadata without touching lyric ranges', () => {
    const { chart } = sampleChart(LYRICS);
    ensureCutRanges(chart);
    cutAtLine(chart, 4);
    const [first, second] = cutSections(chart.content.sections);
    first.role = 'chorus';
    first.bars = 8;
    first.notes = 'Big snare, crash on 1';

    const clip = copySectionMetadata(first, 'Chorus 1');
    pasteSectionMetadata(second, clip);

    expect(second.role).toBe('chorus');
    expect(second.bars).toBe(8);
    expect(second.notes).toBe('Big snare, crash on 1');
    expect(second.lyricRange).toEqual({ start: 4, end: 14 });
  });

  it('stamps Quick Input templates onto lyrics or as lyric-free sections', () => {
    const { chart } = sampleChart(LYRICS);
    clearAllCuts(chart);

    const intro = { ...newSection('', 'intro'), bars: 4, notes: 'Guitar' };
    const verse = { ...newSection('', 'verse'), bars: 16, notes: 'Cross-stick' };
    const chorus = { ...newSection('', 'chorus'), bars: 8, notes: 'Open hats' };

    stampQuickSection(chart, intro, null);
    stampQuickSection(chart, verse, 0);
    stampQuickSection(chart, chorus, 4);

    const sections = cutSections(chart.content.sections);
    expect(sections.map((s) => [s.role, s.bars, s.notes, s.lyricRange])).toEqual([
      ['intro', 4, 'Guitar', { start: 0, end: 0 }],
      ['verse', 16, 'Cross-stick', { start: 0, end: 4 }],
      ['chorus', 8, 'Open hats', { start: 4, end: 14 }],
    ]);
  });

  it('remaps section ranges and cues when lyrics are edited, dropping cues only when removed with no close match', () => {
    const { chart } = sampleChart(
      [
        'Line one opening beat',
        'Line two with a small typo here',
        'Line three that will be deleted completely',
        'Line four chorus hook',
        'Line five final hit',
      ].join('\n'),
    );
    ensureCutRanges(chart);
    chart.content.pinnedLines = [1, 2, 3];
    cutAtLine(chart, 3);

    const edited = parseLyrics(
      [
        'Brand new inserted first line',
        'Line one opening beat',
        'Line two with a small typo fixed',
        'Line four chorus hook',
        'Line five final hit',
      ].join('\n'),
      'manual',
    );
    remapLyricsAndCues(chart, edited);

    // Old index 1 ("...typo here") fuzzy-matches new index 2 ("...typo fixed") -> pin survives!
    // Old index 2 ("...deleted completely") has no close match -> pin is dropped!
    // Old index 3 ("Line four chorus hook") exact-matches new index 3 -> pin survives!
    expect(chart.content.pinnedLines).toEqual([2, 3]);
    const [sec1, sec2] = cutSections(chart.content.sections);
    expect(sec1.lyricRange).toEqual({ start: 1, end: 3 });
    expect(sec2.lyricRange).toEqual({ start: 3, end: 5 });
    expect(sec1.cueIds).toEqual([chart.source.lines[2].id]);
    expect(sec2.cueIds).toEqual([chart.source.lines[3].id]);
  });

  it('offers the cut prompt when auto-sectioning struggles, without flagging clean sections', () => {
    const { chart: singleBlock } = sampleChart(LYRICS);
    // Untouched 14-line single block -> prompt offered.
    expect(shouldOfferCutPrompt(singleBlock)).toBe(true);

    // Cleanly analyzed structured song with Verse/Chorus -> prompt stays quiet.
    const structured = sampleChart(
      [
        '[Verse]',
        'Line one',
        'Line two',
        '[Chorus]',
        'Hook line one',
        'Hook line two',
        '[Verse]',
        'Line three',
        'Line four',
        '[Chorus]',
        'Hook line one',
        'Hook line two',
      ].join('\n'),
    ).chart;
    structured.content.sections = analyzeStructure(structured.source);
    structured.reviewed = true;
    expect(shouldOfferCutPrompt(structured)).toBe(false);
  });

  it('round-trips new optional range and pinned line fields inside schema v1 backups', () => {
    const { song, chart } = sampleChart(LYRICS);
    ensureCutRanges(chart);
    chart.content.pinnedLines = [0, 4];
    cutAtLine(chart, 4);

    const library = emptyLibrary();
    library.songs.push(song);
    library.charts.push(chart);

    const parsed = BackupSchema.parse({
      format: 'drumcharter-project',
      schemaVersion: 1,
      exportedAt: now(),
      library,
    });
    const restored = parsed.library.charts[0];
    expect(restored.content.pinnedLines).toEqual([0, 4]);
    expect(restored.content.sections[0].lyricRange).toEqual({ start: 0, end: 4 });
    expect(restored.content.sections[1].barsAuto).toBe(true);
  });

  it('recalculates cut-page labels with two distinct undo snapshots without altering ranges, bars, notes, or pins', () => {
    const { chart } = sampleChart(DEMO_LYRICS);
    chart.content.sections = analyzeStructure(chart.source).filter((s) => !s.candidate);
    ensureCutRanges(chart);
    chart.content.pinnedLines = [0, 4, 6, 16];
    syncChartRanges(chart);
    chart.content.sections.forEach((section, index) => {
      section.bars = index === 1 ? 4 : 8;
      section.notes = `Groove ${index}`;
    });

    const beforeUserEdit = structuredClone(chart);
    const target = chart.content.sections[1]; // Pre-Chorus 1
    applySheetRole(target, 'chorus');
    syncChartRanges(chart);
    const afterUserEdit = structuredClone(chart);
    const result = recalculateSectionRoles(chart.content.sections, target.id);

    expect(result.updatedIds).toHaveLength(4);
    expect(chart.content.sections.map((s) => s.role)).toEqual([
      'verse',
      'chorus',
      'post-chorus',
      'verse',
      'chorus',
      'post-chorus',
      'bridge',
      'post-chorus',
    ]);
    // Ranges, bars, notes, and pinned cues remain untouched.
    expect(chart.content.sections.map((s) => s.lyricRange)).toEqual(
      beforeUserEdit.content.sections.map((s) => s.lyricRange),
    );
    expect(chart.content.sections.map((s) => s.bars)).toEqual(
      beforeUserEdit.content.sections.map((s) => s.bars),
    );
    expect(chart.content.sections.map((s) => s.notes)).toEqual(
      beforeUserEdit.content.sections.map((s) => s.notes),
    );
    expect(extractPinnedLines(chart)).toEqual([0, 4, 6, 16]);

    // Step 1 undo restores afterUserEdit: automatic updates revert while user's relabel stays pinned.
    expect(afterUserEdit.content.sections.map((s) => s.role)).toEqual([
      'verse',
      'chorus',
      'chorus',
      'verse',
      'pre-chorus',
      'chorus',
      'bridge',
      'chorus',
    ]);
    expect(afterUserEdit.content.sections[1].locked).toBe(true);

    // Step 2 undo restores beforeUserEdit: user's relabel is also reverted.
    expect(beforeUserEdit.content.sections.map((s) => s.role)).toEqual([
      'verse',
      'pre-chorus',
      'chorus',
      'verse',
      'pre-chorus',
      'chorus',
      'bridge',
      'chorus',
    ]);
    expect(beforeUserEdit.content.sections.every((s) => !s.locked)).toBe(true);
  });

  it('inserts, reorders, and removes standalone cues and lyric-free sections on the cut page', () => {
    const { chart } = sampleChart('');
    chart.content.sections = [];

    const introId = insertEmptyCutSection(chart, { role: 'intro', bars: 4 })!;
    const verseId = insertEmptyCutSection(chart, { role: 'verse', bars: 16 })!;
    const cueId = insertEmptyCutSection(chart, { cue: true, note: 'Stop on 1', atIndex: 1 })!;

    expect(buildCutSegments(chart.content.sections, chart.source).map((seg) => seg.kind)).toEqual([
      'section',
      'cue',
      'section',
    ]);

    // Move cue down past Verse
    expect(canMoveBoundary(chart.content.sections, chart.source, cueId)).toEqual({
      up: true,
      down: true,
    });
    expect(moveBoundary(chart, cueId, 'down')).toBe(true);
    expect(chart.content.sections.map((s) => s.id)).toEqual([introId, verseId, cueId]);

    // Move lyric-free Verse up past lyric-free Intro
    expect(canMoveBoundary(chart.content.sections, chart.source, verseId)).toEqual({
      up: true,
      down: false,
    });
    expect(moveBoundary(chart, verseId, 'up')).toBe(true);
    expect(chart.content.sections.map((s) => s.id)).toEqual([verseId, introId, cueId]);

    // Remove cue cleanly
    expect(removeSectionHeading(chart, cueId)).toBe(true);
    expect(chart.content.sections.map((s) => s.id)).toEqual([verseId, introId]);
  });

  it('clears stale pinned lines on Re-detect from lyrics so subsequent cut-page syncing never resurrects them', () => {
    const { chart } = sampleChart(DEMO_LYRICS);
    chart.content.sections = analyzeStructure(chart.source).filter((s) => !s.candidate);
    ensureCutRanges(chart);
    chart.content.pinnedLines = [1, 5, 11];
    syncChartRanges(chart);

    const fresh = analyzeStructure(chart.source).filter((s) => !s.candidate);
    applyRedetectedSections(chart, fresh, sourceAnalysisKey(chart.source));

    expect(chart.content.pinnedLines).toEqual([]);
    expect(chart.content.cueLines).toBeUndefined();
    expect(chart.content.sections.every((s) => s.cueIds.length === 0)).toBe(true);

    ensureCutRanges(chart);
    syncChartRanges(chart);
    expect(extractPinnedLines(chart)).toEqual([]);
    expect(chart.content.sections.every((s) => s.cueIds.length === 0)).toBe(true);
  });

  it('syncs chart-level pinnedLines on pin toggle even when pinnedLines starts undefined', () => {
    const { chart } = sampleChart(LYRICS);
    expect(chart.content.pinnedLines).toBeUndefined();

    const section = chart.content.sections[0];
    const line = section.lines[2];
    toggleChartPinnedLine(chart, section.id, line.id);

    expect(chart.content.pinnedLines).toEqual([2]);
    expect(section.cueIds).toEqual([line.id]);
    expect(cueLyrics(section).map((item) => item.text)).toEqual([line.text]);

    toggleChartPinnedLine(chart, section.id, line.id);
    expect(chart.content.pinnedLines).toEqual([]);
    expect(section.cueIds).toEqual([]);
  });

  it('keeps pinnedLines in sync when saving section lyrics and preserves local-copy-only pins', () => {
    const { chart } = sampleChart(LYRICS);
    ensureCutRanges(chart);
    cutAtLine(chart, 4);
    const [verse, chorus] = cutSections(chart.content.sections);

    // Pinning line 1 in SectionLyricEditor updates chart.content.pinnedLines.
    applySectionLyricsCopy(chart, verse.id, {
      lines: verse.lines,
      cueIds: [verse.lines[1].id],
    });
    expect(chart.content.pinnedLines).toEqual([1]);
    expect(verse.lyricRange).toEqual({ start: 0, end: 4 });

    // Unpinning line 1 removes it from chart.content.pinnedLines.
    applySectionLyricsCopy(chart, verse.id, {
      lines: verse.lines,
      cueIds: [],
    });
    expect(chart.content.pinnedLines).toEqual([]);

    // Editing local copy text drops lyricRange (so syncChartRanges never overwrites the local copy)
    // and retains local-copy-only pins whose IDs are not in chart.source.lines.
    const originalChorusFirst = chorus.lines[0];
    const localLine = { id: 'local-only-1', text: 'Custom drum pickup', stanza: 0, time: null };
    applySectionLyricsCopy(chart, chorus.id, {
      lines: [localLine, originalChorusFirst],
      cueIds: [localLine.id, originalChorusFirst.id],
    });
    expect(chorus.lyricRange).toBeUndefined();
    expect(chart.content.pinnedLines).toEqual([4]);
    expect(cueLyrics(chorus).map((item) => item.text)).toEqual([
      'Custom drum pickup',
      originalChorusFirst.text,
    ]);
  });

  it('remaps pinnedLines on whole-song lyric edits even when no section has a lyricRange yet', () => {
    const { chart } = sampleChart(
      [
        'Line one opening beat',
        'Line two with a small typo here',
        'Line three that will be deleted',
        'Line four chorus hook',
      ].join('\n'),
    );
    const section = chart.content.sections[0];
    expect(section.lyricRange).toBeUndefined();
    toggleChartPinnedLine(chart, section.id, chart.source.lines[1].id);
    toggleChartPinnedLine(chart, section.id, chart.source.lines[2].id);
    expect(chart.content.pinnedLines).toEqual([1, 2]);

    const edited = parseLyrics(
      [
        'Inserted intro line',
        'Line one opening beat',
        'Line two with a small typo fixed',
        'Line four chorus hook',
      ].join('\n'),
      'manual',
    );
    remapLyricsAndCues(chart, edited);

    expect(chart.content.pinnedLines).toEqual([2]);
    expect(chart.content.cueLines).toBeUndefined();
  });

  it('migrates legacy cueLines and section.cueIds losslessly, including text fallback and local-only pins', () => {
    const { chart } = sampleChart(LYRICS);
    const verse = newSection('Verse 1', 'verse', structuredClone(chart.source.lines.slice(0, 4)));
    // One pin by matching source ID, one by text on a local ID, and one purely local line.
    const localMatchingText = {
      id: 'legacy-local-copy-id',
      text: chart.source.lines[2].text,
      stanza: 0,
      time: null,
    };
    const purelyLocal = {
      id: 'purely-local-id',
      text: 'Ad-lib count-in before verse',
      stanza: 0,
      time: null,
    };
    verse.lines = [verse.lines[0], localMatchingText, purelyLocal];
    verse.cueIds = [verse.lines[0].id, localMatchingText.id, purelyLocal.id];

    const chorus = newSection(
      'Chorus 1',
      'chorus',
      structuredClone(chart.source.lines.slice(4, 8)),
    );
    chorus.cueIds = [];
    chart.content.sections = [verse, chorus];
    chart.content.cueLines = [5];
    delete chart.content.pinnedLines;

    migrateChartPinnedLines(chart);

    expect(chart.content.cueLines).toBeUndefined();
    expect(chart.content.pinnedLines).toEqual([0, 2, 5]);
    // Purely local pin stays on the section so TimelineCueLyrics still renders it.
    expect(cueLyrics(verse).map((line) => line.text)).toEqual([
      chart.source.lines[0].text,
      chart.source.lines[2].text,
      'Ad-lib count-in before verse',
    ]);
    // Legacy content.cueLines index 5 was propagated onto chorus.cueIds for reading views.
    expect(cueLyrics(chorus).map((line) => line.text)).toEqual([chart.source.lines[5].text]);
  });

  describe('written lyric cues (Part B)', () => {
    it('adds, updates, canonicalizes, and deletes before/end/after lyric cues separately from pinnedLines', () => {
      const { chart } = sampleChart(LYRICS);
      upsertLyricCue(chart, { line: 0, placement: 'before', text: '  4-bar piano rubato  ' });
      upsertLyricCue(chart, { line: 0, placement: 'end', text: 'Rim click on 4' });
      upsertLyricCue(chart, { line: 2, placement: 'before', text: 'Tom build' }); // canonicalizes to line 1, 'after'
      upsertLyricCue(chart, { line: 5, placement: 'after', text: 'Half-time feel' });

      expect(canonicalCueSlot(2, 'before')).toEqual({ line: 1, placement: 'after' });
      expect(chart.content.pinnedLines).toBeUndefined();
      expect(chart.content.lyricCues).toEqual([
        { line: 0, placement: 'before', text: '4-bar piano rubato' },
        { line: 0, placement: 'end', text: 'Rim click on 4' },
        { line: 1, placement: 'after', text: 'Tom build' },
        { line: 5, placement: 'after', text: 'Half-time feel' },
      ]);

      // Updating an existing slot replaces its text cleanly.
      upsertLyricCue(chart, { line: 0, placement: 'end', text: 'Cross-stick on 4' });
      expect(chart.content.lyricCues?.[1]).toEqual({
        line: 0,
        placement: 'end',
        text: 'Cross-stick on 4',
      });

      // Deleting removes only the targeted slot; deleting all clears lyricCues.
      removeLyricCue(chart, 1, 'after');
      expect(chart.content.lyricCues?.map((c) => c.text)).toEqual([
        '4-bar piano rubato',
        'Cross-stick on 4',
        'Half-time feel',
      ]);
      upsertLyricCue(chart, { line: 0, placement: 'before', text: '   ' });
      removeLyricCue(chart, 0, 'end');
      removeLyricCue(chart, 5, 'after');
      expect(chart.content.lyricCues).toBeUndefined();
    });

    it('keeps lyric cues attached across ordinary cuts, heading removals, and boundary moves, and resolves per-section cues', () => {
      const { chart } = sampleChart(LYRICS);
      ensureCutRanges(chart);
      chart.content.pinnedLines = [0];
      upsertLyricCue(chart, { line: 0, placement: 'before', text: 'Count-in on hats' });
      upsertLyricCue(chart, { line: 2, placement: 'end', text: 'Crash on 1' });
      upsertLyricCue(chart, { line: 4, placement: 'after', text: 'Full band stop' });

      cutAtLine(chart, 4);
      const [verse, chorus] = cutSections(chart.content.sections);

      expect(lyricCuesForSection(chart.content.lyricCues, verse, chart.source)).toEqual([
        { line: 0, placement: 'before', text: 'Count-in on hats' },
        { line: 2, placement: 'end', text: 'Crash on 1' },
      ]);
      // In chart view (pinnedOnly), only cues whose associated lyric line is pinned appear.
      expect(
        lyricCuesForSection(chart.content.lyricCues, verse, chart.source, { pinnedOnly: true }),
      ).toEqual([{ line: 0, placement: 'before', text: 'Count-in on hats' }]);
      expect(
        lyricCuesForSection(chart.content.lyricCues, chorus, chart.source, { pinnedOnly: true }),
      ).toEqual([]);
      // Pinning line 2 reveals its cue in chart view; unpinning hides it again.
      toggleChartPinnedLine(chart, verse.id, chart.source.lines[2].id);
      expect(
        lyricCuesForSection(chart.content.lyricCues, verse, chart.source, { pinnedOnly: true }),
      ).toEqual([
        { line: 0, placement: 'before', text: 'Count-in on hats' },
        { line: 2, placement: 'end', text: 'Crash on 1' },
      ]);
      toggleChartPinnedLine(chart, verse.id, chart.source.lines[2].id);
      expect(lyricCuesForSection(chart.content.lyricCues, chorus, chart.source)).toEqual([
        { line: 4, placement: 'after', text: 'Full band stop' },
      ]);

      // Moving boundary down puts line 4 into Verse -> cue moves automatically with line 4.
      expect(moveBoundary(chart, chorus.id, 'down')).toBe(true);
      expect(lyricCuesForSection(chart.content.lyricCues, verse, chart.source)).toHaveLength(3);
      expect(lyricCuesForSection(chart.content.lyricCues, chorus, chart.source)).toEqual([]);

      // Removing a heading keeps all lyric cues intact.
      expect(removeSectionHeading(chart, chorus.id)).toBe(true);
      expect(chart.content.lyricCues).toHaveLength(3);
      expect(chart.content.pinnedLines).toEqual([0]);
    });

    it('gives a line inserted above fresh ID, so pins stay on their own line', () => {
      const { chart } = sampleChart(['First line here', 'Second line here'].join('\n'));
      chart.content.sections = [];
      chart.content.pinnedLines = [0];
      remapLyricsAndCues(
        chart,
        parseLyrics(['Count in', 'First line here', 'Second line here'].join('\n'), 'manual'),
      );
      const ids = chart.source.lines.map((line) => line.id);
      expect(new Set(ids).size).toBe(3);
      expect(chart.content.pinnedLines).toEqual([1]);
    });

    it('remaps lyric cues through remapLyricsAndCues on lyric edits and reports dropped cues', () => {
      const { chart } = sampleChart(
        [
          'Line one opening beat',
          'Line two with a small typo here',
          'Line three that will be deleted completely',
          'Line four chorus hook',
        ].join('\n'),
      );
      upsertLyricCue(chart, { line: 0, placement: 'before', text: 'Piano intro' });
      upsertLyricCue(chart, { line: 1, placement: 'end', text: 'Rim click' });
      upsertLyricCue(chart, { line: 2, placement: 'after', text: '2-bar tom build' });
      upsertLyricCue(chart, { line: 3, placement: 'end', text: 'Open hats' });

      const edited = parseLyrics(
        [
          'Inserted pickup line',
          'Line one opening beat',
          'Line two with a small typo fixed',
          'Line four chorus hook',
        ].join('\n'),
        'manual',
      );
      const { droppedCues } = remapLyricsAndCues(chart, edited);

      // Line 2 was deleted with no close match -> its cue is reported in droppedCues.
      expect(droppedCues).toEqual([{ line: 2, placement: 'after', text: '2-bar tom build' }]);

      // Line 0 shifted to 1 -> (1, 'before') canonicalizes to (0, 'after').
      // Line 1 fuzzy-matched to 2 -> survives!
      // Line 3 exact-matched to 3 -> survives!
      expect(chart.content.lyricCues).toEqual([
        { line: 0, placement: 'after', text: 'Piano intro' },
        { line: 2, placement: 'end', text: 'Rim click' },
        { line: 3, placement: 'end', text: 'Open hats' },
      ]);
    });

    it('clears written lyric cues on clearAllCuts (Start fresh) and applyRedetectedSections (Re-detect)', () => {
      const { chart } = sampleChart(DEMO_LYRICS);
      chart.content.sections = analyzeStructure(chart.source).filter((s) => !s.candidate);
      upsertLyricCue(chart, { line: 0, placement: 'end', text: 'Light kick' });
      upsertLyricCue(chart, { line: 4, placement: 'after', text: 'Big build' });

      const copyForFresh = structuredClone(chart);
      clearAllCuts(copyForFresh);
      expect(copyForFresh.content.lyricCues).toBeUndefined();
      expect(copyForFresh.content.pinnedLines).toEqual([]);

      const fresh = analyzeStructure(chart.source).filter((s) => !s.candidate);
      applyRedetectedSections(chart, fresh, sourceAnalysisKey(chart.source));
      expect(chart.content.lyricCues).toBeUndefined();
      expect(chart.content.pinnedLines).toEqual([]);
    });

    it('keeps written cues through a first detection', () => {
      const { chart } = sampleChart(DEMO_LYRICS);
      chart.content.sections = [];
      upsertLyricCue(chart, { line: 0, placement: 'end', text: 'Light kick' });
      const fresh = analyzeStructure(chart.source).filter((s) => !s.candidate);
      applyRedetectedSections(chart, fresh, sourceAnalysisKey(chart.source), { keepCues: true });
      expect(chart.content.sections.length).toBeGreaterThan(0);
      expect(chart.content.lyricCues).toEqual([{ line: 0, placement: 'end', text: 'Light kick' }]);
    });

    it('round-trips lyricCues inside schema v1 backups without touching pins', () => {
      const { song, chart } = sampleChart(LYRICS);
      chart.content.pinnedLines = [0, 4];
      upsertLyricCue(chart, { line: 0, placement: 'before', text: 'Rubato intro' });
      upsertLyricCue(chart, { line: 2, placement: 'end', text: 'Snare roll' });
      expect(normalizeLyricCues(chart.content.lyricCues, chart.source.lines.length)).toHaveLength(
        2,
      );

      const library = emptyLibrary();
      library.songs.push(song);
      library.charts.push(chart);

      const parsed = BackupSchema.parse({
        format: 'drumcharter-project',
        schemaVersion: 1,
        exportedAt: now(),
        library,
      });
      const restored = parsed.library.charts[0];
      expect(restored.content.pinnedLines).toEqual([0, 4]);
      expect(restored.content.lyricCues).toEqual([
        { line: 0, placement: 'before', text: 'Rubato intro' },
        { line: 2, placement: 'end', text: 'Snare roll' },
      ]);
    });
  });
});
