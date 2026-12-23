import { describe, expect, it } from 'vitest';
import { newChart, newSection, type Section } from './model-core';
import { barLength, sectionStart, sectionTimings } from './section-tempo';
import {
  applyTempoReading,
  convertTempoUnit,
  otherReadings,
  setLookedUpBpm,
  setSongBpm,
  setSongMeter,
  songTempo,
  tempoReadings,
} from './song-tempo';

const row = (extra: Partial<Section> = {}): Section => ({
  ...newSection('Verse', 'verse'),
  ...extra,
});
const content = (extra: Partial<ReturnType<typeof newChart>['content']> = {}) => ({
  ...newChart('song').content,
  ...extra,
});
const lengths = (chart: ReturnType<typeof content>) =>
  [...sectionTimings(chart.sections, chart.bpm, chart.meter, chart.tempoUnit).values()].flatMap(
    ({ runs }) => runs.map((run) => Number(barLength(run).toFixed(2))),
  );

describe('song tempo', () => {
  it('counts dotted crotchets from the first tempo in a new 6/8 chart', () => {
    const chart = content({ meter: '6/8' });
    setSongBpm(chart, 60);
    expect(barLength(songTempo(chart))).toBe(2);
    setSongBpm(chart, 72);
    expect(chart.tempoUnit).toBe('dotted-quarter');
  });

  it('never changes what an existing 6/8 tempo counts', () => {
    const chart = content({ meter: '6/8', bpm: 180 });
    setSongBpm(chart, 186);
    expect(chart.tempoUnit).toBeUndefined();
    setSongMeter(chart, '12/8');
    expect(chart.tempoUnit).toBeUndefined();
  });

  it('follows the metre when the song changes metre', () => {
    const chart = content({ meter: '4/4', bpm: 120 });
    setSongMeter(chart, '6/8');
    expect(chart).toMatchObject({ meter: '6/8', bpm: 120, tempoUnit: 'dotted-quarter' });
    setSongMeter(chart, '3/4');
    expect(chart.tempoUnit).toBeUndefined();
  });

  it('reads a fast lookup in 6/8 as quavers and offers the other pulses', () => {
    const chart = content({ meter: '6/8' });
    setLookedUpBpm(chart, 186);
    expect(chart).toMatchObject({ bpm: 62, bpmAuto: true });
    const slow = content({ meter: '6/8' });
    setLookedUpBpm(slow, 90);
    expect(slow.bpm).toBe(90);
    expect(otherReadings(slow, 90).map(({ bpm }) => bpm)).toEqual([60]);
    expect(otherReadings(content({ bpm: 120 }), 120)).toEqual([]);
  });

  it('changes the unit without changing the speed of any bar', () => {
    const chart = content({
      meter: '6/8',
      bpm: 180,
      sections: [
        row(),
        row({ bpm: 150, bpmScope: 'section' }),
        row({ meter: '4/4', meterScope: 'section' }),
        row({ changes: [{ id: 'c', bar: 3, bpm: 200, meter: '', note: '' }], bars: 8 }),
        row(),
      ],
    });
    const before = lengths(chart);
    convertTempoUnit(chart, 'dotted-quarter');
    expect(chart.bpm).toBe(60);
    const after = lengths(chart);
    expect(after).toHaveLength(before.length);
    after.forEach((seconds, i) =>
      expect(Math.abs(seconds - before[i]) / before[i], `run ${i}`).toBeLessThan(0.011),
    );
    convertTempoUnit(chart, 'eighth');
    expect(chart.bpm).toBe(180);
  });

  it('offers an older 6/8 chart both ways out of quavers', () => {
    // 186 can only be quavers; 62 can only have been dotted crotchets all along.
    expect(tempoReadings(content({ meter: '6/8', bpm: 186 }))).toEqual([
      { unit: 'dotted-quarter', bpm: 62, sameSpeed: true },
    ]);
    const chart = content({ meter: '6/8', bpm: 62 });
    const [reading, ...rest] = tempoReadings(chart);
    expect(rest).toEqual([]);
    applyTempoReading(chart, reading);
    expect(barLength(songTempo(chart))).toBeCloseTo(120 / 62);
    expect(tempoReadings(content({ bpm: 120 }))).toEqual([]);
  });

  it('starts written music in the metre of its section', () => {
    const [one, two] = [row(), row()];
    const start = (id: string) => sectionStart([one, two], id, { meter: '4/4' }).meter;
    one.changes = [{ id: 'change', bar: 3, bpm: null, meter: '6/8', note: '' }];
    expect(start(one.id)).toBe('4/4');
    expect(start(two.id)).toBe('6/8');
    one.cue = true;
    expect(start(two.id)).toBe('6/8');
    one.bars = 2;
    expect(start(two.id)).toBe('4/4');
  });
});
