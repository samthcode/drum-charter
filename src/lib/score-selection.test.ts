import { describe, expect, it } from 'vitest';
import { scoreSteps } from './drum-clipboard';
import { DrumSheetSchema } from './drum-schema';
import {
  barMeter,
  beatLengths,
  emptyBar,
  setMeters,
  syncMusic,
  type DrumHit,
  type DrumMeter,
  type DrumSheet,
} from './drums';
import { LOST_MARKS } from './lost-marks';
import { newPolyrhythm } from './polyrhythm-edit';
import {
  brushSelection,
  clearSelection,
  fillSelection,
  gridSelection,
  hairpinSelection,
  hasSelectedHits,
  moveSelection,
  repeatSelection,
  selectedSteps,
  stepIndexOf,
  nameSelection,
  swellSelection,
  wholeSelection,
  type Lift,
  type Outcome,
  type Selection,
} from './score-selection';

function blank(...meters: DrumMeter[]): DrumSheet {
  const sheet: DrumSheet = {
    revision: 1,
    id: 'score',
    meter: meters[0],
    bars: meters.map((m) => emptyBar(m)),
  };
  setMeters(sheet, meters);
  return sheet;
}
/** Hits as `[tick from the start of the score, drum]`, each on a beat that already has the step. */
function put(
  sheet: DrumSheet,
  ...hits: [at: number, hit: DrumHit['drum'], more?: Partial<DrumHit>][]
) {
  for (const [at, drum, more] of hits) {
    const step = scoreSteps(sheet).find((s) => Math.abs(s.at / 35 - at) < 0.5)!;
    sheet.bars[step.bar][step.beat].hits.push({ tick: step.tick, drum, ...more });
  }
  return sheet;
}
function timeline(sheet: DrumSheet) {
  let start = 0;
  return sheet.bars.flatMap((bar, i) =>
    bar.flatMap((b, j) => {
      const at = start;
      start += beatLengths(barMeter(sheet, i))[j];
      return b.hits.map((h) => `${at + h.tick} ${h.drum}`);
    }),
  );
}
const steps = (from: number, to: number): Selection => ({ kind: 'steps', from, to });
const beats = (from: number, to: number): Selection => ({ kind: 'beats', from, to });
const bars = (from: number, to: number): Selection => ({ kind: 'bars', from, to });
function done(outcome: Outcome) {
  if ('error' in outcome) throw new Error(outcome.error);
  expect(DrumSheetSchema.safeParse(outcome.sheet).success).toBe(true);
  return outcome;
}

