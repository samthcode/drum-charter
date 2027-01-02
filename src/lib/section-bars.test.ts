import { expect, test } from 'vitest';
import { addTempoPoint, sectionBarsLayout, setBarMeter, editBar } from './section-bars';
import { buildSectionRuns, secondsInBars } from './section-tempo';
import { newChart, newSection, type SectionChange } from './model-core';
import { mergeWithNext } from './arrange';

const start = { meter: '4/4', bpm: 96 };
const ramp: SectionChange = { id: 'build', bar: 3, toBar: 7, bpm: 120, meter: '', note: 'Build' };

test('each boundary is at its playback time, even across a ramp and an odd bar', () => {
  const changes = setBarMeter(start, [ramp], 8, 5, '3/4', true);
  const { bars, total } = sectionBarsLayout(start, changes, 8);
  const { runs } = buildSectionRuns(start, changes, 8);
  expect(bars.map((b) => b.bpm)).toEqual([96, 96, 96, 102, 108, 114, 120, 120]);
  expect(bars[4].width).toBeLessThan(bars[5].width);
  for (const [i, bar] of bars.entries()) expect(bar.left).toBeCloseTo(secondsInBars(runs, i));
  expect(total).toBeCloseTo(secondsInBars(runs, 8));
});

test('one-bar metre restores the previous pulse without disturbing a note or the next ramp', () => {
  const changes = setBarMeter(start, [ramp], 8, 2, '6/8', true, 'notes');
  const { bars } = sectionBarsLayout(start, changes, 8);
  expect(bars[1].seconds).toBeCloseTo(1.875);
  expect(bars[2].seconds).toBeCloseTo(sectionBarsLayout(start, [ramp], 8).bars[2].seconds!);
  expect(changes.find((c) => c.bar === 3)).toMatchObject({ ...ramp, meter: '4/4' });
  const edited = editBar(changes, 3, { note: '' });
  expect(edited.find((c) => c.bar === 3)).toMatchObject({ toBar: 7, bpm: 120 });
  expect(ramp.note).toBe('Build');
});

test('an untimed strip uses beats throughout and From here stops at the next written metre', () => {
  const before = { meter: '4/4', bpm: 0 };
  const changes = setBarMeter(
    before,
    [{ ...ramp, bar: 4, toBar: undefined, meter: '2/4' }],
    4,
    2,
    '3/4',
    false,
  );
  const { bars, timed } = sectionBarsLayout(before, changes, 4);
  expect(timed).toBe(false);
  expect(bars.map((b) => b.width)).toEqual([4, 3, 3, 2]);
  expect(bars[0].seconds).toBeNull();
});

test('holding the beat for one compound bar restores the written unit afterwards', () => {
  const changes = setBarMeter({ meter: '6/8', bpm: 96 }, [], 4, 2, '4/4', true, 'beat');
  const { bars } = sectionBarsLayout({ meter: '6/8', bpm: 96 }, changes, 4);
  expect(bars[2].seconds).toEqual(bars[0].seconds);
});

test('reverting an odd bar clears its return marker and leaves the next note intact', () => {
  const note = editBar([], 6, { note: 'Break' });
  const odd = setBarMeter(start, note, 8, 5, '3/4', true);
  expect(setBarMeter(start, odd, 8, 5, '4/4', false)).toEqual(note);
});

test('one odd bar preserves the written beats of legacy changes with no pulse marked', () => {
  const changes = editBar([], 5, { meter: '6/8' });
  const expected = sectionBarsLayout(start, changes, 8)
    .bars.slice(3)
    .map((b) => b.seconds);
  for (const meter of ['3/4', '6/8']) {
    const next = setBarMeter(start, changes, 8, 3, meter, true);
    expect(
      sectionBarsLayout(start, next, 8)
        .bars.slice(3)
        .map((b) => b.seconds),
    ).toEqual(expected);
  }
});

