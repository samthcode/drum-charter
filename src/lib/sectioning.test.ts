import { describe, expect, it } from 'vitest';
import {
  analyzeStructure,
  mergeSections,
  normalizeLine,
  parseLyrics,
  passageSimilarity,
  splitSection,
  suggestSectionRoles,
} from './sectioning';
import { newSection, type Section } from './model';
import { DEMO_LYRICS } from './demo';

const lyricSections = (raw: string) =>
  analyzeStructure(parseLyrics(raw)).filter((s) => !s.candidate);
describe('lyric parsing and preservation', () => {
  it('preserves original text while normalizing only comparison', () => {
    const raw = '  We’re GOING!  \nAnother line…';
    const source = parseLyrics(raw);
    expect(source.raw).toBe(raw);
    expect(source.lines[0].text).toBe('  We’re GOING!  ');
    expect(normalizeLine(source.lines[0].text)).toBe('were going');
  });
  it('recognizes headings and explicit lyric-free passages', () => {
    const sections = lyricSections(
      '[Intro]\n[Verse 1]\nOpening words\nMore words\n[Chorus]\nHere is the hook\n[Outro]',
    );
    expect(sections.map((s) => s.role)).toEqual(['intro', 'verse', 'chorus', 'outro']);
    expect(sections[0].lines).toHaveLength(0);
    expect(sections.at(-1)!.lines).toHaveLength(0);
    expect(sections.flatMap((s) => s.lines.map((l) => l.text))).toEqual([
      'Opening words',
      'More words',
      'Here is the hook',
    ]);
  });
  it.each(['[Re-intro]', '(Re intro 2)', 'Reintro:'])(
    'recognizes %s as a re-intro heading rather than lyrics or an intro',
    (heading) => {
      const source = parseLyrics(
        `[Intro]\n[Verse]\nOpening words\n${heading}\n[Chorus]\nHere is the hook\n[Outro]`,
      );
      const sections = analyzeStructure(source);
      expect(sections.map((section) => section.role)).toEqual([
        'intro',
        'verse',
        're-intro',
        'chorus',
        'outro',
      ]);
      expect(sections[2]).toMatchObject({
        provenance: 'source-heading',
        confidence: 'high',
        candidate: false,
        bars: null,
      });
      expect(sections[2].lines).toEqual([]);
      expect(source.lines.map((line) => line.text)).toEqual(['Opening words', 'Here is the hook']);
    },
  );
  it('preserves explicit re-intros without adding speculative intro/outro sections', () => {
    const sections = analyzeStructure(
      parseLyrics('[Verse]\nOpening words\n[Re-intro]\n[Chorus]\nThe hook'),
    );
    expect(sections.some((section) => section.provenance === 'template')).toBe(false);
    expect(sections.filter((section) => section.role === 're-intro')).toHaveLength(1);
    expect(sections.find((section) => section.role === 're-intro')!.candidate).toBe(false);
  });
  it('expands multi-timestamp occurrences, sorts timed files, and honors offset', () => {
    const source = parseLyrics(
      '[offset:1000]\n[00:01.00][00:10.00]Repeated text\n[00:05.00]Different text',
    );
    expect(source.lines.map((l) => l.text)).toEqual([
      'Repeated text',
      'Different text',
      'Repeated text',
    ]);
    expect(source.lines.map((l) => l.time)).toEqual([2, 6, 11]);
    expect(new Set(source.lines.map((l) => l.id)).size).toBe(3);
  });
  it('keeps LRC tool, version, author and language metadata out of lyric occurrences', () => {
    const raw =
      '[re:OriginalTool]\n[ve:1.0]\n[au:Original Author]\n[la:en]\n[00:01.00]First original line';
    const source = parseLyrics(raw);
    expect(source.raw).toBe(raw);
    expect(source.lines.map((line) => line.text)).toEqual(['First original line']);
    expect(source.lines[0].time).toBe(1);
  });
  it('does not treat sung parenthetical ad-libs as headings', () => {
    expect(parseLyrics('(Oh, take me home)\nTake me home').lines[0].text).toBe(
      '(Oh, take me home)',
    );
  });
  it('retains repeat instructions as warnings, not invented sung lines', () => {
    const source = parseLyrics('One original line\n(Chorus x2)');
    expect(source.lines).toHaveLength(1);
    expect(source.warnings[0]).toContain('needs review');
    expect(source.raw).toContain('(Chorus x2)');
  });
  it('bounds input size, line count and long lines', () => {
    expect(() => parseLyrics('a'.repeat(60_001))).toThrow();
    expect(() => parseLyrics(Array.from({ length: 801 }, () => 'line').join('\n'))).toThrow();
    expect(() => parseLyrics('a'.repeat(5001))).toThrow('line');
  });
  it('accepts empty/instrumental lyrics without fake lyric structure', () => {
    expect(analyzeStructure(parseLyrics(''))).toEqual([]);
  });
});
describe('first-pass automatic sectioning', () => {
  it('finds repeated choruses, pre-choruses, verses and an extended ending', () => {
    const sections = lyricSections(DEMO_LYRICS);
    expect(sections.map((s) => s.role)).toEqual([
      'verse',
      'pre-chorus',
      'chorus',
      'verse',
      'pre-chorus',
      'chorus',
      'bridge',
      'chorus',
    ]);
    expect(sections.filter((s) => s.role === 'chorus')).toHaveLength(3);
    expect(sections.at(-1)!.lines).toHaveLength(5);
    expect(sections.filter((s) => s.role === 'chorus').map((s) => s.family)).toEqual([
      'repeat-2',
      'repeat-2',
      'repeat-2',
    ]);
  });
  it('keeps each source occurrence exactly once and does not guess counts', () => {
    const source = parseLyrics(DEMO_LYRICS),
      sections = analyzeStructure(source);
    expect(sections.flatMap((s) => s.lines.map((l) => l.id))).toEqual(
      source.lines.map((l) => l.id),
    );
    expect(sections.every((s) => s.bars === null && s.bpm === null && !s.meter)).toBe(true);
    expect(sections.some((section) => section.provenance === 'template')).toBe(false);
    expect(sections.every((section) => section.lines.length > 0)).toBe(true);
  });
  it('discovers repeat boundaries without paragraph formatting', () => {
    const source = parseLyrics(
      'A fresh morning greets the street\nAll our footsteps find a beat\nCarry all the light with me\nLet the river take us free\nAnother evening paints the sky\nWe watch the passing hours go by\nCarry all the light with me\nLet the river take us free',
    );
    const sections = analyzeStructure(source);
    expect(sections.filter((s) => s.role === 'chorus')).toHaveLength(2);
    expect(sections.flatMap((s) => s.lines.map((l) => l.id))).toEqual(
      source.lines.map((l) => l.id),
    );
  });
  it('does not force a repeated opening and closing verse into a chorus', () => {
    const source = parseLyrics(
      'Copper lanterns light the road\nQuiet footsteps carry home\n\nBright kites drift across the lake\nClouds awake above the hill\n\nWinter paints the orchard white\nBranches wait for spring to come\n\nCopper lanterns light the road\nQuiet footsteps carry home',
    );
    const sections = analyzeStructure(source).filter((s) => !s.candidate);
    expect(sections.map((s) => s.role)).toEqual(['unknown', 'unknown', 'unknown', 'unknown']);
    expect(sections[0].evidence).toContain('returning verse');
    expect(sections.flatMap((s) => s.lines.map((line) => line.id))).toEqual(
      source.lines.map((line) => line.id),
    );
    expect(sections.every((s) => s.bars === null && s.bpm === null && !s.meter)).toBe(true);
  });
  it('keeps explicit chorus headings even when they bookend the lyrics', () => {
    const sections = lyricSections(
      '[Chorus]\nCopper lanterns light the road\nQuiet footsteps carry home\n[Verse]\nBright kites drift across the lake\nClouds awake above the hill\n[Chorus]\nCopper lanterns light the road\nQuiet footsteps carry home',
    );
    expect(sections.map((s) => s.role)).toEqual(['chorus', 'verse', 'chorus']);
  });
  it('keeps neutral labels when there is no reliable repetition', () => {
    const sections = lyricSections(
      'Early dawn on painted stone\nWalking through the town alone\n\nClouds reveal a distant shore\nNothing quite the same as before',
    );
    expect(sections.every((s) => s.role === 'unknown')).toBe(true);
  });
  it('can compare near-identical passages without changing their words', () => {
    const a = parseLyrics('Carry all the light with me\nLet the river take us free').lines;
    const b = parseLyrics('Carry all your light with me\nLet the river take us free').lines;
    expect(passageSimilarity(a, b)).toBeGreaterThan(0.72);
    expect(b[0].text).toContain('your');
  });
  it('does not equate reversed line order to the same passage', () => {
    const a = parseLyrics('Copper lanterns by the shore\nMorning opens every door').lines;
    expect(passageSimilarity(a, a.toReversed())).toBeLessThan(0.72);
  });
});
describe('manual partitions and naming-only assistance', () => {
  it('naming leaves boundaries, order, text and protected custom names unchanged', () => {
    const sections: Section[] = lyricSections(DEMO_LYRICS).map((s) => ({
      ...s,
      role: 'unknown',
      name: 'Unnamed',
      provenance: 'manual',
    }));
    sections[0] = { ...sections[0], locked: true, name: 'Quiet opening', role: 'custom' };
    const before = structuredClone(sections),
      names = suggestSectionRoles(sections);
    expect(sections).toEqual(before);
    expect(names[0].name).toBe('Quiet opening');
    expect(names[0].role).toBe('custom');
    expect(names[2].role).toBe('chorus');
    expect(names.map((s) => s.sectionId)).toEqual(sections.map((s) => s.id));
  });
  it('splits with stable lines, independent label/boundary locks and preserved cues', () => {
    const source = parseLyrics('First line\nSecond line\nThird line');
    const initial = {
      ...newSection('Section A', 'unknown', source.lines),
      bars: 8,
      notes: 'Stay tight',
      cueIds: [source.lines[2].id],
    };
    const split = splitSection([initial], initial.id, 0);
    expect(split.flatMap((s) => s.lines)).toEqual(source.lines);
    expect(split.every((s) => s.bars === null)).toBe(true);
    expect(split[0].notes).toContain('Previous unsplit section: 8 bars');
    expect(split[1].cueIds).toEqual([source.lines[2].id]);
    expect(split[1].boundaryLocked).toBe(true);
    expect(split[1].locked).toBe(false);
    expect(initial.lines).toHaveLength(3);
  });
  it('uses explicit counts for each side of a split without inferring them from line lengths', () => {
    const section = {
      ...newSection('Verse', 'verse', parseLyrics('One\nTwo\nThree\nFour').lines),
      bars: 12,
      notes: 'Keep the groove',
      changes: [{ id: 'tempo-change', bar: 9, bpm: 130, meter: '', note: 'Build' }],
    };
    const before = structuredClone(section);
    const split = splitSection([section], section.id, 0, { firstBars: 8, secondBars: 4 });
    expect(split.map((part) => part.bars)).toEqual([8, 4]);
    expect(split.map((part) => part.lines.length)).toEqual([1, 3]);
    expect(split[0].notes).toContain('Keep the groove');
    expect(split[0].notes).toContain('Previous unsplit section: 12 bars');
    expect(split[0].notes).toContain('bar 9: 130');
    expect(split[0].changes).toEqual([]);
    expect(section).toEqual(before);
    expect(
      splitSection([section], section.id, 1, { firstBars: null, secondBars: 6 }).map(
        (part) => part.bars,
      ),
    ).toEqual([null, 6]);
  });
  it('refuses a split rather than overflowing or truncating preserved section notes', () => {
    const section = {
      ...newSection('Verse', 'verse', parseLyrics('One\nTwo').lines),
      bars: 8,
      notes: 'x'.repeat(10_000),
    };
    const before = structuredClone(section);
    expect(() => splitSection([section], section.id, 0)).toThrow('notes limit');
    expect(section).toEqual(before);
  });
  it.each([0, -1, 1.5, 10_000, NaN, Infinity])('rejects an invalid split bar count: %s', (bars) => {
    const section = newSection('Verse', 'verse', parseLyrics('One\nTwo').lines);
    expect(() =>
      splitSection([section], section.id, 0, { firstBars: bars, secondBars: null }),
    ).toThrow('whole numbers');
    expect(() =>
      splitSection([section], section.id, 0, { firstBars: null, secondBars: bars }),
    ).toThrow('whole numbers');
    expect(section.bars).toBeNull();
  });
  it('merges adjacent blocks without dropping notes/lyric occurrences', () => {
    const a = {
      ...newSection('Verse', 'verse', parseLyrics('A first line').lines),
      notes: 'Light hats',
      bars: 4,
    };
    const b = {
      ...newSection('Chorus', 'chorus', parseLyrics('A second line').lines),
      notes: 'Big fill',
      bars: 8,
    };
    const merged = mergeSections([a, b], 0);
    expect(merged).toHaveLength(1);
    expect(merged[0].lines.map((l) => l.text)).toEqual(['A first line', 'A second line']);
    expect(merged[0].notes).toContain('Big fill');
    expect(merged[0].notes).toContain('Light hats');
    expect(merged[0].bars).toBe(12);
  });
  it('refuses invalid cuts', () => {
    const a = newSection('A', 'unknown', parseLyrics('One line').lines);
    expect(splitSection([a], a.id, 0)).toEqual([a]);
  });
  it('pins the first lyric line of each detected section by default', () => {
    const sections = analyzeStructure(
      parseLyrics('[Intro]\n[Verse]\nOpening words\nSecond line\n[Chorus]\nHere is the hook'),
    );
    const intro = sections.find((s) => s.role === 'intro')!;
    const verse = sections.find((s) => s.role === 'verse')!;
    const chorus = sections.find((s) => s.role === 'chorus')!;
    expect(intro.cueIds).toEqual([]);
    expect(verse.cueIds).toEqual([verse.lines[0].id]);
    expect(chorus.cueIds).toEqual([chorus.lines[0].id]);
  });
  it('labels a unique closing passage after the final chorus as outro instead of unknown', () => {
    const sections = lyricSections(
      'First verse line one\nFirst verse line two\n\nHere is the hook\nSing it back again\n\nSecond verse line one\nSecond verse line two\n\nHere is the hook\nSing it back again\n\nFade out into the night\nQuiet drums at the end',
    );
    expect(sections.at(-1)?.role).toBe('outro');
  });
});
