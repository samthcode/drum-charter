import { describe, expect, it } from 'vitest';
import {
  analyzeChartTempoSuggestion,
  applyAutoTimingToChart,
  calculateRawBars,
  computeSectionSpans,
  sectionStartBpm,
  suggestBarsForSection,
  computeSectionBarSuggestions,
  recordDismissedSpot,
  snapBarCount,
  suggestTempoAdjustment,
  timingWindow,
} from './bar-detection';
import { cutAtLine, cutSections, ensureCutRanges, moveBoundary, removeSectionHeading } from './cut';
import {
  BackupSchema,
  SectionSchema,
  newSection,
  emptyLibrary,
  newChart,
  newSong,
  now,
} from './model';
import {
  analyzeStructure,
  attachLyricTiming,
  parseLyrics,
  recalculateSectionRoles,
} from './sectioning';
import {
  applyBarText,
  applySectionEditDraft,
  applySheetRole,
  barText,
  estimateChanges,
  followedEditSummary,
  type SectionEditDraft,
} from './sheet';

function buildTimedChart(
  plainRaw: string,
  lrcRaw: string,
  duration: number | null,
  bpm: number | null,
  meter = '4/4',
) {
  const song = newSong('Test Song', 'Test Artist');
  song.duration = duration;
  const plain = parseLyrics(plainRaw, 'lrclib');
  const source = attachLyricTiming(plain, lrcRaw, duration);
  const chart = newChart(song.id, source);
  chart.content.bpm = bpm;
  chart.content.bpmAuto = bpm !== null;
  chart.content.meter = meter;
  chart.content.sections = analyzeStructure(source).filter((section) => !section.candidate);
  chart.reviewed = true;
  return { song, chart };
}

describe('bar-count maths and snapping', () => {
  it('computes bars = seconds * BPM / (60 * beats per bar)', () => {
    // 16s at 120 BPM in 4/4 = 16 * 120 / 240 = 8 bars
    expect(calculateRawBars(16, 120, '4/4')).toBeCloseTo(8, 6);
    // 12s at 120 BPM in 3/4 = 12 * 120 / 180 = 8 bars
    expect(calculateRawBars(12, 120, '3/4')).toBeCloseTo(8, 6);
    // 24s at 120 BPM in 6/8 = 24 * 120 / 360 = 8 bars
    expect(calculateRawBars(24, 120, '6/8')).toBeCloseTo(8, 6);
    expect(calculateRawBars(0, 120, '4/4')).toBeNull();
    expect(calculateRawBars(16, 0, '4/4')).toBeNull();
  });

  it('weighs calculations towards 4, 8, 12, 16, and multiples of 4 for long sections', () => {
    // Exact multiples of 4
    expect(snapBarCount(4.0)).toMatchObject({
      bars: 4,
      confident: true,
      snappedToMultipleOf4: true,
    });
    expect(snapBarCount(8.0)).toMatchObject({
      bars: 8,
      confident: true,
      snappedToMultipleOf4: true,
    });
    expect(snapBarCount(12.0)).toMatchObject({
      bars: 12,
      confident: true,
      snappedToMultipleOf4: true,
    });
    expect(snapBarCount(16.0)).toMatchObject({
      bars: 16,
      confident: true,
      snappedToMultipleOf4: true,
    });

    for (const raw of [3.44, 7.45, 8.55, 15.4, 23.4]) {
      expect(snapBarCount(raw)).toMatchObject({ confident: false, snappedToMultipleOf4: true });
    }
    for (const raw of [6.78, 7, 8.89, 9, 9.14, 10.93, 11, 13, 15.1]) {
      expect(snapBarCount(raw)).toMatchObject({
        bars: Math.round(raw),
        confident: true,
        snappedToMultipleOf4: false,
      });
    }
  });

  it('allows non-multiple-of-4 bar counts when close to a whole integer (e.g. Queen 5/10 bars)', () => {
    expect(snapBarCount(5.0)).toMatchObject({
      bars: 5,
      confident: true,
      snappedToMultipleOf4: false,
    });
    expect(snapBarCount(6.05)).toMatchObject({
      bars: 6,
      confident: true,
      snappedToMultipleOf4: false,
    });
    expect(snapBarCount(9.8)).toMatchObject({
      bars: 10,
      confident: true,
      snappedToMultipleOf4: false,
    });
    expect(snapBarCount(14.0)).toMatchObject({
      bars: 14,
      confident: true,
      snappedToMultipleOf4: false,
    });
    expect(snapBarCount(5.15)).toMatchObject({
      bars: 5,
      confident: true,
      snappedToMultipleOf4: false,
    });
    expect(snapBarCount(9.9)).toMatchObject({
      bars: 10,
      confident: true,
      snappedToMultipleOf4: false,
    });
    expect(snapBarCount(10.18)).toMatchObject({
      bars: 10,
      confident: true,
      snappedToMultipleOf4: false,
    });
    expect(snapBarCount(2.05)).toMatchObject({
      bars: 2,
      confident: true,
      snappedToMultipleOf4: false,
    });
  });

  it('flags uncertain bar counts when neither close to a multiple of 4 nor a whole integer', () => {
    expect(snapBarCount(5.48)).toMatchObject({ confident: false });
    expect(snapBarCount(6.5)).toMatchObject({ confident: false });
    expect(snapBarCount(9.5)).toMatchObject({ confident: false });
    expect(snapBarCount(13.48)).toMatchObject({ confident: false });
    expect(snapBarCount(0.3)).toBeNull();
  });
});

