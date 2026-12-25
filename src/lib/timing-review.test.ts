import { describe, it, expect } from 'vitest';
import { newChart, newSection, SectionSchema } from './model';
import { parseLyrics } from './sectioning';
import { applyTimingReview, isUntimed, proposeTiming, recordingTempo } from './timing-review';
import { buildSectionTimeline } from './play-follow';

function sequence(offset = 0) {
  const beats: number[] = [];
  // A 96 BPM opening, 156 BPM body and a return to the slower tempo.
  for (const [start, bpm, count] of [
    [0, 96, 32],
    [20, 156, 156],
    [80, 96, 32],
  ]) {
    for (let i = 0; i < count; i++) beats.push(start + (i * 60) / bpm + offset);
  }
  return beats;
}
const recording = { mbid: 'test', sequences: [sequence(), sequence(0.02), sequence(0.04)] };
function fixture() {
  const source = parseLyrics(
    '[00:00.00]First\n[00:20.00]Next\n[00:40.00]Another\n[01:00.00]Again\n[01:20.00]Last',
  );
  const chart = newChart('song', source);
  chart.content.bpm = 100;
  chart.content.bpmAuto = true;
  chart.content.sections = source.lines.map((line, i) => newSection('Part ' + i, 'verse', [line]));
  return chart;
}
describe('review recording timing', () => {
  it('proposes sustained changes without mutating the chart and applies beat counts including odd bars', () => {
    const chart = fixture();
    const before = structuredClone(chart);
    const review = proposeTiming(chart, 100, recording)!;
    expect(chart).toEqual(before);
    expect(review.bpm).toBe(156);
    expect(review.sections.map((s) => s.bpm)).toEqual([96, 96]);
    expect(applyTimingReview(chart, review, 100)).toBe(true);
    expect(chart.content.sections.map((s) => s.bars)).toEqual([8, 13, 13, 13, 8]);
    expect(
      buildSectionTimeline(chart.content.sections, { bpm: chart.content.bpm })?.total,
    ).toBeCloseTo(100);
    expect(SectionSchema.parse(chart.content.sections[0]).bpmScope).toBe('section');
    expect(JSON.stringify(chart)).not.toContain('sequences');
    expect(proposeTiming(chart, 100, recording)).toBeNull();
  });
  it('rejects stale reviews, manual tempos and mismatched lyric editions', () => {
    const chart = fixture();
    const proposal = proposeTiming(chart, 100, recording)!;
    chart.content.sections[0].bars = 7;
    expect(applyTimingReview(chart, proposal, 100)).toBe(false);
    chart.content.bpmAuto = false;
    expect(proposeTiming(chart, 100, recording)).toBeNull();
    chart.content.bpmAuto = true;
    chart.source.timing = { duration: 150, raw: '', emptyTimes: [] };
    expect(proposeTiming(chart, 100, recording)).toBeNull();
  });
  it('keeps user tempo overrides, confirmed counts, cues and expressions', () => {
    const chart = fixture();
    const [first, second, third, fourth] = chart.content.sections;
    Object.assign(first, { bpm: 93, bpmScope: 'section' });
    Object.assign(second, { bars: 7, barsAuto: false });
    third.expression = 'Repeat on cue';
    fourth.cue = true;
    const review = proposeTiming(chart, 100, recording)!;
    expect(applyTimingReview(chart, review, 100)).toBe(true);
    expect(first.bpm).toBe(93);
    expect(second.bars).toBe(7);
    expect(third.bars).toBeNull();
    expect(fourth.bars).toBeNull();
  });
  it('ignores single-window deviations, unsupported data and evenly split trackers', () => {
    const steady = Array.from({ length: 201 }, (_, i) => i * 0.5);
    expect(recordingTempo([steady, steady.filter((_, i) => i % 2 === 0)], 100)).toBeNull();
    expect(recordingTempo([[1, 2, 3]], 100)).toBeNull();
    expect(recordingTempo([steady.filter((t) => t < 4 || t > 8 || t % 1 === 0)], 100)?.bpm).toBe(
      120,
    );
  });
});

describe('automatic timing for a chart with none', () => {
  it('applies without the new-chart flag only while the chart has no tempo or timing of its own', () => {
    const chart = fixture();
    chart.content.bpm = null;
    delete chart.content.bpmAuto;
    expect(isUntimed(chart)).toBe(true);
    const review = proposeTiming(chart, 100, recording)!;
    expect(applyTimingReview(chart, review, 100, true)).toBe(true);
    expect(chart.content.bpm).toBe(156);
    expect(chart.content.bpmAuto).toBe(true);

    const cleared = fixture();
    cleared.content.bpm = null;
    cleared.content.bpmAuto = false;
    expect(isUntimed(cleared)).toBe(false);
    expect(proposeTiming(cleared, 100, recording)).toBeNull();

    const counted = fixture();
    counted.content.bpm = null;
    delete counted.content.bpmAuto;
    counted.content.sections[1].bars = 12;
    expect(isUntimed(counted)).toBe(false);
    expect(isUntimed(fixture())).toBe(false);
  });

  it('keeps DP-shifted bar counts marked uncertain after steady recording beats arrive', () => {
    // 120 BPM => 2s/bar. Raw spans are 8.0, 9.3, 6.7, 8.0 bars (section 2 enters 1.3 bars late).
    const source = parseLyrics(
      '[00:00.00]First\n[00:16.00]Second\n[00:34.60]Third\n[00:48.00]Fourth',
    );
    const chart = newChart('song', source);
    chart.content.bpm = null;
    delete chart.content.bpmAuto;
    chart.content.sections = source.lines.map((line, i) =>
      newSection('Part ' + i, 'verse', [line]),
    );
    const steady = Array.from({ length: 129 }, (_, i) => i * 0.5);
    const steadyRecording = { mbid: 'steady', sequences: [steady, steady.map((t) => t + 0.02)] };
    const review = proposeTiming(chart, 64, steadyRecording)!;
    expect(applyTimingReview(chart, review, 64, true)).toBe(true);
    expect(chart.content.sections.map((s) => s.bars)).toEqual([8, 8, 8, 8]);
    expect(chart.content.sections.map((s) => s.barsConfident)).toEqual([true, false, false, true]);
  });
});
