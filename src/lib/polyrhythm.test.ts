import { describe, expect, it } from 'vitest';
import { DrumSheetSchema } from './drum-schema';
import {
  appendRepeatBar,
  copyBars,
  copyCounts,
  insertBars,
  pasteClipboard,
  pasteCounts,
  removeBars,
} from './drum-clipboard';
import {
  emptyBar,
  joinedBars,
  newDrumSheet,
  openingBars,
  scoreBeats,
  syncMusic,
  type DrumHit,
  type DrumMeter,
  type DrumSheet,
  type Polyrhythm,
} from './drums';
import {
  keptPolyrhythms,
  nearestStep,
  newPolyrhythm,
  otherHits,
  spanBetween,
  spanEnds,
  spanFits,
  stepTimes,
} from './polyrhythm-edit';
import { drumTab, repeatedBars } from './print/text';
import { placeStaveLabels } from './stave-labels';

function score(meter: DrumMeter, bars: number, polyrhythms: Polyrhythm[] = []): DrumSheet {
  const sheet = newDrumSheet(meter);
  return {
    ...sheet,
    bars: Array.from({ length: bars }, (_, i) => [
      { division: 1, hits: [{ tick: 0, drum: i % 2 ? 'snare' : 'kick' }] },
      ...structuredClone(sheet.bars[0]).slice(1),
    ]),
    ...(polyrhythms.length && { polyrhythms }),
  };
}
const every = (steps: number): DrumHit[] =>
  Array.from({ length: steps }, (_, tick) => ({ tick, drum: 'ride' }));
/** Five over the last two beats of a bar and the first two of the next. */
const crossing = (bar: number): Polyrhythm => ({
  bar,
  beat: 2,
  beats: 4,
  steps: 5,
  hits: every(5),
});
const whole = (bar: number, steps: number): Polyrhythm => ({
  bar,
  beat: 0,
  beats: 4,
  steps,
  hits: every(steps),
});
const valid = (sheet: DrumSheet) => DrumSheetSchema.safeParse(sheet).success;

describe('storing polyrhythms', () => {
  it('keeps them through the schema, and older scores as they were', () => {
    const sheet = score('4/4', 2, [whole(0, 3), crossing(0)]);
    expect(DrumSheetSchema.parse(sheet)).toEqual(sheet);
    expect(DrumSheetSchema.parse(score('4/4', 2))).not.toHaveProperty('polyrhythms');
  });

  it('refuses any that could not be drawn', () => {
    const over = { bar: 0, beat: 0, beats: 4, steps: 3, hits: [] };
    const refused: [string, Polyrhythm[]][] = [
      ['past the end of the score', [{ ...over, beats: 9 }]],
      ['more than four bars', [{ ...over, beats: 17 }]],
      ['a hit after the last step', [{ ...over, hits: every(4) }]],
      ['one step', [{ ...over, steps: 1 }]],
      ['a third over the same beat', [whole(0, 3), whole(0, 5), { ...over, beat: 3, beats: 1 }]],
    ];
    for (const [why, polyrhythms] of refused)
      expect(valid(score('4/4', why === 'more than four bars' ? 5 : 2, polyrhythms)), why).toBe(
        false,
      );
  });
});

