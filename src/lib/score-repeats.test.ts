import { describe, expect, it } from 'vitest';
import { linkAt } from './drum-clipboard';
import { DrumSheetSchema } from './drum-schema';
import { newDrumSheet, playOrder, withPlays, type DrumSheet, type Passage } from './drums';
import {
  addBlank,
  addSign,
  barsTogether,
  changePassage,
  copyEnding,
  deleteBars,
  dropEnding,
  heardBars,
  makeEnding,
  makeSign,
  repeatBars,
  settleRepeat,
  tapSelection,
  toggleJump,
  writeOutBars,
  type RepeatPlan,
} from './score-repeats';

/** A score with one kick a bar, in a different place in each. */
function score(bars: number, extra: Partial<DrumSheet> = {}): DrumSheet {
  const sheet = newDrumSheet('4/4');
  sheet.bars = Array.from({ length: bars }, (_, bar) =>
    [0, 1, 2, 3].map((beat) => ({
      division: 4,
      hits: beat === bar % 4 ? [{ tick: 12 * (bar % 3), drum: 'kick' as const }] : [],
    })),
  );
  return { ...sheet, ...extra };
}
function done(sheet: DrumSheet, plan: RepeatPlan) {
  const outcome = settleRepeat(sheet, plan);
  if ('error' in outcome) throw new Error(outcome.error);
  expect(DrumSheetSchema.safeParse(outcome.sheet).success).toBe(true);
  return outcome;
}
const played = (sheet: DrumSheet) =>
  playOrder(sheet)
    .map((b) => b.bar + 1)
    .join(' ');
const passage = (start: number, end: number, extra: Partial<Passage> = {}): Passage => ({
  start,
  end,
  plays: 2,
  ...extra,
});
const twoEndings = passage(0, 3, {
  endings: [
    { bar: 2, passes: [1] },
    { bar: 3, passes: [2] },
  ],
});

it('grows and cuts back one run of bars as they are tapped', () => {
  const tap = (from: number, to: number, a: number, b = a) => {
    const next = tapSelection([from, to], [a, b], true);
    return next;
  };
  expect(tap(2, 2, 5)).toEqual([2, 5]);
  expect(tap(2, 5, 0)).toEqual([0, 5]);
  expect(tap(2, 5, 5)).toEqual([2, 4]);
  expect(tap(2, 5, 2)).toEqual([3, 5]);
  expect(tap(2, 5, 3)).toEqual([2, 3]);
  expect(tap(2, 5, 4, 5)).toEqual([2, 3]);
  expect(tap(2, 2, 2)).toBeUndefined();
  expect(tapSelection(undefined, [1, 1], true)).toEqual([1, 1]);
  expect(tapSelection([1, 3], [1, 1], false)).toEqual([1, 1]);
  expect(tapSelection([1, 1], [1, 1], false)).toBeUndefined();
});

