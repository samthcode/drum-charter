import { describe, expect, it } from 'vitest';
import { copyBars, insertBars, pasteClipboard, removeBars } from './drum-clipboard';
import { DrumSheetSchema } from './drum-schema';
import { drumTab, repeatedBars } from './print/text';
import {
  METRES,
  beatGroups,
  beatLengths,
  canLink,
  closesRepeat,
  describeBar,
  excerpt,
  feelAt,
  grouped,
  groupings,
  isMeter,
  movePass,
  meterLabel,
  meterText,
  musicKey,
  newDrumSheet,
  passesText,
  playOrder,
  scoreRange,
  setMeters,
  signAt,
  signSize,
  shiftBars,
  syncMusic,
  validEndings,
  withOneMoreEnding,
  withPlays,
  withTwoEndings,
  type DrumSheet,
  type Expression,
  type Jump,
  type Passage,
} from './drums';

const start = (bar: number) => ({ bar, beat: 0, tick: 0 });
/** A score with one kick a bar, on a different step of each so that bars can be told apart. */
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
const valid = (sheet: DrumSheet) => DrumSheetSchema.safeParse(sheet).success;
const played = (sheet: DrumSheet) =>
  playOrder(sheet)
    .map((b) => b.bar + 1)
    .join(' ');
const endings: Passage = {
  start: 0,
  end: 3,
  plays: 3,
  endings: [
    { bar: 2, passes: [1, 2] },
    { bar: 3, passes: [3] },
  ],
};

describe('metres', () => {
  it('keeps the beats and grouping of every metre that a score could already use', () => {
    const lengths = (m: (typeof METRES)[number]) => beatLengths(m).map((n) => n / 24);
    expect(lengths('5/8')).toEqual([2, 3]);
    expect(lengths('7/8')).toEqual([2, 2, 3]);
    expect(lengths('9/8')).toEqual([3, 3, 3]);
    expect(lengths('12/8')).toEqual([3, 3, 3, 3]);
    expect(lengths('5/4')).toEqual([2, 2, 2, 2, 2]);
  });
  it('fills the bar exactly, whatever the grouping', () => {
    for (const signature of METRES) {
      const [top, bottom] = signature.split('/').map(Number);
      for (const grouping of groupings(signature).length ? groupings(signature) : ['']) {
        const meter = grouped(signature, grouping);
        expect(isMeter(meter)).toBe(true);
        expect(beatLengths(meter).reduce((a, b) => a + b, 0)).toBe((top * 192) / bottom);
        expect(beatGroups(meter).reduce((a, b) => a + b, 0)).toBe(beatLengths(meter).length);
      }
    }
  });
  it('stores the usual grouping one way only, and names the others', () => {
    expect(grouped('7/8', '2+2+3')).toBe('7/8');
    expect(meterText(grouped('7/8', '3+2+2'))).toBe('7/8 (3+2+2)');
    for (const bad of ['7/8 2+2+3', '7/8 4+3', '4/4 2+2', '7/8 3+2+2 x', '13/8'])
      expect(isMeter(bad)).toBe(false);
  });
  it('is one time signature under two groupings', () => {
    const sheet = newDrumSheet('7/8');
    sheet.bars = [0, 1].flatMap(() => structuredClone(sheet.bars));
    setMeters(sheet, ['7/8', '7/8 3+2+2']);
    sheet.bars[1] = [3, 2, 2].map((division) => ({ division, hits: [] }));
    expect(valid(sheet)).toBe(true);
    expect(meterLabel(sheet)).toBe('7/8');
    expect(canLink(sheet, 1, 1)).toBe(false);
  });
});

