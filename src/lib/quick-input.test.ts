import { describe, expect, it } from 'vitest';
import { newChart, newSong, type Chart } from './model-core';
import {
  addScript,
  parseScript,
  scriptBars,
  scriptTimingScopes,
  scriptTooLong,
} from './quick-input';
import { sectionBars } from './bar-count';
import { sectionTimings } from './section-tempo';
import { barText, noteText, sheetLabel, timelineTempoChanges } from './sheet';

const chart = (): Chart => newChart(newSong('Rehearsal', '').id);
/** The sections a script makes, as a drummer reads them. */
function rows(text: string, onto = chart()) {
  const ids = addScript(onto, parseScript(text));
  return onto.content.sections
    .filter((s) => ids.includes(s.id))
    .map((s) => [
      sheetLabel(s, onto.content.sections) ?? (s.cue ? 'cue' : ''),
      barText(s),
      noteText(s),
    ]);
}
const written = (text: string) =>
  parseScript(text).tokens.map(({ kind, start, end }) => [kind, text.slice(start, end)]);

describe('reading a script', () => {
  it.each([
    ['intro | 8 | pick; tap | wait, then open', 'intro', '8', 'pick; tap | wait, then open'],
    [
      '  pre chorus, 4 + 4; rim | toms, handoff; stop',
      'pre-chorus',
      '4 + 4',
      'rim | toms, handoff; stop',
    ],
    ['VERSE;16 bars, | downbeat; wait', 'verse', '16', '| downbeat; wait'],
    ['intro 8 some notes', 'intro', '8', 'some notes'],
    ['intro - 8 - 4 hits - watch, then stop', 'intro', '8', '4 hits - watch, then stop'],
    ['pre-chorus-16-stay on the hi-hat', 'pre-chorus', '16', 'stay on the hi-hat'],
    ['verse | 8 - 4 | rim taps', 'verse', '8 - 4', 'rim taps'],
    ['chorus | let it ring; hold, then stop', 'chorus', undefined, 'let it ring; hold, then stop'],
    ['intro', 'intro', undefined, ''],
    ['Ch 2 beats rest first', 'chorus', undefined, '2 beats rest first'],
    ['in 4 hats', 'intro', '4', 'hats'],
    ['Out with the hats', 'unknown', undefined, 'Out with the hats'],
    ['unrecognised groove', 'unknown', undefined, 'unrecognised groove'],
    ['[Chorus] 8 x2', 'chorus', '8 x2', ''],
    ['2. Br: 8', 'bridge', '8', ''],
  ])('reads %s as one section', (text, role, bars, notes) => {
    const { entries } = parseScript(text);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ role, notes });
    expect(entries[0].bars).toBe(bars);
  });

  it('knows the short names drummers write, several to a line', () => {
    expect(rows('Int 4, V1 16, PC 8, Ch 16, V2 16, Inst 8, Br 8, Ch2 16, Outro 4')).toEqual([
      ['Intro', '4', ''],
      ['Verse 1', '16', ''],
      ['Pre-chorus', '8', ''],
      ['Chorus 1', '16', ''],
      ['Verse 2', '16', ''],
      ['Instrumental', '8', ''],
      ['Bridge', '8', ''],
      ['Chorus 2', '16', ''],
      ['Outro', '4', ''],
    ]);
    expect(rows('V 8 Ch 16 open hats')).toEqual([
      ['Verse 1', '8', ''],
      ['Chorus 1', '16', 'open hats'],
    ]);
  });

  it('tells a section number from a length', () => {
    expect(rows('Verse 1\nChorus 8\nVerse 2\nChorus 2 16\nVerse 12')).toEqual([
      ['Verse 1', '', ''],
      ['Chorus 1', '8', ''],
      ['Verse 2', '', ''],
      ['Chorus 2', '16', ''],
      ['Verse 3', '12', ''],
    ]);
    expect(rows('Ch16')).toEqual([['Chorus 1', '16', '']]);
  });

  it('keeps names it has no type for', () => {
    expect(rows('Interlude\nDrum break 4\nVamp 8 bars, hats only')).toEqual([
      ['Interlude', '', ''],
      ['Drum break', '4', ''],
      ['Vamp', '8', 'hats only'],
    ]);
  });

  it('marks what it read, and leaves the rest of the text unmarked', () => {
    expect(written('124bpm\nV1 8 7/4, hats; open')).toEqual([
      ['tempo', '124bpm'],
      ['role', 'V1'],
      ['bars', '8'],
      ['tempo', '7/4'],
      ['notes', 'hats'],
      ['notes', 'open'],
    ]);
  });

  it('writes a cue where one is asked for', () => {
    const song = chart();
    addScript(song, parseScript('V 8\ncue stop on 1, then wait\nCh 8'));
    expect(song.content.sections.map((s) => [!!s.cue, noteText(s)])).toEqual([
      [false, ''],
      [true, 'stop on 1, then wait'],
      [false, ''],
    ]);
  });

  it('points at an entry too long to keep', () => {
    expect(scriptTooLong(parseScript('verse 8 normal note'))).toBe(-1);
    expect(scriptTooLong(parseScript(`intro\nverse 8 ${'x'.repeat(10_001)}`))).toBe(1);
  });
});

