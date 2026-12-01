import { describe, expect, it } from 'vitest';
import { ChartSchema, contentHash, duplicateChart, newChart, sourceAnalysisKey } from './model';
import { analyzeStructure, parseLyrics } from './sectioning';
import { captureAnalysis, hasAnalysisBaseline } from './slicing-state';

const create = () =>
  newChart(
    'song-test',
    parseLyrics(
      '[Verse]\nA lamp lights the street\nA footstep finds the beat\n\n[Chorus]\nCarry the light home\nCarry the light home',
    ),
  );

describe('source-keyed original analysis', () => {
  it('initializes untouched lyrics and roundtrips a baseline independently of edits', () => {
    const chart = create();
    const analyzed = analyzeStructure(chart.source);
    expect(
      captureAnalysis(
        chart,
        analyzed,
        sourceAnalysisKey(chart.source),
        contentHash(chart.content.sections),
      ),
    ).toBe(true);
    expect(chart.reviewed).toBe(true);
    chart.content.sections[1].bars = 8;
    analyzed[1].bars = 999;
    const restored = ChartSchema.parse(JSON.parse(JSON.stringify(chart)));
    expect(restored.analysisBaseline!.sections[1].bars).toBeNull();
    expect(hasAnalysisBaseline(restored)).toBe(true);
  });
  it('never overwrites edits, an existing baseline, or an active legacy draft', () => {
    for (const mode of ['edit', 'draft', 'reviewed'] as const) {
      const chart = create();
      const before = contentHash(chart.content.sections);
      if (mode === 'edit') chart.content.sections[0].notes = 'Keep this';
      if (mode === 'draft')
        chart.workspace = {
          sections: structuredClone(chart.content.sections),
          mode: 'manual',
          baseHash: before,
          undo: [],
          redo: [],
        };
      if (mode === 'reviewed') chart.reviewed = true;
      const snapshot = structuredClone(chart.content);
      expect(
        captureAnalysis(
          chart,
          analyzeStructure(chart.source),
          sourceAnalysisKey(chart.source),
          before,
        ),
      ).toBe(false);
      expect(chart.content).toEqual(snapshot);
      const baseline = structuredClone(chart.analysisBaseline);
      captureAnalysis(chart, [], sourceAnalysisKey(chart.source), before);
      expect(chart.analysisBaseline).toEqual(baseline);
    }
  });
  it('does not initialize a previously edited unreviewed chart, even when its load-time hash matches', () => {
    const chart = create();
    chart.content.sections[0].bars = 12;
    chart.content.sections[0].notes = 'Saved before this upgrade';
    const before = structuredClone(chart.content);
    expect(
      captureAnalysis(
        chart,
        analyzeStructure(chart.source),
        sourceAnalysisKey(chart.source),
        contentHash(chart.content.sections),
      ),
    ).toBe(false);
    expect(chart.content).toEqual(before);
    expect(hasAnalysisBaseline(chart)).toBe(true);
  });
  it('explicit baseline capture leaves even untouched source sections unchanged', () => {
    const chart = create();
    const before = structuredClone(chart.content);
    expect(
      captureAnalysis(
        chart,
        analyzeStructure(chart.source),
        sourceAnalysisKey(chart.source),
        contentHash(chart.content.sections),
        false,
      ),
    ).toBe(false);
    expect(chart.content).toEqual(before);
    expect(hasAnalysisBaseline(chart)).toBe(true);
  });
  it('rejects late results for different source lyrics', () => {
    const chart = create();
    const oldKey = sourceAnalysisKey(chart.source);
    const sections = analyzeStructure(chart.source);
    captureAnalysis(chart, sections, oldKey, contentHash(chart.content.sections));
    chart.source = parseLyrics('A different source');
    const content = structuredClone(chart.content);
    expect(captureAnalysis(chart, sections, oldKey, contentHash(chart.content.sections))).toBe(
      false,
    );
    expect(hasAnalysisBaseline(chart)).toBe(false);
    expect(chart.content).toEqual(content);
  });
  it('loads legacy schema-v1 charts without inventing an original analysis', () => {
    const chart = ChartSchema.parse(create());
    chart.reviewed = true;
    chart.content.sections[0].notes = 'Legacy edits';
    expect(hasAnalysisBaseline(chart)).toBe(false);
    expect(chart.content.sections[0].notes).toBe('Legacy edits');
  });
  it('duplicates work and baseline without sharing section objects', () => {
    const chart = create();
    captureAnalysis(
      chart,
      analyzeStructure(chart.source),
      sourceAnalysisKey(chart.source),
      contentHash(chart.content.sections),
    );
    chart.content.sections[1].notes = 'My work';
    const copy = duplicateChart(chart);
    expect(copy.songId).toBe(chart.songId);
    expect(copy.id).not.toBe(chart.id);
    expect(copy.content.sections).toEqual(chart.content.sections);
    copy.content.sections[1].notes = 'Copy edit';
    expect(chart.content.sections[1].notes).toBe('My work');
  });
});
