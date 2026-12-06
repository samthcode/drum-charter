/** Local research tooling. This module is never imported by the browser application. */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { RoleSchema, SourceSchema, newSection, type LyricSource, type Section } from './model';
import {
  DEFAULT_ANALYSIS_OPTIONS,
  ENGINE_VERSION,
  analyzeStructure,
  attachLyricTiming,
  normalizeLine,
  parseLyrics,
  type AnalysisOptions,
} from './sectioning';
import { timingHints } from './lyric-timing';

export const AnalysisOptionsSchema = z.object({
  repeatSimilarity: z.number().min(0.5).max(1).default(DEFAULT_ANALYSIS_OPTIONS.repeatSimilarity),
  boundaryAnchorSimilarity: z
    .number()
    .min(0.7)
    .max(1)
    .default(DEFAULT_ANALYSIS_OPTIONS.boundaryAnchorSimilarity),
  boundaryLineSimilarity: z
    .number()
    .min(0.5)
    .max(1)
    .default(DEFAULT_ANALYSIS_OPTIONS.boundaryLineSimilarity),
  completeRepeatedEndings: z.boolean().default(DEFAULT_ANALYSIS_OPTIONS.completeRepeatedEndings),
  timingGapSeconds: z.number().min(5).max(120).default(DEFAULT_ANALYSIS_OPTIONS.timingGapSeconds),
  timingGapFactor: z.number().min(1.5).max(10).default(DEFAULT_ANALYSIS_OPTIONS.timingGapFactor),
});

const key = z.string().regex(/^[\w-]{1,120}$/);
export const SpanSchema = z.object({
  start: z.number().int().min(0).max(800),
  end: z.number().int().min(0).max(800),
  role: RoleSchema,
  family: z.string().max(120).nullable().default(null),
});
export type Span = z.infer<typeof SpanSchema>;
export const ReferenceSchema = z.array(SpanSchema).max(300);
export const SeedSchema = z.object({
  id: key,
  workId: key,
  title: z.string().min(1).max(300),
  artist: z.string().max(300),
  split: z.enum(['tune', 'held-out']),
  sourceUrl: z.string().url().max(1000),
  attribution: z.string().min(1).max(1000),
  rights: z.string().min(1).max(2000),
  notes: z.string().max(5000),
  raw: z.string().max(60_000),
  synchronized: z.string().max(60_000).optional(),
  duration: z.number().positive().max(86400).optional(),
  annotationOrigin: z.literal('source'),
});
export const LabSongSchema = SeedSchema.omit({
  raw: true,
  synchronized: true,
  duration: true,
  annotationOrigin: true,
}).extend({
  source: SourceSchema,
  reference: ReferenceSchema.nullable(),
  annotationOrigin: z.enum(['source', 'human', 'none']),
});
export type LabSong = z.infer<typeof LabSongSchema>;
export type EvidenceMode = 'blind' | 'unformatted' | 'headings';
const PredictedSpanSchema = SpanSchema.extend({
  confidence: z.enum(['high', 'medium', 'low']),
  candidate: z.boolean(),
  evidence: z.string().max(1500),
  provenance: z.string().max(100),
});
export const ProposalSchema = z.object({
  id: z.string().length(64),
  songId: key,
  sourceKey: z.string().length(64),
  engine: z.string(),
  // New engine parameters stay absent in old snapshots rather than being backfilled.
  options: AnalysisOptionsSchema.omit({
    boundaryAnchorSimilarity: true,
    boundaryLineSimilarity: true,
    completeRepeatedEndings: true,
  }).extend({
    boundaryAnchorSimilarity: z.number().min(0.7).max(1).optional(),
    boundaryLineSimilarity: z.number().min(0.5).max(1).optional(),
    completeRepeatedEndings: z.boolean().optional(),
  }),
  mode: z.enum(['blind', 'unformatted', 'headings']),
  createdAt: z.string().datetime(),
  sections: z.array(PredictedSpanSchema).max(300),
  hints: z
    .array(
      z.object({
        at: z.number(),
        role: RoleSchema,
        start: z.number(),
        end: z.number(),
        evidence: z.string(),
      }),
    )
    .max(800),
});
export type Proposal = z.infer<typeof ProposalSchema>;
export const ReviewSchema = z.object({
  proposalId: z.string().length(64),
  decision: z.enum(['approve', 'decline', 'correct']),
  by: z.string().min(1).max(300),
  kind: z.enum(['human', 'model']),
  note: z.string().max(5000),
  createdAt: z.string().datetime(),
  correction: ReferenceSchema.nullable(),
  candidates: z
    .array(
      z.object({
        index: z.number().int().min(0).max(299),
        decision: z.enum(['approve', 'decline']),
      }),
    )
    .max(300)
    .default([]),
});
export type Review = z.infer<typeof ReviewSchema>;
export const LabSchema = z.object({
  schemaVersion: z.literal(1),
  songs: z.array(LabSongSchema).max(5000),
  proposals: z.array(ProposalSchema).max(20_000),
  reviews: z.array(ReviewSchema).max(50_000),
});
export type Lab = z.infer<typeof LabSchema>;
export const emptyLab = (): Lab => ({ schemaVersion: 1, songs: [], proposals: [], reviews: [] });
export const fingerprint = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const songSourceKey = (song: LabSong) => fingerprint(song.source);