describe('half-time and double-time tempo detection', () => {
  it('suggests double time when BPM * 2 snaps much more cleanly across the song', () => {
    // True song: 156 BPM with 5, 10, 5, 7 bar sections (at 78 BPM: 2.5, 5.0, 2.5, 3.5 bars)
    const barAt156 = 240 / 156;
    const durations = [5, 10, 5, 7].map((bars) => bars * barAt156);
    const result = suggestTempoAdjustment(durations, 78, '4/4');
    expect(result.adjustment).toBe('double');
    expect(result.suggestedBpm).toBe(156);

    // True song: 130 BPM with 4, 8, 12, 8 bar sections (at 65 BPM: 2, 4, 6, 4)
    const barAt130 = 240 / 130;
    const mult4Durations = [4, 8, 12, 8].map((bars) => bars * barAt130);
    const mult4Result = suggestTempoAdjustment(mult4Durations, 65, '4/4');
    expect(mult4Result.adjustment).toBe('double');
    expect(mult4Result.suggestedBpm).toBe(130);
  });

  it('suggests half time when BPM / 2 snaps much more cleanly across the song', () => {
    // True song: 90 BPM with sections slightly offset by 0.2 bars (3.2, 5.2, 7.2, 5.2 -> at 180 BPM: 6.4, 10.4, 14.4, 10.4, all unconfident)
    const barAt90 = 240 / 90;
    const durations = [3.2, 5.2, 7.2, 5.2].map((bars) => bars * barAt90);
    const result = suggestTempoAdjustment(durations, 180, '4/4');
    expect(result.adjustment).toBe('half');
    expect(result.suggestedBpm).toBe(90);
  });

  it('keeps the original tempo when it already snaps cleanly (no false flips)', () => {
    // Normal 120 BPM song with 8, 8, 8, 16 bars and minor +-0.1 bar timing jitter
    const barAt120 = 2.0;
    const normal = [8.1, 7.9, 8.05, 15.95].map((bars) => bars * barAt120);
    expect(suggestTempoAdjustment(normal, 120, '4/4').adjustment).toBe('none');

    // Genuine 174 BPM Drum & Bass with 8, 16, 16, 8 bars
    const barAt174 = 240 / 174;
    const dnb = [8, 16, 16, 8].map((bars) => bars * barAt174);
    expect(suggestTempoAdjustment(dnb, 174, '4/4').adjustment).toBe('none');

    // Genuine 90 BPM song with 5, 10, 5, 10 bar sections should not falsely double to 180 BPM
    const barAt90 = 240 / 90;
    const oddBars = [5, 10, 5, 10].map((bars) => bars * barAt90);
    expect(suggestTempoAdjustment(oddBars, 90, '4/4').adjustment).toBe('none');
  });
});

