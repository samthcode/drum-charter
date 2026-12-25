import { describe, expect, it } from 'vitest';
import { ANALYSIS_VERSION, analyseSamples } from './analysis';
import { drumTrack, levels, RATE, structuredSong, tempoShiftTrack } from './test-audio';

describe('on-device audio analysis', () => {
  it('streams progressive peaks and fast findings before beat tracking and drummer cues', () => {
    const stages: string[] = [];
    const samples = drumTrack({ bpm: 112, seconds: 24, lead: 1 });
    const { analysis, peaks } = analyseSamples(samples, RATE, {
      callbacks: {
        onPeaks: () => stages.push('peaks'),
        onFast: (fast) => {
          stages.push('fast');
          expect(fast.version).toBe(1);
          expect(fast.tempo?.bpm).toBe(112);
        },
      },
    });
    expect(stages).toEqual(['peaks', 'fast']);
    expect(analysis.version).toBe(ANALYSIS_VERSION);
    expect(peaks.min.length).toBeGreaterThan(0);
    expect(analysis.tempo?.beats?.length).toBeGreaterThan(30);
    expect(analysis.tempo?.stability).toBe('steady');
  });

  it('detects a 4-beat stick count-in and aligns bar 1 to the band entry', () => {
    const samples = structuredSong({
      bpm: 120,
      lead: 0.5,
      countInBeats: 4,
      sections: [
        { bars: 8, chords: [220, 247], energy: 0.65, density: 'groove' },
        { bars: 8, chords: [262, 330], energy: 0.95, density: 'heavy' },
      ],
    });
    const { analysis } = analyseSamples(samples, RATE);
    expect(analysis.tempo?.bpm).toBe(120);
    expect(analysis.tempo?.pickup?.kind).toBe('count-in');
    expect(analysis.tempo?.pickup?.beats).toBe(4);
    // 0.5s lead + 4 beats @ 120 BPM (2.0s) = bar 1 at 2.5s
    expect(Math.abs((analysis.tempo?.firstBeat ?? 0) - 2.5)).toBeLessThan(0.15);
  });

  it('estimates 3/4 waltz and 6/8 compound metres', () => {
    const waltz = structuredSong({
      bpm: 108,
      meter: '3/4',
      sections: [{ bars: 16, chords: [220, 262, 294], energy: 0.7, density: 'groove' }],
    });
    const waltzAnalysis = analyseSamples(waltz, RATE).analysis;
    expect(waltzAnalysis.tempo?.meter?.meter).toBe('3/4');

    const compound = structuredSong({
      bpm: 76,
      meter: '6/8',
      sections: [{ bars: 16, chords: [196, 247, 294], energy: 0.75, density: 'groove' }],
    });
    const compoundAnalysis = analyseSamples(compound, RATE).analysis;
    expect(compoundAnalysis.tempo?.meter?.meter).toBe('6/8');
  });

  it('detects sustained mid-song tempo changes', () => {
    const samples = tempoShiftTrack({ bpmA: 100, secondsA: 24, bpmB: 132, secondsB: 24 });
    const { analysis } = analyseSamples(samples, RATE);
    expect(analysis.tempo?.stability).toBe('variable');
    expect(analysis.tempo?.changes?.length).toBeGreaterThanOrEqual(1);
    const shift = analysis.tempo!.changes![0];
    expect(Math.abs(shift.time - 24)).toBeLessThan(5);
    expect(Math.abs(shift.bpm - 132)).toBeLessThan(6);
  });

  it('detects drummer cues (lifts, drops and stops) on dynamic tracks', () => {
    const samples = structuredSong({
      bpm: 120,
      sections: [
        { bars: 4, chords: [196, 220], energy: 0.25, density: 'sparse' },
        { bars: 8, chords: [220, 247, 196, 220], energy: 0.45, density: 'groove', fillAtEnd: true },
        { bars: 8, chords: [330, 392, 440, 392], energy: 0.95, density: 'heavy' },
        { bars: 8, chords: [220, 247, 196, 220], energy: 0.45, density: 'groove', stopAtEnd: true },
        { bars: 8, chords: [330, 392, 440, 392], energy: 0.95, density: 'heavy' },
        { bars: 4, chords: [196, 165], energy: 0.22, density: 'sparse' },
      ],
    });
    const { analysis } = analyseSamples(samples, RATE);

    expect(analysis.tempo?.bpm).toBe(120);
    expect(analysis.tempo?.meter?.meter).toBe('4/4');

    const cues = analysis.cues ?? [];
    expect(cues.some((c) => c.kind === 'lift')).toBe(true);
    expect(cues.some((c) => c.kind === 'drop')).toBe(true);
    expect(cues.some((c) => c.kind === 'stop')).toBe(true);
  });

  it('aligns bar 1 to 0s on recordings trimmed directly to the downbeat (no lead-in)', () => {
    for (const bpm of [96, 120, 150]) {
      const samples = drumTrack({ bpm, seconds: 24, lead: 0 });
      const { analysis } = analyseSamples(samples, RATE);
      expect(analysis.tempo?.firstBeat ?? 99).toBeLessThan(0.15);
    }
  });

  it('never misclassifies sparse crotchet-only 4/4 grooves as compound 6/8', () => {
    for (const bpm of [85, 95, 105, 115]) {
      const samples = drumTrack({ bpm, seconds: 28, offbeats: false });
      const { analysis } = analyseSamples(samples, RATE);
      expect(analysis.tempo?.meter?.meter).not.toBe('6/8');
    }
  });

  it('handles pure silence and steady noise cleanly', () => {
    const silence = analyseSamples(new Float32Array(RATE * 30), RATE).analysis;
    expect(silence.cues ?? []).toEqual([]);

    const hiss = analyseSamples(levels([0.25, 36]), RATE).analysis;
    expect(hiss.cues ?? []).toEqual([]);
  });
});
