import { describe, expect, it } from 'vitest';
import { countInBeats, countInBeatLabel, countInBeatSounds } from './count-in';
import { newSection, type Section } from './model-core';
import { barLength, sectionTimings, vocalEntryText } from './section-tempo';
import {
  clicksPerBar,
  convertBpm,
  defaultTempoUnit,
  pulseBpm,
  relatedUnit,
  shownTempo,
  tempoText,
  tempoWords,
} from './tempo-unit';

const row = (extra: Partial<Section>): Section => ({ ...newSection('Verse', 'verse'), ...extra });
const seconds = (sections: Section[], bpm: number, meter: string, unit?: 'dotted-quarter') => {
  const timings = sectionTimings(sections, bpm, meter, unit);
  return sections.map((section) => {
    const { runs } = timings.get(section.id)!;
    return Number(barLength(runs[0]).toFixed(4));
  });
};

describe('what a BPM counts', () => {
  it('reads a tempo with no unit in the written beat, as saved charts always have', () => {
    expect(barLength({ bpm: 180, meter: '6/8' })).toBeCloseTo(2);
    expect(barLength({ bpm: 120, meter: '4/4' })).toBeCloseTo(2);
    expect(clicksPerBar('6/8')).toBe(6);
    expect(countInBeats('1bar', '6/8')).toBe(6);
  });

  it('counts compound metres in dotted crotchets once told to', () => {
    expect(defaultTempoUnit('6/8')).toBe('dotted-quarter');
    expect(defaultTempoUnit('12/8')).toBe('dotted-quarter');
    expect(defaultTempoUnit('7/8')).toBeUndefined();
    expect(defaultTempoUnit('3/8')).toBeUndefined();
    expect(barLength({ bpm: 60, meter: '6/8', unit: 'dotted-quarter' })).toBeCloseTo(2);
    expect(clicksPerBar('9/8', 'dotted-quarter')).toBe(3);
    expect(countInBeats('2bars', '12/8', 'dotted-quarter')).toBe(8);
    // Two beats in the bar: the call is beat one of each bar, never a silent half beat.
    const call = [0, 1, 2, 3].map((i) => countInBeatSounds('call', i, '6/8', 'dotted-quarter'));
    expect(call).toEqual([true, false, true, true]);
    expect(countInBeatLabel('call', 3, '6/8', 'dotted-quarter')).toBe(2);
  });

  it('converts a tempo to another unit at the same speed', () => {
    const quavers = { bpm: 180, meter: '6/8' };
    expect(convertBpm(quavers, 'dotted-quarter')).toBe(60);
    const there = convertBpm({ bpm: 100, meter: '6/8' }, 'dotted-quarter');
    expect(there).toBe(33.3);
    expect(convertBpm({ bpm: there, meter: '6/8', unit: 'dotted-quarter' }, 'eighth')).toBe(100);
  });

  it('says the unit wherever a bare number could be read two ways', () => {
    expect(tempoText({ bpm: 120, meter: '4/4' })).toBe('120 BPM');
    expect(tempoText({ bpm: 180, meter: '6/8' })).toBe('♪ = 180');
    expect(tempoText({ bpm: 60, meter: '6/8', unit: 'dotted-quarter' })).toBe('♩. = 60');
    expect(tempoWords({ bpm: 60, meter: '6/8', unit: 'dotted-quarter' })).toBe(
      'dotted crotchet = 60',
    );
    // A 6/8 passage in a crotchet song reads in its own beat.
    expect(shownTempo({ bpm: 120, meter: '6/8', unit: 'quarter' })).toEqual({
      bpm: 80,
      unit: 'dotted-quarter',
    });
  });

  it('compares songs by the beat a drummer feels, whatever unit was written', () => {
    expect(pulseBpm({ bpm: 120, meter: '4/4' })).toBe(120);
    expect(pulseBpm({ bpm: 180, meter: '6/8' })).toBe(60);
    expect(pulseBpm({ bpm: 60, meter: '6/8', unit: 'dotted-quarter' })).toBe(60);
    expect(pulseBpm({ bpm: 280, meter: '7/8' })).toBe(140);
    expect(pulseBpm({ bpm: 90, meter: '2/2' })).toBe(90);
  });

  it('describes pickups between dotted-crotchet beats in quavers', () => {
    expect(vocalEntryText(-3, '6/8')).toBe('3-beat pickup');
    expect(vocalEntryText(-3, '6/8', 'dotted-quarter')).toBe('1-beat pickup');
    expect(vocalEntryText(-2, '6/8', 'dotted-quarter')).toBe('2-quaver pickup');
    expect(vocalEntryText(6, '6/8', 'dotted-quarter')).toBe('1-bar delay');
  });
});

describe('metre changes between sections', () => {
  it('leaves charts without units exactly as they played before', () => {
    const sections = [row({}), row({ meter: '6/8' }), row({}), row({ meter: '4/4' })];
    expect(seconds(sections, 120, '4/4')).toEqual([2, 3, 3, 2]);
    const local = [row({ meter: '6/8', bpm: 180, bpmScope: 'section' }), row({})];
    expect(seconds(local, 120, '4/4')).toEqual([2, 3]);
  });

  it('keeps the quaver or the beat, as chosen', () => {
    const notes = [row({}), row({ meter: '6/8', tempoUnit: 'quarter' })];
    expect(seconds(notes, 120, '4/4')).toEqual([2, 1.5]);
    const beat = [row({}), row({ meter: '6/8', tempoUnit: 'dotted-quarter' })];
    expect(seconds(beat, 120, '4/4')).toEqual([2, 1]);
    const odd = [row({}), row({ meter: '7/8', tempoUnit: 'quarter' })];
    expect(seconds(odd, 120, '4/4')).toEqual([2, 1.75]);
    expect(relatedUnit({ bpm: 120, meter: '4/4' }, '6/8')).toBe('quarter');
    expect(relatedUnit({ bpm: 120, meter: '4/4' }, '12/8')).toBe('dotted-quarter');
    expect(relatedUnit({ bpm: 80, meter: '12/8', unit: 'dotted-quarter' }, '4/4')).toBe('quarter');
  });

  it('returns to the song’s metre after a section-only change', () => {
    const only = [
      row({}),
      row({ meter: '7/8', tempoUnit: 'quarter', meterScope: 'section' }),
      row({}),
    ];
    expect(seconds(only, 120, '4/4')).toEqual([2, 1.75, 2]);
    // The new tempo carries on into the old metre at the same note speed.
    const faster = [
      row({ meter: '6/8', tempoUnit: 'dotted-quarter', bpm: 100, meterScope: 'section' }),
      row({}),
    ];
    expect(seconds(faster, 120, '4/4')).toEqual([1.2, 1.6]);
  });

  it('carries a metre on at the old speed when only the tempo was local', () => {
    const sections = [
      row({ meter: '6/8', tempoUnit: 'dotted-quarter', bpm: 100, bpmScope: 'section' }),
      row({}),
    ];
    expect(seconds(sections, 120, '4/4')).toEqual([1.2, 1.5]);
  });
});
