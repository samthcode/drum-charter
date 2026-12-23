import { describe, expect, it } from 'vitest';
import {
  artistLabel,
  bpmLabel,
  compactDuration,
  durationLabel,
  pluralize,
  totalDurationLabel,
} from './format';

describe('shared formatting helpers', () => {
  it('formats artists with a consistent fallback', () => {
    expect(artistLabel('Radiohead')).toBe('Radiohead');
    expect(artistLabel('  ')).toBe('Artist not set');
    expect(artistLabel('')).toBe('Artist not set');
    expect(artistLabel(null)).toBe('Artist not set');
  });

  it('pluralizes counts naturally', () => {
    expect(pluralize(0, 'song')).toBe('0 songs');
    expect(pluralize(1, 'song')).toBe('1 song');
    expect(pluralize(3, 'arrangement')).toBe('3 arrangements');
    expect(pluralize(2, 'entry', 'entries')).toBe('2 entries');
  });

  it('formats BPM and song durations', () => {
    expect(bpmLabel({ bpm: 124, meter: '4/4' })).toBe('124 BPM');
    expect(bpmLabel({ bpm: 60, meter: '6/8', tempoUnit: 'dotted-quarter' })).toBe('♩. = 60');
    expect(bpmLabel({ bpm: null, meter: '4/4' })).toBe('BPM not set');
    expect(bpmLabel({ bpm: null, meter: '4/4' }, 'Not set')).toBe('Not set');
    expect(durationLabel(null)).toBe('Duration unknown');
    expect(durationLabel(205)).toBe('3:25');
    expect(compactDuration(0)).toBeNull();
    expect(compactDuration(65)).toBe('1:05');
  });

  it('totals known setlist durations and notes partial timing coverage', () => {
    expect(totalDurationLabel([null, undefined])).toBeNull();
    expect(totalDurationLabel([210, 180, 210])).toBe('~10 min');
    expect(totalDurationLabel([210, null, 210])).toBe('~7 min (2/3 timed)');
    expect(totalDurationLabel([2400, 1500])).toBe('~1h 5m');
  });
});