describe('endings', () => {
  it('gives every pass one ending, and the last pass the last', () => {
    expect(valid(score(5, { passages: [endings] }))).toBe(true);
    const broken: Passage['endings'][] = [
      [{ bar: 2, passes: [1, 2, 3] }],
      [
        { bar: 0, passes: [1, 2] },
        { bar: 3, passes: [3] },
      ],
      [
        { bar: 2, passes: [1] },
        { bar: 3, passes: [3] },
      ],
      [
        { bar: 2, passes: [1, 3] },
        { bar: 3, passes: [2] },
      ],
      [
        { bar: 3, passes: [1, 2] },
        { bar: 2, passes: [3] },
      ],
    ];
    for (const e of broken)
      expect(valid(score(5, { passages: [{ ...endings, endings: e }] }))).toBe(false);
  });
  it('plays each pass through its own ending', () => {
    expect(played(score(5, { passages: [endings] }))).toBe('1 2 3 1 2 3 1 2 4 5');
    const three: Passage = {
      start: 1,
      end: 4,
      plays: 4,
      endings: [
        { bar: 2, passes: [1, 3] },
        { bar: 3, passes: [2] },
        { bar: 4, passes: [4] },
      ],
    };
    expect(played(score(6, { passages: [three] }))).toBe('1 2 3 2 4 2 3 2 5 6');
    expect([1, 2, 3, 4].map((bar) => closesRepeat(three, bar))).toEqual([false, true, true, false]);
  });
  it('writes passes as they are read', () => {
    expect([[1], [1, 2], [1, 2, 3], [1, 3, 4, 5]].map(passesText)).toEqual([
      '1.',
      '1, 2.',
      '1–3.',
      '1, 3–5.',
    ]);
  });
  it('keeps every pass when bars come and go', () => {
    const sheet = score(5, { passages: [endings] });
    const grown = insertBars(sheet, 2, false).sheet;
    expect(grown.passages![0].endings).toEqual([
      { bar: 2, passes: [1, 2] },
      { bar: 4, passes: [3] },
    ]);
    for (let bar = 0; bar < 5; bar++) {
      const next = removeBars(sheet, bar);
      expect(valid(next)).toBe(true);
      const plays = next.passages?.[0].endings?.flatMap((e) => e.passes).length;
      if (plays) expect(plays).toBe(3);
    }
    // Losing the only bar of an ending leaves an ordinary repeat behind.
    expect(removeBars(sheet, 2).passages).toEqual([{ start: 0, end: 2, plays: 3 }]);
  });
  it('travels with copied bars and with an excerpt', () => {
    const sheet = score(6, { passages: [endings] });
    const pasted = pasteClipboard(sheet, copyBars(sheet, 0, 3), {
      mode: 'new-bar',
      barIndex: 5,
      beatIndex: 0,
    });
    if ('error' in pasted) throw new Error(pasted.error);
    expect(pasted.sheet.passages).toHaveLength(2);
    expect(pasted.sheet.passages![1].endings![0]).toEqual({ bar: 8, passes: [1, 2] });
    expect(scoreRange(sheet, 0, 3).passages).toEqual([]);
  });
  it('never repeats a bar across two endings', () => {
    const sheet = score(5, { passages: [endings] });
    // The first ending follows the bar before it. The second one comes after another ending.
    expect(canLink(sheet, 2, 1)).toBe(true);
    expect(canLink(sheet, 3, 1)).toBe(false);
  });
});