describe('intro, outro, and instrumental spotting with bar counts', () => {
  // 120 BPM in 4/4 => 1 bar = 2.0 seconds.
  // Typical line length = 4.0s (2 bars per line).
  // Intro: 0s -> 8s = 4 bars.
  // Verse 1: 8s -> 24s = 8 bars (lines at 8, 12, 16, 20; ends ~24s).
  // Chorus 1: 24s -> 40s = 8 bars (lines at 24, 28, 32, 36; line 36 ends ~40s).
  // Instrumental gap: 40s -> 56s = 8 bars (next line starts at 56s; gap 36->56 = 20s, minus 4s line = 16s = 8 bars).
  // Verse 2: 56s -> 72s = 8 bars (lines at 56, 60, 64, 68; last line ends ~72s).
  // Outro: 72s -> 88s = 8 bars (track duration 88s).
  const PLAIN = [
    '[Verse 1]',
    'Walking down the empty street tonight',
    'Watching all the neon fade from sight',
    'Footsteps echo on the rainy stone',
    'Counting every bar out on my own',
    '',
    '[Chorus]',
    'Hold the groove and let the cymbals ring',
    'Feel the pocket tighten on the swing',
    'Every measure landing right on one',
    'Keep the rhythm moving till we are done',
    '',
    '[Verse 2]',
    'Coming back around the second bend',
    'Driving steady all the way to end',
    'Snare is cracking clean across the floor',
    'Bring it home and open up the door',
  ].join('\n');

  const LRC = [
    '[00:08.00]Walking down the empty street tonight',
    '[00:12.00]Watching all the neon fade from sight',
    '[00:16.00]Footsteps echo on the rainy stone',
    '[00:20.00]Counting every bar out on my own',
    '[00:24.00]Hold the groove and let the cymbals ring',
    '[00:28.00]Feel the pocket tighten on the swing',
    '[00:32.00]Every measure landing right on one',
    '[00:36.00]Keep the rhythm moving till we are done',
    '[00:56.00]Coming back around the second bend',
    '[01:00.00]Driving steady all the way to end',
    '[01:04.00]Snare is cracking clean across the floor',
    '[01:08.00]Bring it home and open up the door',
  ].join('\n');

  it('spots intro, instrumental, and outro, snaps bar counts, and trims preceding sections', () => {
    const { chart } = buildTimedChart(PLAIN, LRC, 88, 120);
    const result = applyAutoTimingToChart(chart, { duration: 88 });

    expect(result.applied).toBe(true);
    expect(result.spotsAdded.map((spot) => [spot.role, spot.snap.bars])).toEqual([
      ['intro', 4],
      ['instrumental', 8],
      ['outro', 8],
    ]);

    const summary = chart.content.sections.map((section) => [
      section.role,
      section.bars,
      section.barsAuto,
      section.barsConfident,
      section.spotKey ?? null,
    ]);
    expect(summary).toEqual([
      ['intro', 4, true, true, 'intro'],
      ['verse', 8, true, true, null],
      ['chorus', 8, true, true, null],
      ['instrumental', 8, true, true, 'instrumental:8'],
      ['verse', 8, true, true, null],
      ['outro', 8, true, true, 'outro'],
    ]);
  });

  it('skips intro when the opening gap is under about a bar and skips outro when final line fills duration', () => {
    // First line at 1.0s = 0.5 bars at 120 BPM (under a bar -> skip Intro).
    // Last line at 29.0s, typical line 4.0s => vocal ends at 33.0s; track duration 34.0s => 1.0s = 0.5 bars (skip Outro).
    const shortPlain = [
      '[Verse]',
      'Line one',
      'Line two',
      'Line three',
      'Line four',
      '[Chorus]',
      'Line five',
      'Line six',
      'Line seven',
      'Line eight',
    ].join('\n');
    const shortLrc = [
      '[00:01.00]Line one',
      '[00:05.00]Line two',
      '[00:09.00]Line three',
      '[00:13.00]Line four',
      '[00:17.00]Line five',
      '[00:21.00]Line six',
      '[00:25.00]Line seven',
      '[00:29.00]Line eight',
    ].join('\n');

    const { chart } = buildTimedChart(shortPlain, shortLrc, 34, 120);
    applyAutoTimingToChart(chart, { duration: 34 });

    expect(chart.content.sections.map((s) => [s.role, s.bars])).toEqual([
      ['verse', 8],
      ['chorus', 8],
    ]);
  });

  it('splits a section when an instrumental gap occurs between two consecutive lines inside it', () => {
    const plain = [
      '[Verse]',
      'Line one of the opening half',
      'Line two before the guitar break',
      'Line three returning after solo',
      'Line four finishing the verse',
    ].join('\n');
    // Line spacing = 4s; gap between line 2 (4s) and line 3 (24s) is 20s => minus 4s = 16s = 8 bars!
    const lrc = [
      '[00:00.00]Line one of the opening half',
      '[00:04.00]Line two before the guitar break',
      '[00:24.00]Line three returning after solo',
      '[00:28.00]Line four finishing the verse',
    ].join('\n');

    const { chart } = buildTimedChart(plain, lrc, 32, 120);
    applyAutoTimingToChart(chart, { duration: 32 });

    expect(chart.content.sections.map((s) => [s.role, s.bars, s.lines.length])).toEqual([
      ['verse', 4, 2],
      ['instrumental', 8, 0],
      ['verse', 4, 2],
    ]);
  });

  it('adds no spotted sections to a lyrics-only song', () => {
    const { chart } = buildTimedChart(PLAIN, LRC, 88, 120);
    chart.content.sections = [];
    applyAutoTimingToChart(chart, { duration: 88 });
    expect(chart.content.sections).toEqual([]);
  });

  it('keeps deleted spotted sections deleted when the song is recalculated', () => {
    const { chart } = buildTimedChart(PLAIN, LRC, 88, 120);
    applyAutoTimingToChart(chart, { duration: 88 });

    // User deletes Intro and Instrumental.
    const intro = chart.content.sections.find((s) => s.role === 'intro')!;
    const inst = chart.content.sections.find((s) => s.role === 'instrumental')!;
    recordDismissedSpot(chart, intro);
    recordDismissedSpot(chart, inst);
    chart.content.sections = chart.content.sections.filter(
      (s) => s.id !== intro.id && s.id !== inst.id,
    );

    // Recalculate (e.g., after BPM or meter change).
    chart.content.bpm = 122;
    applyAutoTimingToChart(chart, { duration: 88 });

    expect(chart.content.sections.some((s) => s.role === 'intro')).toBe(false);
    expect(chart.content.sections.some((s) => s.role === 'instrumental')).toBe(false);
    expect(chart.content.sections.some((s) => s.role === 'outro')).toBe(true);
    expect(chart.content.dismissedSpots).toEqual(['intro', 'instrumental:8']);
  });

  it('preserves user-edited bar counts and manual BPM overrides on recalculation', () => {
    const { chart } = buildTimedChart(PLAIN, LRC, 88, 120);
    applyAutoTimingToChart(chart, { duration: 88 });

    const verse1 = chart.content.sections.find((s) => s.role === 'verse')!;
    const chorus1 = chart.content.sections.find((s) => s.role === 'chorus')!;
    applyBarText(verse1, '10'); // user overrides bars
    applyBarText(chorus1, '4 + 4'); // user enters freeform expression

    expect(verse1.barsAuto).toBe(false);
    expect(chorus1.barsAuto).toBe(false);

    // Change meter to 3/4 and recalculate: user edits stay intact, auto sections update.
    chart.content.meter = '3/4';
    applyAutoTimingToChart(chart, { duration: 88 });

    expect(verse1.bars).toBe(10);
    expect(chorus1.expression).toBe('4 + 4');
    // Intro was 8s at 120 BPM in 3/4 => 8 * 120 / 180 = 5.33 -> 5 (uncertain) or 4/5
    const intro = chart.content.sections.find((s) => s.role === 'intro')!;
    expect(intro.barsAuto).toBe(true);
    expect(intro.bars).not.toBe(4);
  });

  it('skips spotting and bar calculation quietly without timestamps or BPM', () => {
    const plainOnly = newChart('song-1', parseLyrics('[Verse]\nLine one\nLine two'));
    plainOnly.content.bpm = 120;
    plainOnly.content.sections = analyzeStructure(plainOnly.source);
    const noTiming = applyAutoTimingToChart(plainOnly);
    expect(noTiming.applied).toBe(false);
    expect(noTiming.spotsAdded).toEqual([]);
    expect(plainOnly.content.sections.every((s) => s.bars === null)).toBe(true);

    const { chart: noBpm } = buildTimedChart(PLAIN, LRC, 88, null);
    const skipped = applyAutoTimingToChart(noBpm, { duration: 88 });
    expect(skipped.applied).toBe(false);
    expect(skipped.spotsAdded).toEqual([]);
    expect(noBpm.content.sections.every((s) => s.bars === null)).toBe(true);
  });

  it('auto-adjusts half-time BPM when bpmAuto is true and exposes suggestion when manual', () => {
    // True 156 BPM song with 5, 10, 5, 7 bar sections; API gave half-time 78 BPM.
    const barAt156 = 240 / 156;
    const t0 = 0;
    const t1 = 5 * barAt156;
    const t2 = 15 * barAt156;
    const t3 = 20 * barAt156;
    const dur = 27 * barAt156;
    const fmt = (sec: number) => {
      const m = Math.floor(sec / 60);
      const s = (sec % 60).toFixed(2).padStart(5, '0');
      return `[${String(m).padStart(2, '0')}:${s}]`;
    };
    const plain = [
      '[Verse 1]',
      'A1',
      'A2',
      '[Chorus 1]',
      'B1',
      'B2',
      'B3',
      'B4',
      '[Verse 2]',
      'C1',
      'C2',
      '[Chorus 2]',
      'D1',
      'D2',
      'D3',
    ].join('\n');
    const lrc = [
      `${fmt(t0)}A1`,
      `${fmt(t0 + 2.5 * barAt156)}A2`,
      `${fmt(t1)}B1`,
      `${fmt(t1 + 2.5 * barAt156)}B2`,
      `${fmt(t1 + 5.0 * barAt156)}B3`,
      `${fmt(t1 + 7.5 * barAt156)}B4`,
      `${fmt(t2)}C1`,
      `${fmt(t2 + 2.5 * barAt156)}C2`,
      `${fmt(t3)}D1`,
      `${fmt(t3 + 2.5 * barAt156)}D2`,
      `${fmt(t3 + 5.0 * barAt156)}D3`,
    ].join('\n');

    const { chart } = buildTimedChart(plain, lrc, dur, 78);
    // When manual (bpmAuto = false), BPM is NOT overwritten, but suggestion is available.
    chart.content.bpmAuto = false;
    const manualSuggestion = analyzeChartTempoSuggestion(chart, dur);
    expect(manualSuggestion?.adjustment).toBe('double');
    expect(manualSuggestion?.suggestedBpm).toBe(156);
    applyAutoTimingToChart(chart, { duration: dur, allowTempoAdjustment: true });
    expect(chart.content.bpm).toBe(78);

    // When automatic (bpmAuto = true), allowTempoAdjustment snaps tempo to 156 BPM.
    chart.content.bpmAuto = true;
    const auto = applyAutoTimingToChart(chart, { duration: dur, allowTempoAdjustment: true });
    expect(auto.bpm).toBe(156);
    expect(chart.content.bpm).toBe(156);
    expect(
      computeSectionBarSuggestions(chart.content.sections, chart.source, {
        bpm: 156,
        duration: dur,
      }).map((item) => item.snap.bars),
    ).toEqual([5, 10, 5, 7]);
  });

  it('keeps pre-chorus adjacency across spotted instrumentals and leaves bars untouched during role recalculation (#35 + #36)', () => {
    // Verse 1 -> Pre-chorus 1 -> Chorus 1 -> Verse 2 -> Pre-chorus 2 -> [spotted 4-bar Instrumental] -> Chorus 2
    const plain = [
      'Morning light across the empty floor',
      'Waiting by the open backstage door',
      '',
      'Hold your breath and count it in now',
      'Everybody raise your hands up high',
      '',
      'Turn the speakers up and let it ring',
      'Every single voice begins to sing',
      '',
      'Evening shadows falling on the street',
      'Rhythm pounding steady in the heat',
      '',
      'Hold your breath and count it in now',
      'Everybody raise your hands up high',
      '',
      'Turn the speakers up and let it ring',
      'Every single voice begins to sing',
    ].join('\n');
    // 120 BPM in 4/4 => 1 bar = 2s, typical line = 4s; gap from 36s to 48s = 12s -> minus 4s = 8s = 4-bar Instrumental.
    const lrc = [
      '[00:00.00]Morning light across the empty floor',
      '[00:04.00]Waiting by the open backstage door',
      '[00:08.00]Hold your breath and count it in now',
      '[00:12.00]Everybody raise your hands up high',
      '[00:16.00]Turn the speakers up and let it ring',
      '[00:20.00]Every single voice begins to sing',
      '[00:24.00]Evening shadows falling on the street',
      '[00:28.00]Rhythm pounding steady in the heat',
      '[00:32.00]Hold your breath and count it in now',
      '[00:36.00]Everybody raise your hands up high',
      '[00:48.00]Turn the speakers up and let it ring',
      '[00:52.00]Every single voice begins to sing',
    ].join('\n');

    const { chart } = buildTimedChart(plain, lrc, 56, 120);
    applyAutoTimingToChart(chart, { duration: 56 });
    expect(chart.content.sections.map((s) => [s.role, s.bars])).toEqual([
      ['verse', 4],
      ['pre-chorus', 4],
      ['chorus', 4],
      ['verse', 4],
      ['pre-chorus', 4],
      ['instrumental', 4],
      ['chorus', 4],
    ]);

    // 1. Relabelling a spotted lyric-free Instrumental -> Solo must lock it without altering any vocal sections.
    const inst = chart.content.sections.find((s) => s.role === 'instrumental')!;
    applySheetRole(inst, 'solo');
    const soloResult = recalculateSectionRoles(chart.content.sections, inst.id);
    expect(soloResult.updatedIds).toEqual([]);
    expect(inst.locked).toBe(true);

    // 2. Relabelling the first Chorus keeps both Pre-choruses as 'pre-chorus' even across the spotted Solo,
    //    and preserves every section's bar counts and auto flags.
    const chorus1 = chart.content.sections.find((s) => s.role === 'chorus')!;
    applySheetRole(chorus1, 'chorus');
    recalculateSectionRoles(chart.content.sections, chorus1.id);
    expect(chart.content.sections.map((s) => [s.role, s.bars, s.barsAuto])).toEqual([
      ['verse', 4, true],
      ['pre-chorus', 4, true],
      ['chorus', 4, true],
      ['verse', 4, true],
      ['pre-chorus', 4, true],
      ['solo', 4, true],
      ['chorus', 4, true],
    ]);
  });

  it('integrates with cut page cutting, boundary moves, heading removal, and schema v1 backups', () => {
    const { song, chart } = buildTimedChart(PLAIN, LRC, 88, 120);
    applyAutoTimingToChart(chart, { duration: 88 });
    ensureCutRanges(chart);

    // Removing the spotted Intro via Cut page records it in dismissedSpots so recalculation keeps it deleted.
    const intro = cutSections(chart.content.sections).find((s) => s.role === 'intro')!;
    expect(removeSectionHeading(chart, intro.id)).toBe(true);
    expect(chart.content.dismissedSpots).toContain('intro');

    // Moving a boundary updates auto bar counts on adjacent auto sections.
    const chorus = cutSections(chart.content.sections).find((s) => s.role === 'chorus')!;
    expect(moveBoundary(chart, chorus.id, 'down')).toBe(true);
    // Chorus moved down 1 line (from 24s to 28s), Verse 1 extended (8s to 28s = 20s = 10 bars).
    const verse1 = cutSections(chart.content.sections).find((s) => s.role === 'verse')!;
    expect(verse1.bars).toBe(10);

    // Cutting inside a timed section calculates bar counts from timestamps rather than blindly using 8.
    cutAtLine(chart, 2); // splits Verse 1 at line 2 (16s): [8..16)=4 bars, [16..28)=6 bars
    const afterCut = cutSections(chart.content.sections);
    expect(afterCut[0].bars).toBe(4);
    expect(afterCut[1].bars).toBe(6);

    // Schema v1 backup round-trip preserves all new optional fields.
    song.bpm = 120;
    song.bpmSource = 'freqblog';
    const library = emptyLibrary();
    library.songs.push(song);
    library.charts.push(chart);
    const parsed = BackupSchema.parse({
      format: 'drumcharter-project',
      schemaVersion: 1,
      exportedAt: now(),
      library,
    });
    expect(parsed.library.songs[0].bpm).toBe(120);
    expect(parsed.library.songs[0].bpmSource).toBe('freqblog');
    expect(parsed.library.charts[0].content.dismissedSpots).toContain('intro');
  });
});

