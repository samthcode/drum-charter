import { describe, expect, it } from 'vitest';
import { sectionBars } from '../bar-count';
import { newDrumSheet } from '../drums';
import { ChartSchema, newChart, newSection, newSong } from '../model';
import { buildSectionTimeline } from '../play-follow';
import { sectionTimings } from '../section-tempo';
import type { Analysis } from './analysis';
import {
  adjustSectionBoundary,
  applyTapSplit,
  canAdjustSectionBoundary,
  findNearestSeam,
  planTapSplit,
  seamDeltaForTime,
  seamPreviewTime,
  waveformSeams,
} from './tap-split';
import { mediaSections } from './sync';

function sampleAnalysis(): Analysis {
  return {
    version: 3,
    duration: 64,
    silence: { start: 0.4, end: 63.5, gaps: [] },
    changes: [{ time: 24.4, change: 6.2 }],
    tempo: {
      bpm: 120,
      confidence: 0.85,
      alternative: 60,
      firstBeat: 0.4,
      stability: 'steady',
      meter: { meter: '4/4', confidence: 0.8 },
    },
    cues: [],
  };
}

describe('tap-to-split and boundary refinement', () => {
  it('holds the split pointer at the start of the current bar until the next bar begins', () => {
    const song = newSong('Bar Start Hold', 'Drummer');
    const chart = newChart(song.id);
    chart.content.bpm = 120; // 2.0 s per bar in 4/4
    chart.content.meter = '4/4';
    chart.content.sections = [
      { ...newSection('Intro', 'intro'), bars: 8, barsAuto: false }, // 0..16s
      { ...newSection('Verse', 'verse'), bars: 8, barsAuto: false }, // 16..32s
    ];
    const timeline = buildSectionTimeline(chart.content.sections, { bpm: 120, meter: '4/4' });
    const planAt = (mediaTime: number) =>
      planTapSplit({
        chart,
        mediaTime,
        offset: 0,
        duration: 40,
        timeline,
        tempo: { bpm: 120, meter: '4/4' },
        analysis: null,
      });

    // Anywhere inside bar 1 ([0s, 2s)) cannot split because bar 1 starts at the section edge.
    expect(planAt(0.2).kind).toBe('too-close');
    expect(planAt(1.9).kind).toBe('too-close');

    // Anywhere inside bar 2 ([2s, 4s)) holds at 2.0s (bar 1 | bar 2) until bar 3 begins at 4.0s.
    for (const t of [2.0, 2.5, 3.9]) {
      const plan = planAt(t);
      expect(plan.kind).toBe('split-section');
      if (plan.kind === 'split-section') {
        expect(plan.barInSection).toBe(1);
        expect(plan.snappedTime).toBeCloseTo(2.0, 3);
      }
    }

    // Crossing into bar 3 steps to 4.0s and waits there until 6.0s.
    const bar3 = planAt(5.95);
    expect(bar3.kind).toBe('split-section');
    if (bar3.kind === 'split-section') {
      expect(bar3.barInSection).toBe(2);
      expect(bar3.snappedTime).toBeCloseTo(4.0, 3);
    }

    // Even at the very end of bar 8 (15.9s), it stays at bar 8 start (14.0s) rather than jumping to 16.0s.
    const bar8 = planAt(15.9);
    expect(bar8.kind).toBe('split-section');
    if (bar8.kind === 'split-section') {
      expect(bar8.barInSection).toBe(7);
      expect(bar8.snappedTime).toBeCloseTo(14.0, 3);
    }

    // Crossing into bar 1 of Verse (16.05s) immediately enters Verse and cannot split at its edge.
    expect(planAt(16.05).kind).toBe('too-close');
    const verseBar2 = planAt(18.9);
    expect(verseBar2.kind).toBe('split-section');
    if (verseBar2.kind === 'split-section') {
      expect(verseBar2.sectionId).toBe(chart.content.sections[1].id);
      expect(verseBar2.barInSection).toBe(1);
      expect(verseBar2.snappedTime).toBeCloseTo(18.0, 3);
    }
  });

  it('carves sections from scratch on an empty chart and keeps splitting cleanly', () => {
    const song = newSong('Live Take', 'Drummer');
    const chart = newChart(song.id);
    const analysis = sampleAnalysis();

    // First tap at 8.5s (4.05 bars after bar 1 at 0.4s at 120 BPM → start of bar 5 = 4 completed bars).
    const firstPlan = planTapSplit({
      chart,
      mediaTime: 8.5,
      offset: 0,
      duration: 64,
      timeline: null,
      tempo: { bpm: 0, meter: '4/4' },
      analysis,
    });
    expect(firstPlan.kind).toBe('start-chart');
    const firstOutcome = applyTapSplit(chart, firstPlan, 64);
    expect(firstOutcome.ok).toBe(true);
    expect(chart.content.bpm).toBe(120);
    expect(chart.content.sections).toHaveLength(2);
    expect(chart.content.sections[0].bars).toBe(4);
    expect(chart.content.sections[1].bars).toBe(28);

    // Second tap 8 bars later (at 24.4s) splits Section 2 via canonical splitSection!
    const timeline = buildSectionTimeline(chart.content.sections, { bpm: 120, meter: '4/4' });
    const secondPlan = planTapSplit({
      chart,
      mediaTime: 24.4,
      offset: 0.4,
      duration: 64,
      timeline,
      tempo: { bpm: 120, meter: '4/4' },
      analysis,
    });
    expect(secondPlan.kind).toBe('split-section');
    const secondOutcome = applyTapSplit(chart, secondPlan, 64);
    expect(secondOutcome.ok).toBe(true);
    expect(chart.content.sections.map(sectionBars)).toEqual([4, 8, 20]);
    expect(() => ChartSchema.parse(chart)).not.toThrow();
  });

  it('nudges a section boundary ±1 bar while preserving total bar sum and tempos', () => {
    const song = newSong('Groove', 'Band');
    const chart = newChart(song.id);
    chart.content.bpm = 120;
    chart.content.meter = '4/4';
    chart.content.sections = [
      { ...newSection('Intro', 'intro'), bars: 4, barsAuto: false },
      { ...newSection('Verse', 'verse'), bars: 8, barsAuto: false, bpm: 130 },
      { ...newSection('Chorus', 'chorus'), bars: 8, barsAuto: false },
    ];
    const beforeTimings = sectionTimings(chart.content.sections, 120, '4/4');

    const plus = adjustSectionBoundary(chart, chart.content.sections[0].id, 1);
    expect(plus.ok).toBe(true);
    expect(chart.content.sections.map(sectionBars)).toEqual([5, 7, 8]);
    // Verse still starts at 130 BPM after moving its boundary!
    const afterTimings = sectionTimings(chart.content.sections, 120, '4/4');
    expect(afterTimings.get(chart.content.sections[1].id)?.runs[0].bpm).toBe(
      beforeTimings.get(chart.content.sections[1].id)?.runs[0].bpm,
    );

    // Refuses to shrink a section below 1 bar.
    const blocked = adjustSectionBoundary(chart, chart.content.sections[0].id, -5);
    expect(blocked.ok).toBe(false);
    expect(chart.content.sections.map(sectionBars)).toEqual([5, 7, 8]);
  });

  it('reports silenced scores when shrinking a section past a placed score', () => {
    const song = newSong('Scored', 'Band');
    const chart = newChart(song.id);
    chart.content.bpm = 120;
    chart.content.meter = '4/4';
    const sheet = { ...newDrumSheet('Fill'), playsFrom: { bar: 4 } };
    chart.content.sections = [
      { ...newSection('Verse', 'verse'), bars: 4, barsAuto: false, sheets: [sheet] },
      { ...newSection('Chorus', 'chorus'), bars: 4, barsAuto: false },
    ];
    const outcome = adjustSectionBoundary(chart, chart.content.sections[0].id, -2);
    expect(outcome.ok).toBe(true);
    expect(outcome.message).toContain('score now starts past the end');
  });

  it('lists adjustable waveform seams and selects the closest boundary to the playhead', () => {
    const song = newSong('Seams', 'Band');
    const chart = newChart(song.id);
    chart.content.bpm = 120;
    chart.content.meter = '4/4';
    chart.content.sections = [
      { ...newSection('Intro', 'intro'), bars: 4 },
      { ...newSection('Verse', 'verse'), bars: 8 },
      { ...newSection('Chorus', 'chorus'), bars: 8 },
    ];
    const timeline = buildSectionTimeline(chart.content.sections, { bpm: 120, meter: '4/4' });
    const media = mediaSections(timeline, 1.0, 60);
    const seams = waveformSeams(chart, media, { bpm: 120, meter: '4/4' });
    expect(seams).toHaveLength(2);
    expect(seams[0].time).toBeCloseTo(9.0, 2); // 1s offset + 4 bars * 2s
    expect(seams[1].time).toBeCloseTo(25.0, 2); // 9s + 8 bars * 2s

    // Midpoint between seams is 17.0s.
    expect(findNearestSeam(seams, 10.0)?.leftId).toBe(chart.content.sections[0].id);
    expect(findNearestSeam(seams, 17.0)?.leftId).toBe(chart.content.sections[0].id);
    expect(findNearestSeam(seams, 17.1)?.leftId).toBe(chart.content.sections[1].id);
    expect(findNearestSeam(seams, 35.0)?.leftId).toBe(chart.content.sections[1].id);
  });

  it('preserves legacy 6/8 tempoUnit (quavers) and handles mid-section tempo changes and negative offsets', () => {
    // Legacy 6/8: bpm 180 with undefined tempoUnit counts quavers → 6 quavers = 2.0 s/bar.
    const song = newSong('Legacy Compound', 'Drummer');
    const chart = newChart(song.id);
    chart.content.bpm = 180;
    chart.content.meter = '6/8';
    chart.content.sections = [{ ...newSection('Verse', 'verse'), bars: 8, barsAuto: false }];
    const legacyTimeline = buildSectionTimeline(chart.content.sections, { bpm: 180, meter: '6/8' });
    const legacyPlan = planTapSplit({
      chart,
      mediaTime: 8.0, // exact bar 4 (4 * 2s)
      offset: 0,
      duration: 30,
      timeline: legacyTimeline,
      tempo: { bpm: 180, meter: '6/8' },
      analysis: null,
    });
    expect(legacyPlan.kind).toBe('split-section');
    if (legacyPlan.kind === 'split-section') expect(legacyPlan.barInSection).toBe(4);

    // Mid-section tempo change: 4 bars @ 120 BPM (8s) + 4 bars @ 240 BPM (4s) = 12s; tap at 10s = bar 6.
    const tempoChart = newChart(song.id);
    tempoChart.content.bpm = 120;
    tempoChart.content.meter = '4/4';
    tempoChart.content.sections = [
      {
        ...newSection('Verse', 'verse'),
        bars: 8,
        barsAuto: false,
        changes: [{ id: 'chg-1', bar: 5, bpm: 240, meter: '', note: 'Double' }],
      },
    ];
    const tempoTimeline = buildSectionTimeline(tempoChart.content.sections, {
      bpm: 120,
      meter: '4/4',
    });
    const midPlan = planTapSplit({
      chart: tempoChart,
      mediaTime: 10.0,
      offset: 0,
      duration: 30,
      timeline: tempoTimeline,
      tempo: { bpm: 120, meter: '4/4' },
      analysis: null,
    });
    expect(midPlan.kind).toBe('split-section');
    if (midPlan.kind === 'split-section') {
      expect(midPlan.barInSection).toBe(6);
      expect(midPlan.snappedTime).toBeCloseTo(10.0, 2);
    }

    // Negative offset: offset = -4.0 shifts song bar 4 (8.0s song time) to 4.0s media time.
    const negChart = newChart(song.id);
    negChart.content.bpm = 120;
    negChart.content.meter = '4/4';
    negChart.content.sections = [{ ...newSection('Verse', 'verse'), bars: 8, barsAuto: false }];
    const negTimeline = buildSectionTimeline(negChart.content.sections, { bpm: 120, meter: '4/4' });
    const negPlan = planTapSplit({
      chart: negChart,
      mediaTime: 4.0,
      offset: -4.0,
      duration: 30,
      timeline: negTimeline,
      tempo: { bpm: 120, meter: '4/4' },
      analysis: null,
    });
    expect(negPlan.kind).toBe('split-section');
    if (negPlan.kind === 'split-section') expect(negPlan.barInSection).toBe(4);
  });

  it('re-partitions mid-section changes cleanly across a nudged boundary', () => {
    const song = newSong('Changes', 'Drummer');
    const chart = newChart(song.id);
    chart.content.bpm = 120;
    chart.content.meter = '4/4';
    chart.content.sections = [
      {
        ...newSection('Verse', 'verse'),
        bars: 8,
        barsAuto: false,
        changes: [{ id: 'c-left', bar: 7, bpm: 130, meter: '', note: 'Push' }],
      },
      {
        ...newSection('Chorus', 'chorus'),
        bars: 8,
        barsAuto: false,
        changes: [{ id: 'c-right', bar: 3, bpm: 140, meter: '', note: 'Lift' }],
      },
    ];

    // Nudge -2 bars (8·8 → 6·10): bar 7 (Push) lands on Chorus bar 1, old Chorus bar 3 (abs 11) lands on Chorus bar 5.
    const res = adjustSectionBoundary(chart, chart.content.sections[0].id, -2);
    expect(res.ok).toBe(true);
    const [verse, chorus] = chart.content.sections;
    expect(verse.bars).toBe(6);
    expect(verse.changes).toHaveLength(0);
    expect(chorus.bars).toBe(10);
    expect(chorus.bpm).toBe(130);
    expect(chorus.notes).toContain('Push');
    expect(chorus.changes).toHaveLength(1);
    expect(chorus.changes[0].bar).toBe(5);
    expect(chorus.changes[0].bpm).toBe(140);
    expect(() => ChartSchema.parse(chart)).not.toThrow();
  });

  it('refuses tap-splits that would exceed the 300-section schema cap', () => {
    const song = newSong('Huge', 'Drummer');
    const chart = newChart(song.id);
    chart.content.bpm = 120;
    chart.content.meter = '4/4';
    chart.content.sections = Array.from({ length: 300 }, (_, i) => ({
      ...newSection(`Section ${i + 1}`, 'unknown'),
      bars: 2,
      barsAuto: false,
    }));
    const outcome = applyTapSplit(chart, {
      kind: 'append-section',
      bars: 4,
      snappedTime: 1208,
    });
    expect(outcome.ok).toBe(false);
    expect(chart.content.sections).toHaveLength(300);
  });

  it('measures the first assumed open section, refuses unparseable expressions, and requires BPM for existing sections', () => {
    const song = newSong('Open', 'Drummer');

    // Sections with no chart BPM return `no-tempo` instead of `too-close`.
    const noBpm = newChart(song.id);
    noBpm.content.sections = [{ ...newSection('Verse', 'verse'), bars: 8 }];
    expect(
      planTapSplit({
        chart: noBpm,
        mediaTime: 10,
        offset: 0,
        duration: 40,
        timeline: null,
        tempo: { bpm: 0, meter: '4/4' },
        analysis: sampleAnalysis(),
      }).kind,
    ).toBe('no-tempo');

    // Two open sections (bars: null): tapping at bar 16 (32s @ 120 BPM) fills Section A, not Section B.
    const openChart = newChart(song.id);
    openChart.content.bpm = 120;
    openChart.content.meter = '4/4';
    openChart.content.sections = [
      { ...newSection('Verse', 'verse'), bars: null },
      { ...newSection('Chorus', 'chorus'), bars: null },
    ];
    const openTimeline = buildSectionTimeline(openChart.content.sections, {
      bpm: 120,
      meter: '4/4',
    });
    const openPlan = planTapSplit({
      chart: openChart,
      mediaTime: 32,
      offset: 0,
      duration: 60,
      timeline: openTimeline,
      tempo: { bpm: 120, meter: '4/4' },
      analysis: null,
    });
    expect(openPlan.kind).toBe('fill-open-section');
    if (openPlan.kind === 'fill-open-section') {
      expect(openPlan.sectionId).toBe(openChart.content.sections[0].id);
      expect(openPlan.bars).toBe(16);
    }

    // Unparseable expression is refused with a clear reason rather than silently overwritten.
    const exprChart = newChart(song.id);
    exprChart.content.bpm = 120;
    exprChart.content.meter = '4/4';
    exprChart.content.sections = [
      { ...newSection('Verse', 'verse'), bars: null, expression: '8 twice' },
    ];
    const exprTimeline = buildSectionTimeline(exprChart.content.sections, {
      bpm: 120,
      meter: '4/4',
    });
    const exprPlan = planTapSplit({
      chart: exprChart,
      mediaTime: 8,
      offset: 0,
      duration: 40,
      timeline: exprTimeline,
      tempo: { bpm: 120, meter: '4/4' },
      analysis: null,
    });
    expect(exprPlan.kind).toBe('too-close');

    // An earlier expression-backed section ("vamp") must not block splitting later sections.
    const vampChart = newChart(song.id);
    vampChart.content.bpm = 120;
    vampChart.content.meter = '4/4';
    vampChart.content.sections = [
      { ...newSection('Intro', 'intro'), bars: null, expression: 'vamp' },
      { ...newSection('Verse', 'verse'), bars: 16, barsAuto: false },
    ];
    const vampTl = buildSectionTimeline(vampChart.content.sections, { bpm: 120, meter: '4/4' });
    // Intro assumes 8 bars (16s), so 24s lands at bar 4 of Verse.
    const vampSplit = planTapSplit({
      chart: vampChart,
      mediaTime: 24,
      offset: 0,
      duration: 60,
      timeline: vampTl,
      tempo: { bpm: 120, meter: '4/4' },
      analysis: null,
    });
    expect(vampSplit.kind).toBe('split-section');
    if (vampSplit.kind === 'split-section') {
      expect(vampSplit.sectionId).toBe(vampChart.content.sections[1].id);
      expect(vampSplit.barInSection).toBe(4);
    }
  });

  it('measures sequential unset sections without inserting blank rows, preserves multi-tempo drag previews, and guards note length', () => {
    const song = newSong('Sequential', 'Drummer');

    // Tapping through Intro(null), Verse(null), Chorus(null) fills each in place.
    const seq = newChart(song.id);
    seq.content.bpm = 120;
    seq.content.meter = '4/4';
    seq.content.sections = [
      { ...newSection('Intro', 'intro'), bars: null },
      { ...newSection('Verse', 'verse'), bars: null },
      { ...newSection('Chorus', 'chorus'), bars: null },
    ];
    for (const time of [8, 24]) {
      const tl = buildSectionTimeline(seq.content.sections, { bpm: 120, meter: '4/4' });
      const plan = planTapSplit({
        chart: seq,
        mediaTime: time,
        offset: 0,
        duration: 60,
        timeline: tl,
        tempo: { bpm: 120, meter: '4/4' },
        analysis: null,
      });
      expect(plan.kind).toBe('fill-open-section');
      const res = applyTapSplit(seq, plan);
      expect(res.ok).toBe(true);
    }
    expect(seq.content.sections.map((s) => `${s.name}:${s.bars}`)).toEqual([
      'Intro:4',
      'Verse 1:8',
      'Chorus 1:null',
    ]);

    // Seam drag across 120 BPM → 60 BPM previews +4 bars at 32s (16s + 4 * 4s), not 24s.
    const dragChart = newChart(song.id);
    dragChart.content.bpm = 120;
    dragChart.content.meter = '4/4';
    dragChart.content.sections = [
      { ...newSection('Intro', 'intro'), bars: 8, barsAuto: false },
      { ...newSection('Verse', 'verse'), bars: 8, barsAuto: false, bpm: 60 },
    ];
    const dragTl = buildSectionTimeline(dragChart.content.sections, { bpm: 120, meter: '4/4' });
    const dragSeams = waveformSeams(dragChart, mediaSections(dragTl, 0, 48), {
      bpm: 120,
      meter: '4/4',
    });
    expect(dragSeams).toHaveLength(1);
    expect(seamDeltaForTime(dragSeams[0], 32)).toBe(4);
    expect(seamPreviewTime(dragSeams[0], 4)).toBeCloseTo(32, 2);

    // Refuse boundary move when folded notes would exceed 10,000 characters.
    const longNotes = newChart(song.id);
    longNotes.content.bpm = 120;
    longNotes.content.meter = '4/4';
    longNotes.content.sections = [
      {
        ...newSection('A', 'verse'),
        bars: 4,
        barsAuto: false,
        notes: 'x'.repeat(6000),
        changes: [{ id: 'n1', bar: 1, bpm: null, meter: '', note: 'y'.repeat(5000) }],
      },
      { ...newSection('B', 'chorus'), bars: 4, barsAuto: false },
    ];
    expect(canAdjustSectionBoundary(longNotes, longNotes.content.sections[0].id, 1)).toBe(false);
    expect(adjustSectionBoundary(longNotes, longNotes.content.sections[0].id, 1).ok).toBe(false);
  });
});