test.each([true, false])('Inherit keeps the next written pulse (this bar only: %s)', (only) => {
  const changes = editBar(editBar([], 2, { meter: '4/4', tempoUnit: 'quarter' }), only ? 3 : 4, {
    meter: '6/8',
  });
  const initial = { meter: '6/8', bpm: 120 };
  const result = setBarMeter(initial, changes, 5, 2, '6/8', only);
  expect(sectionBarsLayout(initial, result, 5).bars.map((b) => b.seconds)).toEqual([
    3,
    3,
    only ? 1.5 : 3,
    1.5,
    1.5,
  ]);
});

test('editing and removing a merged ramp keeps the starting tempo and note at the join', () => {
  const chart = newChart('song');
  const first = { ...newSection('A', 'verse'), bars: 4, barsAuto: false };
  const second = { ...newSection('B', 'verse'), bars: 4, barsAuto: false, bpm: 100 };
  chart.content.bpm = start.bpm;
  chart.content.sections = [first, second];
  second.changes = editBar([], 1, { bpm: 150, toBar: 'end', note: 'Build' });
  expect(mergeWithNext(chart, first.id)).toBe(true);
  const edited = editBar(first.changes, 5, { bpm: 160 });
  const { bars } = sectionBarsLayout(start, edited, 8);
  expect(bars[4].bpm).toBe(100);
  expect(bars[7].endBpm).toBe(160);
  const removed = editBar(edited, 5, { bpm: null });
  expect(sectionBarsLayout(start, removed, 8).bars[7].endBpm).toBe(100);
  expect(removed).toContainEqual(expect.objectContaining({ bar: 5, note: 'Build' }));
});

test('This bar restores the pulse even if only the relation changed', () => {
  const changes = editBar([], 2, { meter: '6/8', tempoUnit: 'quarter' });
  const initial = { meter: '4/4', bpm: 120 };
  const result = setBarMeter(initial, changes, 5, 2, '6/8', true, 'beat');
  expect(sectionBarsLayout(initial, result, 5).bars.map((b) => b.seconds)).toEqual([
    2, 1, 1.5, 1.5, 1.5,
  ]);
});

test('inserting a point preserves both sides of a ramp, notes and arrival', () => {
  const changes = editBar([ramp], 5, { note: 'Accent' });
  const { bars } = sectionBarsLayout(start, changes, 8);
  const added = addTempoPoint(start, changes, bars, 5)!;
  expect(added.changes).toMatchObject([
    { bar: 3, toBar: 5, bpm: 108, note: 'Build' },
    { bar: 5, toBar: 7, bpm: 120, note: 'Accent' },
  ]);
  sectionBarsLayout(start, added.changes, 8).bars.forEach((b, i) => {
    expect(b.bpm).toBeCloseTo(bars[i].bpm);
    expect(b.seconds).toBeCloseTo(bars[i].seconds!);
  });
});

test.each(['beat', 'notes'] as const)(
  'splitting at a compound metre keeps the same %s',
  (relation) => {
    const changes = setBarMeter(
      start,
      editBar([], 1, { bpm: 144, toBar: 'end' }),
      8,
      4,
      '6/8',
      false,
      relation,
    );
    const { bars } = sectionBarsLayout(start, changes, 8);
    const split = addTempoPoint(start, changes, bars, 4)!;
    expect(split.changes).toContainEqual(changes[1]);
    expect(split.changes).toContainEqual(
      expect.objectContaining({ bar: 4, toBar: 'end', meter: '' }),
    );
    sectionBarsLayout(start, split.changes, 8).bars.forEach((bar, i) => {
      expect(bar.seconds).toBeCloseTo(bars[i].seconds!);
      expect(bar.endBpm).toBeCloseTo(bars[i].endBpm);
    });
  },
);

test('a flat stretch outside a ramp cannot acquire an accidental tempo change', () => {
  const { bars } = sectionBarsLayout(start, [ramp], 8);
  for (const at of [1, 2, 3, 7, 8]) expect(addTempoPoint(start, [ramp], bars, at)).toBeNull();
});