describe('local timing', () => {
  function timed(starts: number[], duration: number, bpm = 120) {
    const source = parseLyrics(starts.map((_, i) => `Line ${i}`).join('\n'), 'lrclib');
    source.lines.forEach((line, i) => (line.time = starts[i]));
    const chart = newChart('song', source);
    chart.content.bpm = bpm;
    chart.content.bpmAuto = true;
    chart.content.sections = source.lines.map((line, i) => ({
      ...newSection('Verse', 'verse', [line]),
      lyricRange: { start: i, end: i + 1 },
    }));
    return {
      chart,
      source,
      sections: chart.content.sections,
      options: { duration, bpm, spotGaps: false, allowTempoAdjustment: true },
    };
  }

  it('counts eight bars either side of a 100 to 156 BPM change, including in Cut', () => {
    const at = (8 * 240) / 100,
      fast = (8 * 240) / 156;
    const { chart, source, sections, options } = timed([0, at, at + fast], at + 2 * fast, 100);
    sections[1].bpm = 156;
    applyAutoTimingToChart(chart, options);
    expect(sections.map((s) => s.bars)).toEqual([8, 8, 8]);
    expect(sectionStartBpm(sections, sections[2].id, 100)).toBe(156);
    expect(suggestBarsForSection(sections[2], source, chart, options.duration)?.bars).toBe(8);
    expect(chart.content.bpm).toBe(100);
  });

  it('uses a local tempo while the rest of the song has no BPM', () => {
    const { chart, source, sections, options } = timed([0, 16, 32], 48);
    chart.content.bpm = null;
    sections[1].bpm = 120;
    sections[1].bpmScope = 'section';
    applyAutoTimingToChart(chart, options);
    expect(sections.map((s) => s.bars)).toEqual([null, 8, null]);
    expect(suggestBarsForSection(sections[1], source, chart)?.bars).toBe(8);
    expect(chart.content.bpm).toBeNull();
    expect(snapBarCount(10000)).toBeNull();
  });

  it('stops a draft Cut suggestion at the end of its own range', () => {
    const { chart, source, sections, options } = timed([0, 8, 16, 24], 32);
    chart.content.sections = [sections[0], sections[3]];
    sections[0].bpm = 180;
    expect(suggestBarsForSection(sections[1], source, chart, options.duration)?.bars).toBe(6);
  });

  it('restores BPM but carries metre after changes within a section', () => {
    const { chart, sections, options } = timed([0, 20], 32);
    sections[0].bpmScope = 'section';
    sections[0].changes = [{ id: 'a', bar: 5, bpm: 60, meter: '3/4', note: '' }];
    applyAutoTimingToChart(chart, options);
    expect(sections.map((s) => s.bars)).toEqual([8, 8]);
    expect(sectionStartBpm(sections, sections[1].id, 120)).toBe(120);
  });

  it('corrects both sides of a vocal pickup and respects an explicit zero', () => {
    const { sections, source, options } = timed([0, 15], 32);
    for (const pickupBeats of [undefined, 2, 0, 1.5]) {
      sections[1].pickupBeats = pickupBeats;
      const spans = computeSectionSpans(sections, source, options);
      const boundary = 15 + (pickupBeats ?? 2) / 2;
      expect(spans.get(sections[0].id)?.end).toBe(boundary);
      expect(spans.get(sections[1].id)?.start).toBe(boundary);
    }
  });

  it('uses the carried tempo for an instrumental ending at a pickup', () => {
    const { chart, source, sections, options } = timed([0, 2, 4, 6, 15, 18, 20, 22], 24);
    chart.content.sections = [sections[0], sections[4]];
    for (const [i, s] of chart.content.sections.entries()) {
      s.lines = source.lines.slice(i * 4, i * 4 + 4);
      s.lyricRange = { start: i * 4, end: i * 4 + 4 };
    }
    sections[0].bpm = 240;
    sections[4].pickupBeats = 4;
    applyAutoTimingToChart(chart, { ...options, spotGaps: true });
    expect(chart.content.sections.map((s) => s.bars)).toEqual([8, 8, 8]);
    expect(
      computeSectionSpans(chart.content.sections, source, options).get(
        chart.content.sections[1].id,
      ),
    ).toEqual({ start: 8, end: 16 });
  });

  it('keeps a weak double-time fit as a suggestion', () => {
    const { chart, options } = timed([0, 8, 24, 48], 64, 60);
    const result = applyAutoTimingToChart(chart, options);
    expect(result.tempoSuggestion?.adjustment).toBe('double');
    expect(result.bpm).toBe(60);
  });

  it('accepts fractional pickups alongside legacy text and validates optional v1 fields', () => {
    const section = {
      ...newSection('A', 'verse'),
      pickup: 'and',
      pickupBeats: 1.5,
      bpmScope: 'section',
    };
    expect(SectionSchema.parse(section)).toMatchObject(section);
    // A plain beat count left in the older free-text field becomes the vocal entry.
    expect(
      SectionSchema.parse({ ...section, pickup: '2 beats', pickupBeats: undefined }),
    ).toMatchObject({ pickup: '', pickupBeats: 2 });
    expect(
      SectionSchema.parse({ ...section, pickup: '1.5', pickupBeats: undefined }),
    ).toMatchObject({ pickup: '', pickupBeats: 1.5 });
    for (const pickupBeats of [-1, 16.1])
      expect(SectionSchema.safeParse({ ...section, pickupBeats }).success).toBe(false);
    expect(SectionSchema.safeParse({ ...section, bpmScope: 'song' }).success).toBe(false);
  });
});

