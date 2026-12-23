import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CUT_BARS,
  applyDetectionOnOpen,
  applyFoundLyrics,
  applyRedetectedSections,
  applySectionLyricsCopy,
  buildCutSegments,
  canMoveBoundary,
  canonicalCueSlot,
  clearAllCuts,
  unpinAllLyrics,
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
  syncChartRanges,
  toggleChartPinnedLine,
  upsertLyricCue,
} from './cut';
import { cueLyrics } from './lyric-links';
import {
  BackupSchema,
  duplicateChart,
  emptyLibrary,
  newChart,
  newSection,
  newSong,
  now,
  sourceAnalysisKey,
  type Chart,
  type Section,
} from './model';
import { analyzeStructure, parseLyrics, recalculateSectionRoles } from './sectioning';
import { applySheetRole } from './sheet';
import { hasAnalysisBaseline } from './slicing-state';
import { DEMO_LYRICS } from './demo';

function sampleChart(rawLyrics: string) {
  const source = parseLyrics(rawLyrics, 'manual');
  const song = newSong('Midnight Neon', 'The Night Owls');
  const chart = newChart(song.id, source);
  return { song, chart };
}

/** Source index of each section's first lyric, the line detection pins. */
function firstLines(chart: Chart) {
  const index = new Map(chart.source.lines.map((line, i) => [line.id, i]));
  return chart.content.sections
    .map((section) => index.get(section.lines.find((line) => line.text.trim())?.id ?? ''))
    .filter((i): i is number => i !== undefined)
    .sort((a, b) => a - b);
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

    first.bpm = 106;
    first.bpmScope = 'section';
    first.pickupBeats = 0.5;
    const clip = copySectionMetadata(first, 'Chorus 1');
    pasteSectionMetadata(second, clip);

    expect(second.role).toBe('chorus');
    expect(second.bars).toBe(8);
    expect(second).toMatchObject({ bpm: 106, bpmScope: 'section', pickupBeats: 0.5 });
    first.pickupBeats = undefined;
    first.vocalDelayBeats = 3;
    pasteSectionMetadata(second, copySectionMetadata(first, 'Chorus 1'));
    expect(second.pickupBeats).toBeUndefined();
    expect(second.vocalDelayBeats).toBe(3);
    expect(second.notes).toBe('Big snare, crash on 1');
    expect(second.lyricRange).toEqual({ start: 4, end: 14 });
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

  it('replaces stale pinned lines with each new first lyric on rebuild, and cut-page syncing never resurrects them', () => {
    const { chart } = sampleChart(DEMO_LYRICS);
    chart.content.sections = analyzeStructure(chart.source).filter((s) => !s.candidate);
    ensureCutRanges(chart);
    chart.content.pinnedLines = [1, 5, 11];
    syncChartRanges(chart);

    const fresh = analyzeStructure(chart.source).filter((s) => !s.candidate);
    applyRedetectedSections(chart, fresh, sourceAnalysisKey(chart.source));

    const firsts = firstLines(chart);
    expect(firsts).toHaveLength(fresh.length);
    expect(firsts).not.toContain(1);
    expect(chart.content.pinnedLines).toEqual(firsts);
    expect(chart.content.cueLines).toBeUndefined();

    ensureCutRanges(chart);
    syncChartRanges(chart);
    expect(extractPinnedLines(chart)).toEqual(firsts);
    expect(chart.content.sections.every((s) => s.cueIds.length === 1)).toBe(true);

    unpinAllLyrics(chart);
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

    it('clears written lyric cues on clearAllCuts (Start fresh) and applyRedetectedSections (Rebuild from current lyrics)', () => {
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
      expect(chart.content.pinnedLines).toEqual(firstLines(chart));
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

describe('lyrics, cues and sections across a change of words', () => {
  const VERSE = ['Alpha morning light', 'Bravo open road', 'Charlie steady rain'];
  const CHORUS = ['Delta sing it loud', 'Echo all night long'];
  const words = (lines: string[][]) => lines.map((stanza) => stanza.join('\n')).join('\n\n');

  it('never gives a new line the ID of a removed line that a section copy still holds', () => {
    const { chart } = sampleChart(words([VERSE]));
    const copy = newSection('Verse', 'verse', structuredClone(chart.source.lines));
    chart.content.sections = [copy];
    remapLyricsAndCues(
      chart,
      parseLyrics(words([['Alpha morning light', 'Zulu quiet thunder', 'Charlie steady rain']])),
    );
    expect(new Set(chart.source.lines.map((line) => line.id)).size).toBe(3);
    // A cue on the new line belongs to the new words, not to the copy that kept the old line.
    upsertLyricCue(chart, { line: 1, placement: 'end', text: 'Fill' });
    expect(lyricCuesForSection(chart.content.lyricCues, copy, chart.source)).toEqual([]);
    expect(copy.lines.map((line) => line.text)).toEqual(VERSE);
  });

  it('leaves an independent section copy alone while range-backed sections follow an edit', () => {
    const { chart } = sampleChart(words([VERSE, CHORUS]));
    ensureCutRanges(chart);
    cutAtLine(chart, 3);
    const [verse, chorus] = cutSections(chart.content.sections);
    const local = [{ ...structuredClone(chart.source.lines[3]), text: 'Delta whisper it' }];
    applySectionLyricsCopy(chart, chorus.id, { lines: local, cueIds: [] });
    expect(chorus.lyricRange).toBeUndefined();

    remapLyricsAndCues(
      chart,
      parseLyrics(
        words([
          ['Count in', ...VERSE],
          ['Delta sing it louder', 'Echo all night long'],
        ]),
      ),
    );
    expect(chorus.lines).toEqual(local);
    expect(chorus.lyricRange).toBeUndefined();
    expect(resolveSectionLines(verse, chart.source).map((line) => line.text)).toEqual(VERSE);
  });

  it('never moves a local-only pin onto a source line that only appears after an edit', () => {
    const { chart } = sampleChart(words([VERSE, CHORUS]));
    ensureCutRanges(chart);
    cutAtLine(chart, 3);
    const chorus = cutSections(chart.content.sections)[1];
    delete chorus.lyricRange;
    chorus.lines = [
      ...structuredClone(chart.source.lines.slice(3)),
      { id: 'local-ad-lib', text: 'Ad lib', stanza: 1, time: null },
    ];
    chorus.cueIds = ['local-ad-lib'];
    delete chart.content.pinnedLines;

    remapLyricsAndCues(chart, parseLyrics(words([VERSE, [...CHORUS, 'Ad lib']])));
    const adLib = chart.source.lines.findIndex((line) => line.text === 'Ad lib');
    expect(adLib).toBe(5);
    expect(extractPinnedLines(chart)).not.toContain(adLib);
    // Reloading migrates pins again: it must not find the new line by its text either.
    const reloaded = structuredClone(chart);
    migrateChartPinnedLines(reloaded);
    expect(extractPinnedLines(reloaded)).not.toContain(adLib);
    expect(reloaded.content.sections[1].cueIds).toEqual(['local-ad-lib']);
  });

  it('keeps both sections’ words and pins when a section’s lyrics run into another’s', () => {
    for (const saved of [false, true]) {
      const { chart } = sampleChart(words([VERSE, ['Delta sing it loud']]));
      ensureCutRanges(chart);
      cutAtLine(chart, 2);
      const [first, second] = cutSections(chart.content.sections);
      toggleChartPinnedLine(chart, first.id, chart.source.lines[1].id);
      const overlap = structuredClone(chart.source.lines.slice(1, 4));
      // Chosen in the section lyric editor, or saved like that before overlaps were refused.
      if (saved) {
        second.lyricRange = { start: 1, end: 4 };
        syncChartRanges(chart);
      } else {
        applySectionLyricsCopy(chart, second.id, { lines: overlap, cueIds: [overlap[0].id] });
      }
      remapLyricsAndCues(chart, parseLyrics(words([VERSE, ['Delta sing it loud', 'Outro hum']])));

      const text = (section: Section) =>
        resolveSectionLines(section, chart.source).map((line) => line.text);
      expect(text(first)).toEqual(VERSE.slice(0, 2));
      expect(text(second)).toEqual([...VERSE.slice(1), 'Delta sing it loud']);
      expect(cueLyrics(first).map((line) => line.text)).toEqual([VERSE[1]]);
      expect(extractPinnedLines(chart)).toEqual([1]);
    }
  });

  it('keeps each repeated line’s cue on its own occurrence when another is added', () => {
    const { chart } = sampleChart(['Hey hey hey', 'Hey hey hey', 'Go'].join('\n'));
    upsertLyricCue(chart, { line: 0, placement: 'end', text: 'One' });
    upsertLyricCue(chart, { line: 1, placement: 'end', text: 'Two' });
    const { droppedCues } = remapLyricsAndCues(
      chart,
      parseLyrics(['Hey hey hey', 'Hey hey hey', 'Hey hey hey', 'Go'].join('\n')),
    );
    expect(droppedCues).toEqual([]);
    expect(chart.content.lyricCues).toEqual([
      { line: 0, placement: 'end', text: 'One' },
      { line: 1, placement: 'end', text: 'Two' },
    ]);
  });

  it('does not count a repeated word more often than the other line holds it', () => {
    const { chart } = sampleChart(['Hey hey hey', 'Hey hey hey', 'Go'].join('\n'));
    upsertLyricCue(chart, { line: 0, placement: 'end', text: 'One' });
    remapLyricsAndCues(chart, parseLyrics(['Hey hey hey', 'Hey', 'Go'].join('\n')));
    expect(chart.content.lyricCues).toEqual([{ line: 0, placement: 'end', text: 'One' }]);
  });

  it('lets the section whose range holds a line decide its pin, whatever a copy of it says', () => {
    const { chart } = sampleChart(words([VERSE, ['Delta sing it loud']]));
    ensureCutRanges(chart);
    cutAtLine(chart, 2);
    const [first, second] = cutSections(chart.content.sections);
    const shared = chart.source.lines[1].id;
    const overlap = structuredClone(chart.source.lines.slice(1, 4));
    applySectionLyricsCopy(chart, second.id, { lines: overlap, cueIds: [shared] });
    expect(second.lyricRange).toBeUndefined();
    // The copy's pin stays its own: it does not appear in, or stick to, the range that holds it.
    expect(first.cueIds).toEqual([]);
    expect(second.cueIds).toEqual([shared]);
    toggleChartPinnedLine(chart, first.id, shared);
    expect(first.cueIds).toEqual([shared]);
    toggleChartPinnedLine(chart, first.id, shared);
    expect(first.cueIds).toEqual([]);
    expect(extractPinnedLines(chart)).toEqual([]);
    // Unpinning the copy leaves the range's own pin.
    toggleChartPinnedLine(chart, first.id, shared);
    toggleChartPinnedLine(chart, second.id, shared);
    expect(second.cueIds).toEqual([]);
    expect(first.cueIds).toEqual([shared]);
    expect(extractPinnedLines(chart)).toEqual([1]);
  });

  it('gives a reworded line a new ID, so a copy of the old words never shows its cue', () => {
    const { chart } = sampleChart(words([VERSE]));
    const copy = newSection('Verse', 'verse', structuredClone(chart.source.lines));
    chart.content.sections = [copy];
    const before = chart.source.lines.map((line) => line.id);
    upsertLyricCue(chart, { line: 1, placement: 'end', text: 'Fill' });
    expect(lyricCuesForSection(chart.content.lyricCues, copy, chart.source)).toHaveLength(1);

    remapLyricsAndCues(
      chart,
      parseLyrics(words([['Alpha morning light', 'Bravo open roads', 'Charlie steady rain']])),
    );
    const after = chart.source.lines.map((line) => line.id);
    expect([after[0], after[2]]).toEqual([before[0], before[2]]);
    expect(after[1]).not.toBe(before[1]);
    // The cue follows its reworded line, which the copy's old words no longer are.
    expect(chart.content.lyricCues).toEqual([{ line: 1, placement: 'end', text: 'Fill' }]);
    expect(lyricCuesForSection(chart.content.lyricCues, copy, chart.source)).toEqual([]);

    // Punctuation or case alone is a rewording too.
    const reworded = chart.source.lines[0].id;
    remapLyricsAndCues(
      chart,
      parseLyrics(words([['Alpha, morning light!', 'Bravo open roads', 'Charlie steady rain']])),
    );
    expect(chart.source.lines[0].id).not.toBe(reworded);
    expect(chart.source.lines[2].id).toBe(before[2]);
  });

  it('lets a range that grows over a line a copy pinned make its own choice', () => {
    const { chart } = sampleChart(words([VERSE, CHORUS]));
    ensureCutRanges(chart);
    cutAtLine(chart, 3);
    const [verse, chorus] = cutSections(chart.content.sections);
    const shared = chart.source.lines[3];
    const local = [
      structuredClone(shared),
      { ...structuredClone(chart.source.lines[4]), text: 'Echo' },
    ];
    applySectionLyricsCopy(chart, chorus.id, { lines: local, cueIds: [shared.id] });
    expect(chorus.lyricRange).toBeUndefined();
    expect(extractPinnedLines(chart)).toEqual([3]);

    applySectionLyricsCopy(chart, verse.id, {
      lines: structuredClone(chart.source.lines.slice(0, 4)),
      cueIds: [],
    });
    expect(verse.lyricRange).toEqual({ start: 0, end: 4 });
    expect(verse.cueIds).toEqual([]);
    expect(extractPinnedLines(chart)).toEqual([]);
    expect(chorus.cueIds).toEqual([shared.id]);
  });

  describe('the first detection on open', () => {
    it('detects a chart with no sections, keeping written cues but not older pins or dismissed spots', () => {
      const { chart } = sampleChart(DEMO_LYRICS);
      chart.reviewed = true;
      chart.content.sections = [];
      chart.content.pinnedLines = [2, 6];
      chart.content.dismissedSpots = ['intro'];
      upsertLyricCue(chart, { line: 1, placement: 'end', text: 'Light kick' });
      const fresh = analyzeStructure(chart.source).filter((s) => !s.candidate);

      expect(applyDetectionOnOpen(chart, fresh, sourceAnalysisKey(chart.source))).toBe(true);
      expect(chart.content.sections).toHaveLength(fresh.length);
      expect(chart.content.lyricCues).toEqual([{ line: 1, placement: 'end', text: 'Light kick' }]);
      expect(extractPinnedLines(chart)).toEqual(firstLines(chart));
      expect(extractPinnedLines(chart)).not.toContain(2);
      ensureCutRanges(chart);
      expect(chart.content.sections.every((section) => section.cueIds.length === 1)).toBe(true);
      expect(chart.content.dismissedSpots).toBeUndefined();
      expect(hasAnalysisBaseline(chart)).toBe(true);
      expect(chart.view).toBe('chart');
    });

    it('takes an untouched start as its baseline, and leaves no placeholder when cues block that', () => {
      const untouched = sampleChart(DEMO_LYRICS).chart;
      const fresh = analyzeStructure(untouched.source).filter((s) => !s.candidate);
      expect(applyDetectionOnOpen(untouched, fresh, sourceAnalysisKey(untouched.source))).toBe(
        true,
      );
      expect(untouched.content.sections.map((s) => s.name)).toEqual(fresh.map((s) => s.name));
      expect(untouched.reviewed).toBe(true);

      const cued = sampleChart(DEMO_LYRICS).chart;
      cued.content.sections = [];
      upsertLyricCue(cued, { line: 0, placement: 'end', text: 'Rim' });
      expect(applyDetectionOnOpen(cued, fresh, sourceAnalysisKey(cued.source))).toBe(true);
      expect(cued.content.sections.map((s) => s.name)).toEqual(fresh.map((s) => s.name));
      expect(cued.content.lyricCues).toHaveLength(1);
    });

    it('changes nothing for a sectioned chart, the lyrics view, or lyrics that have changed', () => {
      const { chart } = sampleChart(DEMO_LYRICS);
      const fresh = analyzeStructure(chart.source).filter((s) => !s.candidate);
      const key = sourceAnalysisKey(chart.source);
      chart.reviewed = true;
      chart.content.sections = [newSection('Groove', 'verse')];
      const sectioned = structuredClone(chart);
      expect(applyDetectionOnOpen(chart, fresh, key)).toBe(false);
      expect(chart).toEqual(sectioned);

      chart.content.sections = [];
      chart.view = 'lyrics';
      expect(applyDetectionOnOpen(chart, fresh, key)).toBe(false);
      chart.view = 'chart';
      expect(applyDetectionOnOpen(chart, fresh, 'other words')).toBe(false);
      expect(chart.content.sections).toEqual([]);
    });
  });

  describe('Find lyrics', () => {
    it('replaces a sectioned chart’s sections, pins and cues, and treats the result as reviewed', () => {
      const { chart } = sampleChart(words([VERSE, CHORUS]));
      const before = structuredClone(chart.source);
      chart.originalSource = structuredClone(before);
      chart.reviewed = false;
      chart.content.sections = [newSection('Old', 'verse', structuredClone(chart.source.lines))];
      chart.content.pinnedLines = [0];
      chart.content.dismissedSpots = ['outro'];
      upsertLyricCue(chart, { line: 0, placement: 'end', text: 'Stale' });
      const source = parseLyrics(DEMO_LYRICS);
      const fresh = analyzeStructure(source).filter((s) => !s.candidate);

      expect(applyFoundLyrics(chart, source, fresh)).toEqual({
        droppedCues: [{ line: 0, placement: 'end', text: 'Stale' }],
      });
      expect(chart.content.sections.map((s) => s.name)).toEqual(fresh.map((s) => s.name));
      expect(chart.content.lyricCues).toBeUndefined();
      expect(chart.content.dismissedSpots).toBeUndefined();
      expect(hasAnalysisBaseline(chart)).toBe(true);
      expect(chart.reviewed).toBe(true);
      expect(chart.view).toBe('chart');
      expect(chart.originalSource).toEqual(before);
    });

    it('carries cues into new words on an unsectioned chart and reports the ones it cannot', () => {
      const { chart } = sampleChart(words([VERSE]));
      chart.content.sections = [];
      chart.view = 'lyrics';
      upsertLyricCue(chart, { line: 1, placement: 'end', text: 'Toms' });
      upsertLyricCue(chart, { line: 2, placement: 'end', text: 'Crash' });
      const copy = duplicateChart(chart);

      for (const target of [chart, copy]) {
        const { droppedCues } = applyFoundLyrics(
          target,
          parseLyrics(words([['Intro hum', 'Alpha morning light', 'Bravo open road']])),
          null,
        );
        expect(droppedCues).toEqual([{ line: 2, placement: 'end', text: 'Crash' }]);
        expect(target.content.lyricCues).toEqual([{ line: 2, placement: 'end', text: 'Toms' }]);
        expect(target.content.sections).toEqual([]);
        expect(target.view).toBe('lyrics');
      }
    });

    it('leaves every section its own words and pins when an instrumental takes the lyrics away', () => {
      const { chart } = sampleChart(words([VERSE, CHORUS]));
      ensureCutRanges(chart);
      cutAtLine(chart, 3);
      const [verse, chorus] = cutSections(chart.content.sections);
      toggleChartPinnedLine(chart, verse.id, chart.source.lines[1].id);
      upsertLyricCue(chart, { line: 3, placement: 'end', text: 'Crash' });
      const copy = duplicateChart(chart);
      const instrumental = parseLyrics('');

      for (const target of [chart, copy]) {
        const { droppedCues } = applyFoundLyrics(target, instrumental, null);
        const [v, c] = cutSections(target.content.sections);
        expect(droppedCues).toEqual([{ line: 3, placement: 'end', text: 'Crash' }]);
        expect(target.source.lines).toEqual([]);
        expect(v.lyricRange).toBeUndefined();
        expect(v.lines.map((line) => line.text)).toEqual(VERSE);
        expect(c.lines.map((line) => line.text)).toEqual(CHORUS);
        expect(cueLyrics(v).map((line) => line.text)).toEqual([VERSE[1]]);
        expect(target.content.lyricCues ?? []).toEqual([]);
      }
      expect(chorus.lines.map((line) => line.text)).toEqual(CHORUS);
    });
  });
});

describe('words of a section’s own', () => {
  /** Three sections of two lines. The first has reworded, extra and missing lines of its own. */
  const edited = () => {
    const made = newChart('song', parseLyrics('a1\na2\n\nb1\nb2\n\nc1\nc2'));
    const { lines } = made.source;
    made.content.sections = [0, 2, 4].map((at) => ({
      ...newSection('Part', 'verse', structuredClone(lines.slice(at, at + 2))),
      id: `s${at}`,
      bars: 8,
    }));
    return made;
  };
  const words = (made: Chart) =>
    made.content.sections.map((section) => section.lines.map((line) => line.text).join(' / '));
  const own = (id: string, text: string) => ({ id, text, time: null, stanza: 0 });

  it('survive an edit to the cuts elsewhere', () => {
    const edits: [(made: Chart) => unknown, string[]][] = [
      [(made) => moveBoundary(made, 's4', 'down'), ['mine / a2 / more', 'b1 / b2 / c1', 'c2']],
      [(made) => cutAtLine(made, 3), ['mine / a2 / more', 'b1', 'b2', 'c1 / c2']],
      [(made) => insertEmptyCutSection(made), ['mine / a2 / more', 'b1 / b2', 'c1 / c2', '']],
      [(made) => removeSectionHeading(made, 's4'), ['mine / a2 / more', 'b1 / b2 / c1 / c2']],
    ];
    for (const [edit, expected] of edits) {
      const made = edited();
      const { lines } = made.content.sections[0];
      lines[0].text = 'mine';
      lines.push(own('new', 'more'));
      made.content.sections[0].cueIds = ['new'];
      edit(made);
      expect(words(made)).toEqual(expected);
      expect(made.content.sections[0].cueIds).toContain('new');
      expect(made.source.lines.map((line) => line.text).join()).toBe('a1,a2,b1,b2,c1,c2');
    }
  });

  it('go with their line when it changes section', () => {
    for (const [edit, expected] of [
      [(made: Chart) => cutAtLine(made, 1), ['mine', 'a2 / more', 'b1 / b2', 'c1 / c2']],
      [(made: Chart) => moveBoundary(made, 's2', 'up'), ['mine', 'a2 / more / b1 / b2', 'c1 / c2']],
      [
        (made: Chart) => removeSectionHeading(made, 's0'),
        ['mine / a2 / more / b1 / b2', 'c1 / c2'],
      ],
    ] as const) {
      const made = edited();
      const { lines } = made.content.sections[0];
      lines[0].text = 'mine';
      lines.push(own('new', 'more'));
      edit(made);
      expect(words(made)).toEqual(expected);
    }
  });

  it('stay put when they match none of the song', () => {
    const made = edited();
    made.content.sections[1].lines = [own('x', 'all new'), own('y', 'words')];
    cutAtLine(made, 5);
    expect(made.content.sections.find((s) => s.id === 's2')!.lines).toHaveLength(2);
    const gone = edited();
    gone.content.sections[1].lines = [own('x', 'all new')];
    removeSectionHeading(gone, 's2');
    expect(words(gone).join(' ')).toContain('all new');
  });

  it('do not bring back a line taken out of a section', () => {
    const made = edited();
    made.content.sections[0].lines.pop();
    moveBoundary(made, 's4', 'down');
    expect(words(made)).toEqual(['a1', 'b1 / b2 / c1', 'c2']);
  });

  it('are never lost or doubled, whatever the chart', () => {
    let seed = 7;
    const upTo = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let run = 0; run < 3000; run++) {
      const song = Array.from({ length: 12 }, (_, i) => `Line ${i}`).join('\n');
      const made = newChart('song', parseLyrics(song));
      const sections: Section[] = (made.content.sections = []);
      for (let at = upTo(2), end = 0; at < 12; at = end + (upTo(5) ? 0 : 1)) {
        end = Math.min(12, at + 1 + upTo(4));
        const lines = structuredClone(made.source.lines.slice(at, end));
        const mine = own(`own${run}-${at}`, `Own ${at}`);
        const change = upTo(6);
        if (change === 0) lines[upTo(lines.length)].text = mine.text;
        if (change === 1) lines.splice(upTo(lines.length + 1), 0, mine);
        if (change === 2 && lines.length > 1) lines.splice(upTo(lines.length), 1);
        if (change === 3) lines.splice(0, lines.length, mine);
        sections.push({ ...newSection('Part', 'verse', lines), bars: 8 });
        if (!upTo(4)) sections.push({ ...newSection('Break', 'solo'), bars: 4 });
      }
      const all = () => made.content.sections.flatMap((s) => s.lines.map((line) => line.text));
      const each = () =>
        new Map(made.content.sections.map((s) => [s.id, s.lines.map((line) => line.text)]));
      const [before, rows] = [all(), each()];
      const at = upTo(sections.length);
      const { id } = sections[at];
      const edit = upTo(4);
      if (edit === 0) cutAtLine(made, upTo(12));
      if (edit === 1) insertEmptyCutSection(made, { atIndex: upTo(6) });
      if (edit === 2) removeSectionHeading(made, id);
      if (edit === 3) {
        // Only this heading moves, so only the two sections it stands between can change.
        const near = [id, sections[at - 1]?.id, sections[at + 1]?.id];
        moveBoundary(made, id, upTo(2) ? 'up' : 'down');
        for (const [other, words] of each())
          if (!near.includes(other)) expect(words, `run ${run}`).toEqual(rows.get(other));
      } else expect(all(), `run ${run}`).toEqual(expect.arrayContaining(before));
      expect(new Set(all()).size, `run ${run}`).toBe(all().length);
    }
  });
});