describe('jumps', () => {
  const jumps = (...list: Jump[]) => ({ jumps: list });
  it('needs somewhere to go', () => {
    expect(valid(score(6, jumps({ bar: 5, kind: 'da-capo' })))).toBe(true);
    expect(valid(score(6, jumps({ bar: 5, kind: 'dal-segno' })))).toBe(false);
    expect(valid(score(6, jumps({ bar: 5, kind: 'da-capo', until: 'fine' })))).toBe(false);
    expect(valid(score(6, jumps({ bar: 5, kind: 'da-capo', until: 'coda' })))).toBe(false);
    expect(valid(score(6, jumps({ bar: 1, kind: 'fine' }, { bar: 2, kind: 'fine' })))).toBe(false);
    expect(valid(score(6, jumps({ bar: 6, kind: 'fine' })))).toBe(false);
  });
  it('plays a D.C. al Fine, a D.S. al Coda and a plain D.S.', () => {
    expect(
      played(score(4, jumps({ bar: 1, kind: 'fine' }, { bar: 3, kind: 'da-capo', until: 'fine' }))),
    ).toBe('1 2 3 4 1 2');
    const coda = score(
      6,
      jumps(
        { bar: 1, kind: 'segno' },
        { bar: 2, kind: 'to-coda' },
        { bar: 3, kind: 'dal-segno', until: 'coda' },
        { bar: 4, kind: 'coda' },
      ),
    );
    expect(played(coda)).toBe('1 2 3 4 2 3 5 6');
    expect(played(score(3, jumps({ bar: 1, kind: 'segno' }, { bar: 2, kind: 'dal-segno' })))).toBe(
      '1 2 3 2 3',
    );
  });
  it('repeats before a return but not after it, and takes the last ending', () => {
    const sheet = score(5, {
      passages: [endings],
      ...jumps({ bar: 4, kind: 'da-capo' }),
    });
    expect(played(sheet)).toBe('1 2 3 1 2 3 1 2 4 5 1 2 4 5');
  });
  it('drops a return whose target has gone, and keeps the rest', () => {
    const sheet = score(
      6,
      jumps({ bar: 1, kind: 'segno' }, { bar: 2, kind: 'fine' }, { bar: 4, kind: 'dal-segno' }),
    );
    const next = removeBars(sheet, 1);
    expect(valid(next)).toBe(true);
    expect(next.jumps).toEqual([{ bar: 1, kind: 'fine' }]);
  });
});