it('shifts a late vocal to the downbeat at the local tempo, updating both neighbours', () => {
  const source = parseLyrics('[00:00.00]First\n[00:18.00]Second\n[00:32.00]Last');
  const chart = newChart('test', source);
  chart.content.bpm = 90;
  const sections = (chart.content.sections = source.lines.map((line) =>
    newSection('', 'verse', [line]),
  ));
  Object.assign(sections[1], { bpm: 120, bpmScope: 'section', vocalDelayBeats: 4 });
  const options = { duration: 48, spotGaps: false };
  applyAutoTimingToChart(chart, options);
  expect(sections.map((s) => s.bars)).toEqual([6, 8, 6]);
  expect(suggestBarsForSection(sections[1], source, chart, 48)?.bars).toBe(8);
  expect(SectionSchema.parse(sections[1]).vocalDelayBeats).toBe(4);
  expect(SectionSchema.safeParse({ ...sections[1], vocalDelayBeats: 17 }).success).toBe(false);
  sections[0].bars = 9;
  sections[0].barsAuto = false;
  sections[1].vocalDelayBeats = 2;
  applyAutoTimingToChart(chart, options);
  expect(sections[0].bars).toBe(9);
  expect(
    computeSectionSpans(sections, source, { bpm: 90, duration: 48 }).get(sections[1].id)?.start,
  ).toBe(17);
});