describe('what a line says is what the chart says', () => {
  const tempoOf = (text: string) => {
    const onto = chart();
    addScript(onto, parseScript(`Bridge 4\n${text}\nBridge 4`));
    return onto.content.sections[1].bpm;
  };

  // [script, [name, bars, note]...]. An empty count is an unknown one: never a guess.
  it.each<[string, ...string[][]]>([
    // A tempo or a time signature is never the count, or part of the name.
    ['Intro 4, 95 bpm', ['Intro', '4', '']],
    ['Verse 8 124 bpm', ['Verse 1', '8', '']],
    ['Chorus 8 96 bpm', ['Chorus 1', '8', '']],
    ['Chorus 8 96bpm hats', ['Chorus 1', '8', 'hats']],
    ['V 8, Verse 2 8 124 bpm', ['Verse 1', '8', ''], ['Verse 2', '8', '']],
    ['Verse 2 124 bpm', ['Verse 1', '', '']],
    ['Verse 2', ['Verse 1', '', '']],
    ['Chorus 3, open hats', ['Chorus 1', '', 'open hats']],
    ['Intro 2', ['Intro', '2', '']],
    ['Chorus 2 bars', ['Chorus 1', '2', '']],
    ['Bridge 8 7/8', ['Bridge', '8', '']],
    // Two bare numbers: which is the count is anyone's guess, so both stay as written.
    ['Intro 4 95', ['Intro', '4 95', '']],
    ['Intro 4 8', ['Intro', '4 8', '']],
    // A note stays a note, even when it is also the name of a section.
    ['Verse 16 build', ['Verse 1', '16', 'build']],
    ['Ch 8 drop', ['Chorus 1', '8', 'drop']],
    ['V1 16, build', ['Verse 1', '16', 'build']],
    ['Ch 8 tag', ['Chorus 1', '8', 'tag']],
    ['Bridge 8 solo', ['Bridge', '8', 'solo']],
    ['V 8 break', ['Verse 1', '8', 'break']],
    ['V 8, break before the chorus', ['Verse 1', '8', 'break before the chorus']],
    ['Ch 16 open hats', ['Chorus 1', '16', 'open hats']],
    ['V 16 hats on 2 and 4', ['Verse 1', '16', 'hats on 2 and 4']],
    ['V 16 fill last 2 beats', ['Verse 1', '16', 'fill last 2 beats']],
    // Named with a count of its own, or plainly listed, it is a section.
    ['Verse 16 build 4', ['Verse 1', '16', ''], ['build', '4', '']],
    ['V 8, Ch 8, V 8', ['Verse 1', '8', ''], ['Chorus 1', '8', ''], ['Verse 2', '8', '']],
    ['V 8, Ch, V 8', ['Verse 1', '8', ''], ['Chorus 1', '', ''], ['Verse 2', '8', '']],
    // Counts read as the Bars field reads them.
    ['Chorus 8 (x2)', ['Chorus 1', '8 (x2)', '']],
    ['Ch 8 (x2) open hats', ['Chorus 1', '8 (x2)', 'open hats']],
    ['Chorus 4x2', ['Chorus 1', '4x2', '']],
    ['Ch 2 x (4+4)', ['Chorus 1', '2 x (4+4)', '']],
    ['Verse 8 + 8', ['Verse 1', '8 + 8', '']],
    ['Middle 8 2 x (4+4): crash', ['Bridge', '2 x (4+4)', 'crash']],
    ['Middle 8 8', ['Bridge', '8', '']],
    ['Chorus 8: open hats', ['Chorus 1', '8', 'open hats']],
    ['Outro 16 twice as loud', ['Outro', '16', 'twice as loud']],
    // How it feels, not an Intro.
    ['V 8 in 4', ['Verse 1', '8', 'in 4']],
    ['Middle 8, 95 bpm, in 4', ['Bridge', '', 'in 4']],
    ['Bridge 95 bpm solo', ['Bridge', '', 'solo']],
    ['Drum break 16 124bpm', ['Drum break', '16', '']],
    // Dashes as phones type them, and a count in brackets.
    ['VERSE 1 – 16 bars', ['Verse 1', '16', '']],
    ['VERSE 1 — 16 bars', ['Verse 1', '16', '']],
    ['Verse 1 - 16 bars', ['Verse 1', '16', '']],
    ['Verse 1 (16)', ['Verse 1', '16', '']],
    ['Chorus (8) – half-time', ['Chorus 1', '8', 'half-time']],
    ['Verse 1: 16', ['Verse 1', '16', '']],
  ])('%s', (text, ...expected) => {
    expect(rows(text)).toEqual(expected);
  });

  it.each([
    'Intro 4 95',
    'Intro 4 8',
    'Verse 12 or 16',
    'Verse 8 twice',
    'Verse 8 minus 1',
    'Verse 8-16',
    'Verse 8 to 16',
    'Verse 8 except last',
    'Chorus 8 maybe 12',
    'Chorus 8 ish',
    'Bridge 8 until cue',
    'Outro 8 x',
    'Outro 8 – x2 – x2',
    'Intro 2 or so',
    'Outro vamp',
    'Chorus ~8',
    'Chorus 8?',
  ])('leaves the count of %s unknown, and keeps what was written', (text) => {
    const onto = chart();
    const ids = addScript(onto, parseScript(text));
    expect(ids).toHaveLength(1);
    const [section] = onto.content.sections;
    expect(sectionBars(section)).toBeNull();
    const shown = `${barText(section)} ${noteText(section)}`;
    for (const word of text.split(' ').slice(1)) expect(shown).toContain(word);
  });

  it.each([
    ['Intro 4, 95 bpm', 95],
    ['Verse 8 124 bpm', 124],
    ['Verse 8 at 124bpm', 124],
    ['Chorus 8, bpm 96', 96],
    ['Intro 4 95', null],
  ])('reads the tempo of %s as %s', (text, bpm) => {
    expect(tempoOf(text)).toBe(bpm);
  });

  it('reads or keeps every word, whatever the order and punctuation', () => {
    const parts = [
      ['Verse', 'V1', 'Chorus 2', 'Middle 8', 'Solo', 'break', 'Drum break', 'in'],
      ['', '8', '4x2', '8 (x2)', '(16)', '8-16', '12 or 16', '8 twice', '96', '2 x (4+4)', '~8'],
      ['', '124bpm', '95 bpm', '7/8', '♩. = 60'],
      ['', 'build', 'hats on 2 and 4', 'fill last 2 beats', 'x2', 'in 4', 'and 1 more'],
    ];
    for (const gap of [' ', ', ', ' – ', ': ', '; '])
      for (let i = 0; i < 8 * 11 * 5 * 7; i++) {
        let rest = i;
        const text = parts
          .map((list) => {
            const word = list[rest % list.length];
            rest = Math.floor(rest / list.length);
            return word;
          })
          .filter(Boolean)
          .join(gap);
        const missed = [...text];
        for (const { start, end } of parseScript(text).tokens) missed.fill('', start, end);
        expect(missed.join(''), text).toMatch(/^[\s|,;:=()–—-]*$/);
      }
  });

  it('carries on from a line between sections, past a section with timing of its own', () => {
    const onto = chart();
    addScript(onto, parseScript('6/8\nChorus 4x2\n4/4\nBridge 8 7/8\nOutro 8'));
    const { sections, meter, bpm } = onto.content;
    const timings = sectionTimings(sections, bpm, meter);
    expect(sections.map((s) => timings.get(s.id)!.runs[0].meter)).toEqual(['6/8', '7/8', '4/4']);
  });
});

