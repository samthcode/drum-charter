import { describe, expect, it } from 'vitest';
import { analyzeStructure, parseLyrics } from './sectioning';
import { analysisInput, seedSong } from './structure-lab';
import seed from '../../data/structure-lab/seed.json';

const partition = (raw: string) =>
  analyzeStructure(parseLyrics(raw)).filter((section) => !section.candidate);
describe('whole-song recurring passage boundaries', () => {
  it.each(
    seed.filter((entry) => entry.split === 'tune' && entry.id !== 'johnny-marching-duke-1863'),
  )('recovers whole recurring sections without formatting: $id', (entry) => {
    const song = seedSong(entry),
      source = analysisInput(song, 'unformatted');
    const sections = analyzeStructure(source).filter((section) => !section.candidate);
    let at = 0;
    const spans = sections.map((section) => {
      const start = at;
      at += section.lines.length;
      return { start, end: at, role: section.role };
    });
    expect(spans).toEqual(song.reference!.map(({ start, end, role }) => ({ start, end, role })));
    expect(sections.flatMap((section) => section.lines)).toEqual(source.lines);
  });
  it('allows adjacent complete choruses without splitting their repeated internal lines', () => {
    const firstVerse = [
      'Copper lanterns light the street',
      'Quiet footsteps carry home',
      'Early dawn awakens stone',
      'We return before the rain',
    ];
    const chorus = [
      'Carry all the light with me',
      'Carry all the light with me',
      'Let the river take us free',
      'We will find our way again',
    ];
    const secondVerse = [
      'Winter settles on the hill',
      'Autumn branches standing still',
      'Summer gardens bloom in gold',
      'Many stories still untold',
    ];
    const source = [...firstVerse, ...chorus, ...chorus, ...secondVerse, ...chorus].join('\n');
    const sections = partition(source);
    expect(sections.map((section) => section.lines.length)).toEqual([4, 4, 4, 4, 4]);
    expect(sections.map((section) => section.role)).toEqual([
      'verse',
      'chorus',
      'chorus',
      'verse',
      'chorus',
    ]);
  });
  it('keeps multi-family pre-choruses separate when chorus recurrence supplies stronger support', () => {
    const pre = ['Every turn is bringing me closer', 'Every mile is taking me home'];
    const chorus = [
      'Carry all the light with me',
      'Let the river take us free',
      'We will find our way again',
      'Hearts together in the rain',
    ];
    const first = [
      'Copper lanterns light the street',
      'Quiet footsteps carry home',
      'Early dawn awakens stone',
      'We return before the rain',
    ];
    const second = [
      'Winter settles on the hill',
      'Autumn branches standing still',
      'Summer gardens bloom in gold',
      'Many stories still untold',
    ];
    const raw = [
      ...first,
      ...pre,
      ...chorus,
      ...second,
      ...pre,
      ...chorus,
      'And if the lights go down tonight',
      'We will keep a little time alive',
      ...chorus,
    ].join('\n');
    const sections = partition(raw);
    expect(sections.map((section) => section.lines.length)).toEqual([4, 2, 4, 4, 2, 4, 2, 4]);
    expect(sections.filter((section) => section.role === 'pre-chorus')).toHaveLength(2);
  });
  it('retains rewritten and extended endings without inventing text or splitting authoritative headings', () => {
    const raw =
      '[Verse]\nA new beginning on the road\nAn unfamiliar open sky\n[Chorus]\nCarry all the light with me\nLet the river take us free\n[Verse]\nAnother morning wakes the town\nA quiet evening settles down\n[Chorus]\nCarry all your light with me\nLet the river take us free\nLet the river take us free';
    const source = parseLyrics(raw),
      sections = analyzeStructure(source).filter((section) => !section.candidate);
    expect(sections.map((section) => section.lines.length)).toEqual([2, 2, 2, 3]);
    expect(sections.at(-1)!.role).toBe('chorus');
    expect(sections.flatMap((section) => section.lines)).toEqual(source.lines);
  });
  it('labels spacing-based ending completion as an uncertain hypothesis', () => {
    const verse1 = [
      'Copper lanterns light the street',
      'Quiet footsteps carry home',
      'Early dawn awakens stone',
    ];
    const chorus = [
      'Carry all the light with me',
      'Let the river take us free',
      'We will find our way again',
    ];
    const verse2 = [
      'Winter settles on the hill',
      'Autumn branches standing still',
      'Summer gardens bloom in gold',
      'Many stories still untold',
    ];
    const verse3 = [
      'Silver clouds surround the tower',
      'Morning opens every door',
      'Distant bells awaken flowers',
      'Evening shadows cross the shore',
    ];
    const source = parseLyrics(
      [
        ...verse1,
        ...chorus,
        ...verse2,
        ...chorus,
        ...verse3,
        ...chorus,
        'Last farewell across the ocean',
      ].join('\n'),
    );
    const inferred = analyzeStructure(source).filter((section) => !section.candidate);
    expect(
      inferred
        .filter((section) => section.role === 'chorus')
        .every(
          (section) =>
            section.boundaryConfidence === 'low' &&
            section.evidence.includes('not matched repetition'),
        ),
    ).toBe(true);
    expect(
      analyzeStructure(source, { completeRepeatedEndings: false })
        .filter((section) => !section.candidate)
        .map((section) => section.lines.length),
    ).toEqual([3, 3, 4, 3, 4, 3, 1]);
    expect(inferred.flatMap((section) => section.lines)).toEqual(source.lines);
  });
  it.each(['periodic', 'near-identical'])('safely abstains on an 800-line %s input', (kind) => {
    const source = parseLyrics(
      Array.from({ length: 800 }, (_, index) =>
        kind === 'periodic' ? 'Keep this repeating passage alive' : `a b c d e f g h i j ${index}`,
      ).join('\n'),
    );
    const sections = analyzeStructure(source).filter((section) => !section.candidate);
    expect(sections).toHaveLength(1);
    expect(sections[0].role).toBe('unknown');
    expect(sections.flatMap((section) => section.lines)).toEqual(source.lines);
    if (kind === 'near-identical') expect(sections[0].evidence).toContain('analysis budget');
  });
  it('does not fragment unrelated passages around a repeated generic hook', () => {
    const source = parseLyrics(
      'A bright and distant morning\nYeah\nWalking through the garden\nYeah\nWinter settles on the hillside\nYeah\nSummer stories still untold\nYeah',
    );
    const sections = analyzeStructure(source).filter((section) => !section.candidate);
    expect(sections).toHaveLength(1);
    expect(sections[0].role).toBe('unknown');
  });
});