describe('bars that share a polyrhythm', () => {
  it('stay together through a chain of them', () => {
    const sheet = score('4/4', 5, [crossing(0), crossing(1)]);
    expect(joinedBars(sheet, 1, 1)).toEqual([0, 2]);
    expect(joinedBars(sheet, 3, 3)).toEqual([3, 3]);
    expect(openingBars(sheet).bars).toHaveLength(3);
  });

  it('are duplicated and removed together, and never split by a new bar', () => {
    const sheet = score('4/4', 3, [crossing(0)]);
    const copied = insertBars(sheet, 0, true);
    expect(copied.bar).toBe(2);
    expect(copied.sheet.bars).toHaveLength(5);
    expect(copied.sheet.polyrhythms).toEqual([crossing(0), crossing(2)]);
    const added = insertBars(sheet, 0, false);
    expect(added.bar).toBe(2);
    expect(added.sheet.polyrhythms).toEqual([crossing(0)]);
    const removed = removeBars(sheet, 1);
    expect(removed.bars).toEqual([sheet.bars[2]]);
    expect(removed.polyrhythms ?? []).toEqual([]);
    for (const next of [copied.sheet, added.sheet, removed]) expect(valid(next)).toBe(true);
  });

  it('are copied and pasted together', () => {
    const sheet = score('4/4', 3, [crossing(0)]);
    const clip = copyBars(sheet, 1, 1);
    expect(clip.bars).toHaveLength(2);
    const result = pasteClipboard(sheet, clip, {
      mode: 'new-bar',
      barIndex: 2,
      beatIndex: 0,
      stepTick: 0,
    });
    if ('error' in result) throw new Error(result.error);
    expect(result.sheet.polyrhythms).toEqual([crossing(0), crossing(3)]);
    expect(valid(result.sheet)).toBe(true);
  });

  it('repeat as one, and the repeat follows its source', () => {
    const sheet = appendRepeatBar(score('4/4', 2, [crossing(0)]), 0)!;
    expect(sheet.signs).toEqual([{ bar: 2, kind: 'two' }]);
    expect(sheet.polyrhythms).toEqual([crossing(0), crossing(2)]);
    sheet.polyrhythms![0] = { ...crossing(0), steps: 7, hits: every(7) };
    syncMusic(sheet);
    expect(sheet.polyrhythms![1]).toEqual({ ...sheet.polyrhythms![0], bar: 2 });
    expect(valid(sheet)).toBe(true);
  });
});

