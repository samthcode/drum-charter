import { describe, expect, it } from 'vitest';
import {
  barMeter,
  beatLengths,
  comparePoint,
  coveredBeats,
  divisions,
  emptyBar,
  endOf,
  gridTicks,
  grouped,
  groupings,
  METRES,
  scoreBeats,
  setMeters,
  signatureOf,
  syncMusic,
  validPolyrhythm,
  type DrumMeter,
  type DrumSheet,
  type Point,
} from './drums';
import { scoreSteps } from './drum-clipboard';
import { DrumSheetSchema } from './drum-schema';
import { changeMetre, plainChange, type MetreKeep, type MetreScope } from './metre-change';

/** A snare on every eighth. */
function eighths(count: number, meter: DrumMeter = '4/4'): DrumSheet {
  return {
    revision: 1,
    id: 's',
    meter,
    bars: Array.from({ length: count }, () =>
      emptyBar(meter).map((_, i) => ({
        division: beatLengths(meter)[i] / 24,
        hits: Array.from({ length: beatLengths(meter)[i] / 24 }, (_, n) => ({
          tick: n * 24,
          drum: 'snare' as const,
        })),
      })),
    ),
  };
}
function change(
  sheet: DrumSheet,
  meter: DrumMeter,
  scope: MetreScope,
  keep: MetreKeep = 'fit',
  bar = 0,
) {
  const before = structuredClone(sheet);
  const result = changeMetre(sheet, bar, meter, scope, keep)!;
  expect(sheet).toEqual(before);
  return result;
}
const metres = (s: DrumSheet) => s.bars.map((_, i) => barMeter(s, i));
const times = (s: DrumSheet) =>
  scoreSteps(s)
    .filter((p) => s.bars[p.bar][p.beat].hits.some((h) => h.tick === p.tick))
    .map((p) => p.at / 35);

describe('changing the metre', () => {
  it('changes this bar, every bar from here or every bar', () => {
    const sheet = eighths(3);
    expect(metres(change(sheet, '3/4', 'bar', 'fit', 1).sheet)).toEqual(['4/4', '3/4', '4/4']);
    expect(metres(change(sheet, '3/4', 'on', 'fit', 1).sheet)).toEqual(['4/4', '3/4', '3/4']);
    expect(metres(change(sheet, '3/4', 'all', 'fit', 1).sheet)).toEqual(['3/4', '3/4', '3/4']);
  });

  it('keeps the notes that fit where they sound, and counts the rest', () => {
    const cut = change(eighths(1), '3/4', 'bar');
    expect(cut.lost).toBe(2);
    expect(times(cut.sheet)).toEqual([0, 24, 48, 72, 96, 120]);
    const other = change(eighths(1), '6/8', 'bar');
    expect(other.lost).toBe(2);
    expect(times(other.sheet)).toEqual([0, 24, 48, 72, 96, 120]);
    expect(change(eighths(1, '3/4'), '4/4', 'bar').lost).toBe(0);
  });

  it('runs the same music on under new barlines', () => {
    const { sheet, lost } = change(eighths(3), '3/4', 'all', 'reflow');
    expect(lost).toBe(0);
    expect(sheet.bars).toHaveLength(4);
    expect(times(sheet)).toEqual(times(eighths(3)));
    const from = change(eighths(3), '3/4', 'on', 'reflow', 1).sheet;
    expect(metres(from)).toEqual(['4/4', '3/4', '3/4', '3/4']);
    expect(times(from)).toEqual(times(eighths(3)));
  });

  it('does not run music on across repeats or rhythms', () => {
    const passage = { ...eighths(2), passages: [{ start: 0, end: 1, plays: 2 }] };
    expect(changeMetre(passage, 0, '3/4', 'all', 'reflow')).toBeUndefined();
    expect(change(passage, '3/4', 'all').sheet.passages).toHaveLength(1);
  });

  it('starts empty on the same grids', () => {
    const { sheet, lost } = change(eighths(1), '3/4', 'bar', 'empty');
    expect(lost).toBe(0);
    expect(sheet.bars[0]).toEqual(Array(3).fill({ division: 2, hits: [] }));
  });

  it('takes out a rhythm that its beats no longer hold, and counts its notes', () => {
    const sheet = eighths(1);
    sheet.polyrhythms = [
      { bar: 0, beat: 0, beats: 4, steps: 3, hits: [{ tick: 1, drum: 'kick' }] },
    ];
    const cut = change(sheet, '3/4', 'bar');
    expect(cut.sheet.polyrhythms).toBeUndefined();
    expect(cut.lost).toBe(3);
  });
});

