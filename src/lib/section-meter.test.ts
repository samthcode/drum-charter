import { describe, expect, it } from 'vitest';
import { meterRelation, stateTempo } from './section-meter';
import { barLength } from './section-tempo';
import { nextTempo, tempoText, type Tempo } from './tempo-unit';

const four: Tempo = { bpm: 120, meter: '4/4' };
/** The tempo that results from storing what `stateTempo` returns. */
const after = (before: Tempo, meter: string, bpm: number | null, relation?: 'beat' | 'notes') =>
  nextTempo(before, {
    meter,
    bpm,
    tempoUnit: stateTempo(before, { meter, bpm, relation }).tempoUnit,
  });

describe('a metre for one section', () => {
  it('keeps the notes the same length by default', () => {
    expect(barLength(after(four, '7/4', null))).toBe(3.5);
    expect(barLength(after(four, '7/8', null))).toBe(1.75);
    expect(barLength(after(four, '6/8', null))).toBe(1.5);
  });

  it('can hold the beat instead, and swaps 4/4 and 12/8 beat for beat', () => {
    expect(barLength(after(four, '6/8', null, 'beat'))).toBe(1);
    expect(barLength(after(four, '12/8', null))).toBe(2);
    expect(barLength(after(four, '12/8', null, 'notes'))).toBe(3);
    expect(meterRelation(four, '12/8')).toBe('beat');
    expect(meterRelation(four, '6/8')).toBe('notes');
    expect(meterRelation(four, '7/8')).toBeUndefined();
  });

  it('shows the carried tempo in the beat of the new metre and types into that beat', () => {
    expect(tempoText(stateTempo(four, { meter: '6/8', bpm: null }).inherited)).toBe('♩. = 80');
    expect(tempoText(after(four, '6/8', 90))).toBe('♩. = 90');
    expect(tempoText(after(four, '7/8', 130))).toBe('♩ = 130');
    expect(after(four, '', 98)).toEqual({ bpm: 98, meter: '4/4' });
  });

  it('leaves an older chart counting as it did', () => {
    const old: Tempo = { bpm: 180, meter: '6/8' };
    expect(stateTempo(old, { meter: '', bpm: 150 }).tempoUnit).toBeUndefined();
    expect(barLength(after(old, '4/4', null))).toBeCloseTo(8 / 3);
  });
});