describe('repeat signs and the playing order', () => {
  /** A score whose bars are named by letter, so that equal bars are easy to see. */
  const { bars: alphabet, ...plain } = score(3);
  const letters = (names: string, extra: Partial<DrumSheet> = {}): DrumSheet => ({
    ...plain,
    bars: [...names].map((name) => alphabet['ABC'.indexOf(name)]),
    ...extra,
  });
  const jumps = (...list: Jump[]) => list;
  /** What a player who follows the page plays for each written bar, against the music of that bar.
   * A sign stands for the bars just played. */
  const misread = (sheet: DrumSheet) => {
    const music = sheet.bars.map((bar) => JSON.stringify(bar));
    const ones = repeatedBars(sheet);
    const order = playOrder(sheet).map((b) => b.bar);
    const heard: (string | undefined)[] = [];
    return order.filter((bar, i) => {
      const two = signAt(sheet, bar)?.kind === 'two';
      heard.push(two ? heard[i - 2] : ones.has(bar) ? heard[i - 1] : music[bar]);
      return heard[i] !== music[bar];
    });
  };

  it('writes out the bar a coda or segno starts, as another bar may come before it', () => {
    const coda = letters('ABAAA', {
      jumps: jumps(
        { bar: 1, kind: 'to-coda' },
        { bar: 3, kind: 'da-capo', until: 'coda' },
        { bar: 4, kind: 'coda' },
      ),
    });
    expect(played(coda)).toBe('1 2 3 4 1 2 5');
    expect([...repeatedBars(coda)]).toEqual([3]);
    const segno = letters('AAB', {
      jumps: jumps({ bar: 1, kind: 'segno' }, { bar: 2, kind: 'dal-segno' }),
    });
    expect([...repeatedBars(segno)]).toEqual([]);
    expect(misread(coda).concat(misread(segno))).toEqual([]);
  });

  it('allows a jump to the start of what a two-bar sign repeats, but no further in', () => {
    const withSegno = (bar: number) =>
      letters('CABAB', { jumps: jumps({ bar, kind: 'segno' }, { bar: 4, kind: 'dal-segno' }) });
    expect([1, 2, 3, 4].map((bar) => canLink(withSegno(bar), 3, 2))).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });

  it('opens an older sign at a coda with its music, and drops it at the next edit', () => {
    const sheet = letters('ABAAA', {
      signs: [{ bar: 4, kind: 'one' }],
      jumps: jumps(
        { bar: 1, kind: 'to-coda' },
        { bar: 3, kind: 'da-capo', until: 'coda' },
        { bar: 4, kind: 'coda' },
      ),
    });
    expect(DrumSheetSchema.parse(sheet)).toEqual(sheet);
    expect(signAt(sheet, 4)).toBeUndefined();
    const next = structuredClone(sheet);
    next.bars[3] = structuredClone(sheet.bars[1]);
    syncMusic(next);
    expect(next.signs).toBeUndefined();
    expect(next.bars[4]).toEqual(sheet.bars[4]);
  });

  it('never prints a sign for music that was not just played, on any pass', () => {
    let seed = 7;
    const below = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    const seen = { one: 0, two: 0, jumps: 0, endings: 0, stale: 0 };
    // Only compared here, with one `expect` at the end, as that is what takes the time.
    const faults: string[] = [];
    for (let round = 0; round < 1500; round++) {
      const length = 4 + below(9);
      let names = '';
      while (names.length < length)
        names += below(3) && names ? names.slice(-1 - below(2)) : 'ABC'[below(3)];
      const sheet = letters(names.slice(0, length));
      const passages: Passage[] = [];
      for (let at = below(3); at < length - 1 && passages.length < 3;) {
        const end = Math.min(length - 1, at + below(6));
        const plays = 2 + below(3);
        const plain: Passage = { start: at, end, plays };
        const ended = below(2) ? withTwoEndings(plain, end) : undefined;
        const more = ended && below(2) ? withOneMoreEnding(ended, length - 1) : undefined;
        passages.push(more ?? ended ?? plain);
        at = passages.at(-1)!.end + 1 + below(3);
      }
      if (passages.length) sheet.passages = passages;
      // Signs come first here, as a player may link bars and only then add a jump.
      const signs: DrumSheet['signs'] = [];
      for (let bar = 1; bar < length; bar++) {
        const sign = { bar, kind: (['one', 'two', 'two', 'written'] as const)[below(4)] };
        const taken = signs.some((s) => s.kind === 'two' && s.bar === bar - 1);
        if (!below(3) || taken || (signSize(sign) && !canLink(sheet, bar, signSize(sign))))
          continue;
        signs.push(sign);
      }
      if (signs.length) sheet.signs = signs;
      syncMusic(sheet);
      if (below(8)) {
        const back = below(length);
        const until = [undefined, 'fine', 'coda'][below(3)] as 'fine' | 'coda' | undefined;
        const list = jumps(
          { bar: below(back + 1), kind: 'segno' },
          { bar: below(back + 1), kind: 'fine' },
          { bar: below(back + 1), kind: 'to-coda' },
          { bar: Math.min(length - 1, back + 1 + below(3)), kind: 'coda' },
          { bar: back, kind: below(2) ? 'da-capo' : 'dal-segno', ...(until && { until }) },
        );
        if (valid({ ...sheet, jumps: list })) sheet.jumps = list;
      }
      const synced = { ...sheet, bars: [...sheet.bars] };
      syncMusic(synced);
      const wrong = [
        !sheet.jumps && !valid(sheet) && 'is not valid',
        misread(sheet).length && 'misleads as stored',
        misread(synced).length && 'misleads after an edit',
        JSON.stringify(synced.bars) !== JSON.stringify(sheet.bars) && 'changes at an edit',
      ].filter(Boolean);
      if (wrong.length)
        faults.push(
          `${round} ${wrong.join(', ')}: ${JSON.stringify([names, sheet.passages, sheet.signs, sheet.jumps])}`,
        );
      seen.one += repeatedBars(sheet).size;
      seen.two += sheet.bars.filter((_, i) => signAt(sheet, i)?.kind === 'two').length;
      if (sheet.jumps) seen.jumps++;
      if (sheet.passages?.some((p) => p.endings)) seen.endings++;
      if ((synced.signs?.length ?? 0) < (sheet.signs?.length ?? 0)) seen.stale++;
    }
    expect(faults).toEqual([]);
    for (const count of Object.values(seen)) expect(count).toBeGreaterThan(100);
  }, 30_000);
});