describe('editing a polyrhythm', () => {
  it('keeps its steps even across a barline and a change of metre', () => {
    const sheet = { ...score('4/4', 2, [crossing(0)]), meters: ['4/4', '6/8'] as DrumMeter[] };
    sheet.bars[1] = structuredClone(newDrumSheet('6/8').bars[0]);
    const times = stepTimes(sheet, crossing(0));
    // Two quarters then two dotted quarters.
    expect(times.at(-1)! - times[0]).toBe(48 * 2 + 72 * 2);
    const gaps = times.slice(1).map((t, i) => t - times[i]);
    for (const gap of gaps) expect(gap).toBeCloseTo(48);
  });

  it('finds the nearest step in the bar on show', () => {
    const sheet = score('4/4', 2, [crossing(0)]);
    // Its third step starts just before the barline and its fourth just after.
    const barline = 4 * 48;
    expect(nearestStep(sheet, crossing(0), barline - 1)).toBe(2);
    expect(nearestStep(sheet, crossing(0), barline)).toBe(3);
  });

  it('reads the beats it covers both ways', () => {
    const all = scoreBeats(score('4/4', 3));
    expect(spanBetween(all, 2, 5)).toEqual({ bar: 0, beat: 2, beats: 4 });
    expect(spanEnds(all, crossing(0))).toEqual([2, 5]);
  });

  it('starts on a count that is new to those beats', () => {
    const over = { bar: 0, beat: 0, beats: 4 };
    expect(newPolyrhythm(score('4/4', 1), over).steps).toBe(3);
    expect(newPolyrhythm(score('4/4', 1, [whole(0, 3)]), over).steps).toBe(5);
    // Three over three beats is the beats again.
    expect(newPolyrhythm(score('3/4', 1), { ...over, beats: 3 }).steps).toBe(5);
  });

  it('moves only where fewer than two others sound', () => {
    const sheet = score('4/4', 2, [whole(0, 3), whole(0, 5)]);
    expect(spanFits(sheet, { bar: 0, beat: 3, beats: 2 })).toBe(false);
    expect(spanFits(sheet, { bar: 0, beat: 3, beats: 2 }, sheet.polyrhythms![0])).toBe(true);
    expect(spanFits(sheet, { bar: 1, beat: 0, beats: 4 })).toBe(true);
  });

  it('keeps its time under another metre, or goes', () => {
    const bar = (meter: DrumMeter) => ({ ...score('4/4', 1), meter, bars: [emptyBar(meter)] });
    const kept = (before: DrumMeter, after: DrumMeter, beat: number, beats: number) =>
      keptPolyrhythms(
        { ...bar(before), polyrhythms: [{ bar: 0, beat, beats, steps: 5, hits: [] }] },
        bar(after),
      )!.map((p) => [p.beat, p.beats]);
    expect(kept('4/4', '3/4', 0, 3)).toEqual([[0, 3]]);
    expect(kept('4/4', '2/4', 0, 3)).toEqual([]);
    // The same beat by number starts at another time.
    expect(kept('9/8 3+2+2+2', '9/8 2+2+2+3', 1, 2)).toEqual([]);
    // The same time is another beat by number: the seventh eighth.
    expect(kept('10/8 2+2+2+2+2', '10/8 3+3+2+2', 3, 2)).toEqual([[2, 2]]);
  });

  it('pastes steps by their place, and only where they fit', () => {
    const from = { ...whole(0, 5), hits: [{ tick: 1, drum: 'snare' as const }] };
    const clip = copyCounts(from, 1, 2);
    expect(clip).toEqual({ kind: 'counts', count: 2, hits: [{ tick: 0, drum: 'snare' }] });
    // The rest that was copied clears the step it lands on.
    expect(pasteCounts(whole(0, 3), 1, clip)).toEqual([
      { tick: 0, drum: 'ride' },
      { tick: 1, drum: 'snare' },
    ]);
    expect(pasteCounts(whole(0, 3), 2, clip)).toBeUndefined();
  });

  it('shows the other layers at their true times', () => {
    const sheet = score('4/4', 1, [whole(0, 3), whole(0, 2)]);
    const others = otherHits(sheet, 0, 0, 4 * 48).map(({ hit, at }) => [hit.drum, at]);
    expect(others).toEqual([
      ['kick', 0],
      ['ride', 0],
      ['ride', 0.5],
    ]);
  });
});

describe('polyrhythms in exported text', () => {
  it('says what each one plays, and never calls a bar that has one a repeat', () => {
    const sheet = score('4/4', 3, [whole(2, 3)]);
    sheet.bars[1] = structuredClone(sheet.bars[0]);
    sheet.bars[2] = structuredClone(sheet.bars[0]);
    expect([...repeatedBars(sheet)]).toEqual([1]);
    expect(drumTab(sheet)).toContain('3 equal steps over bar 3: Ride 1–3');
  });
});

describe('labels around the clef', () => {
  it('never cover the music or each other', () => {
    const view = { width: 400, above: 40, height: 120 };
    // A clef and stave, then music packed closer and closer to them.
    for (let top = -40; top <= 0; top += 8)
      for (let left = 10; left <= 110; left += 20)
        for (const stage of [
          { width: 330, height: 110 },
          { width: 600, height: 90 },
          { width: 200, height: 160 },
        ]) {
          const ink = [
            [0, 0, 400, 40],
            [left, top, 400, 80],
          ] as const;
          const { labels, above, height } = placeStaveLabels(
            view,
            ink,
            [false, true, true].map((up) => ({ width: 39, height: 17, up })),
            stage,
            56,
          );
          const boxes = labels.map((l) => [l.left, l.top, l.left + l.width, l.top + l.height]);
          boxes.forEach((a, i) => {
            for (const b of [...ink, ...boxes.slice(i + 1)])
              expect(a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]).toBe(false);
            expect(a[1]).toBeGreaterThanOrEqual(-above);
            expect(a[3]).toBeLessThanOrEqual(height - above);
          });
        }
  });
});