describe('tempo and time signature', () => {
  const song = (text: string) => {
    const made = chart();
    addScript(made, parseScript(text));
    const { bpm, meter, tempoUnit } = made.content;
    return { bpm, meter, tempoUnit };
  };
  const changes = (text: string, made = chart()) => {
    addScript(made, parseScript(text));
    const { sections, bpm, meter, tempoUnit } = made.content;
    const at = timelineTempoChanges(sections, bpm, meter, tempoUnit);
    return sections.map((s) => at.get(s.id)?.map(({ tempo, meter }) => [tempo?.bpm, meter]));
  };

  it('takes them for the song at the start or the end', () => {
    const expected = { bpm: 124, meter: '7/4', tempoUnit: undefined };
    expect(song('V1 8, Ch 16, 7/4, 124bpm')).toEqual(expected);
    expect(song('124 bpm, 7/4\nV1 8\nCh 16')).toEqual(expected);
    expect(song('♩. = 60\n6/8\nV1 8')).toEqual({
      bpm: 60,
      meter: '6/8',
      tempoUnit: 'dotted-quarter',
    });
    expect(song('6/8 quaver = 180\nV1 8')).toMatchObject({ bpm: 180, tempoUnit: 'eighth' });
  });

  it('keeps one written beside a section to that section', () => {
    expect(changes('120bpm\nV 8\nCh 8, 7/8, open hats\nOutro 4')).toEqual([
      undefined,
      [[undefined, '7/8']],
      [[undefined, '4/4']],
    ]);
    expect(changes('120bpm\nV 8\nCh 8 at 140bpm\nOutro 4')).toEqual([
      undefined,
      [[140, undefined]],
      [[120, undefined]],
    ]);
  });

  it('starts a section that has a time signature but no count', () => {
    const { entries } = parseScript('Ch 4, Br 7/8, Outro at 90bpm');
    expect(entries.map(({ role, own }) => [role, own])).toEqual([
      ['chorus', {}],
      ['bridge', { meter: '7/8' }],
      ['outro', { bpm: 90 }],
    ]);
  });

  it('carries on from one written between sections', () => {
    expect(changes('120bpm\nV 8\n90bpm\nCh 8\nOutro 4')).toEqual([
      undefined,
      [[90, undefined]],
      undefined,
    ]);
  });
});