describe('deleting bars', () => {
  const gone = (sheet: DrumSheet, from: number, to = from) =>
    done(sheet, deleteBars(sheet, [from, to]));
  it('takes a new ending back to the repeat it was added to', () => {
    const before = score(4, {
      passages: [passage(0, 3)],
      jumps: [{ kind: 'da-capo', bar: 3 }],
    });
    const added = done(before, copyEnding(before, before.passages![0])).sheet;
    expect(added.jumps).toEqual([{ kind: 'da-capo', bar: 4 }]);
    const { sheet, selection, notice } = gone(added, 4);
    expect(sheet.passages).toEqual(before.passages);
    expect(sheet.jumps).toEqual(before.jumps);
    expect(sheet.bars).toEqual(before.bars);
    expect(selection).toEqual({ kind: 'bars', from: 0, to: 3 });
    expect(notice).toBe('D.C. moved to bar 4.');
  });
  it('keeps the signs of an ending that is only cut short', () => {
    const sheet = score(6, {
      passages: [
        passage(0, 5, {
          endings: [
            { bar: 2, passes: [1] },
            { bar: 4, passes: [2] },
          ],
        }),
      ],
      jumps: [{ kind: 'da-capo', bar: 5 }],
    });
    const { selection, ...left } = gone(sheet, 5);
    expect(played(left.sheet)).toBe('1 2 3 4 1 2 5 1 2 5');
    expect(selection).toEqual({ kind: 'bars', from: 4, to: 4 });
    // One that needs a sign which was deleted is not said to have moved.
    const coda = score(8, {
      passages: [{ ...twoEndings, end: 4 }],
      jumps: [
        { kind: 'to-coda', bar: 1 },
        { kind: 'da-capo', bar: 4, until: 'coda' },
        { kind: 'coda', bar: 6 },
      ],
    });
    expect(gone(coda, 3, 7).notice).toMatch(/^A repeat or phrase mark/);
  });
  it('takes the time through of a third ending, or of several, with it', () => {
    const two = score(5, { passages: [{ ...twoEndings }] });
    const three = done(two, copyEnding(two, two.passages![0])).sheet;
    expect(gone(three, 4).sheet.passages).toEqual([twoEndings]);
    expect(played(gone(three, 3, 4).sheet)).toBe('1 2 3 1 2 3 4');
    expect(played(gone(three, 2).sheet)).toBe('1 2 3 1 2 3 1 2 4 5');
  });
  it('says so when a mark outside them goes too, and keeps one bar', () => {
    const sheet = score(4, {
      signs: [{ bar: 1, kind: 'one' }],
      jumps: [
        { kind: 'segno', bar: 2 },
        { kind: 'dal-segno', bar: 3 },
      ],
    });
    sheet.bars[1] = sheet.bars[0];
    expect(gone(sheet, 1).notice).toBeUndefined();
    expect(gone(sheet, 0).notice).toBe('A % there had to be written out.');
    expect(gone(sheet, 2).notice).toMatch(/no longer fitted/);
    const both = gone(sheet, 2, 3);
    expect(both.notice).toBeUndefined();
    expect(both.selection).toMatchObject({ from: 1, to: 1 });
    expect(deleteBars(sheet, [0, 3])).toHaveProperty('error');
  });
});

describe('adding a blank bar', () => {
  const blank = (sheet: DrumSheet, from: number, to = from) =>
    done(sheet, addBlank(sheet, [from, to]));
  it('goes straight after the bars and is selected', () => {
    const before = score(4);
    const { sheet, selection } = blank(before, 0, 1);
    expect(sheet.bars.map((bar) => bar.some((b) => b.hits.length))).toEqual([
      true,
      true,
      false,
      true,
      true,
    ]);
    expect(selection).toEqual({ kind: 'bars', from: 2, to: 2 });
  });
  it('stays out of the repeat it follows, ready to be its ending', () => {
    const before = score(4, { passages: [passage(0, 2)] });
    const { sheet } = blank(before, 0, 2);
    expect(sheet.passages).toEqual(before.passages);
    expect(played(done(sheet, makeEnding(sheet, [3, 3])).sheet)).toBe('1 2 3 1 2 4 5');
  });
  it('lengthens an earlier ending', () => {
    const { sheet } = blank(score(5, { passages: [twoEndings] }), 2);
    expect(played(sheet)).toBe('1 2 3 4 1 2 5 6');
  });
  it('says so when a % after it has to be written out', () => {
    const { sheet, notice } = blank(score(3, { signs: [{ bar: 1, kind: 'one' }] }), 0);
    expect(sheet.signs).toBeUndefined();
    expect(notice).toBe('A % there had to be written out.');
  });
});

describe('repeat barlines', () => {
  it('go around the selected bars', () => {
    const before = score(4);
    const { sheet, selection } = done(before, repeatBars(before, [1, 2]));
    expect(played(sheet)).toBe('1 2 3 2 3 4');
    expect(selection).toEqual({ kind: 'bars', from: 1, to: 2 });
    expect(before.passages).toBeUndefined();
  });
  it('move from the bars they were around, and keep their plays and any ending that fits', () => {
    const wide = score(6, { passages: [{ ...twoEndings, end: 4 }] });
    const kept = done(wide, repeatBars(wide, [1, 3])).sheet.passages;
    expect(kept).toEqual([{ ...twoEndings, start: 1, end: 3 }]);
    const lost = done(wide, repeatBars(wide, [2, 4]));
    expect(lost.sheet.passages).toEqual([passage(2, 4)]);
    expect(lost.notice).toMatch(/endings/);
  });
  it('never join two repeats', () => {
    const sheet = score(6, { passages: [passage(0, 1), passage(3, 4)] });
    expect(repeatBars(sheet, [1, 3])).toHaveProperty('error');
  });
});

