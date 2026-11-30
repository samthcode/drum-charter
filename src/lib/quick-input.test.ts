import { describe, expect, it } from 'vitest';
import { newSection } from './model';
import { applyScriptLines, editScriptLines, parseScriptLine, syncScriptLine } from './quick-input';
import { applyCue, barText } from './sheet';

describe('arrangement script', () => {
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
  ])('parses %s and identifies text ranges', (text, role, bars, notes) => {
    const parsed = parseScriptLine(text);
    expect(parsed).toMatchObject({ role, bars, notes });
    expect(parsed.tokens.map(({ start, end }) => text.slice(start, end))).toEqual([
      text.trimStart().match(/^(pre[- ]chorus|intro|verse|chorus)/i)![0],
      ...(bars ? [text.includes('bars') ? bars + ' bars' : bars] : []),
      ...(notes ? [notes] : []),
    ]);
  });

  it('updates a section in place and preserves annotations, separators and punctuation', () => {
    const intro = newSection('', 'intro');
    intro.cueIds = ['pin'];
    intro.notes = 'rim; then open';
    intro.bars = 8;
    const cue = newSection();
    applyCue(cue);
    cue.expression = 'cutoff';
    const verse = newSection('', 'verse');
    verse.bars = 16;
    const script = [
      { text: 'Intro | 8 | rim; then open', sectionId: intro.id },
      { text: 'verse, 16', sectionId: verse.id },
    ];
    const changed = editScriptLines(script, 'Intro | 12 | rim; then open\nbridge; 8\nverse, 16');
    const applied = applyScriptLines(changed, [intro, cue, verse]);
    expect(applied.rows.map((row) => row.id)).toEqual([
      intro.id,
      cue.id,
      applied.lines[1].sectionId,
      verse.id,
    ]);
    expect(applied.rows[0].cueIds).toEqual(['pin']);
    expect(barText(applied.rows[0])).toBe('12');
    expect(syncScriptLine({ ...applied.rows[0], bars: 24 })).toBe('Intro | 24 | rim; then open');
    expect(syncScriptLine({ ...applied.rows[0], notes: 'rim, then open | wait; stop' })).toBe(
      'Intro | 12 | rim, then open | wait; stop',
    );
  });

  it('keeps leading punctuation when notes are written from the section editor', () => {
    const section = { ...newSection('', 'intro'), bars: 8, notes: '; rim | hi-hat, then stop' };
    expect(parseScriptLine(syncScriptLine(section, 'intro 8 old note')).notes).toBe(section.notes);
    expect(
      parseScriptLine(syncScriptLine({ ...section, bars: null }, 'intro old note')).notes,
    ).toBe(section.notes);
  });

  it('preserves dashed formatting on review and round-trips quoted subtraction', () => {
    const section = { ...newSection('', 'chorus'), bars: 16, notes: 'open hats - then stop' };
    const script = syncScriptLine(section, 'chorus - 8 - old note');
    expect(script).toBe('chorus - 16 - open hats - then stop');
    const expression = syncScriptLine({ ...section, expression: '8 - 4' }, script);
    expect(parseScriptLine(expression)).toMatchObject({ bars: '8 - 4', notes: section.notes });
    expect(syncScriptLine({ ...section, notes: '' }, script)).toBe('chorus - 16');
  });

  it('round-trips omitted counts, free-form counts and multiline notes', () => {
    const section = newSection('', 'chorus');
    section.notes = '8 on the floor\n| Then stop';
    expect(parseScriptLine(syncScriptLine(section)).notes).toBe(section.notes);
    section.expression = 'until cue | take 2';
    expect(parseScriptLine(syncScriptLine(section))).toMatchObject({
      bars: section.expression,
      notes: section.notes,
    });
    section.expression = undefined;
    section.notes = '8 taps | stop';
    expect(parseScriptLine(syncScriptLine(section))).toMatchObject({
      bars: '',
      notes: section.notes,
    });
  });
});