/** A bar on every eighth, with a repeat sign in each bar after it. */
function repeated(count: number, meter: DrumMeter = '4/4', two = false) {
  const sheet = eighths(count, meter);
  const size = two ? 2 : 1;
  sheet.signs = [];
  for (let bar = size; bar < count; bar += size)
    sheet.signs.push({ bar, kind: two ? 'two' : 'one' });
  syncMusic(sheet);
  return sheet;
}
const signs = (s: DrumSheet) => (s.signs ?? []).map((x) => x.bar);

describe('changing the metre of bars that repeat another', () => {
  it('keeps the notes that fit where the repeated bar stays as it is', () => {
    const written = change(eighths(4), '3/4', 'on', 'fit', 1);
    const { sheet, lost, loose } = change(repeated(4), '3/4', 'on', 'fit', 1);
    expect(sheet.bars).toEqual(written.sheet.bars);
    expect(sheet.bars[1].flatMap((b) => b.hits)).toHaveLength(6);
    expect(lost).toBe(written.lost);
    expect(loose).toBe(true);
    // The bars after it changed alike, so they still repeat it.
    expect(signs(sheet)).toEqual([2, 3]);
    const one = change(repeated(4), '3/4', 'bar', 'fit', 1).sheet;
    expect(one.bars[1].flatMap((b) => b.hits)).toHaveLength(6);
    expect(one.bars[2]).toEqual(eighths(1).bars[0]);
  });

  it('keeps every repeat where the repeated bar changes too', () => {
    const { sheet, loose } = change(repeated(4), '3/4', 'all');
    expect(signs(sheet)).toEqual([1, 2, 3]);
    expect(loose).toBe(false);
  });
});

describe('keeping what fits around a tuplet', () => {
  const triplet = (): DrumSheet => {
    const sheet = eighths(1);
    const hits = [0, 16, 32].map((tick) => ({ tick, drum: 'hat' as const }));
    sheet.bars[0] = [
      { division: 1, hits: [{ tick: 0, drum: 'kick' }] },
      { division: 3, hits },
      { division: 1, hits: [{ tick: 0, drum: 'snare' }] },
      { division: 1, hits: [{ tick: 0, drum: 'snare' }] },
    ];
    return sheet;
  };
  it('leaves out only the hits that cannot be written', () => {
    for (const meter of ['6/8', '12/8'] as const) {
      const { sheet, lost } = change(triplet(), meter, 'bar');
      const kept = times(sheet);
      expect(kept).toEqual(expect.arrayContaining([0, 48, 96]));
      expect(kept.length + lost).toBe(6);
      // Nothing moves, and nothing new comes in.
      expect(times(triplet())).toEqual(expect.arrayContaining(kept));
    }
    expect(times(change(triplet(), '12/8', 'bar').sheet)).toContain(144);
  });
});

