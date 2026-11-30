import { describe, expect, it } from 'vitest';
import { SourceSchema, SectionSchema, newChart, sourceAnalysisKey } from './model';
import {
  analyzeStructure,
  attachLyricTiming,
  parseLyrics,
  DEFAULT_ANALYSIS_OPTIONS,
} from './sectioning';
import { timingHints } from './lyric-timing';
import { captureAnalysis } from './slicing-state';
import { contentHash } from './model';

const recording =
  '[00:16]One original line\n[00:20]Two original lines\n[00:24]Three original lines\n[00:28]\n[00:50]Four original lines\n[00:54]Five original lines';
describe('timing evidence', () => {
  it('retains blank cues and combines formatted headings with exact ordered timing', () => {
    const formatted = parseLyrics(
      '[Verse]\nOne original line\nTwo original lines\nThree original lines\n[Chorus]\nFour original lines\nFive original lines',
    );
    const source = attachLyricTiming(formatted, recording, 90);
    expect(source.raw).toBe(formatted.raw);
    expect(source.markers).toEqual(formatted.markers);
    expect(source.lines.map((line) => line.time)).toEqual([16, 20, 24, 50, 54]);
    expect(source.timing).toEqual({ raw: recording, duration: 90, emptyTimes: [28] });
    expect(formatted.lines.every((line) => line.time === null)).toBe(true);
    expect(SourceSchema.parse(source)).toEqual(source);
  });
  it('offers uncertain intro, internal and outro candidates without musical counts', () => {
    const source = attachLyricTiming(parseLyrics(recording), recording, 90);
    const hints = timingHints(source, DEFAULT_ANALYSIS_OPTIONS);
    expect(hints.map((hint) => [hint.at, hint.role])).toEqual([
      [0, 'intro'],
      [3, 'instrumental'],
      [5, 'outro'],
    ]);
    expect(hints[1].evidence).toContain('Empty lyric cue at 28.0s');
    const sections = analyzeStructure(source);
    expect(sections.filter((section) => section.provenance === 'lyric-timing')).toHaveLength(3);
    expect(
      sections
        .filter((section) => section.provenance === 'lyric-timing')
        .every((section) => section.candidate && section.confidence === 'low'),
    ).toBe(true);
    expect(sections.flatMap((section) => section.lines)).toEqual(source.lines);
    expect(
      sections.every(
        (section) => section.bars === null && section.bpm === null && section.meter === '',
      ),
    ).toBe(true);
    sections.forEach((section) => expect(SectionSchema.safeParse(section).success).toBe(true));
  });
  it('does not duplicate explicit sung intros or split explicit passages at weak gaps', () => {
    const source = attachLyricTiming(
      parseLyrics(
        '[Intro]\nOne original line\nTwo original lines\n[Verse]\nThree original lines\nFour original lines\nFive original lines',
      ),
      recording,
      90,
    );
    const sections = analyzeStructure(source);
    expect(sections.filter((section) => section.role === 'intro')).toHaveLength(1);
    expect(
      sections
        .filter((section) => !section.candidate)
        .map((section) => [section.role, section.lines.length]),
    ).toEqual([
      ['intro', 2],
      ['verse', 3],
    ]);
    expect(sections.some((section) => section.role === 'instrumental')).toBe(false);
  });
  it('refuses misaligned versions and preserves original occurrences', () => {
    const source = parseLyrics('First\nSecond\nFirst');
    const combined = attachLyricTiming(source, '[00:01]First\n[00:04]First\n[00:08]Second', 20);
    expect(combined.lines).toEqual(source.lines);
    expect(combined.warnings[0]).toContain('differ');
    expect(combined.timing).toBeUndefined();
  });
  it.each([
    '[00:00]One\nUntimed\n[00:30]Two',
    '[00:20]One\n[00:10]Two\n[00:50]Three',
    '[00:99]One\n[00:20]Two\n[00:50]Three',
    '[offset:' + '9'.repeat(400) + ']\n[00:20]One\n[00:50]Two',
  ])('suppresses timing hints for incomplete or malformed timing: %s', (raw) => {
    const source = parseLyrics(raw);
    expect(timingHints(source, DEFAULT_ANALYSIS_OPTIONS)).toEqual([]);
    expect(SourceSchema.safeParse(source).success).toBe(true);
  });
  it('deduplicates malformed timestamp warnings before persistence', () => {
    const source = parseLyrics(
      Array(100).fill('[00:99]Invalid stamped line').join('\n') +
        '\n[00:30]Earlier\n[00:10]Backwards\n[01:00]Final',
    );
    expect(source.warnings).toHaveLength(2);
    expect(SourceSchema.safeParse(source).success).toBe(true);
  });
  it('does not mistake slow regular delivery or a recording shorter than its lyrics for instrumentals', () => {
    const raw = '[00:00]One\n[00:20]Two\n[00:40]Three\n[01:00]Four';
    expect(timingHints(parseLyrics(raw), DEFAULT_ANALYSIS_OPTIONS)).toEqual([]);
    expect(
      timingHints(attachLyricTiming(parseLyrics(raw), raw, 30), DEFAULT_ANALYSIS_OPTIONS),
    ).toEqual([]);
  });
  it('keeps existing source keys stable and prevents late timing analysis from replacing edits', () => {
    const source = parseLyrics('One\nTwo');
    const chart = newChart('song-id', source);
    const oldKey = sourceAnalysisKey(source);
    const hash = contentHash(chart.content.sections);
    chart.source = attachLyricTiming(source, '[00:20]One\n[00:24]Two', 50);
    expect(sourceAnalysisKey(chart.source)).not.toBe(oldKey);
    expect(captureAnalysis(chart, analyzeStructure(source), oldKey, hash)).toBe(false);
  });
  it('does not turn a third full-length verse into a bridge', () => {
    const raw =
      'Morning footsteps walk the road\nEarly lanterns light the sky\n\nCarry all our hopes away\nKeep our friendship here today\n\nSummer gardens bloom in gold\nMany stories still untold\n\nCarry all our hopes away\nKeep our friendship here today\n\nWinter settles on the hill\nAutumn branches standing still\n\nCarry all our hopes away\nKeep our friendship here today';
    expect(
      analyzeStructure(parseLyrics(raw))
        .filter((section) => !section.candidate)
        .map((section) => section.role),
    ).toEqual(['verse', 'chorus', 'verse', 'chorus', 'verse', 'chorus']);
  });
  it('abstains from chorus labels when the entire song repeats one stanza', () => {
    const sections = analyzeStructure(
      parseLyrics(
        Array(3).fill('A bright and original line\nA different original line').join('\n\n'),
      ),
    ).filter((section) => !section.candidate);
    expect(sections.map((section) => section.role)).toEqual(['unknown', 'unknown', 'unknown']);
    expect(sections.every((section) => section.family !== null)).toBe(true);
  });
});
