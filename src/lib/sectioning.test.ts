import { describe, expect, it } from 'vitest';
import seedSongs from '../../data/structure-lab/seed.json';
import {
  analyzeStructure,
  normalizeLine,
  parseLyrics,
  passageSimilarity,
  recalculateSectionRoles,
  suggestSectionRoles,
} from './sectioning';
import { setSectionCustomTitle, setSectionRole, type Section } from './model';
import { DEMO_LYRICS } from './demo';
import { analysisInput, seedSong } from './structure-lab';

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

describe('automatic section recalculation from user relabels', () => {
  const blindSeedSections = (id: string) => {
    const rawSeed = seedSongs.find((entry) => entry.id === id);
    if (!rawSeed) throw new Error(`Missing seed song ${id}`);
    const song = seedSong(rawSeed);
    return analyzeStructure(analysisInput(song, 'blind')).filter((s) => !s.candidate);
  };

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

  it('propagates across similar choruses with varying endings on Battle Hymn of the Republic', () => {
    const sections = blindSeedSections('battle-hymn-1863');
    expect(sections.map((s) => s.role)).toEqual([
      'verse',
      'chorus',
      'verse',
      'chorus',
      'verse',
      'chorus',
      'verse',
      'chorus',
      'verse',
      'chorus',
    ]);

    // Pin Verse 1 by hand, then relabel Chorus 1 -> Breakdown.
    setSectionRole(sections[0], 'verse');
    setSectionRole(sections[1], 'breakdown');
    const result = recalculateSectionRoles(sections, sections[1].id);

    // All 5 Glory/Hallelujah stanzas (indices 1,3,5,7,9) take breakdown despite different last lines.
    expect([1, 3, 5, 7, 9].map((i) => sections[i].role)).toEqual([
      'breakdown',
      'breakdown',
      'breakdown',
      'breakdown',
      'breakdown',
    ]);
    // Pinned Verse 1 stays verse; unlocked verses have no chorus anchor left.
    expect(sections[0].role).toBe('verse');
    expect(sections[0].locked).toBe(true);
    expect(result.updatedIds).toContain(sections[3].id);
    expect(result.updatedIds).toContain(sections[5].id);
    expect(result.updatedIds).toContain(sections[7].id);
    expect(result.updatedIds).toContain(sections[9].id);
    expect(result.updatedIds).not.toContain(sections[0].id);
  });

  it('propagates only within the matching repeat family on When Johnny Comes Marching Home', () => {
    const sections = blindSeedSections('johnny-marching-duke-1863');
    // Indices 1, 3, 7, 9, 13, 15, 19, 21 are "Hurrah, hurrah!";
    // Indices 5, 11, 17, 23 are "And we'll all feel gay / When Johnny comes marching home."
    const hurrahIndices = [1, 3, 7, 9, 13, 15, 19, 21];
    const mainChorusIndices = [5, 11, 17, 23];

    // Pin the last "Hurrah, hurrah!" as outro first.
    setSectionRole(sections[21], 'outro');
    // Now relabel the first "Hurrah, hurrah!" to post-chorus.
    setSectionRole(sections[1], 'post-chorus');
    const result = recalculateSectionRoles(sections, sections[1].id);

    // Every unlocked "Hurrah, hurrah!" becomes post-chorus; pinned index 21 stays outro.
    for (const idx of hurrahIndices) {
      expect(sections[idx].role).toBe(idx === 21 ? 'outro' : 'post-chorus');
    }
    // The 4 main choruses stay chorus and the 12 verses stay verse.
    for (const idx of mainChorusIndices) {
      expect(sections[idx].role).toBe('chorus');
    }
    expect(result.updatedIds).toHaveLength(6);
    expect(result.updatedIds).not.toContain(sections[21].id);
  });

  it('propagates across Auld Lang Syne and preserves hand-pinned sections', () => {
    const sections = blindSeedSections('auld-lang-syne-burns-1887');
    expect(sections.map((s) => s.role)).toEqual([
      'verse',
      'chorus',
      'verse',
      'chorus',
      'verse',
      'chorus',
      'verse',
      'chorus',
      'verse',
      'chorus',
    ]);

    // Pin the final chorus as outro, then relabel Chorus 1 -> pre-chorus.
    setSectionRole(sections[9], 'outro');
    setSectionRole(sections[1], 'pre-chorus');
    recalculateSectionRoles(sections, sections[1].id);

    expect(sections[1].role).toBe('pre-chorus');
    expect(sections[3].role).toBe('pre-chorus');
    expect(sections[5].role).toBe('pre-chorus');
    expect(sections[7].role).toBe('pre-chorus');
    expect(sections[9].role).toBe('outro');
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
    // Initially the non-adjacent 2-line hook (indices 0 & 5) was also labelled chorus.
    expect(sections.map((s) => s.role)).toEqual([
      'chorus',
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