describe('counting bars in other groups', () => {
  const groups = '7/8 3+2+2';
  it('carries the groups on to the bars that repeat a changed one', () => {
    const { sheet, lost, loose } = change(repeated(4, '7/8'), groups, 'bar');
    expect(metres(sheet)).toEqual([groups, groups, groups, groups]);
    expect(signs(sheet)).toEqual([1, 2, 3]);
    expect([lost, loose]).toEqual([0, false]);
    expect(times(sheet)).toEqual(times(repeated(4, '7/8')));
    // From a repeat bar on, the bar it repeats stays, so that one sign goes.
    const later = change(repeated(4, '7/8'), groups, 'bar', 'fit', 1);
    expect(metres(later.sheet)).toEqual(['7/8', groups, groups, groups]);
    expect(signs(later.sheet)).toEqual([2, 3]);
    expect(later.loose).toBe(true);
  });
  it('does not carry them to a bar that a jump keeps from repeating', () => {
    const sheet = { ...repeated(3, '7/8'), jumps: [{ kind: 'segno' as const, bar: 1 }] };
    const { sheet: next } = change(sheet, groups, 'bar');
    expect(metres(next)).toEqual([groups, '7/8', '7/8']);
  });
  it('covers the same bars as a time signature does, and leaves other metres alone', () => {
    const sheet = eighths(4, '7/8');
    sheet.bars[2] = emptyBar('4/4');
    sheet.meters = ['7/8', '7/8', '4/4', '7/8'];
    const scoped = (scope: MetreScope) => metres(change(sheet, groups, scope, 'fit', 1).sheet);
    expect(scoped('bar')).toEqual(['7/8', groups, '4/4', '7/8']);
    expect(scoped('on')).toEqual(['7/8', groups, '4/4', groups]);
    expect(scoped('all')).toEqual([groups, groups, '4/4', groups]);
  });
  it('says when a two-bar repeat no longer fits, and changes both its bars together', () => {
    const pair = repeated(4, '7/8', true);
    const one = change(pair, groups, 'bar');
    expect([signs(one.sheet), one.loose]).toEqual([[], true]);
    const all = change(pair, groups, 'all');
    expect([signs(all.sheet), all.loose]).toEqual([[2], false]);
  });
  it('asks only where the choices differ', () => {
    expect(plainChange(eighths(1, '7/8'), 0, groups)).toBeDefined();
    expect(plainChange(repeated(4, '7/8'), 0, groups)).toBeDefined();
    expect(plainChange(eighths(2, '7/8'), 0, groups)).toBeUndefined();
  });
  it('refuses a rhythm that would run across two groups in any bar it covers', () => {
    const sheet = eighths(2, '7/8');
    sheet.bars[1][0] = { division: 5, hits: [{ tick: 10, drum: 'snare' }] };
    expect(changeMetre(sheet, 0, groups, 'bar', 'fit')).toBeDefined();
    expect(changeMetre(sheet, 0, groups, 'all', 'fit')).toBeUndefined();
  });
});