describe('a selection', () => {
  it('counts beats and steps through the whole score', () => {
    const sheet = blank('4/4', '3/4');
    expect(stepIndexOf(scoreSteps(sheet), { bar: 1, beat: 0, tick: 24 })).toBe(9);
    // An eighth-note grid, from the last beat of one bar into the first of the next.
    expect(selectedSteps(sheet, beats(3, 4)).map((s) => [s.bar, s.beat, s.tick])).toEqual([
      [0, 3, 0],
      [0, 3, 24],
      [1, 0, 0],
      [1, 0, 24],
    ]);
  });

  it('is named as the bars or beats it fills, and never by its steps', () => {
    const sheet = blank('4/4', '4/4');
    const all = scoreSteps(sheet);
    const per = all.length / 8;
    const names = (s: Selection) => [nameSelection(sheet, s), nameSelection(sheet, s, true)];
    expect(wholeSelection(sheet, steps(0, 4 * per - 1))).toEqual(bars(0, 0));
    expect(wholeSelection(sheet, beats(0, 7))).toEqual(bars(0, 1));
    expect(names(steps(4 * per, 8 * per - 1))).toEqual(['bar 2', 'bar 2']);
    expect(names(steps(per, 2 * per - 1))).toEqual(['beat 2', 'bar 1, beat 2']);
    expect(names(beats(5, 7))).toEqual(['beats 2–4', 'bar 2, beats 2–4']);
    expect(names(beats(2, 5))).toEqual([
      'bar 1 beat 3 to bar 2 beat 2',
      'bar 1, beat 3 to bar 2, beat 2',
    ]);
    expect(names(steps(per + 1, 2 * per))).toEqual([
      'part of beats 2–3',
      'bar 1, part of beats 2–3',
    ]);
    expect(names(steps(1, 4 * per - 1))).toEqual(['part of bar 1', 'part of bar 1']);
    expect(names(steps(3 * per + 1, 5 * per - 1))).toEqual(Array(2).fill('part of bars 1–2'));
  });
  it('clears only the notes inside it, across a barline', () => {
    const sheet = put(
      blank('4/4', '4/4'),
      [144, 'snare'],
      [168, 'hat'],
      [192, 'kick'],
      [216, 'hat'],
    );
    expect(hasSelectedHits(sheet, steps(0, 5))).toBe(false);
    expect(timeline(clearSelection(sheet, steps(7, 8)))).toEqual(['144 snare', '216 hat']);
    expect(timeline(sheet)).toHaveLength(4);
  });

  it('clears the rhythms of whole bars, and leaves them out of beats', () => {
    const sheet = blank('4/4');
    sheet.polyrhythms = [
      {
        ...newPolyrhythm(sheet, { bar: 0, beat: 0, beats: 4 }),
        hits: [{ tick: 0, drum: 'kick' }],
      },
    ];
    expect(clearSelection(sheet, beats(0, 3)).polyrhythms![0].hits).toHaveLength(1);
    expect(clearSelection(sheet, bars(0, 0)).polyrhythms![0].hits).toEqual([]);
    expect(clearSelection(sheet, { ...steps(0, 0), rhythm: 0 }).polyrhythms![0].hits).toEqual([]);
  });

  it('gives a mark to every note that can take it, then takes it back', () => {
    const sheet = put(blank('4/4'), [0, 'kick'], [0, 'hat'], [24, 'snare'], [48, 'hat']);
    const once = brushSelection(sheet, steps(0, 1), { hand: 'R' })!;
    expect(once.bars[0][0].hits.map((h) => h.hand)).toEqual([undefined, 'R', 'R']);
    expect(once.bars[0][1].hits[0].hand).toBeUndefined();
    expect(brushSelection(once, steps(0, 1), { hand: 'R' })).toEqual(sheet);
    expect(brushSelection(sheet, steps(4, 6), { hand: 'R' })).toBeUndefined();
  });

  it('fills the empty steps with one drum and keeps the notes already there', () => {
    const sheet = put(blank('4/4'), [24, 'open'], [0, 'kick']);
    const filled = fillSelection(sheet, beats(0, 1), 'hat', {});
    expect(timeline(filled).toSorted()).toEqual(
      ['0 hat', '0 kick', '24 open', '48 hat', '72 hat'].toSorted(),
    );
  });

  it('changes the grid of the beats that can take it and counts the rest', () => {
    const sheet = put(blank('4/4'), [0, 'kick'], [72, 'snare']);
    const { sheet: next, kept } = gridSelection(sheet, bars(0, 0), 3);
    expect(next.bars[0].map((b) => b.division)).toEqual([3, 2, 3, 3]);
    expect(kept).toBe(1);
  });

  it('leaves bars that repeat another alone', () => {
    const sheet = put(blank('4/4', '4/4'), [0, 'kick'], [192, 'kick']);
    sheet.signs = [{ bar: 1, kind: 'one' }];
    expect(clearSelection(sheet, bars(1, 1)).bars[1]).toEqual(sheet.bars[1]);
    expect(gridSelection(sheet, bars(0, 1), 4).sheet.bars[1][0].division).toBe(2);
  });
});

describe('dynamics over a selection', () => {
  it('draws a hairpin from the first step to the last, and takes the same one off', () => {
    const sheet = blank('4/4', '4/4');
    const drawn = hairpinSelection(sheet, steps(6, 9), 'crescendo')!;
    expect(drawn.expressions).toEqual([
      {
        kind: 'crescendo',
        at: { bar: 0, beat: 3, tick: 0 },
        end: { bar: 1, beat: 0, tick: 24 },
      },
    ]);
    expect(DrumSheetSchema.safeParse(drawn).success).toBe(true);
    expect(hairpinSelection(drawn, steps(6, 9), 'crescendo')!.expressions).toEqual([]);
    expect(hairpinSelection(sheet, steps(6, 6), 'crescendo')).toBeUndefined();
  });

  it('replaces a hairpin it runs into', () => {
    const sheet = hairpinSelection(blank('4/4'), steps(0, 3), 'crescendo')!;
    const next = hairpinSelection(sheet, steps(2, 5), 'diminuendo')!;
    expect(next.expressions!.map((e) => e.kind)).toEqual(['diminuendo']);
  });

  it('swells the cymbal it finds, or adds one at each end', () => {
    const sheet = put(blank('4/4', '4/4'), [96, 'ride'], [192, 'ride']);
    const found = swellSelection(sheet, steps(3, 8), 'snare');
    if ('error' in found) throw new Error(found.error);
    expect(timeline(found.sheet)).toEqual(['96 ride', '192 ride']);
    expect(found.sheet.expressions![0]).toMatchObject({ kind: 'swell', drum: 'ride' });
    const added = swellSelection(blank('4/4', '4/4'), beats(2, 4), 'snare');
    if ('error' in added) throw new Error(added.error);
    expect(timeline(added.sheet)).toEqual(['96 crash', '216 crash']);
    expect(DrumSheetSchema.safeParse(added.sheet).success).toBe(true);
  });
});