export function validateReference(spans: Span[], source: LyricSource): void {
  let cursor = 0;
  for (const span of ReferenceSchema.parse(spans)) {
    if (span.start !== cursor || span.end < span.start || span.end > source.lines.length)
      throw new Error(
        'Reference spans must cover every lyric occurrence once, in order; use zero-based, end-exclusive ranges.',
      );
    cursor = span.end;
  }
  if (cursor !== source.lines.length || !spans.length)
    throw new Error('Reference must cover the complete source.');
}

export function sectionSpans(sections: Section[], source: LyricSource) {
  let cursor = 0;
  const spans = sections.map((section) => {
    const start = cursor;
    for (const line of section.lines) {
      if (source.lines[cursor]?.id !== line.id)
        throw new Error('Analysis changed lyric occurrence order.');
      cursor++;
    }
    return {
      start,
      end: cursor,
      role: section.role,
      family: section.family,
      confidence: section.confidence,
      candidate: section.candidate,
      evidence: section.evidence,
      provenance: section.provenance,
    };
  });
  if (cursor !== source.lines.length) throw new Error('Analysis dropped lyric occurrences.');
  return spans;
}

/** Reference headings are labels, never an input feature in blind evaluation. */
export function analysisInput(song: LabSong, mode: EvidenceMode): LyricSource {
  const source = structuredClone(song.source);
  if (mode !== 'headings') {
    source.markers = [];
    source.raw = source.lines
      .map(
        (line, i) =>
          `${mode === 'blind' && i > 0 && line.stanza !== source.lines[i - 1].stanza ? '\n' : ''}${line.text}`,
      )
      .join('\n');
    // Keep numeric evidence, but withhold raw annotation text from future engines too.
    if (source.timing) source.timing.raw = '';
  }
  if (mode === 'unformatted')
    source.lines.forEach((line) => {
      line.stanza = 0;
    });
  return source;
}

export function seedSong(value: unknown): LabSong {
  const seed = SeedSchema.parse(value);
  const parsed = parseLyrics(seed.raw);
  const source = seed.synchronized
    ? attachLyricTiming(parsed, seed.synchronized, seed.duration ?? null)
    : parsed;
  source.url = seed.sourceUrl;
  source.attribution = seed.attribution.slice(0, 300);
  const { raw: _raw, synchronized: _synced, duration: _duration, ...metadata } = seed;
  void _raw;
  void _synced;
  void _duration;
  // Stanzas without headings are not silently promoted into ground truth.
  const boundaries = [
    ...new Set([0, ...source.markers.map((marker) => marker.at), source.lines.length]),
  ].sort((a, b) => a - b);
  const reference =
    source.markers.length && source.markers[0].at === 0
      ? boundaries.flatMap((start, index): Span[] => {
          const markers = source.markers.filter((marker) => marker.at === start);
          const end = boundaries[index + 1] ?? source.lines.length;
          return markers.map((marker, i) => ({
            start,
            end: i === markers.length - 1 ? end : start,
            role: marker.role,
            family: null,
          }));
        })
      : null;
  if (reference) validateReference(reference, source);
  return LabSongSchema.parse({
    ...metadata,
    source,
    reference,
    annotationOrigin: reference ? 'source' : 'none',
  });
}

