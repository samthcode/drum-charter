import { describe, expect, it } from 'vitest';
import {
  analyzeStructure,
  normalizeLine,
  parseLyrics,
  passageSimilarity,
  suggestSectionRoles,
} from './sectioning';
import { type Section } from './model';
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
  it('detects recurring choruses when only the opening multi-line hook repeats', () => {
    const raw = [
      'Early dawn on painted stone\nWalking through the quiet road\nLong shadows stretch across the lane\nWait until the evening rain',
      'Welcome to the harbour lights\nSuch a silver shining bay (such a silver bay)\nSuch a quiet summer night\nPlenty room beside the pier\nAny season of the year\nAlways glad to see you here',
      'Autumn leaves begin to fall\nLanterns hanging on the wall\nDistant music down the hall\nEchoes answering the call',
      'Welcome to the harbour lights\nSuch a silver shining bay (such a silver bay)\nSuch a quiet summer night\nSinging loudly by the shore\nDancing on the wooden floor\nNever asking anymore',
      'Morning breaks above the hill\nHarbour water calm and still',
    ].join('\n\n');
    const sections = lyricSections(raw);
    expect(sections.map((s) => s.role)).toEqual(['verse', 'chorus', 'verse', 'chorus', 'outro']);
  });
  it('matches choruses and pre-choruses across ad-libs, double choruses, and reordered tags', () => {
    const raw = [
      'Copper lanterns light the street\nQuiet footsteps keep the beat\nEvery shadow starts to fade\nUnderneath the cedar shade',
      'Everyone was warning me to watch the road ahead\nNever leave a promise sitting broken and unsaid (oh yeah)\nCarry every story till the river meets the sea\nNever let the winter turn the melody away\nKeep the embers burning low',
      'Silver moon is not my guide, uh\nJust a spark that lingers in the dark tonight (oh baby)\nStill the tide is turning wide (ooh)\nCalling out across the bay (oh baby)\nStill the tide is turning wide\n(Ooh yeah) no no',
      'Forty miles of open sky\nWatching painted clouds go by\nEvery bridge along the way\nCarries us another day\nWaiting for the morning train\nListening to summer rain',
      'Everyone was warning me to watch the road ahead\nAnd never leave a promise sitting broken and unsaid (never leave it)\nSuddenly the harbour bells began to ring aloud\nStanding in the middle of a noisy evening crowd\nWaiting for the curtain call\nEchoes bouncing off the wall',
      'Silver moon is not my guide (hoo)\nJust a spark that lingers in the dark tonight, uh\nStill the tide is turning wide\nNo no no (hoo)\nSilver moon is not my guide, uh\nJust a spark that lingers in the dark tonight (oh baby)\nStill the tide is turning wide (no no)\nCalling out across the bay (oh baby)\nStill the tide is turning wide\n(Oh yeah)',
      'Calling out across the bay, uh\nStill the tide is turning wide\nNo no no (oh)\nSilver moon is not my guide\nJust a spark that lingers in the dark tonight (you know the melody, baby)\nStill the tide is turning wide\nNo no no',
      'Fade away into the blue\nQuiet drums are carrying through',
    ].join('\n\n');
    const sections = lyricSections(raw);
    expect(sections.map((s) => s.role)).toEqual([
      'verse',
      'pre-chorus',
      'chorus',
      'verse',
      'pre-chorus',
      'chorus',
      'chorus',
      'outro',
    ]);
  });
  it('does not promote repetitive filler lines into a shared chorus hook', () => {
    const raw = [
      'Early dawn on painted stone\nWalking through the quiet road\nLong shadows stretch across the lane\nWait until the evening rain\nYeah\nYeah\nYeah',
      'Clouds reveal a distant shore\nNothing quite the same as before\nAutumn leaves begin to fall\nEchoes answering the call\nYeah\nYeah\nYeah',
      'Winter settles on the hill\nAutumn branches standing still',
    ].join('\n\n');
    const sections = lyricSections(raw);
    expect(sections.every((s) => s.role === 'unknown')).toBe(true);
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