describe('moving a selection', () => {
  it('passes over other notes without losing them, and comes back to where it was', () => {
    const sheet = put(blank('4/4', '4/4'), [0, 'snare'], [24, 'kick'], [48, 'snare'], [72, 'hat']);
    let state: { sheet: DrumSheet; selection: Selection; lift?: Lift } = {
      sheet,
      selection: steps(0, 0),
    };
    const seen: string[][] = [];
    for (const by of [1, 1, 1, -1, -1, -1] as const) {
      const next = moveSelection(state.sheet, state.selection, by, state.lift);
      state = { ...done(next), lift: 'lift' in next ? next.lift : undefined };
      seen.push(timeline(state.sheet).toSorted());
    }
    expect(seen[0]).toEqual(['24 kick', '24 snare', '48 snare', '72 hat']);
    expect(seen[2]).toEqual(['24 kick', '48 snare', '72 hat', '72 snare']);
    expect(state.sheet).toEqual(sheet);
    expect(state.selection).toEqual(steps(0, 0));
  });

  it('crosses a barline and stops at the ends of the score', () => {
    const sheet = put(blank('4/4', '4/4'), [168, 'snare']);
    const over = done(moveSelection(sheet, steps(7, 7), 1));
    expect(timeline(over.sheet)).toEqual(['192 snare']);
    expect(over.selection).toEqual(steps(8, 8));
    const first = put(blank('4/4'), [0, 'snare'], [168, 'kick']);
    expect(moveSelection(first, steps(0, 0), -1)).toHaveProperty('error');
    expect(moveSelection(first, steps(7, 7), 1)).toHaveProperty('error');
  });

  it('turns whole bars round inside themselves', () => {
    const sheet = put(blank('4/4', '4/4'), [0, 'kick'], [168, 'snare'], [192, 'hat']);
    const later = done(moveSelection(sheet, bars(0, 0), 1));
    expect(timeline(later.sheet)).toEqual(['0 snare', '24 kick', '192 hat']);
    const back = done(moveSelection(later.sheet, bars(0, 0), -1));
    expect(timeline(back.sheet)).toEqual(timeline(sheet));
  });

  it('shifts the steps of a rhythm, inside the rhythm', () => {
    const sheet = blank('4/4');
    sheet.polyrhythms = [
      {
        ...newPolyrhythm(sheet, { bar: 0, beat: 0, beats: 4 }),
        hits: [{ tick: 0, drum: 'kick' }],
      },
    ];
    const next = done(moveSelection(sheet, { ...steps(0, 0), rhythm: 0 }, 1));
    expect(next.sheet.polyrhythms![0].hits).toEqual([{ tick: 1, drum: 'kick' }]);
    expect(moveSelection(sheet, { ...steps(0, 0), rhythm: 0 }, -1)).toHaveProperty('error');
  });
});

describe('repeating a selection', () => {
  it('plays beats again after themselves and adds a bar when the score runs out', () => {
    const sheet = put(blank('4/4'), [96, 'kick'], [120, 'snare']);
    const once = done(repeatSelection(sheet, beats(2, 2)));
    expect(timeline(once.sheet)).toEqual(['96 kick', '120 snare', '144 kick', '168 snare']);
    expect(once.selection).toEqual(beats(3, 3));
    const twice = done(repeatSelection(once.sheet, once.selection));
    expect(twice.sheet.bars).toHaveLength(2);
    expect(timeline(twice.sheet).slice(4)).toEqual(['192 kick', '216 snare']);
    expect(twice.selection).toEqual(beats(4, 4));
  });

  it('puts whole bars in again as new ones', () => {
    const sheet = put(blank('4/4', '4/4'), [0, 'kick'], [192, 'snare']);
    const next = done(repeatSelection(sheet, bars(0, 0)));
    expect(timeline(next.sheet)).toEqual(['0 kick', '192 kick', '384 snare']);
    expect(next.selection).toEqual(bars(1, 1));
  });
});