describe('% signs', () => {
  it('go after one bar or two, in new bars', () => {
    const before = score(3);
    const one = done(before, addSign(before, [1, 1]));
    expect(one.sheet.bars).toHaveLength(4);
    expect(one.sheet.bars[2]).toEqual(before.bars[1]);
    expect(one.sheet.signs).toEqual([{ bar: 2, kind: 'one' }]);
    expect(one.selection).toEqual({ kind: 'bars', from: 2, to: 2 });
    const two = done(before, addSign(before, [0, 1]));
    expect(two.sheet.signs).toEqual([{ bar: 2, kind: 'two' }]);
    expect(two.selection).toEqual({ kind: 'bars', from: 2, to: 3 });
    expect(two.sheet.bars.at(-1)).toEqual(before.bars[2]);
    expect(addSign(before, [0, 2])).toHaveProperty('error');
  });
  it('follow another two-bar sign without splitting it', () => {
    const before = score(2);
    const { sheet } = done(before, addSign(before, [0, 1]));
    const again = done(sheet, addSign(sheet, [2, 3]));
    expect(again.sheet.signs).toEqual([
      { bar: 2, kind: 'two' },
      { bar: 4, kind: 'two' },
    ]);
    expect(addSign(sheet, [2, 2])).toHaveProperty('error');
    expect(barsTogether(sheet, 3, 3)).toEqual([2, 3]);
  });
  it('replace the notes of a bar, and say so', () => {
    const before = score(3);
    const { sheet, notice } = done(before, makeSign(before, [1, 1]));
    expect(sheet.bars[1]).toEqual(before.bars[0]);
    expect(notice).toMatch(/replaced/);
    const same = score(2);
    same.bars[1] = structuredClone(same.bars[0]);
    expect(done(same, makeSign(same, [1, 1])).notice).toBeUndefined();
    expect(makeSign(before, [0, 0])).toHaveProperty('error');
    expect(makeSign(before, [1, 2])).toHaveProperty('error');
  });
  it('are written out over any of the bars selected', () => {
    const before = score(1);
    const one = done(before, addSign(before, [0, 0])).sheet;
    const sheet = done(one, addSign(one, [1, 1])).sheet;
    const out = done(sheet, writeOutBars(sheet, [0, 2])).sheet;
    expect([0, 1, 2].some((bar) => linkAt(out, bar))).toBe(false);
    expect(out.bars[2]).toEqual(before.bars[0]);
  });
});

