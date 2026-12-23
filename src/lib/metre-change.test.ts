import { describe, expect, it } from 'vitest';
import { barMeter, beatLengths, emptyBar, type DrumMeter, type DrumSheet } from './drums';
import { scoreSteps } from './drum-clipboard';
import { changeMetre, type MetreKeep, type MetreScope } from './metre-change';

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
