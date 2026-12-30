import { describe, expect, it } from 'vitest';
import { scoreSteps } from './drum-clipboard';
import {
  beatLengths,
  DRUMS,
  gridTick,
  KIT,
  newDrumSheet,
  scoreBeats,
  type DrumMeter,
  type DrumSheet,
} from './drums';
import {
  buildTape,
  columnAt,
  columnsFor,
  drumAt,
  MAIN_DRUMS,
  stavePlaces,
  type Column,
} from './score-tape';

const ROOM = { step: 32, card: 280 };
/** Bars whose beats go through every grid, with a few notes on each. */
function busy(meter: DrumMeter, bars: number): DrumSheet {
  const sheet = newDrumSheet(meter);
  const lengths = beatLengths(meter);
  const grids = [4, 3, 8, 1, 5, 2, 6, 7];
  let n = 0;
  sheet.bars = Array.from({ length: bars }, () =>
    lengths.map((length) => {
      const division = length === 48 ? grids[n++ % grids.length] : [3, 6, 2, 4][n++ % 4];
      const at = (i: number) => gridTick(i, length, division);
      return {
        division,
        hits: [
          { tick: 0, drum: 'kick' as const },
          { tick: at(division - 1), drum: 'snare' as const, mark: 'accent' as const },
        ].filter((h, i) => !i || h.tick),
      };
    }),
  );
  return sheet;
}
function expectShared(columns: readonly Column[]) {
  for (const [i, c] of columns.entries()) {
    expect(c.left).toBeLessThan(c.x);
    expect(c.right).toBeGreaterThan(c.x);
    if (i) expect(c.left).toBeGreaterThanOrEqual(columns[i - 1].right - 1e-6);
  }
}

describe('buildTape', () => {
  it('gives every step its own strip, in the order of the score', () => {
    for (const meter of ['4/4', '6/8', '7/8'] as const) {
      const sheet = busy(meter, 6);
      sheet.bars[1][0] = {
        division: 1,
        hits: [],
        split: Array.from({ length: beatLengths(meter)[0] / 24 }, (_, i) => ({
          division: i ? 4 : 1,
        })),
      };
      const { columns, beats, bars } = buildTape(sheet, ROOM);
      expectShared(columns);
      expect(columns.map(({ bar, beat, tick }) => ({ bar, beat, tick }))).toEqual(
        scoreSteps(sheet).map(({ bar, beat, tick }) => ({ bar, beat, tick })),
      );
      expect(columns.map((c) => c.flat)).toEqual(columns.map((_, i) => i));
      expect(beats).toHaveLength(scoreBeats(sheet).length);
      // No strip crosses a barline.
      for (const c of columns) {
        const bar = bars.find((b) => b.bar === c.bar)!;
        expect(c.left).toBeGreaterThanOrEqual(bar.left);
        expect(c.right).toBeLessThanOrEqual(bar.right);
      }
    }
  });

  it('keeps steps wide enough to tap, and spaces the score as printed without that', () => {
    const sheet = busy('4/4', 8);
    const least = (columns: readonly Column[]) =>
      Math.min(
        ...columns.slice(1).map((c, i) => (c.beat === columns[i].beat ? c.x - columns[i].x : 99)),
      );
    expect(least(buildTape(sheet, ROOM).columns)).toBeGreaterThanOrEqual(ROOM.step - 2);
    const asPrinted = buildTape(sheet, false);
    expect(asPrinted.end).toBeLessThan(buildTape(sheet, ROOM).end);
    expectShared(asPrinted.columns);
  });

  it('says what is counted on each step', () => {
    const sheet = newDrumSheet('4/4');
    sheet.bars[0][0].division = 4;
    sheet.bars[0][1].division = 3;
    const said = buildTape(sheet, ROOM).columns.map((c) => c.said);
    expect(said.slice(0, 7)).toEqual(['1', 'e', '&', 'a', '2', 'trip', 'let']);
  });

  it('puts a polyrhythm’s steps in place of the beats it covers', () => {
    const sheet = busy('4/4', 3);
    sheet.polyrhythms = [
      { bar: 0, beat: 2, beats: 4, steps: 7, hits: [{ tick: 3, drum: 'high' }] },
      { bar: 2, beat: 0, beats: 4, steps: 16, hits: [] },
    ];
    const tape = buildTape(sheet, ROOM);
    for (const [i, own] of tape.rhythms.entries()) {
      const { bar, beat, beats, steps } = sheet.polyrhythms[i];
      expect(own).toHaveLength(steps);
      expectShared(own);
      for (const [j, c] of own.slice(1).entries())
        expect(c.x - own[j].x).toBeGreaterThanOrEqual(ROOM.step * 0.7);
      const first = scoreBeats(sheet).findIndex((b) => b.bar === bar && b.beat === beat);
      const [a, b] = [tape.beats[first], tape.beats[first + beats - 1]];
      expect([own[0].left, own.at(-1)!.right]).toEqual([a.left, b.right]);
      const shown = columnsFor(tape, i);
      expectShared(shown);
      expect(shown.filter((c) => c.rhythm === i)).toHaveLength(steps);
      expect(shown.some((c) => c.rhythm === undefined && c.x > a.left && c.x < b.right)).toBe(
        false,
      );
    }
    expect(columnsFor(tape)).toBe(tape.columns);
  });

  it('has a card in place of steps for repeats and rests', () => {
    const sheet = busy('4/4', 8);
    sheet.bars[1] = structuredClone(sheet.bars[0]);
    sheet.signs = [{ bar: 1, kind: 'one' }];
    sheet.rests = [{ bar: 3, bars: 4 }];
    for (let bar = 3; bar < 7; bar++) sheet.bars[bar] = newDrumSheet('4/4').bars[0];
    const { bars, columns } = buildTape(sheet, ROOM);
    expect(bars.map((b) => [b.bar, b.end, b.card])).toEqual([
      [0, 0, undefined],
      [1, 1, 'sign'],
      [2, 2, undefined],
      [3, 6, 'rest'],
      [7, 7, undefined],
    ]);
    expect(new Set(columns.map((c) => c.bar))).toEqual(new Set([0, 2, 7]));
    for (const b of bars) if (b.card) expect(b.right - b.left).toBeGreaterThanOrEqual(ROOM.card);
    // The steps still know their places in the whole score.
    const steps = scoreSteps(sheet);
    for (const c of columns) expect(steps[c.flat]).toMatchObject({ bar: c.bar, tick: c.tick });
  });
});