describe('endings', () => {
  it('turn the last bars of a repeat into the first, and add a copy as the second', () => {
    const before = score(5, { passages: [passage(0, 3)] });
    const { sheet, selection } = done(before, makeEnding(before, [2, 3]));
    expect(sheet.bars).toHaveLength(7);
    expect(sheet.bars.slice(4, 6)).toEqual(before.bars.slice(2, 4));
    expect(played(sheet)).toBe('1 2 3 4 1 2 5 6 7');
    expect(selection).toEqual({ kind: 'bars', from: 4, to: 5 });
  });
  it('take in the bars after a repeat, against as many of its own', () => {
    const before = score(5, { passages: [passage(0, 2, { plays: 3 })] });
    const { sheet, notice } = done(before, makeEnding(before, [3, 3]));
    expect(sheet.bars).toEqual(before.bars);
    expect(sheet.passages).toEqual([
      passage(0, 3, {
        plays: 3,
        endings: [
          { bar: 2, passes: [1, 2] },
          { bar: 3, passes: [3] },
        ],
      }),
    ]);
    expect(notice).toBeUndefined();
    const longer = done(before, makeEnding(before, [3, 4])).sheet;
    expect(longer.passages![0].endings!.map((e) => e.bar)).toEqual([1, 3]);
  });
  it('add one more, which is played after the others', () => {
    const before = score(6, { passages: [twoEndings] });
    const { sheet } = done(before, makeEnding(before, [4, 5]));
    expect(played(sheet)).toBe('1 2 3 1 2 4 1 2 5 6');
    const copied = done(before, copyEnding(before, twoEndings)).sheet;
    expect(copied.bars).toHaveLength(7);
    expect(copied.bars[4]).toEqual(before.bars[3]);
    expect(played(copied)).toBe('1 2 3 1 2 4 1 2 5 6 7');
  });
  it('move to the bars selected', () => {
    const before = score(6, { passages: [{ ...twoEndings, end: 4 }] });
    expect(done(before, makeEnding(before, [1, 2])).sheet.passages![0].endings).toEqual([
      { bar: 1, passes: [1] },
      { bar: 3, passes: [2] },
    ]);
    expect(done(before, makeEnding(before, [2, 3])).sheet.passages![0].endings![1].bar).toBe(4);
    expect(done(before, makeEnding(before, [3, 5])).sheet.passages![0].end).toBe(5);
  });
  it('take the way back at the close of the repeat with them, so it is still played', () => {
    const before = score(5, {
      passages: [passage(0, 3)],
      jumps: [
        { kind: 'fine', bar: 1 },
        { kind: 'da-capo', bar: 3, until: 'fine' },
      ],
    });
    expect(played(before)).toBe('1 2 3 4 1 2 3 4 1 2');
    const copied = done(before, copyEnding(before, before.passages![0]));
    expect(played(copied.sheet)).toBe('1 2 3 4 1 2 3 5 1 2');
    expect(copied.notice).toBe('D.C. al Fine moved to bar 5.');
    const taken = done(before, makeEnding(before, [4, 4])).sheet;
    expect(played(taken)).toBe('1 2 3 4 1 2 3 5 1 2');
    // It is the same for a % added at the close of the repeat.
    expect(played(done(before, addSign(before, [3, 3])).sheet)).toBe('1 2 3 4 5 1 2 3 4 5 1 2');
    // Bars that go to an earlier ending cannot keep the Fine either.
    const fine = score(8, {
      passages: [{ ...twoEndings, end: 4 }],
      jumps: [
        { kind: 'fine', bar: 3 },
        { kind: 'da-capo', bar: 7, until: 'fine' },
      ],
    });
    expect(toggleJump({ ...fine, jumps: [] }, { kind: 'fine', bar: 2 })).toHaveProperty('error');
    const later = done(fine, makeEnding(fine, [2, 3])).sheet;
    expect(played(later)).toBe('1 2 3 4 1 2 5 6 7 8 1 2 5');
    const plain = { ...before, passages: undefined };
    expect(played(done(plain, addSign(plain, [3, 3])).sheet)).toBe('1 2 3 4 5 1 2');
    const third = done(copied.sheet, copyEnding(copied.sheet, copied.sheet.passages![0])).sheet;
    expect(played(third)).toBe('1 2 3 4 1 2 3 5 1 2 3 6 1 2');
  });
  it('need a bar that is played every time, and stay out of other repeats', () => {
    const before = score(6, { passages: [passage(0, 1), passage(3, 4)] });
    expect(makeEnding(before, [0, 1])).toHaveProperty('error');
    expect(makeEnding(before, [2, 3])).toHaveProperty('error');
    const longer = score(4, { passages: [passage(0, 3)] });
    expect(makeEnding(longer, [1, 2])).toHaveProperty('error');
    const lone = score(3, { passages: [passage(0, 0)] });
    expect(makeEnding(lone, [1, 1])).toHaveProperty('error');
    expect(makeEnding(lone, [2, 2])).toHaveProperty('error');
  });
  it('leave the bars of the last one after the repeat, and join any other to the next', () => {
    const before = score(5, { passages: [twoEndings] });
    const last = done(before, dropEnding(before, twoEndings, 1)).sheet;
    expect(last.bars).toEqual(before.bars);
    expect(played(last)).toBe('1 2 3 1 2 3 4 5');
    const first = done(before, dropEnding(before, twoEndings, 0)).sheet;
    expect(played(first)).toBe('1 2 3 4 1 2 3 4 5');
    // The time through that came with a third ending goes with it.
    const third = done(before, copyEnding(before, twoEndings)).sheet;
    const back = done(third, dropEnding(third, third.passages![0], 2)).sheet;
    expect(back.passages).toEqual(before.passages);
  });
  it('say which bars are heard', () => {
    expect(heardBars(score(5), twoEndings)).toBe('1–3, then 1–2, 4');
    expect(heardBars(score(5), withPlays(twoEndings, 4))).toBe('1–3 (3×), then 1–2, 4');
  });
});