describe('feel, tempo and words', () => {
  const swing: Expression = { kind: 'feel', at: start(0), value: 'swing-8' };
  const marks: Expression[] = [
    swing,
    { kind: 'feel', at: start(2), value: 'shuffle' },
    { kind: 'tempo', at: start(0), bpm: 96, unit: 'dotted-quarter' },
    { kind: 'rit', at: start(1), end: { bar: 1, beat: 3, tick: 0 } },
    { kind: 'a-tempo', at: start(2) },
    { kind: 'text', at: start(0), text: 'Half-time' },
    { kind: 'text', at: start(0), text: 'on the ride', below: true },
    { kind: 'fermata', at: { bar: 3, beat: 3, tick: 0 } },
  ];
  it('stores each mark, and refuses what cannot be drawn or played', () => {
    expect(valid(score(4, { expressions: marks }))).toBe(true);
    const bad: unknown[] = [
      { kind: 'feel', at: { bar: 0, beat: 1, tick: 0 }, value: 'swing-8' },
      { kind: 'tempo', at: start(0), bpm: 5, unit: 'quarter' },
      { kind: 'text', at: start(0), text: '  ' },
      { kind: 'text', at: start(0), text: '叩く' },
      { kind: 'text', at: start(0), text: 'x'.repeat(41) },
      { kind: 'rit', at: start(1), end: start(1) },
      { kind: 'fermata', at: { bar: 0, beat: 0, tick: 5 } },
    ];
    for (const e of bad) expect(valid(score(4, { expressions: [e as Expression] }))).toBe(false);
    expect(valid(score(4, { expressions: [swing, { ...swing, value: 'shuffle' }] }))).toBe(false);
  });
  it('says them aloud', () => {
    const text = describeBar(score(4, { expressions: marks }), 0);
    expect(text).toContain('Feel: swung quavers');
    expect(text).toContain('Tempo: dotted crotchet = 96');
    expect(text).toContain('“Half-time”');
  });
  it('holds a feel until the next one', () => {
    const sheet = score(4, { expressions: marks });
    expect([0, 1, 2, 3].map((bar) => feelAt(sheet, bar))).toEqual([
      'swing-8',
      'swing-8',
      'shuffle',
      'shuffle',
    ]);
  });
  it('keeps the feel of the bars around an edit', () => {
    const sheet = score(4, { expressions: [swing] });
    expect(feelAt(removeBars(sheet, 0), 0)).toBe('swing-8');
    expect(feelAt(excerpt(sheet, 2, 4), 0)).toBe('swing-8');
    const straight = score(4);
    const options = { mode: 'new-bar', barIndex: 1, beatIndex: 0 } as const;
    const swung = pasteClipboard(straight, copyBars(sheet, 0, 0), options);
    if ('error' in swung) throw new Error(swung.error);
    expect([0, 1, 2, 3, 4].map((bar) => feelAt(swung.sheet, bar))).toEqual([
      'straight',
      'straight',
      'swing-8',
      'straight',
      'straight',
    ]);
    // Pasting a bar beside the one it came from needs no second mark.
    const again = pasteClipboard(sheet, copyBars(sheet, 0, 0), options);
    if ('error' in again) throw new Error(again.error);
    expect(again.notice).toBeUndefined();
    expect(again.sheet.expressions).toEqual([swing]);
    // Nor does replacing the first bar take the feel away.
    const replaced = pasteClipboard(sheet, copyBars(sheet, 1, 1), {
      ...options,
      barIndex: 0,
      selectedBars: [0, 0],
    });
    if ('error' in replaced) throw new Error(replaced.error);
    expect(replaced.sheet.expressions).toEqual([swing]);
  });
  it('lets words and tempo stand over a repeat sign, but nothing inside it', () => {
    const at = (e: Expression) => canLink(score(4, { expressions: [e] }), 1, 1);
    expect(at({ kind: 'text', at: start(1), text: 'Fill' })).toBe(true);
    expect(at({ kind: 'tempo', at: start(1), bpm: 90, unit: 'quarter' })).toBe(true);
    expect(at({ kind: 'text', at: { bar: 1, beat: 2, tick: 0 }, text: 'Fill' })).toBe(false);
    expect(at({ kind: 'fermata', at: start(1) })).toBe(false);
    expect(at({ kind: 'dynamic', at: start(1), value: 'f' })).toBe(false);
  });
  it('tells scores apart by their marks, and leaves an older one as it was', () => {
    const plain = score(4);
    const before = structuredClone(plain);
    syncMusic(plain);
    shiftBars(plain, 4, 1);
    expect(plain).toEqual(before);
    expect(musicKey(plain)).not.toBe(musicKey({ ...plain, jumps: [{ bar: 1, kind: 'fine' }] }));
  });
  it('accepts a foot splash on the pedal only', () => {
    const sheet = score(1);
    sheet.bars[0][1].hits = [{ tick: 0, drum: 'pedal', technique: 'splash' }];
    expect(valid(sheet)).toBe(true);
    sheet.bars[0][1].hits = [{ tick: 0, drum: 'hat', technique: 'splash' }];
    expect(valid(sheet)).toBe(false);
  });
});