describe('counted bars carry into the next section', () => {
  // 120 BPM: a bar is two seconds. The chorus's last line arrives late, so its
  // estimate rounds up to 11 and the instrumental after it rounds down to 7.
  const PLAIN = [
    '[Verse 1]',
    'Walking down the empty street tonight',
    'Watching all the neon fade from sight',
    'Footsteps echo on the rainy stone',
    'Counting every bar out on my own',
    '',
    '[Chorus]',
    'Hold the groove and let the cymbals ring',
    'Feel the pocket tighten on the swing',
    'Every measure landing right on one',
    'Keep the rhythm moving till we are done',
    'Then we land it all again for one',
    '',
    '[Verse 2]',
    'Coming back around the second bend',
    'Driving steady all the way to end',
    'Snare is cracking clean across the floor',
    'Bring it home and open up the door',
  ].join('\n');
  const LRC = [
    '[00:08.00]Walking down the empty street tonight',
    '[00:12.00]Watching all the neon fade from sight',
    '[00:16.00]Footsteps echo on the rainy stone',
    '[00:20.00]Counting every bar out on my own',
    '[00:24.00]Hold the groove and let the cymbals ring',
    '[00:28.00]Feel the pocket tighten on the swing',
    '[00:32.00]Every measure landing right on one',
    '[00:36.00]Keep the rhythm moving till we are done',
    '[00:41.00]Then we land it all again for one',
    '[00:59.00]Coming back around the second bend',
    '[01:03.00]Driving steady all the way to end',
    '[01:07.00]Snare is cracking clean across the floor',
    '[01:11.00]Bring it home and open up the door',
  ].join('\n');

  function estimated() {
    const { chart } = buildTimedChart(PLAIN, LRC, 80, 120);
    applyAutoTimingToChart(chart, { duration: 80 });
    return chart;
  }
  const bars = (chart: ReturnType<typeof estimated>) =>
    chart.content.sections.map((section) => [section.role, section.bars]);
  function countBars(
    chart: ReturnType<typeof estimated>,
    sectionId: string,
    text: string,
    updateIds?: string[],
  ) {
    const section = chart.content.sections.find((s) => s.id === sectionId)!;
    const draft: SectionEditDraft = {
      role: section.role,
      roleTouched: false,
      isCue: false,
      customTitle: '',
      useCustomTitle: false,
      barsText: text,
      barsConfirmed: false,
      notes: section.notes,
      highlight: section.highlight,
      highlightTouched: false,
      updateIds,
    };
    return applySectionEditDraft(chart, sectionId, draft, { duration: 80 });
  }

  it('gives the instrumental the bar a shorter chorus count leaves', () => {
    const chart = estimated();
    expect(bars(chart)).toEqual([
      ['intro', 4],
      ['verse', 8],
      ['chorus', 11],
      ['instrumental', 7],
      ['verse', 8],
      ['outro', 3],
    ]);
    const [, , chorus, instrumental] = chart.content.sections;
    const offered = estimateChanges(
      chart.content.sections,
      chart.source,
      { bpm: 120, duration: 80 },
      chorus.id,
      (draft) => applyBarText(draft, '10'),
    );
    expect(offered).toEqual([{ id: instrumental.id, from: 7, to: 8 }]);

    // Left alone, the estimate stays as it was.
    const kept = structuredClone(chart);
    expect(countBars(kept, chorus.id, '10').recountedIds).toBeUndefined();
    expect(bars(kept)[3]).toEqual(['instrumental', 7]);

    const result = countBars(chart, chorus.id, '10', [instrumental.id]);
    expect(bars(chart)).toEqual([
      ['intro', 4],
      ['verse', 8],
      ['chorus', 10],
      ['instrumental', 8],
      ['verse', 8],
      ['outro', 3],
    ]);
    expect(chart.content.sections[3].barsAuto).toBe(true);
    expect(result.recountedIds).toEqual([instrumental.id]);
    expect(followedEditSummary(chart, chorus.id, result)).toBeNull();
    // The drummer chose both in one Save, so one Undo takes both back.
    expect(result.snapshots).toHaveLength(1);
  });

  it('takes a longer count out of a lyric-free section after it', () => {
    const chart = estimated();
    const [, , chorus, instrumental] = chart.content.sections;
    const offered = estimateChanges(
      chart.content.sections,
      chart.source,
      { bpm: 120, duration: 80 },
      chorus.id,
      (draft) => applyBarText(draft, '12'),
    );
    expect(offered).toEqual([{ id: instrumental.id, from: 7, to: 6 }]);
  });

  it('keeps the timing the next count recalculates on later passes', () => {
    const chart = estimated();
    countBars(chart, chart.content.sections[2].id, '10');
    applyAutoTimingToChart(chart, { duration: 80, spotGaps: false });
    expect(chart.content.sections[3].bars).toBe(8);
    // The chorus showed 11 (10.5 bars of recording); counted at 10, its end moves
    // back by the one whole bar the drummer took off, so the instrumental gains it.
    const spans = computeSectionSpans(chart.content.sections, chart.source, {
      bpm: 120,
      duration: 80,
    });
    expect(spans.get(chart.content.sections[3].id)?.start).toBe(43);
  });

  it('never moves the next downbeat past its first lyric: that bar came from the start', () => {
    const chart = estimated();
    const [, verse, chorus] = chart.content.sections;
    const offered = estimateChanges(
      chart.content.sections,
      chart.source,
      { bpm: 120, duration: 80 },
      verse.id,
      (draft) => applyBarText(draft, '9'),
    );
    expect(offered).toEqual([]);
    countBars(chart, verse.id, '9', [chorus.id]);
    expect(bars(chart)[2]).toEqual(['chorus', 11]);
  });

  it('offers only the estimates the edit itself changes', () => {
    const chart = estimated();
    const [, verse, chorus, instrumental] = chart.content.sections;
    // An estimate already out of step before this edit is not offered again.
    verse.bars = 6;
    const offered = estimateChanges(
      chart.content.sections,
      chart.source,
      { bpm: 120, duration: 80 },
      chorus.id,
      (draft) => applyBarText(draft, '10'),
    );
    expect(offered.map((change) => change.id)).toEqual([instrumental.id]);
  });

  it('leaves a counted next section and earlier estimates alone', () => {
    const chart = estimated();
    const [, verse, chorus, instrumental] = chart.content.sections;
    applyBarText(instrumental, '7');
    const result = countBars(chart, chorus.id, '10');
    expect(result.recountedIds).toBeUndefined();
    expect(result.snapshots).toHaveLength(1);
    expect([verse.bars, barText(instrumental), instrumental.barsAuto]).toEqual([8, '7', false]);
  });

  it('ignores a count too far from the recording to be a moved downbeat', () => {
    const chart = estimated();
    const result = countBars(chart, chart.content.sections[2].id, '4');
    expect(result.recountedIds).toBeUndefined();
    expect(chart.content.sections[3].bars).toBe(7);
  });

  it('places a section against its first lyric and neighbours for the Timing page', () => {
    const chart = estimated();
    const [, verse, chorus, instrumental] = chart.content.sections;
    const options = { bpm: 120, duration: 80 };
    const window = timingWindow(chart.content.sections, chart.source, options, chorus.id);
    expect(window).toMatchObject({
      lyric: { time: 24, text: 'Hold the groove and let the cymbals ring' },
      beat: 0.5,
      previous: { id: verse.id },
      current: { id: chorus.id },
      next: { id: instrumental.id },
    });
    expect(window!.current.start).toBeLessThanOrEqual(24);
    expect(window!.previous!.end).toBe(window!.current.start);

    // A late vocal entry moves the downbeat a bar before the lyric.
    chorus.vocalDelayBeats = 4;
    const late = timingWindow(chart.content.sections, chart.source, options, chorus.id);
    expect(late!.current.start).toBe(22);
    expect(
      timingWindow(chart.content.sections, chart.source, { ...options, bpm: null }, chorus.id),
    ).toBeNull();
  });
});