export function addSong(lab: Lab, song: LabSong) {
  if (lab.songs.some((saved) => saved.id === song.id))
    throw new Error(`Song ${song.id} already exists; import with a new ID to preserve history.`);
  const texts = song.source.lines.map((line) => normalizeLine(line.text));
  if (
    lab.songs.some(
      (saved) =>
        saved.split !== song.split &&
        (saved.workId === song.workId ||
          fingerprint(saved.source.lines.map((line) => normalizeLine(line.text))) ===
            fingerprint(texts)),
    )
  )
    throw new Error('The same work/lyric text cannot appear in both tuning and held-out splits.');
  lab.songs.push(song);
}

export function propose(
  song: LabSong,
  configuration: Partial<AnalysisOptions> = {},
  mode: EvidenceMode = 'blind',
): Proposal {
  const options = AnalysisOptionsSchema.parse(configuration);
  const source = analysisInput(song, mode);
  const sections = sectionSpans(analyzeStructure(source, options), source);
  const sourceKey = songSourceKey(song);
  return ProposalSchema.parse({
    id: fingerprint([song.id, sourceKey, ENGINE_VERSION, options, mode, sections]),
    songId: song.id,
    sourceKey,
    engine: ENGINE_VERSION,
    options,
    mode,
    createdAt: new Date().toISOString(),
    sections,
    hints: timingHints(source, options),
  });
}

export function recordReview(lab: Lab, proposal: Proposal, value: unknown): Review {
  const review = ReviewSchema.parse(value);
  const song = lab.songs.find((song) => song.id === proposal.songId);
  if (!song || proposal.sourceKey !== songSourceKey(song) || review.proposalId !== proposal.id)
    throw new Error('Stale review: the source or proposal has changed.');
  if (!lab.proposals.some((saved) => saved.id === proposal.id))
    throw new Error('Save a proposal before reviewing it.');
  if (review.decision === 'correct' && !review.correction)
    throw new Error('A correction requires complete reference spans.');
  if (review.decision !== 'correct' && review.correction)
    throw new Error('Use decision correct when supplying reference spans.');
  if (review.correction) validateReference(review.correction, song.source);
  if (
    new Set(review.candidates.map((item) => item.index)).size !== review.candidates.length ||
    review.candidates.some((item) => !proposal.sections[item.index]?.candidate)
  )
    throw new Error('Candidate decisions must identify distinct candidate section indices.');
  // A model council can flag/approve a hypothesis, but cannot manufacture truth.
  if (review.kind === 'human' && review.decision !== 'decline') {
    const reference =
      review.correction ??
      proposal.sections
        .filter(
          (section, index) =>
            !section.candidate ||
            review.candidates.some((item) => item.index === index && item.decision === 'approve'),
        )
        .map(({ start, end, role, family }) => ({ start, end, role, family }));
    validateReference(reference, song.source);
    song.reference = structuredClone(reference);
    song.annotationOrigin = 'human';
  }
  lab.reviews.push(review);
  return review;
}

