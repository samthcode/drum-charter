import { describe, expect, it } from 'vitest';
import {
  analyzeStructure,
  normalizeLine,
  parseLyrics,
  recalculateSectionRoles,
  suggestSectionRoles,
} from './sectioning';
import { setSectionCustomTitle, setSectionRole, type Section } from './model';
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

describe('automatic section recalculation from user relabels', () => {
  it('carries Pre-chorus -> Chorus across Northbound and turns former choruses into post-choruses', () => {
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

    setSectionRole(sections[1], 'chorus');
    const result = recalculateSectionRoles(sections, sections[1].id);

    expect(sections.map((s) => s.role)).toEqual([
      'verse',
      'chorus',
      'post-chorus',
      'verse',
      'chorus',
      'post-chorus',
      'bridge',
      'post-chorus',
    ]);
    expect(result.updatedIds).toEqual([
      sections[2].id,
      sections[4].id,
      sections[5].id,
      sections[7].id,
    ]);
    // Only the user-edited section is pinned; carried-over sections stay automatic.
    expect(sections.map((s) => s.locked)).toEqual([
      false,
      true,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  it('promotes pre-choruses to choruses when Chorus 1 is relabelled to Post-chorus on Northbound', () => {
    const sections = lyricSections(DEMO_LYRICS);
    setSectionRole(sections[2], 'post-chorus');
    const result = recalculateSectionRoles(sections, sections[2].id);

    expect(sections.map((s) => s.role)).toEqual([
      'verse',
      'chorus',
      'post-chorus',
      'verse',
      'chorus',
      'post-chorus',
      'bridge',
      'post-chorus',
    ]);
    expect(result.updatedIds).toEqual([
      sections[1].id,
      sections[4].id,
      sections[5].id,
      sections[7].id,
    ]);
  });

  it('pins every hand-set section type so subsequent recalculations only touch automatic labels', () => {
    const sections = lyricSections(DEMO_LYRICS);

    // 1. User pins Chorus 3 (index 7) as Outro by hand, and Bridge (index 6) as Breakdown.
    setSectionRole(sections[6], 'breakdown');
    recalculateSectionRoles(sections, sections[6].id);
    expect(sections[6].locked).toBe(true);
    expect(sections[6].role).toBe('breakdown');

    // 2. User relabels Pre-chorus 1 (index 1) -> Chorus.
    setSectionRole(sections[1], 'chorus');
    recalculateSectionRoles(sections, sections[1].id);
    expect(sections[4].role).toBe('chorus');
    expect(sections[4].locked).toBe(false);
    expect(sections[2].role).toBe('post-chorus');
    expect(sections[6].role).toBe('breakdown'); // pinned by hand -> untouched!

    // 3. User pins Post-chorus 1 (index 2) as Verse by hand.
    setSectionRole(sections[2], 'verse');
    recalculateSectionRoles(sections, sections[2].id);
    expect(sections[2].locked).toBe(true);
    expect(sections[5].role).toBe('verse');
    expect(sections[7].role).toBe('verse');

    // 4. User changes their mind on Pre-chorus 1 (index 1) -> Pre-chorus.
    // Index 4 (unlocked) follows back to pre-chorus, while pinned indices 2 and 6 stay put.
    setSectionRole(sections[1], 'pre-chorus');
    recalculateSectionRoles(sections, sections[1].id);
    expect(sections[1].role).toBe('pre-chorus');
    expect(sections[4].role).toBe('pre-chorus');
    expect(sections[2].role).toBe('verse');
    expect(sections[5].role).toBe('verse');
    expect(sections[6].role).toBe('breakdown');
  });

  it('reuses sharedHookMatch across ad-libs, double choruses, and reordered tags', () => {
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

    // Relabel Pre-chorus 1 -> Chorus: Pre-chorus 2 matches via sharedHookMatch,
    // and the chorus + double chorus + reordered tag become post-chorus.
    setSectionRole(sections[1], 'chorus');
    const result = recalculateSectionRoles(sections, sections[1].id);
    expect(sections.map((s) => s.role)).toEqual([
      'verse',
      'chorus',
      'post-chorus',
      'verse',
      'chorus',
      'post-chorus',
      'post-chorus',
      'outro',
    ]);
    expect(result.updatedIds).toEqual([
      sections[2].id,
      sections[4].id,
      sections[5].id,
      sections[6].id,
    ]);
  });

  it('recalculates a bookend strophic song when the opening passage is labelled Chorus', () => {
    const sections = lyricSections(
      'Copper lanterns light the road\nQuiet footsteps carry home\n\nBright kites drift across the lake\nClouds awake above the hill\n\nWinter paints the orchard white\nBranches wait for spring to come\n\nCopper lanterns light the road\nQuiet footsteps carry home',
    );
    expect(sections.map((s) => s.role)).toEqual(['unknown', 'unknown', 'unknown', 'unknown']);

    setSectionRole(sections[0], 'chorus');
    const result = recalculateSectionRoles(sections, sections[0].id);

    expect(sections.map((s) => s.role)).toEqual(['chorus', 'verse', 'verse', 'chorus']);
    expect(result.updatedIds).toEqual([sections[1].id, sections[2].id, sections[3].id]);
  });

  it('recalculates displaced choruses into verses and a bridge around a pinned chorus', () => {
    const raw = [
      'Hold the lantern high tonight\nWatch the harbour glow so bright',
      'Early dawn on painted stone\nWalking through the quiet road\nLong shadows stretch across the lane\nWait until the evening rain',
      'Carry all the light with me\nLet the river take us free\nSing it back across the bay\nNever let it slip away',
      'Autumn leaves begin to fall\nLanterns hanging on the wall\nDistant music down the hall\nEchoes answering the call',
      'Carry all the light with me\nLet the river take us free\nSing it back across the bay\nNever let it slip away',
      'Hold the lantern high tonight\nWatch the harbour glow so bright',
      'Carry all the light with me\nLet the river take us free\nSing it back across the bay\nNever let it slip away',
    ].join('\n\n');

    const sections = lyricSections(raw);
    // The short 2-line opening hook is spotted as an intro rather than Chorus 1,
    // while its non-adjacent late repeat (index 5) starts as chorus.
    expect(sections.map((s) => s.role)).toEqual([
      'intro',
      'verse',
      'chorus',
      'verse',
      'chorus',
      'chorus',
      'chorus',
    ]);

    // Confirming index 2 as the Chorus recalculates the displaced hook into Verse (0) and Bridge (5).
    setSectionRole(sections[2], 'chorus');
    const result = recalculateSectionRoles(sections, sections[2].id);

    expect(sections.map((s) => s.role)).toEqual([
      'verse',
      'verse',
      'chorus',
      'verse',
      'chorus',
      'bridge',
      'chorus',
    ]);
    expect(result.updatedIds).toEqual([sections[0].id, sections[5].id]);
  });

  it('changes only labels and preserves boundaries, bars, notes, lyrics, cues, and highlights', () => {
    const sections = lyricSections(DEMO_LYRICS);
    sections.forEach((section, index) => {
      section.bars = (index + 1) * 4;
      section.barsAuto = index % 2 === 0;
      section.notes = `Note ${index}`;
      section.highlight = index === 2 ? 'amber' : undefined;
      section.lyricRange = { start: index * 4, end: index * 4 + section.lines.length };
    });
    setSectionCustomTitle(sections[6], 'Half-time breakdown');
    sections[6].locked = true;

    const beforeNonLabels = sections.map((s) => ({
      id: s.id,
      lines: structuredClone(s.lines),
      lyricRange: structuredClone(s.lyricRange),
      bars: s.bars,
      barsAuto: s.barsAuto,
      expression: s.expression,
      notes: s.notes,
      cueIds: [...s.cueIds],
      highlight: s.highlight,
    }));

    setSectionRole(sections[1], 'chorus');
    const result = recalculateSectionRoles(sections, sections[1].id);
    expect(result.updatedIds.length).toBe(4);

    const afterNonLabels = sections.map((s) => ({
      id: s.id,
      lines: s.lines,
      lyricRange: s.lyricRange,
      bars: s.bars,
      barsAuto: s.barsAuto,
      expression: s.expression,
      notes: s.notes,
      cueIds: s.cueIds,
      highlight: s.highlight,
    }));
    expect(afterNonLabels).toEqual(beforeNonLabels);
    expect(sections[6].name).toBe('Half-time breakdown');
  });

  it('does not propagate Intro or Outro to other matching choruses and keeps them intact in later recalculations', () => {
    const raw = [
      'Carry all the light with me\nLet the river take us free\nSing it back across the bay\nNever let it slip away',
      'Early dawn on painted stone\nWalking through the quiet road\nLong shadows stretch across the lane\nWait until the evening rain',
      'Carry all the light with me\nLet the river take us free\nSing it back across the bay\nNever let it slip away',
      'Autumn leaves begin to fall\nLanterns hanging on the wall\nDistant music down the hall\nEchoes answering the call',
      'Carry all the light with me\nLet the river take us free\nSing it back across the bay\nNever let it slip away',
      'Carry all the light with me\nLet the river take us free\nSing it back across the bay\nNever let it slip away',
    ].join('\n\n');

    const sections = lyricSections(raw);
    expect(sections.map((s) => s.role)).toEqual([
      'chorus',
      'verse',
      'chorus',
      'verse',
      'chorus',
      'chorus',
    ]);

    // Changing the opening chorus reprise to Intro must NOT turn the other choruses into Intro.
    setSectionRole(sections[0], 'intro');
    const introResult = recalculateSectionRoles(sections, sections[0].id);
    expect(introResult.updatedIds).toEqual([]);
    expect(sections.map((s) => s.role)).toEqual([
      'intro',
      'verse',
      'chorus',
      'verse',
      'chorus',
      'chorus',
    ]);

    // Changing the closing chorus reprise to Outro must NOT turn the middle choruses into Outro.
    setSectionRole(sections[5], 'outro');
    const outroResult = recalculateSectionRoles(sections, sections[5].id);
    expect(outroResult.updatedIds).toEqual([]);
    expect(sections.map((s) => s.role)).toEqual([
      'intro',
      'verse',
      'chorus',
      'verse',
      'chorus',
      'outro',
    ]);

    // Later recalculating another section still keeps the pinned Intro/Outro local and middle choruses intact.
    setSectionRole(sections[1], 'verse');
    const laterResult = recalculateSectionRoles(sections, sections[1].id);
    expect(laterResult.updatedIds).toEqual([]);
    expect(sections.map((s) => s.role)).toEqual([
      'intro',
      'verse',
      'chorus',
      'verse',
      'chorus',
      'outro',
    ]);
  });
});

describe('refined role and boundary heuristics', () => {
  it('labels a short chorus-tease opening as intro while keeping full opening choruses as chorus', () => {
    const tease = [
      'Carry all the light with me\nLet the river take us free',
      'Early dawn on painted stone\nWalking through the quiet road\nLong shadows stretch across the lane\nWait until the evening rain',
      'Carry all the light with me\nLet the river take us free\nSing it back across the bay\nNever let it slip away',
      'Autumn leaves begin to fall\nLanterns hanging on the wall\nDistant music down the hall\nEchoes answering the call',
      'Carry all the light with me\nLet the river take us free\nSing it back across the bay\nNever let it slip away',
    ].join('\n\n');
    expect(lyricSections(tease).map((s) => s.role)).toEqual([
      'intro',
      'verse',
      'chorus',
      'verse',
      'chorus',
    ]);

    const fullOpen = [
      'Carry all the light with me\nLet the river take us free\nSing it back across the bay\nNever let it slip away',
      'Early dawn on painted stone\nWalking through the quiet road\nLong shadows stretch across the lane\nWait until the evening rain',
      'Carry all the light with me\nLet the river take us free\nSing it back across the bay\nNever let it slip away',
      'Autumn leaves begin to fall\nLanterns hanging on the wall\nDistant music down the hall\nEchoes answering the call',
      'Carry all the light with me\nLet the river take us free\nSing it back across the bay\nNever let it slip away',
    ].join('\n\n');
    expect(lyricSections(fullOpen).map((s) => s.role)).toEqual([
      'chorus',
      'verse',
      'chorus',
      'verse',
      'chorus',
    ]);
  });

  it('labels a short unrepeated opening cue before longer verses as intro', () => {
    const raw = [
      'Count it in across the hall',
      'Early dawn on painted stone\nWalking through the quiet road\nLong shadows stretch across the lane\nWait until the evening rain',
      'Carry all the light with me\nLet the river take us free\nSing it back across the bay\nNever let it slip away',
      'Autumn leaves begin to fall\nLanterns hanging on the wall\nDistant music down the hall\nEchoes answering the call',
      'Carry all the light with me\nLet the river take us free\nSing it back across the bay\nNever let it slip away',
    ].join('\n\n');
    expect(lyricSections(raw).map((s) => s.role)).toEqual([
      'intro',
      'verse',
      'chorus',
      'verse',
      'chorus',
    ]);
  });

  it('scores choruses by distinct visits so a vamped post-chorus does not outvote the main chorus', () => {
    const chorus =
      'Carry all the light with me\nLet the river take us free\nSing it back across the bay\nNever let it slip away\nHold the harbour till the day';
    const post =
      'Spinning round the lantern glow\nNever gonna let it go\nSpinning round the lantern glow\nNever gonna let it go';
    const raw = [
      'Early dawn on painted stone\nWalking through the quiet road\nLong shadows stretch across the lane\nWait until the evening rain',
      chorus,
      post,
      'Autumn leaves begin to fall\nLanterns hanging on the wall\nDistant music down the hall\nEchoes answering the call',
      chorus,
      post,
      'Quiet tide is turning slow\nDrums are building down below',
      'Quiet tide is turning slow\nDrums are building down below',
      chorus,
      post,
      post,
      post,
      post,
    ].join('\n\n');
    expect(lyricSections(raw).map((s) => s.role)).toEqual([
      'verse',
      'chorus',
      'post-chorus',
      'verse',
      'chorus',
      'post-chorus',
      'bridge',
      'bridge',
      'chorus',
      'post-chorus',
      'post-chorus',
      'post-chorus',
      'post-chorus',
    ]);
  });

  it('keeps doubled two-stanza choruses together without absorbing shorter pre- or post-choruses', () => {
    const pre =
      'Every street is waking up now\nEvery heart is beating faster\nHold the line before the break\nLet the morning light awake';
    const c1 =
      'Carry all the light with me\nLet the river take us free\nSing it back across the bay\nNever let it slip away';
    const c2 =
      'Hold the harbour till the dawn\nKeep the steady rhythm on\nEvery drumbeat rings aloud\nRising high above the crowd';
    const raw = [
      'Early dawn on painted stone\nWalking through the quiet road\nLong shadows stretch across the lane\nWait until the evening rain',
      pre,
      c1,
      c2,
      'Autumn leaves begin to fall\nLanterns hanging on the wall\nDistant music down the hall\nEchoes answering the call',
      pre,
      c1,
      c2,
      'Winter settles on the hill\nBranches waiting calm and still',
      pre,
      c1,
      c2,
      c1,
      c2,
    ].join('\n\n');
    expect(lyricSections(raw).map((s) => s.role)).toEqual([
      'verse',
      'pre-chorus',
      'chorus',
      'chorus',
      'verse',
      'pre-chorus',
      'chorus',
      'chorus',
      'bridge',
      'pre-chorus',
      'chorus',
      'chorus',
      'chorus',
      'chorus',
    ]);

    // V P C V P C P C with a 2-line pre-chorus must keep P as pre-chorus, not merge into chorus.
    const shortPre = 'Every street is waking up now\nEvery heart is beating faster';
    const vpcEnd = [
      'Early dawn on painted stone\nWalking through the quiet road\nLong shadows stretch across the lane\nWait until the evening rain',
      shortPre,
      c1,
      'Autumn leaves begin to fall\nLanterns hanging on the wall\nDistant music down the hall\nEchoes answering the call',
      shortPre,
      c1,
      shortPre,
      c1,
    ].join('\n\n');
    expect(lyricSections(vpcEnd).map((s) => s.role)).toEqual([
      'verse',
      'pre-chorus',
      'chorus',
      'verse',
      'pre-chorus',
      'chorus',
      'pre-chorus',
      'chorus',
    ]);

    // V P C V P C B P C P C with full 4-line P and 4-line C must keep P as pre-chorus.
    const fullPreEnd = [
      'Early dawn on painted stone\nWalking through the quiet road\nLong shadows stretch across the lane\nWait until the evening rain',
      pre,
      c1,
      'Autumn leaves begin to fall\nLanterns hanging on the wall\nDistant music down the hall\nEchoes answering the call',
      pre,
      c1,
      'Winter settles on the hill\nBranches waiting calm and still',
      pre,
      c1,
      pre,
      c1,
    ].join('\n\n');
    expect(lyricSections(fullPreEnd).map((s) => s.role)).toEqual([
      'verse',
      'pre-chorus',
      'chorus',
      'verse',
      'pre-chorus',
      'chorus',
      'bridge',
      'pre-chorus',
      'chorus',
      'pre-chorus',
      'chorus',
    ]);

    // V C Post V C Post C Post must keep Post as post-chorus, not merge into chorus.
    const post = 'Oh the lantern glows tonight\nOh the harbour shines so bright';
    const vcPost = [
      'Early dawn on painted stone\nWalking through the quiet road\nLong shadows stretch across the lane\nWait until the evening rain',
      c1,
      post,
      'Autumn leaves begin to fall\nLanterns hanging on the wall\nDistant music down the hall\nEchoes answering the call',
      c1,
      post,
      c1,
      post,
    ].join('\n\n');
    expect(lyricSections(vcPost).map((s) => s.role)).toEqual([
      'verse',
      'chorus',
      'post-chorus',
      'verse',
      'chorus',
      'post-chorus',
      'chorus',
      'post-chorus',
    ]);
  });

  it('recognises an iconic 1-line refrain across three short stanzas and recruits varied choruses', () => {
    const refrainRaw = [
      'Early dawn on painted stone\nWalking through the quiet road\nLong shadows stretch across the lane\nWait until the evening rain',
      'Ring the iron harbour bell tonight\nFire rises over broken stone',
      'Autumn leaves begin to fall\nLanterns hanging on the wall\nDistant music down the hall\nEchoes answering the call',
      'Ring the iron harbour bell tonight\nVoices gather in the silver fog',
      'Winter settles on the hill\nBranches waiting calm and still\nCold winds sweep across the pier\nTell me that the end is near',
      'Ring the iron harbour bell tonight\nEchoes calling us back home again',
    ].join('\n\n');
    expect(lyricSections(refrainRaw).map((s) => s.role)).toEqual([
      'verse',
      'chorus',
      'verse',
      'chorus',
      'verse',
      'chorus',
    ]);

    const variedChorusRaw = [
      'Early dawn on painted stone\nWalking through the quiet road\nLong shadows stretch across the lane\nWait until the evening rain',
      'Kick the silver lantern bright\nDance across the harbour floor\nCalling out to Clara now\nSpinning round the wooden door\nHold the rhythm through the night\nEverybody sing it right',
      'Autumn leaves begin to fall\nLanterns hanging on the wall\nDistant music down the hall\nEchoes answering the call',
      'Kick the silver lantern bright\nDance across the harbour floor\nCalling out to Martin now\nShaking up the cellar floor\nHold the rhythm through the night\nEverybody sing it right',
      'Kick the silver lantern bright\nDance across the harbour floor\nCalling out to Martin now\nShaking up the cellar floor\nHold the rhythm through the night\nEverybody sing it right',
    ].join('\n\n');
    expect(lyricSections(variedChorusRaw).map((s) => s.role)).toEqual([
      'verse',
      'chorus',
      'verse',
      'chorus',
      'chorus',
    ]);
  });

  it('detects a full-length bridge bypassing a pre-chorus without mislabelling 3-verse songs', () => {
    const pre = 'Every street is waking up now\nEvery heart is beating faster';
    const chorus =
      'Carry all the light with me\nLet the river take us free\nSing it back across the bay\nNever let it slip away';
    const raw = [
      'Early dawn on painted stone\nWalking through the quiet road\nLong shadows stretch across the lane\nWait until the evening rain',
      pre,
      chorus,
      'Autumn leaves begin to fall\nLanterns hanging on the wall\nDistant music down the hall\nEchoes answering the call',
      pre,
      chorus,
      'Silver bridges cross the bay\nMidnight carries us away\nBroken strings begin to mend\nWaiting for the song to end',
      chorus,
    ].join('\n\n');
    expect(lyricSections(raw).map((s) => s.role)).toEqual([
      'verse',
      'pre-chorus',
      'chorus',
      'verse',
      'pre-chorus',
      'chorus',
      'bridge',
      'chorus',
    ]);
  });

  it('uses empty LRC timing cues in unformatted lyrics without splitting repeated choruses or dense karaoke cues', () => {
    const lrc = [
      '[00:04.00]Early dawn on painted stone',
      '[00:07.00]Walking through the quiet road',
      '[00:10.00]',
      '[00:16.00]Carry all the light with me',
      '[00:19.00]Let the river take us free',
      '[00:22.00]',
      '[00:28.00]Autumn leaves begin to fall',
      '[00:31.00]Lanterns hanging on the wall',
      '[00:34.00]',
      '[00:40.00]Winter settles on the hill',
      '[00:43.00]Branches waiting calm and still',
      '[00:46.00]',
      '[00:52.00]Carry all the light with me',
      '[00:55.00]Let the river take us free',
    ].join('\n');
    const sections = lyricSections(lrc);
    expect(sections.map((s) => [s.role, s.lines.length])).toEqual([
      ['verse', 2],
      ['chorus', 2],
      ['verse', 2],
      ['verse', 2],
      ['chorus', 2],
    ]);

    // Dense per-line karaoke clearing cues (e.g. 0.4s before every next line) must not
    // fragment a song into one section per line or throw on > 200 lines.
    const denseLines: string[] = [];
    for (let i = 0; i < 220; i++) {
      const t = i * 2;
      const clear = t + 1.6;
      const fmt = (sec: number) =>
        `[${String(Math.floor(sec / 60)).padStart(2, '0')}:${(sec % 60).toFixed(2).padStart(5, '0')}]`;
      denseLines.push(`${fmt(t)}Unique original lyric line number ${i} here`);
      denseLines.push(`${fmt(clear)}`);
    }
    const denseSections = lyricSections(denseLines.join('\n'));
    expect(denseSections).toHaveLength(1);
    expect(denseSections[0].lines).toHaveLength(220);

    // Evenly spaced couplets (alternating 3s / 9s gaps) must not shred into 2-line sections.
    const coupletLines: string[] = [];
    let ct = 0;
    for (let i = 0; i < 32; i++) {
      const fmt = (sec: number) =>
        `[${String(Math.floor(sec / 60)).padStart(2, '0')}:${(sec % 60).toFixed(2).padStart(5, '0')}]`;
      coupletLines.push(`${fmt(ct)}Unique couplet lyric line number ${i} here`);
      ct += i % 2 === 0 ? 3 : 9;
    }
    const coupletSections = lyricSections(coupletLines.join('\n'));
    expect(coupletSections).toHaveLength(1);
    expect(coupletSections[0].lines).toHaveLength(32);
  });

  it('preserves tease intro, structural bridge, and doubled chorus when confirming any existing label', () => {
    const pre = 'Every street is waking up now\nEvery heart is beating faster';
    const chorus =
      'Carry all the light with me\nLet the river take us free\nSing it back across the bay\nNever let it slip away';
    const raw = [
      'Carry all the light with me\nLet the river take us free',
      'Early dawn on painted stone\nWalking through the quiet road\nLong shadows stretch across the lane\nWait until the evening rain',
      pre,
      chorus,
      'Autumn leaves begin to fall\nLanterns hanging on the wall\nDistant music down the hall\nEchoes answering the call',
      pre,
      chorus,
      'Silver bridges cross the bay\nMidnight carries us away\nBroken strings begin to mend\nWaiting for the song to end',
      chorus,
    ].join('\n\n');
    const sections = lyricSections(raw);
    const expectedTease = [
      'intro',
      'verse',
      'pre-chorus',
      'chorus',
      'verse',
      'pre-chorus',
      'chorus',
      'bridge',
      'chorus',
    ];
    expect(sections.map((s) => s.role)).toEqual(expectedTease);
    for (let i = 0; i < sections.length; i++) {
      const copy = structuredClone(sections);
      setSectionRole(copy[i], copy[i].role);
      const res = recalculateSectionRoles(copy, copy[i].id);
      expect(res.updatedIds).toEqual([]);
      expect(copy.map((s) => s.role)).toEqual(expectedTease);
    }

    // Confirming any section in a doubled-chorus song (both with and without a
    // consecutive C_a C_b C_a C_b ending) must be a no-op.
    const pre4 =
      'Every street is waking up now\nEvery heart is beating faster\nHold the line before the break\nLet the morning light awake';
    const c2 =
      'Hold the harbour till the dawn\nKeep the steady rhythm on\nEvery drumbeat rings aloud\nRising high above the crowd';
    const doubledBase = [
      'Early dawn on painted stone\nWalking through the quiet road\nLong shadows stretch across the lane\nWait until the evening rain',
      pre4,
      chorus,
      c2,
      'Autumn leaves begin to fall\nLanterns hanging on the wall\nDistant music down the hall\nEchoes answering the call',
      pre4,
      chorus,
      c2,
      'Winter settles on the hill\nBranches waiting calm and still',
      pre4,
      chorus,
      c2,
    ];
    for (const [stanzas, expectedRoles] of [
      [
        doubledBase,
        [
          'verse',
          'pre-chorus',
          'chorus',
          'chorus',
          'verse',
          'pre-chorus',
          'chorus',
          'chorus',
          'bridge',
          'pre-chorus',
          'chorus',
          'chorus',
        ],
      ],
      [
        [...doubledBase, chorus, c2],
        [
          'verse',
          'pre-chorus',
          'chorus',
          'chorus',
          'verse',
          'pre-chorus',
          'chorus',
          'chorus',
          'bridge',
          'pre-chorus',
          'chorus',
          'chorus',
          'chorus',
          'chorus',
        ],
      ],
    ] as const) {
      const doubled = lyricSections(stanzas.join('\n\n'));
      expect(doubled.map((s) => s.role)).toEqual(expectedRoles);
      for (let i = 0; i < doubled.length; i++) {
        const copy = structuredClone(doubled);
        setSectionRole(copy[i], copy[i].role);
        const res = recalculateSectionRoles(copy, copy[i].id);
        expect(res.updatedIds).toEqual([]);
        expect(copy.map((s) => s.role)).toEqual(expectedRoles);
      }
    }
  });
});
