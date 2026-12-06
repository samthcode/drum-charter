import { describe, expect, it } from 'vitest';
import { createSectionsFromScript, parseScriptLine, scriptLineExceedsLimits } from './quick-input';
import { barText, noteText } from './sheet';

describe('arrangement script (create-only)', () => {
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

  it('creates fresh sections from script lines without mutating or linking existing sections', () => {
    const sections = createSectionsFromScript(
      [
        'intro | 8 | sparse guitar',
        '',
        'verse, 16, cross-stick',
        'chorus; 4 + 4; open hats',
        'unrecognized groove',
      ].join('\n'),
    );

    expect(sections).toHaveLength(4);
    expect(sections.map((s) => s.role)).toEqual(['intro', 'verse', 'chorus', 'unknown']);
    expect(sections.map((s) => barText(s))).toEqual(['8', '16', '4 + 4', '']);
    expect(sections.map((s) => noteText(s))).toEqual([
      'sparse guitar',
      'cross-stick',
      'open hats',
      'unrecognized groove',
    ]);
    expect(sections.every((s) => s.locked && s.boundaryLocked)).toBe(true);
    expect(new Set(sections.map((s) => s.id)).size).toBe(4);
  });

  it('flags lines exceeding script safety limits', () => {
    expect(scriptLineExceedsLimits('verse 8 normal note')).toBe(false);
    expect(scriptLineExceedsLimits(`verse 8 ${'x'.repeat(10_001)}`)).toBe(true);
  });
});