describe('what stays in time under another metre', () => {
  const point = (bar: number, beat: number, tick = 0) => ({ bar, beat, tick });
  it('moves marks with their notes, and says when one has nowhere to stand', () => {
    const sheet = eighths(1);
    sheet.expressions = [{ kind: 'dynamic', value: 'f', at: point(0, 1) }];
    const { sheet: next, loose } = change(sheet, '6/8', 'bar');
    expect(next.expressions).toEqual([{ kind: 'dynamic', value: 'f', at: point(0, 0, 48) }]);
    expect(loose).toBe(false);
    sheet.expressions.push({ kind: 'crescendo', at: point(0, 2), end: point(0, 3, 24) });
    const cut = change(sheet, '6/8', 'bar');
    expect([cut.sheet.expressions!.length, cut.loose]).toEqual([1, true]);
  });

  it('moves a polyrhythm to the beat that now starts with it, or leaves it out and says so', () => {
    const sheet = eighths(1, '9/8 3+2+2+2');
    const hits = [0, 1, 2].map((tick) => ({ tick, drum: 'snare' as const }));
    sheet.polyrhythms = [{ bar: 0, beat: 1, beats: 2, steps: 3, hits }];
    const gone = change(sheet, '9/8 2+2+2+3', 'bar');
    expect(gone.sheet.polyrhythms).toBeUndefined();
    expect([gone.lost, gone.loose]).toEqual([3, true]);
    expect(plainChange(sheet, 0, '9/8 2+2+2+3')).toBeUndefined();
    const kept = change({ ...sheet, meter: '9/8 3+2+2+2' }, '9/8 3+2+2+2', 'bar');
    expect(kept.sheet.polyrhythms).toEqual(sheet.polyrhythms);
  });

  // The same scores on every run.
  let seed = 5;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const pick = <T>(all: readonly T[]) => all[Math.floor(random() * all.length)];
  const anyMeter = (signature = pick(METRES)) =>
    grouped(signature, pick(['', ...groupings(signature)]));
  function randomScore(): DrumSheet {
    const meters = Array.from({ length: 1 + Math.floor(random() * 3) }, () => anyMeter());
    const sheet: DrumSheet = {
      revision: 1,
      id: 'random',
      meter: meters[0],
      bars: meters.map((meter) =>
        emptyBar(meter).map((_, i) => {
          const length = beatLengths(meter)[i];
          const beat = { division: pick(divisions(length)), hits: [] };
          const ticks = gridTicks(beat, length).filter(() => random() < 0.7);
          return { ...beat, hits: ticks.map((tick) => ({ tick, drum: 'snare' as const })) };
        }),
      ),
    };
    setMeters(sheet, meters);
    const span = pick(scoreBeats(sheet));
    const rhythm = {
      bar: span.bar,
      beat: span.beat,
      beats: pick([1, 2, 3]),
      steps: 5,
      hits: [{ tick: 1, drum: 'kick' as const }],
    };
    if (validPolyrhythm(sheet, rhythm)) sheet.polyrhythms = [rhythm];
    const steps = scoreSteps(sheet).map(({ bar, beat, tick }) => point(bar, beat, tick));
    const [at, end] = [pick(steps), pick(steps)];
    sheet.expressions = [{ kind: 'fermata', at: pick(steps) }];
    if (comparePoint(at, end) < 0) sheet.expressions.push({ kind: 'crescendo', at, end });
    return sheet;
  }
  /** A time in its bar, whatever the beats are called. */
  const heard = (sheet: DrumSheet, { bar, beat, tick }: Point) => {
    const lengths = beatLengths(barMeter(sheet, bar)).slice(0, beat);
    return `${bar}:${lengths.reduce((a, b) => a + b, 0) + tick}`;
  };
  const marksOf = (sheet: DrumSheet) =>
    (sheet.expressions ?? [])
      .filter((e) => e.kind !== 'feel')
      .map((e) => [e.kind, heard(sheet, e.at), heard(sheet, endOf(e))].join(' '));
  const rhythmsOf = (sheet: DrumSheet) =>
    (sheet.polyrhythms ?? []).map((p) => {
      const last = coveredBeats(sheet, p).at(-1)!;
      return [heard(sheet, { ...p, tick: 0 }), heard(sheet, { ...last, tick: last.length })].join();
    });

  it('never moves a mark or a polyrhythm, and says when one goes', () => {
    const seen = { marks: 0, renamed: 0, rhythms: 0, gone: 0 };
    for (let i = 0; i < 400; i++) {
      const sheet = randomScore();
      const bar = Math.floor(random() * sheet.bars.length);
      const own = signatureOf(barMeter(sheet, bar));
      const meter = anyMeter(random() < 0.5 ? own : undefined);
      const result = changeMetre(sheet, bar, meter, pick(['bar', 'on', 'all']), 'fit');
      if (!result) continue;
      const { sheet: next, loose } = result;
      expect(DrumSheetSchema.safeParse(next).success).toBe(true);
      const [marks, rhythms] = [marksOf(next), rhythmsOf(next)];
      expect(marksOf(sheet)).toEqual(expect.arrayContaining(marks));
      expect(rhythmsOf(sheet)).toEqual(expect.arrayContaining(rhythms));
      const gone = marks.length + rhythms.length < marksOf(sheet).length + rhythmsOf(sheet).length;
      expect(loose).toBe(gone);
      seen.marks += marks.length;
      seen.rhythms += rhythms.length;
      seen.gone += +gone;
      seen.renamed += +(next.polyrhythms?.[0].beat !== sheet.polyrhythms?.[0].beat && !gone);
    }
    // Every outcome came up, so none of it passed for want of a case.
    for (const count of Object.values(seen)) expect(count).toBeGreaterThan(0);
  });
});