describe('the text of a score', () => {
  it('writes out a repeated bar that carries a mark, so that none is lost', () => {
    const sheet = score(6);
    sheet.bars = sheet.bars.map(() => structuredClone(sheet.bars[0]));
    sheet.jumps = [
      { bar: 1, kind: 'to-coda' },
      { bar: 3, kind: 'da-capo', until: 'coda' },
      { bar: 5, kind: 'coda' },
    ];
    sheet.expressions = [
      { kind: 'text', at: start(2), text: 'Light' },
      { kind: 'tempo', at: start(4), bpm: 90, unit: 'quarter' },
    ];
    const text = drumTab(sheet);
    for (const mark of ['Bar 2 · To Coda', 'Bar 3 · “Light”', 'Bar 4 · D.C. al Coda'])
      expect(text).toContain(mark);
    expect(text).toContain('Bar 5 · Tempo: crotchet = 90');
    expect(text).toContain('Bar 6 · Coda');
    // Nothing is folded into a bar that a sign ends.
    expect(text).not.toContain('×');
  });
});

describe('writing endings', () => {
  const passage = (plays: number): Passage => ({ start: 0, end: 3, plays });
  const text = (p?: Passage) => p?.endings?.map((e) => `${e.bar} ${passesText(e.passes)}`);

  it('gives a repeat its second ending in the bar after it, where that is free', () => {
    const two = withTwoEndings(passage(2), 9)!;
    expect([two.end, text(two)]).toEqual([4, ['3 1.', '4 2.']]);
    const inside = withTwoEndings(passage(3), 3)!;
    expect([inside.end, text(inside)]).toEqual([3, ['2 1, 2.', '3 3.']]);
    expect(withTwoEndings({ start: 2, end: 2, plays: 2 }, 3)).toBeUndefined();
    expect(withTwoEndings({ start: 2, end: 2, plays: 2 }, 4)?.end).toBe(4);
  });
  it('stays a whole set of endings through every edit', () => {
    let seed = 7;
    const upTo = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 60; round++) {
      let p = withTwoEndings(passage(2 + upTo(4)), 8)!;
      for (let step = 0; step < 12; step++) {
        const kind = upTo(3);
        const next =
          kind === 0
            ? withPlays(p, 2 + upTo(7))
            : kind === 1
              ? withOneMoreEnding(p, 8)
              : movePass(p, 1 + upTo(p.plays), upTo(p.endings!.length));
        if (!next?.endings) continue;
        p = next;
        expect(validEndings(p)).toBe(true);
        expect(p.end).toBeLessThanOrEqual(8);
      }
    }
  });
  it('writes more plays as 1, 2. then 3.', () => {
    const two = withTwoEndings(passage(2), 9)!;
    expect(text(withPlays(two, 3))).toEqual(['3 1, 2.', '4 3.']);
    expect(text(withPlays(withPlays(two, 3), 2))).toEqual(['3 1.', '4 2.']);
    const three = withOneMoreEnding(withPlays(two, 3), 9)!;
    expect([three.end, text(three)]).toEqual([5, ['3 1.', '4 2.', '5 3.']]);
    expect(text(movePass(withPlays(two, 4), 2, 1))).toEqual(['3 1, 3.', '4 2, 4.']);
    expect(movePass(two, 1, 1)).toBeUndefined();
  });
});
