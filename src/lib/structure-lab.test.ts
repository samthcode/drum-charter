import { describe, expect, it } from 'vitest';
import seed from '../../data/structure-lab/seed.json';
import {
  addSong,
  ProposalSchema,
  analysisInput,
  benchmark,
  emptyLab,
  fingerprint,
  propose,
  recordReview,
  scorePrediction,
  sectionSpans,
  seedSong,
  tune,
  validateReference,
  type Review,
} from './structure-lab';
import { analyzeStructure, DEFAULT_ANALYSIS_OPTIONS } from './sectioning';

const song = () => seedSong(seed[0]);
const lab = () => {
  const value = emptyLab();
  seed.forEach((entry) => addSong(value, seedSong(entry)));
  return value;
};
const feedback = (id: string, kind: 'human' | 'model' = 'human'): Review => ({
  proposalId: id,
  decision: 'approve',
  by: 'test reviewer',
  kind,
  note: 'Test only',
  createdAt: new Date().toISOString(),
  correction: null,
  candidates: [],
});
describe('structure lab reference integrity', () => {
  it('imports all real source fixtures and keeps heading controls exact', () => {
    for (const seedEntry of seed) {
      const entry = seedSong(seedEntry);
      validateReference(entry.reference!, entry.source);
      const prediction = propose(entry, {}, 'headings');
      expect(
        prediction.sections
          .filter((section) => !section.candidate)
          .map(({ start, end, role }) => ({ start, end, role })),
      ).toEqual(entry.reference!.map(({ start, end, role }) => ({ start, end, role })));
      expect(sectionSpans(analyzeStructure(entry.source), entry.source).at(-1)?.end).toBe(
        entry.source.lines.length,
      );
    }
  });
  it('removes labels without accidentally treating heading-only stanza increments as new evidence', () => {
    const entry = song();
    expect(analysisInput(entry, 'blind').markers).toEqual([]);
    expect(analysisInput(entry, 'blind').lines).toEqual(entry.source.lines);
    expect(new Set(analysisInput(entry, 'unformatted').lines.map((line) => line.stanza))).toEqual(
      new Set([0]),
    );
    expect(entry.source.markers.length).toBeGreaterThan(0);
    expect(analysisInput(entry, 'blind').raw).not.toContain('[Verse');
  });
  it('never infers reference labels from an unheaded import', () => {
    const entry = seedSong({ ...seed[0], raw: 'One original line\n\nAnother original line' });
    expect(entry.reference).toBeNull();
    expect(entry.annotationOrigin).toBe('none');
  });
  it('rejects duplicate identities and cross-split composition or text leakage', () => {
    const value = emptyLab(),
      entry = song();
    addSong(value, entry);
    expect(() => addSong(value, entry)).toThrow('already exists');
    expect(() => addSong(value, { ...entry, id: 'other-recording', split: 'held-out' })).toThrow(
      'same work',
    );
    expect(() =>
      addSong(value, { ...entry, id: 'alias', workId: 'different-name', split: 'held-out' }),
    ).toThrow('same work');
  });
  it('rejects holes, overlap, out-of-order, invalid range and incomplete corrections', () => {
    const entry = song();
    for (const spans of [
      [],
      [{ start: 1, end: 40, role: 'verse', family: null }],
      [{ start: 0, end: 41, role: 'verse', family: null }],
      [{ start: 0, end: 4, role: 'verse', family: null }],
    ])
      expect(() =>
        validateReference(spans as Parameters<typeof validateReference>[0], entry.source),
      ).toThrow();
  });
});
describe('reproducible proposals and review', () => {
  it('keeps historical engine options unchanged when new parameters are introduced', () => {
    const proposal = propose(song());
    const {
      boundaryAnchorSimilarity,
      boundaryLineSimilarity,
      completeRepeatedEndings,
      ...legacyOptions
    } = proposal.options;
    void boundaryAnchorSimilarity;
    void boundaryLineSimilarity;
    void completeRepeatedEndings;
    const legacy = { ...proposal, engine: 'heuristic-3', options: legacyOptions };
    expect(ProposalSchema.parse(legacy).options).toEqual(legacyOptions);
  });
  it('uses stable IDs for identical hypotheses but invalidates changed options/sources', () => {
    const entry = song();
    expect(propose(entry).id).toBe(propose(entry).id);
    expect(propose(entry, { repeatSimilarity: 0.8 }).id).not.toBe(propose(entry).id);
    const changed = structuredClone(entry);
    changed.source.lines[0].text += '!';
    expect(propose(changed).sourceKey).not.toBe(propose(entry).sourceKey);
  });
  it('preserves rejected history and never promotes model approval into ground truth', () => {
    const value = lab(),
      entry = value.songs[0],
      proposal = propose(entry);
    value.proposals.push(proposal);
    const original = structuredClone(entry.reference);
    recordReview(value, proposal, feedback(proposal.id, 'model'));
    expect(entry.reference).toEqual(original);
    expect(entry.annotationOrigin).toBe('source');
    recordReview(value, proposal, { ...feedback(proposal.id), decision: 'decline' });
    expect(entry.reference).toEqual(original);
    expect(value.reviews).toHaveLength(2);
  });
  it('approves/corrects human references with full immutable review history', () => {
    const value = lab(),
      entry = value.songs[0],
      proposal = propose(entry);
    value.proposals.push(proposal);
    recordReview(value, proposal, feedback(proposal.id));
    expect(entry.annotationOrigin).toBe('human');
    const correction = [
      { start: 0, end: entry.source.lines.length, role: 'verse' as const, family: null },
    ];
    recordReview(value, proposal, { ...feedback(proposal.id), decision: 'correct', correction });
    expect(entry.reference).toEqual(correction);
    expect(value.proposals[0]).toEqual(proposal);
    expect(value.reviews).toHaveLength(2);
  });
  it('refuses stale proposals, missing corrections and decisions on non-candidates', () => {
    const value = lab(),
      entry = value.songs[0],
      proposal = propose(entry);
    value.proposals.push(proposal);
    expect(() =>
      recordReview(value, proposal, { ...feedback(proposal.id), decision: 'correct' }),
    ).toThrow('complete');
    const index = proposal.sections.findIndex((section) => !section.candidate);
    expect(() =>
      recordReview(value, proposal, {
        ...feedback(proposal.id),
        candidates: [{ index, decision: 'approve' }],
      }),
    ).toThrow('distinct candidate');
    entry.source.raw += '\n';
    expect(() => recordReview(value, proposal, feedback(proposal.id))).toThrow('Stale');
  });
});
describe('independent scoring and tuning', () => {
  it('scores role errors even for correct boundaries and leaves absent labels unscored', () => {
    const entry = song(),
      proposal = propose(entry, {}, 'headings');
    const exact = scorePrediction(proposal.sections, entry.reference!, entry.source.lines.length);
    expect(exact.boundary.f1).toBe(1);
    expect(exact.role.accuracy).toBe(1);
    expect(exact.repeat.precision).toBeNull();
    expect(exact.correctionEffort).toBe(0);
    const wrong = structuredClone(proposal.sections);
    wrong[wrong.findIndex((section) => !section.candidate)].role = 'bridge';
    const result = scorePrediction(wrong, entry.reference!, entry.source.lines.length);
    expect(result.boundary.f1).toBe(1);
    expect(result.role.accuracy).toBeLessThan(1);
    expect(result.correctionEffort).toBe(1);
  });

  it('counts missing lyric-free references and excludes unknown families from pair metrics', () => {
    const sourceSong = seedSong({
      ...seed[0],
      raw: '[Intro]\n[Verse]\nOne\n[Verse]\nTwo\n[Verse]\nThree',
    });
    const prediction = propose(sourceSong, {}, 'headings');
    const missingIntro = prediction.sections.filter((section) => section.role !== 'intro');
    const result = scorePrediction(missingIntro, sourceSong.reference!, 3);
    expect(result.lyricFree.recall).toBe(0);
    expect(result.correctionEffort).toBe(1);
    const reference = sourceSong.reference!.filter((span) => span.end > span.start);
    reference[0].family = 'same';
    reference[1].family = 'same';
    const repeated = missingIntro
      .filter((span) => !span.candidate)
      .map((span) => ({ ...span, family: 'same' }));
    expect(scorePrediction(repeated, reference, 3).repeat.precision).toBe(1);
    expect(() => sectionSpans([], sourceSong.source)).toThrow('dropped');
    reference.forEach((span, index) => {
      span.family = `different-${index}`;
    });
    expect(scorePrediction(repeated, reference, 3).repeat.precision).toBe(0);
  });
  it('does not score unknown instrumental regions as negative examples', () => {
    const report = benchmark(lab(), 'held-out');
    expect(
      report.results.every(
        (result) => result.timing.precision === null && result.timing.reviewed === 0,
      ),
    ).toBe(true);
  });
  it('selects options without consulting held-out references or changing application defaults', () => {
    // Tuning tries every setting on every song, so this takes one of each split. They have to
    // score differently, or tuning on the held-out song as well would not show.
    const value = emptyLab();
    for (const entry of [seed[2], seed[4]]) addSong(value, seedSong(entry));
    const score = (split: 'tune' | 'held-out') => {
      const { boundaryF1, roleAccuracy } = benchmark(value, split).summary;
      return [boundaryF1, roleAccuracy];
    };
    expect(score('held-out')).not.toEqual(score('tune'));
    const before = fingerprint(value),
      defaultBefore = structuredClone(DEFAULT_ANALYSIS_OPTIONS);
    const selected = tune(value);
    expect(fingerprint(value)).toBe(before);
    value.songs
      .filter((entry) => entry.split === 'held-out')
      .forEach((entry) => {
        entry.reference = null;
      });
    expect(tune(value)).toEqual(selected);
    expect(DEFAULT_ANALYSIS_OPTIONS).toEqual(defaultBefore);
    expect(selected.heldOutUsed).toBe(false);
    expect(() => tune(value, 'headings')).toThrow('reference labels');
  });
});
