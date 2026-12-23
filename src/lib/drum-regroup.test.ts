import { describe, expect, it } from 'vitest';
import { regrouped } from './drum-regroup';
import { DrumSheetSchema } from './drum-schema';
import {
  beatLengths,
  emptyBar,
  groupings,
  grouped,
  METRES,
  type DrumBeat,
  type DrumMeter,
  type DrumSheet,
} from './drums';

const score = (meter: DrumMeter): DrumSheet => ({
  id: 'groups',
  revision: 1,
  meter,
  bars: [emptyBar(meter)],
});
/** When each hit sounds, in ticks from the barline. */
const heard = (bar: DrumBeat[], meter: DrumMeter) => {
  const lengths = beatLengths(meter);
  return bar.flatMap((beat, i) => {
    const start = lengths.slice(0, i).reduce((a, b) => a + b, 0);
    return beat.hits.map((h) => `${start + h.tick} ${h.drum}`);
  });
};

describe('counting a bar in other groups', () => {
  it('keeps every hit and mark where it sounds, in every grouping', () => {
    for (const signature of METRES)
      for (const from of groupings(signature))
        for (const to of groupings(signature)) {
          const sheet = score(grouped(signature, from));
          for (const beat of sheet.bars[0])
            for (let tick = 0; tick < beat.division * 24; tick += 24)
              beat.hits.push({ tick, drum: tick ? 'hat' : 'kick' });
          const at = { bar: 0, beat: sheet.bars[0].length - 1, tick: 0 };
          sheet.expressions = [{ kind: 'text', at, text: 'Fill' }];
          const meter = grouped(signature, to);
          const next = regrouped(sheet, 0, meter)!;
          const result = { ...sheet, ...next, meter };
          expect(DrumSheetSchema.safeParse(result).success).toBe(true);
          expect(heard(result.bars[0], meter)).toEqual(heard(sheet.bars[0], sheet.meter));
          const [mark] = result.expressions!;
          const before = beatLengths(sheet.meter).slice(0, at.beat);
          const after = beatLengths(meter).slice(0, mark.at.beat);
          const sum = (n: number[]) => n.reduce((a, b) => a + b, 0);
          expect(sum(after) + mark.at.tick).toBe(sum(before));
        }
  });
  it('keeps the size of the steps and leaves other beats alone', () => {
    const sheet = score('7/8');
    sheet.bars[0][2] = { division: 6, hits: [{ tick: 60, drum: 'snare' }] };
    const { bars } = regrouped(sheet, 0, '7/8 2+3+2')!;
    expect(bars[0][0]).toBe(sheet.bars[0][0]);
    expect(bars[0][2]).toEqual({ division: 4, hits: [{ tick: 36, drum: 'snare' }] });
  });
  it('refuses a rhythm that would run across two groups', () => {
    const sheet = score('5/8');
    sheet.bars[0][0] = { division: 5, hits: [{ tick: 10, drum: 'snare' }] };
    expect(regrouped(sheet, 0, '5/8 3+2')).toBeUndefined();
  });
});
