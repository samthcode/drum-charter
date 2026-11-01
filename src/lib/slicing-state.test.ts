import { describe, expect, it } from 'vitest';
import {
  ChartSchema,
  contentHash,
  duplicateChart,
  newChart,
  partitionHash,
  sourceAnalysisKey,
} from './model';
import {
  analyzeStructure,
  makeWorkspace,
  parseLyrics,
  splitSection,
  suggestSectionRoles,
} from './sectioning';
import {
  applySlicingDraft,
  applyTypeSuggestions,
  captureAnalysis,
  hasAnalysisBaseline,
  revertToAnalysis,
} from './slicing-state';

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
    expect(revertToAnalysis(restored)).toBe(true);
    expect(restored.content.sections[1].bars).toBeNull();
  });
  it('never overwrites edits, an existing baseline, or an active legacy draft', () => {
    for (const mode of ['edit', 'draft', 'reviewed'] as const) {
      const chart = create();
      const before = contentHash(chart.content.sections);
      if (mode === 'edit') chart.content.sections[0].notes = 'Keep this';
      if (mode === 'draft')
        chart.workspace = makeWorkspace(chart.content.sections, 'manual', chart.content.sections);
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
  it('rejects late results and reversion for different source lyrics', () => {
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
    expect(revertToAnalysis(chart)).toBe(false);
    expect(chart.content).toEqual(content);
  });
  it('loads legacy schema-v1 charts without inventing an original analysis', () => {
    const chart = ChartSchema.parse(create());
    chart.reviewed = true;
    chart.content.sections[0].notes = 'Legacy edits';
    expect(hasAnalysisBaseline(chart)).toBe(false);
    expect(revertToAnalysis(chart)).toBe(false);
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
    revertToAnalysis(copy);
    expect(chart.content.sections[1].notes).toBe('My work');
    expect(copy.content.sections[1].notes).toBe('');
  });
});

describe('type suggestion acceptance', () => {
  function setup() {
    const chart = newChart(
      'song-test',
      parseLyrics(
        'First verse words\nAnother verse line\n\nCarry all the light home\nLet the rhythm guide us\n\nAnother verse words\nDifferent verse line\n\nCarry all the light home\nLet the rhythm guide us',
      ),
    );
    chart.content.sections = analyzeStructure(chart.source)
      .filter((s) => !s.candidate)
      .map((s) => ({ ...s, role: 'unknown', locked: false, provenance: 'manual' }));
    chart.content.sections[1].titleMode = 'custom';
    chart.content.sections[1].name = 'Big hook';
    return chart;
  }
  it('accepts all applicable suggestions without moving boundaries or overwriting assigned types/custom titles', () => {
    const chart = setup();
    const hash = partitionHash(chart.content.sections);
    const suggestions = suggestSectionRoles(chart.content.sections);
    chart.content.sections[0].role = 'intro';
    chart.content.sections[1].bars = 8;
    chart.content.sections[1].notes = 'Keep these details';
    applyTypeSuggestions(chart, hash, suggestions);
    expect(chart.content.sections[0].role).toBe('intro');
    expect(chart.content.sections[1].role).toBe('chorus');
    expect(chart.content.sections[1].name).toBe('Big hook');
    expect(chart.content.sections[1].bars).toBe(8);
    expect(chart.content.sections[1].notes).toBe('Keep these details');
    expect(partitionHash(chart.content.sections)).toBe(hash);
  });
  it('targets one section and rejects suggestions for a stale partition', () => {
    const chart = setup();
    const hash = partitionHash(chart.content.sections);
    const suggestions = suggestSectionRoles(chart.content.sections);
    const target = chart.content.sections[1].id;
    applyTypeSuggestions(chart, hash, suggestions, target);
    expect(chart.content.sections.filter((s) => s.role !== 'unknown').map((s) => s.id)).toEqual([
      target,
    ]);
    chart.content.sections = splitSection(chart.content.sections, chart.content.sections[0].id, 0);
    const current = structuredClone(chart.content.sections);
    applyTypeSuggestions(chart, hash, suggestions);
    expect(chart.content.sections).toEqual(current);
  });
});

describe('manual draft replacement', () => {
  it('keeps cuts isolated and applies as one snapshot-recoverable edit', () => {
    const chart = create();
    const original = structuredClone(chart.content);
    chart.workspace = makeWorkspace(chart.content.sections, 'manual', chart.content.sections);
    chart.workspace.sections = splitSection(
      chart.workspace.sections,
      chart.workspace.sections[0].id,
      1,
    );
    expect(chart.content).toEqual(original);
    const undo = structuredClone(chart);
    expect(applySlicingDraft(chart)).toBe(true);
    expect(chart.workspace).toBeNull();
    expect(chart.content.sections).toHaveLength(2);
    Object.assign(chart, undo);
    expect(chart.content).toEqual(original);
    expect(chart.workspace!.sections).toHaveLength(2);
  });
  it('rejects stale drafts but permits unrelated chart metadata changes', () => {
    const chart = create();
    chart.workspace = makeWorkspace(chart.content.sections, 'manual', chart.content.sections);
    chart.content.notes = 'Metadata can change';
    expect(applySlicingDraft(chart)).toBe(true);
    chart.workspace = makeWorkspace(chart.content.sections, 'manual', chart.content.sections);
    chart.content.sections[0].bars = 12;
    expect(applySlicingDraft(chart)).toBe(false);
    expect(chart.content.sections[0].bars).toBe(12);
    expect(chart.workspace).not.toBeNull();
  });
});