describe('columnAt', () => {
  it('finds the step under a point, and the nearest where there is none', () => {
    const strips = [
      { left: 0, right: 10 },
      { left: 10, right: 20 },
      { left: 60, right: 70 },
    ];
    const found = [-5, 0, 9.9, 10, 19, 25, 50, 65, 99].map((x) => columnAt(strips, x));
    expect(found).toEqual([0, 0, 0, 1, 1, 1, 2, 2, 2]);
  });
});

describe('stavePlaces', () => {
  const sheet = newDrumSheet('4/4');
  const drums = (all: boolean, s = sheet) =>
    stavePlaces(s, all).places.flatMap((p) => [p.drum, ...p.others]);

  it('shows the main drums, any the score uses, or all of them', () => {
    expect(new Set(drums(false))).toEqual(new Set(MAIN_DRUMS));
    expect(new Set(drums(true))).toEqual(new Set(DRUMS));
    const bell = structuredClone(sheet);
    bell.bars[0][0].hits.push({ tick: 0, drum: 'bell' });
    expect(drums(false, bell)).toContain('bell');
  });

  it('covers the whole height, with each drum inside its own part', () => {
    for (const all of [false, true]) {
      const { places, top, bottom } = stavePlaces(sheet, all);
      expect(places[0].top).toBe(top);
      expect(places.at(-1)!.bottom).toBe(bottom);
      for (const [i, p] of places.entries()) {
        expect(KIT[p.drum].y).toBeGreaterThan(p.top);
        expect(KIT[p.drum].y).toBeLessThan(p.bottom);
        if (i) expect(p.top).toBe(places[i - 1].bottom);
      }
    }
  });

  it('gives a tap the main drum, and a slide every drum that shares the place', () => {
    const { places, top, bottom } = stavePlaces(sheet, true);
    const slide = (slid: boolean) =>
      new Set(
        Array.from({ length: 400 }, (_, i) =>
          drumAt(places, top + ((bottom - top) * i) / 400, slid),
        ),
      );
    expect(slide(true)).toEqual(new Set(DRUMS));
    expect(slide(false)).toEqual(new Set(places.map((p) => p.drum)));
    expect(drumAt(places, KIT.hat.y, false)).toBe('hat');
  });
});
