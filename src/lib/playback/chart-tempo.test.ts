import { describe, expect, it } from 'vitest';
import { newSection, type Section } from '../model';
import { scoreTempo } from './chart-tempo';

const section = (over: Partial<Section> = {}): Section => ({ ...newSection('verse'), ...over });
const song = (bpm: number | null, meter: string, tempoUnit?: Section['tempoUnit']) => ({
  bpm,
  meter,
  ...(tempoUnit && { tempoUnit }),
});

describe('the tempo a chart gives a score', () => {
  it('counts what the chart counts', () => {
    const row = section();
    expect(scoreTempo(song(60, '6/8', 'dotted-quarter'), [row], row.id)).toBe(90);
    // Charts from before the unit was stored count the written beat.
    expect(scoreTempo(song(180, '6/8'), [row], row.id)).toBe(90);
    expect(scoreTempo(song(60, '2/2', 'half'), [row], row.id)).toBe(120);
    expect(scoreTempo(song(120, '4/4'), [row], row.id)).toBe(120);
  });

  it('follows a section’s own tempo and metre, and what carries on from it', () => {
    const first = section({ bpm: 100 });
    const own = section({ bpm: 70, meter: '6/8', tempoUnit: 'dotted-quarter' });
    const after = section();
    const rows = [first, own, after];
    const chart = song(120, '4/4');
    expect(rows.map((row) => scoreTempo(chart, rows, row.id))).toEqual([100, 105, 105]);
    const only = { ...own, bpmScope: 'section' as const, meterScope: 'section' as const };
    expect(scoreTempo(chart, [first, only, after], after.id)).toBe(100);
  });

  it('keeps the speed into a section that only changes the metre', () => {
    const row = section({ meter: '4/4', tempoUnit: 'quarter' });
    expect(scoreTempo(song(60, '6/8', 'dotted-quarter'), [row], row.id)).toBe(60);
    expect(scoreTempo(song(90, '4/4'), [section(), section({ meter: '3/4' })], '')).toBe(90);
  });

  it('gives none without a tempo, and the song’s own outside its sections', () => {
    const row = section();
    expect(scoreTempo(song(null, '4/4'), [row], row.id)).toBeUndefined();
    expect(scoreTempo(song(null, ''), [])).toBeUndefined();
    expect(scoreTempo(song(80, '4/4'), [row])).toBe(80);
  });
});