describe('marks that an edit costs the score', () => {
  const at = (bar: number, beat = 0, tick = 0) => ({ bar, beat, tick });
  it('reports a repeat sign or a swell that a moved note takes away', () => {
    const linked = put(blank('4/4', '4/4'), [168, 'snare']);
    linked.signs = [{ bar: 1, kind: 'one' }];
    linked.bars[1] = linked.bars[0];
    const over = done(moveSelection(linked, steps(7, 7), 1));
    expect(over.sheet.signs?.some((s) => s.kind === 'one')).toBeFalsy();
    expect(over.notice).toBe(LOST_MARKS);

    const swell = put(blank('4/4'), [0, 'crash'], [96, 'crash']);
    swell.expressions = [{ kind: 'swell', drum: 'crash', at: at(0), end: at(0, 2) }];
    // A feel or hairpin that stays does not hide what went.
    swell.expressions.push({ kind: 'crescendo', at: at(0), end: at(0, 1) });
    const moved = done(moveSelection(swell, steps(4, 4), 1));
    expect(moved.sheet.expressions).toHaveLength(1);
    expect(moved.notice).toBe(LOST_MARKS);
  });
  it('reports what repeating a selection takes away, and nothing else', () => {
    const swell = put(blank('4/4', '4/4'), [96, 'kick'], [144, 'crash'], [192, 'crash']);
    swell.expressions = [{ kind: 'swell', drum: 'crash', at: at(0, 3), end: at(1) }];
    expect(done(repeatSelection(swell, bars(0, 0))).notice).toBe(LOST_MARKS);
    expect(done(repeatSelection(swell, beats(2, 2))).notice).toBe(LOST_MARKS);
    expect(done(repeatSelection(swell, beats(4, 4))).notice).toBeUndefined();
    // Silence is not repeated over the notes after it.
    expect(repeatSelection(swell, beats(1, 1))).toHaveProperty('error');
  });
  it('says nothing when only the copy goes without a mark, and speaks up when the score does', () => {
    const under = put(blank('4/4', '4/4'), [0, 'kick']);
    // The hairpin stretches over the copy, which leaves no room for one of its own.
    under.expressions = [
      { kind: 'crescendo', at: at(0, 1), end: at(1) },
      { kind: 'diminuendo', at: at(0), end: at(0, 1) },
    ];
    expect(done(repeatSelection(under, bars(0, 0))).notice).toBeUndefined();
    // Bar 3 repeats bar 2, and the copy in between brings a repeat sign of its own.
    const chain = put(blank('4/4', '4/4', '4/4'), [0, 'kick']);
    chain.signs = [
      { bar: 1, kind: 'one' },
      { bar: 2, kind: 'one' },
    ];
    syncMusic(chain);
    const next = done(repeatSelection(chain, bars(0, 1)));
    expect(next.sheet.signs).toHaveLength(2);
    expect(next.notice).toBe(LOST_MARKS);
  });
  it('leaves the bars of the score before the edit alone', () => {
    const sheet = put(blank('4/4', '4/4'), [0, 'kick']);
    // Equal music in a list of its own, as a file holds it.
    sheet.bars[1] = structuredClone(sheet.bars[0]);
    sheet.signs = [{ bar: 1, kind: 'one' }];
    sheet.polyrhythms = [0, 1].map((bar) => ({
      ...newPolyrhythm(blank('4/4', '4/4'), { bar, beat: 0, beats: 4 }),
      hits: [{ tick: 0, drum: 'snare' as const }],
    }));
    const kept = [...sheet.bars];
    done(moveSelection(sheet, { ...steps(0, 0), rhythm: 0 }, 1));
    done(repeatSelection(sheet, { ...steps(0, 0), rhythm: 0 }));
    expect(sheet.bars.every((bar, i) => bar === kept[i])).toBe(true);
  });
});