describe('adding to a chart', () => {
  const existing = () => {
    const made = chart();
    addScript(made, parseScript('120bpm\nIntro 4\nV1 8\nOutro 4'));
    return made;
  };

  it('puts sections after the chosen one and changes nothing already there', () => {
    const made = existing();
    const before = structuredClone(made.content.sections);
    addScript(made, parseScript('90bpm\nCh 8\nBr 8'), before[1].id);
    const { sections, bpm } = made.content;
    expect(sections.map((s) => s.role)).toEqual(['intro', 'verse', 'chorus', 'bridge', 'outro']);
    expect(bpm).toBe(120);
    // Only the tempo it would otherwise have picked up from the new sections is written down.
    expect(sections[4]).toEqual({ ...before[2], bpm: 120 });
    expect(sections.slice(0, 2)).toEqual(before.slice(0, 2));
    expect(sections[2].bpm).toBe(90);
  });

  it('gives a chart without a tempo the one in the script', () => {
    const made = existing();
    made.content.bpm = null;
    addScript(made, parseScript('Ch 8, V 8, 96bpm'));
    expect(made.content.bpm).toBe(96);
    expect(made.content.sections.at(-1)!.bpm).toBeNull();
  });

  it('totals the bars only when every section has a count', () => {
    const sections = (text: string) => {
      const made = chart();
      addScript(made, parseScript(text));
      return made.content.sections;
    };
    expect(scriptBars(sections('V 8\ncue stop\nCh 4+4'))).toBe(16);
    expect(scriptBars(sections('V 8\nCh'))).toBeNull();
  });

  it('reports accurate timing scope badges in compound metres and when adding to an existing chart', () => {
    const made68 = chart();
    const s68 = parseScript('6/8\n120 bpm\nIntro 4\nBridge 4, 96 bpm');
    const ids68 = addScript(made68, s68);
    const added68 = made68.content.sections.filter((s) => ids68.includes(s.id));
    expect(scriptTimingScopes(s68, made68.content, added68, false, 'auto')).toEqual([
      { label: 'Song tempo', value: '♩. = 120' },
      { label: 'Song metre', value: '6/8' },
      { label: 'Bridge only', value: '♩. = 96' },
    ]);

    const made78 = chart();
    const s78 = parseScript('7/8\n120 bpm\nIntro 4');
    const ids78 = addScript(made78, s78);
    const added78 = made78.content.sections.filter((s) => ids78.includes(s.id));
    expect(scriptTimingScopes(s78, made78.content, added78, false, 'auto')).toEqual([
      { label: 'Song tempo', value: '♪ = 120' },
      { label: 'Song metre', value: '7/8' },
    ]);

    // Carried tempo deferred past a section with its own tempo still labels where it takes effect.
    const deferred = chart();
    const sDef = parseScript('Intro 4\n100 bpm\nVerse 8, 120 bpm\nChorus 8');
    const idsDef = addScript(deferred, sDef);
    const addedDef = deferred.content.sections.filter((s) => idsDef.includes(s.id));
    expect(scriptTimingScopes(sDef, deferred.content, addedDef, false, 'auto')).toEqual([
      { label: 'Verse 1 only', value: '120 BPM' },
      { label: 'From Chorus 1', value: '100 BPM' },
    ]);

    // Adding to an existing 6/8 chart inherits dotted-quarter beat units and never claims unchanged song tempo.
    const ext = existing();
    ext.content.meter = '6/8';
    ext.content.tempoUnit = 'dotted-quarter';
    const prevBpm = ext.content.bpm;
    const sExt = parseScript('90 bpm\nCh 8\nBr 8');
    const idsExt = addScript(ext, sExt, ext.content.sections[1].id);
    const addedExt = ext.content.sections.filter((s) => idsExt.includes(s.id));
    expect(scriptTimingScopes(sExt, ext.content, addedExt, true, 'auto', prevBpm)).toEqual([
      { label: 'From Chorus 1', value: '♩. = 90' },
    ]);

    const noChange = existing();
    const sSame = parseScript('120 bpm\nCh 8');
    const idsSame = addScript(noChange, sSame);
    const addedSame = noChange.content.sections.filter((s) => idsSame.includes(s.id));
    expect(scriptTimingScopes(sSame, noChange.content, addedSame, true, 'auto', 120)).toEqual([]);
  });
});