describe('bar-grid alignment and calibrated gap spotting', () => {
  it('aligns late vocal entries and multi-section chains to the inferred 4-bar grid', () => {
    // 120 BPM => 1 bar = 2s. True sections are 8, 8, 8, 8 bars (boundaries at 0, 16, 32, 48, 64s),
    // but Chorus 1 enters 1.3 bars late (18.6s) and Chorus 2 enters 0.4 bars early (47.2s).
    const plain = [
      '[Verse 1]',
      'Line one of the opening verse',
      'Line two of the opening verse',
      '[Chorus 1]',
      'Line one of the first chorus',
      'Line two of the first chorus',
      '[Verse 2]',
      'Line one of the second verse',
      'Line two of the second verse',
      '[Chorus 2]',
      'Line one of the second chorus',
      'Line two of the second chorus',
    ].join('\n');
    const lrc = [
      '[00:00.00]Line one of the opening verse',
      '[00:08.00]Line two of the opening verse',
      '[00:18.60]Line one of the first chorus',
      '[00:24.00]Line two of the first chorus',
      '[00:32.00]Line one of the second verse',
      '[00:40.00]Line two of the second verse',
      '[00:47.20]Line one of the second chorus',
      '[00:56.00]Line two of the second chorus',
    ].join('\n');
    const { chart } = buildTimedChart(plain, lrc, 64, 120);
    applyAutoTimingToChart(chart, { duration: 64, spotGaps: false });
    expect(chart.content.sections.map((s) => s.bars)).toEqual([8, 8, 8, 8]);
    // Boundaries shifted by > 0.25 bars from raw vocal timestamps stay marked uncertain.
    expect(chart.content.sections.map((s) => s.barsConfident)).toEqual([
      false,
      false,
      false,
      false,
    ]);

    // Adding an explicit 1-bar vocal delay on Verse 2 (moving its downbeat from 32s to 30s)
    // lengthens Verse 2 (8 -> 9) and shortens Chorus 1 (8 -> 7) without shifting Chorus 2.
    const [verse1, chorus1, verse2] = chart.content.sections;
    const delayed = structuredClone(chart.content.sections);
    delayed[2].vocalDelayBeats = 4;
    expect(
      computeSectionBarSuggestions(delayed, chart.source, { bpm: 120, duration: 64 }).find(
        (s) => s.sectionId === verse2.id,
      )?.snap.bars,
    ).toBe(9);
    expect(
      estimateChanges(
        chart.content.sections,
        chart.source,
        { bpm: 120, duration: 64 },
        verse2.id,
        (draft) => {
          draft.vocalDelayBeats = 4;
        },
      ).map((c) => [c.id, c.from, c.to]),
    ).toEqual([[chorus1.id, 8, 7]]);

    // Setting "Vocal on the 1" (pickupBeats = 0) on a section whose following boundary is
    // DP-aligned (late vocal entry) must not drop the next boundary's alignment.
    const lateNext = buildTimedChart(
      plain,
      [
        '[00:00.00]Line one of the opening verse',
        '[00:08.00]Line two of the opening verse',
        '[00:16.00]Line one of the first chorus',
        '[00:24.00]Line two of the first chorus',
        '[00:34.60]Line one of the second verse',
        '[00:40.00]Line two of the second verse',
        '[00:48.00]Line one of the second chorus',
        '[00:56.00]Line two of the second chorus',
      ].join('\n'),
      64,
      120,
    ).chart;
    applyAutoTimingToChart(lateNext, { duration: 64, spotGaps: false });
    expect(lateNext.content.sections.map((s) => s.bars)).toEqual([8, 8, 8, 8]);
    expect(
      estimateChanges(
        lateNext.content.sections,
        lateNext.source,
        { bpm: 120, duration: 64 },
        lateNext.content.sections[1].id,
        (draft) => {
          draft.pickupBeats = 0;
        },
      ),
    ).toEqual([]);

    // Setting a vocal pickup immediately after a spotted instrumental must not shift later
    // section boundaries or offer spurious changes to downstream sections.
    const soloLines: string[] = [];
    const soloPlain: string[] = [];
    const nominalStarts = [16, 32, 64, 80, 96];
    const firstTimes = [16, 32, 64, 81.6, 97.6];
    const fmt = (sec: number) =>
      `[${String(Math.floor(sec / 60)).padStart(2, '0')}:${(sec % 60).toFixed(2).padStart(5, '0')}]`;
    for (let s = 0; s < nominalStarts.length; s++) {
      soloPlain.push(`[Verse ${s + 1}]`);
      for (let l = 0; l < 4; l++) {
        const text = `Original lyric section ${s + 1} line ${l + 1}`;
        const t = l === 0 ? firstTimes[s] : nominalStarts[s] + l * 4;
        soloPlain.push(text);
        soloLines.push(`${fmt(t)}${text}`);
      }
    }
    const soloChart = buildTimedChart(soloPlain.join('\n'), soloLines.join('\n'), 112, 120).chart;
    applyAutoTimingToChart(soloChart, { duration: 112 });
    expect(soloChart.content.sections.map((s) => [s.role, s.bars])).toEqual([
      ['intro', 8],
      ['verse', 8],
      ['verse', 8],
      ['instrumental', 8],
      ['verse', 8],
      ['verse', 8],
      ['verse', 8],
    ]);
    const afterSolo = soloChart.content.sections[4];
    expect(
      estimateChanges(
        soloChart.content.sections,
        soloChart.source,
        { bpm: 120, duration: 112 },
        afterSolo.id,
        (draft) => {
          draft.pickupBeats = 2;
        },
      ),
    ).toEqual([]);

    // Same invariant when the gap is an explicit lyric-free [Instrumental] heading:
    // initial spotting, spotGaps: false recalculation, and vocal pickups after the heading
    // all stay consistent without leaking into downstream sections.
    const headingStarts = [0, 16, 48, 64, 80];
    const makeHeadingChart = (firstOffsets: number[]) => {
      const hPlain: string[] = [];
      const hLrc: string[] = [];
      for (let s = 0; s < headingStarts.length; s++) {
        if (s === 2) hPlain.push('[Instrumental]');
        hPlain.push(`[Verse ${s + 1}]`);
        for (let l = 0; l < 4; l++) {
          const text = `Heading lyric section ${s + 1} line ${l + 1}`;
          const t = headingStarts[s] + (l === 0 ? firstOffsets[s] : l * 4);
          hPlain.push(text);
          hLrc.push(`${fmt(t)}${text}`);
        }
      }
      return buildTimedChart(hPlain.join('\n'), hLrc.join('\n'), 96, 120).chart;
    };

    const headingPickup = makeHeadingChart([0, 0, 0, 1.6, 0]);
    applyAutoTimingToChart(headingPickup, { duration: 96 });
    expect(headingPickup.content.sections.map((s) => s.bars)).toEqual([8, 8, 8, 8, 8, 8]);
    headingPickup.content.sections[3].pickupBeats = 4;
    applyAutoTimingToChart(headingPickup, { duration: 96 });
    expect(headingPickup.content.sections.map((s) => s.bars)).toEqual([8, 8, 9, 7, 8, 8]);

    const headingStable = makeHeadingChart([0, 1.6, 0, 2.6, 0]);
    applyAutoTimingToChart(headingStable, { duration: 96 });
    const initialHeadingBars = headingStable.content.sections.map((s) => s.bars);
    applyAutoTimingToChart(headingStable, { duration: 96, spotGaps: false });
    expect(headingStable.content.sections.map((s) => s.bars)).toEqual(initialHeadingBars);

    // Confirming an already-displayed bar count must not shift neighbouring sections.
    expect(
      estimateChanges(
        chart.content.sections,
        chart.source,
        { bpm: 120, duration: 64 },
        chorus1.id,
        (draft) => applyBarText(draft, '8'),
      ),
    ).toEqual([]);
    expect(
      estimateChanges(
        chart.content.sections,
        chart.source,
        { bpm: 120, duration: 64 },
        verse1.id,
        (draft) => applyBarText(draft, '8'),
      ),
    ).toEqual([]);
    applyBarText(chorus1, '8');
    applyAutoTimingToChart(chart, { duration: 64, spotGaps: false });
    expect(chart.content.sections.map((s) => s.bars)).toEqual([8, 8, 8, 8]);
  });

  it('still spots an instrumental intro lead-in before an auto-detected chorus-tease intro', () => {
    // 120 BPM => 1 bar = 2s. 16s instrumental lead-in (8 bars) before a 2-line chorus tease (4 bars).
    const plain = [
      'Carry all the light with me\nLet the river take us free',
      'Early dawn on painted stone\nWalking through the quiet road\nLong shadows stretch across the lane\nWait until the evening rain',
      'Carry all the light with me\nLet the river take us free\nSing it back across the bay\nNever let it slip away',
      'Autumn leaves begin to fall\nLanterns hanging on the wall\nDistant music down the hall\nEchoes answering the call',
      'Carry all the light with me\nLet the river take us free\nSing it back across the bay\nNever let it slip away',
    ].join('\n\n');
    const lrc = [
      '[00:16.00]Carry all the light with me',
      '[00:20.00]Let the river take us free',
      '[00:24.00]Early dawn on painted stone',
      '[00:28.00]Walking through the quiet road',
      '[00:32.00]Long shadows stretch across the lane',
      '[00:36.00]Wait until the evening rain',
      '[00:40.00]Carry all the light with me',
      '[00:44.00]Let the river take us free',
      '[00:48.00]Sing it back across the bay',
      '[00:52.00]Never let it slip away',
      '[00:56.00]Autumn leaves begin to fall',
      '[01:00.00]Lanterns hanging on the wall',
      '[01:04.00]Distant music down the hall',
      '[01:08.00]Echoes answering the call',
      '[01:12.00]Carry all the light with me',
      '[01:16.00]Let the river take us free',
      '[01:20.00]Sing it back across the bay',
      '[01:24.00]Never let it slip away',
    ].join('\n');
    const { chart } = buildTimedChart(plain, lrc, 88, 120);
    applyAutoTimingToChart(chart, { duration: 88 });
    expect(chart.content.sections.map((s) => [s.role, s.bars, s.lines.length])).toEqual([
      ['intro', 8, 0],
      ['intro', 4, 2],
      ['verse', 8, 4],
      ['chorus', 8, 4],
      ['verse', 8, 4],
      ['chorus', 8, 4],
    ]);
  });

  it('avoids spurious 1-2 bar outros and fast-tempo sub-7.5s false instrumentals', () => {
    // 180 BPM => 1 bar = 1.333s. A 5.5s gap between Verse and Chorus is 4.1 bars (minus 1.5s line = 4.0s = 3 bars),
    // and a 3.0s fadeout at the end is 2.25 bars (< 2.4 bars / < 4.5s) -> neither should spawn a spotted gap.
    const plain = [
      '[Verse]',
      'Fast line one',
      'Fast line two',
      'Fast line three',
      'Fast line four',
      '[Chorus]',
      'Hook line one',
      'Hook line two',
      'Hook line three',
      'Hook line four',
    ].join('\n');
    const lrc = [
      '[00:00.00]Fast line one',
      '[00:01.50]Fast line two',
      '[00:03.00]Fast line three',
      '[00:04.50]Fast line four',
      '[00:10.67]Hook line one',
      '[00:12.17]Hook line two',
      '[00:13.67]Hook line three',
      '[00:15.17]Hook line four',
    ].join('\n');
    const { chart } = buildTimedChart(plain, lrc, 19.5, 180);
    applyAutoTimingToChart(chart, { duration: 19.5 });
    expect(chart.content.sections.map((s) => s.role)).toEqual(['verse', 'chorus']);
  });

  it('jointly aligns spotted instrumental boundaries to regular 4-bar phrases', () => {
    // 120 BPM => 1 bar = 2s. Verse spans 0..16s (8 bars), Instrumental spans 16..32s (8 bars),
    // Chorus spans 32..48s (8 bars). Because line spacing is 2s, last line at 12s estimates inst start at 14s (9 bars),
    // which joint refinement snaps cleanly to 8 + 8 instead of 7 + 9.
    const plain = [
      '[Verse]',
      'First line',
      'Second line',
      'Third line',
      'Fourth line',
      '[Chorus]',
      'Chorus one',
      'Chorus two',
      'Chorus three',
      'Chorus four',
    ].join('\n');
    const lrc = [
      '[00:00.00]First line',
      '[00:02.00]Second line',
      '[00:04.00]Third line',
      '[00:12.00]Fourth line',
      '[00:32.00]Chorus one',
      '[00:36.00]Chorus two',
      '[00:40.00]Chorus three',
      '[00:44.00]Chorus four',
    ].join('\n');
    const { chart } = buildTimedChart(plain, lrc, 48, 120);
    applyAutoTimingToChart(chart, { duration: 48 });
    expect(chart.content.sections.map((s) => [s.role, s.bars])).toEqual([
      ['verse', 8],
      ['instrumental', 8],
      ['chorus', 8],
    ]);

    // A second recalculation and standalone span reconstruction must stay identical.
    applyAutoTimingToChart(chart, { duration: 48 });
    expect(chart.content.sections.map((s) => [s.role, s.bars])).toEqual([
      ['verse', 8],
      ['instrumental', 8],
      ['chorus', 8],
    ]);
    const spans = computeSectionSpans(chart.content.sections, chart.source, {
      bpm: 120,
      duration: 48,
    });
    expect(spans.get(chart.content.sections[0].id)).toEqual({ start: 0, end: 16 });
    expect(spans.get(chart.content.sections[1].id)).toEqual({ start: 16, end: 32 });
  });
});