describe('signs that send the player back', () => {
  it('ask for what they point to', () => {
    const before = score(6);
    const back = { kind: 'dal-segno', bar: 3, until: 'coda' } as const;
    expect(toggleJump(before, back)).toEqual({ error: expect.stringContaining('Segno') });
    let sheet = done(before, toggleJump(before, { kind: 'segno', bar: 1 })).sheet;
    expect(toggleJump(sheet, back)).toEqual({ error: expect.stringContaining('To Coda') });
    sheet = done(sheet, toggleJump(sheet, { kind: 'to-coda', bar: 2 })).sheet;
    sheet = done(sheet, toggleJump(sheet, { kind: 'coda', bar: 4 })).sheet;
    sheet = done(sheet, toggleJump(sheet, back)).sheet;
    expect(played(sheet)).toBe('1 2 3 4 2 3 5 6');
    const without = done(sheet, toggleJump(sheet, { kind: 'segno', bar: 1 }));
    expect(without.sheet.jumps?.some((j) => j.kind === 'dal-segno')).toBe(false);
    expect(without.notice).toMatch(/D\.S\. al Coda/);
  });
  it('report a % that has to be written out for one', () => {
    const before = score(2);
    const { sheet } = done(before, addSign(before, [0, 0]));
    expect(done(sheet, toggleJump(sheet, { kind: 'segno', bar: 1 })).notice).toBe(
      'A % there had to be written out.',
    );
  });
});

it('always leaves a valid score, whatever is pressed in whatever order', () => {
  let seed = 7;
  const random = (n: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  let changes = 0;
  for (let run = 0; run < 60; run++) {
    let sheet = score(2 + random(8));
    if (random(2)) sheet.polyrhythms = [{ bar: 0, beat: 2, beats: 4, steps: 5, hits: [] }];
    for (let press = 0; press < 14; press++) {
      const from = random(sheet.bars.length);
      const range = barsTogether(sheet, from, Math.min(sheet.bars.length - 1, from + random(3)));
      const p = sheet.passages?.[random(sheet.passages.length)];
      const plans = [
        () => repeatBars(sheet, range),
        () => addSign(sheet, range),
        () => deleteBars(sheet, range),
        () => addBlank(sheet, range),
        () => makeSign(sheet, range),
        () => makeEnding(sheet, range),
        () => writeOutBars(sheet, range),
        () => toggleJump(sheet, { kind: (['segno', 'coda'] as const)[random(2)], bar: range[0] }),
        () => toggleJump(sheet, { kind: 'dal-segno', bar: range[1] }),
        () => (p ? copyEnding(sheet, p) : repeatBars(sheet, range)),
        () =>
          p?.endings
            ? dropEnding(sheet, p, random(p.endings.length))
            : p
              ? changePassage(sheet, p)
              : repeatBars(sheet, range),
      ];
      const outcome = settleRepeat(sheet, plans[random(plans.length)]());
      if ('error' in outcome) continue;
      const parsed = DrumSheetSchema.safeParse(outcome.sheet);
      expect(parsed.error?.issues).toBeUndefined();
      const { from: a, to: b } = outcome.selection;
      expect(a <= b && b < outcome.sheet.bars.length).toBe(true);
      sheet = outcome.sheet;
      changes++;
    }
  }
  expect(changes).toBeGreaterThan(300);
});
