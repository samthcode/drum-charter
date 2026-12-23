import { describe, expect, it } from 'vitest';
import { newChart, newSong, type Chart } from './model-core';
import { addScript, parseScript, scriptBars, scriptTooLong } from './quick-input';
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
});