const ratio = (n: number, d: number): number | null => (d ? n / d : null);
export function scorePrediction(
  predicted: Proposal['sections'],
  reference: Span[],
  lineCount: number,
) {
  const actual = predicted.filter((span) => !span.candidate);
  const boundaries = (spans: Span[]) =>
    new Set(spans.map((span) => span.start).filter((at) => at > 0 && at < lineCount));
  const expectedBounds = boundaries(reference),
    detectedBounds = boundaries(actual);
  const matchedBounds = [...detectedBounds].filter((at) => expectedBounds.has(at)).length;
  const expand = <T extends Span>(spans: T[]) =>
    Array.from({ length: lineCount }, (_, at) =>
      spans.find((span) => span.start <= at && at < span.end),
    );
  const expectedLines = expand(reference),
    detectedLines = expand(actual);
  let correct = 0,
    labelled = 0,
    known = 0;
  const confidence = Object.fromEntries(
    ['high', 'medium', 'low'].map((level) => [level, { correct: 0, total: 0 }]),
  ) as Record<Section['confidence'], { correct: number; total: number }>;
  let repeatTP = 0,
    repeatPredicted = 0,
    repeatExpected = 0;
  for (let i = 0; i < lineCount; i++) {
    const expected = expectedLines[i],
      detected = detectedLines[i];
    if (expected && expected.role !== 'unknown') {
      known++;
      if (detected && detected.role !== 'unknown') labelled++;
      if (detected?.role === expected.role) correct++;
      if (detected) {
        confidence[detected.confidence].total++;
        if (detected.role === expected.role) confidence[detected.confidence].correct++;
      }
    }
    for (let j = i + 1; j < lineCount; j++) {
      const e2 = expectedLines[j],
        d2 = detectedLines[j];
      if (!expected?.family || !e2?.family) continue;
      const repeatE = !!expected?.family && expected.family === e2?.family && expected !== e2;
      const repeatP = !!detected?.family && detected.family === d2?.family && detected !== d2;
      if (repeatE) repeatExpected++;
      if (repeatP) repeatPredicted++;
      if (repeatE && repeatP) repeatTP++;
    }
  }
  const roleCorrections = actual.filter((span) => {
    const target = reference.find((ref) => ref.start === span.start && ref.end === span.end);
    return target && target.role !== span.role;
  }).length;
  const emptyExpected = reference.filter((span) => span.start === span.end);
  const emptyDetected = predicted.filter(
    (span) => span.start === span.end && span.provenance !== 'template',
  );
  const remaining = [...emptyDetected];
  let emptyMatched = 0;
  for (const expected of emptyExpected) {
    const index = remaining.findIndex(
      (span) => span.start === expected.start && span.role === expected.role,
    );
    if (index >= 0) {
      emptyMatched++;
      remaining.splice(index, 1);
    }
  }
  return {
    lyricFree: {
      expected: emptyExpected.length,
      detected: emptyDetected.length,
      matched: emptyMatched,
      recall: ratio(emptyMatched, emptyExpected.length),
    },
    boundary: {
      matched: matchedBounds,
      predicted: detectedBounds.size,
      expected: expectedBounds.size,
      precision: ratio(matchedBounds, detectedBounds.size),
      recall: ratio(matchedBounds, expectedBounds.size),
      f1:
        detectedBounds.size + expectedBounds.size === 0
          ? 1
          : (2 * matchedBounds) / (detectedBounds.size + expectedBounds.size),
    },
    role: {
      correct,
      known,
      labelled,
      accuracy: ratio(correct, known),
      coverage: ratio(labelled, known),
    },
    confidence,
    // Family metrics are unscored until a human annotates families, not inferred from role labels.
    repeat: {
      precision: ratio(repeatTP, repeatPredicted),
      recall: ratio(repeatTP, repeatExpected),
      expectedPairs: repeatExpected,
    },
    correctionEffort:
      expectedBounds.size +
      detectedBounds.size -
      2 * matchedBounds +
      roleCorrections +
      emptyExpected.length -
      emptyMatched,
    candidateCount: predicted.filter((section) => section.candidate).length,
  };
}

function stanzaBaseline(source: LyricSource): Section[] {
  const sections: Section[] = [];
  for (const line of source.lines) {
    if (!sections.length || sections.at(-1)!.lines.at(-1)!.stanza !== line.stanza)
      sections.push(newSection('Stanza', 'unknown'));
    sections.at(-1)!.lines.push(line);
  }
  return sections;
}

export function benchmark(
  lab: Lab,
  split: 'tune' | 'held-out',
  options = DEFAULT_ANALYSIS_OPTIONS,
  mode: EvidenceMode = 'blind',
) {
  const results = lab.songs
    .filter((song) => song.split === split && song.reference)
    .map((song) => {
      validateReference(song.reference!, song.source);
      const started = performance.now();
      const proposal = propose(song, options, mode);
      const analysisMs = performance.now() - started;
      const source = analysisInput(song, mode);
      const baselines = {
        stanza: scorePrediction(
          sectionSpans(stanzaBaseline(source), source),
          song.reference!,
          source.lines.length,
        ),
        single: scorePrediction(
          sectionSpans([newSection('Song', 'unknown', source.lines)], source),
          song.reference!,
          source.lines.length,
        ),
      };
      const reviews = lab.reviews.filter((review) => review.proposalId === proposal.id);
      const human = reviews.filter((review) => review.kind === 'human').at(-1);
      const candidateDecisions = new Map<number, 'approve' | 'decline'>();
      reviews
        .filter((review) => review.kind === 'human')
        .forEach((review) =>
          review.candidates.forEach((item) => candidateDecisions.set(item.index, item.decision)),
        );
      const timingDecisions = [...candidateDecisions].filter(
        ([index]) => proposal.sections[index].provenance === 'lyric-timing',
      );
      return {
        songId: song.id,
        title: song.title,
        annotationOrigin: song.annotationOrigin,
        sourceUrl: song.sourceUrl,
        analysisMs,
        ...scorePrediction(proposal.sections, song.reference!, source.lines.length),
        baselines,
        warnings: song.source.warnings,
        timing: {
          hints: proposal.hints.length,
          humanDecision: human?.decision ?? null,
          reviewed: timingDecisions.length,
          approved: timingDecisions.filter(([, decision]) => decision === 'approve').length,
          falseSuggestions: timingDecisions.filter(([, decision]) => decision === 'decline').length,
          precision: ratio(
            timingDecisions.filter(([, decision]) => decision === 'approve').length,
            timingDecisions.length,
          ),
        },
      };
    });
  const mean = (values: (number | null)[]) => {
    const scored = values.filter((v): v is number => v !== null);
    return scored.length ? scored.reduce((a, b) => a + b, 0) / scored.length : null;
  };
  return {
    engine: ENGINE_VERSION,
    split,
    mode,
    options,
    songs: results.length,
    summary: {
      boundaryF1: mean(results.map((r) => r.boundary.f1)),
      roleAccuracy: mean(results.map((r) => r.role.accuracy)),
      roleCoverage: mean(results.map((r) => r.role.coverage)),
      correctionEffort: results.reduce((n, r) => n + r.correctionEffort, 0),
      stanzaBoundaryF1: mean(results.map((r) => r.baselines.stanza.boundary.f1)),
      singleBoundaryF1: mean(results.map((r) => r.baselines.single.boundary.f1)),
      maxAnalysisMs: results.length ? Math.max(...results.map((r) => r.analysisMs)) : null,
    },
    limitations: [
      'Source annotations describe a lyric edition, not a verified matched recording.',
      'Unknown family labels and unreviewed instrumental candidates are unscored, not negatives.',
      'Correction effort counts boundary edits plus exact-span role changes; it is a proxy, not measured musician time.',
      'Latency is local analysis wall time including proposal serialization, not browser Worker startup/transfer.',
      'Model council decisions are feedback only; they never become reference annotations.',
    ],
    results,
  };
}

export function tune(lab: Lab, mode: EvidenceMode = 'blind') {
  if (mode === 'headings')
    throw new Error('Tuning requires blind or unformatted input; headings are reference labels.');
  if (!lab.songs.some((song) => song.split === 'tune' && song.reference))
    throw new Error('Add annotated tuning songs first.');
  const trials = [0.65, 0.72, 0.8, 0.88].flatMap((repeatSimilarity) =>
    [0.8, 0.9, 1].flatMap((boundaryAnchorSimilarity) =>
      [0.68, 0.8, 0.9].flatMap((boundaryLineSimilarity) =>
        [false, true].map((completeRepeatedEndings) => {
          const options = {
            ...DEFAULT_ANALYSIS_OPTIONS,
            repeatSimilarity,
            boundaryAnchorSimilarity,
            boundaryLineSimilarity,
            completeRepeatedEndings,
          };
          const report = benchmark(lab, 'tune', options, mode);
          // No independent timing truth yet: timing thresholds remain fixed.
          return {
            options,
            objective: ((report.summary.boundaryF1 ?? 0) + (report.summary.roleAccuracy ?? 0)) / 2,
            boundaryF1: report.summary.boundaryF1,
            roleAccuracy: report.summary.roleAccuracy,
          };
        }),
      ),
    ),
  );
  const distance = (options: AnalysisOptions) =>
    Math.abs(options.repeatSimilarity - DEFAULT_ANALYSIS_OPTIONS.repeatSimilarity) +
    Math.abs(options.boundaryAnchorSimilarity - DEFAULT_ANALYSIS_OPTIONS.boundaryAnchorSimilarity) +
    Math.abs(options.boundaryLineSimilarity - DEFAULT_ANALYSIS_OPTIONS.boundaryLineSimilarity) +
    Number(options.completeRepeatedEndings !== DEFAULT_ANALYSIS_OPTIONS.completeRepeatedEndings);
  trials.sort((a, b) => b.objective - a.objective || distance(a.options) - distance(b.options));
  return {
    mode,
    selected: trials[0].options,
    trials,
    heldOutUsed: false,
    promotedToApplication: false,
  };
}
