import { describe, expect, it } from 'vitest';
import { ANALYSIS_VERSION, analyseSamples } from './analysis';
import { drumTrack, levels, RATE, structuredSong, tempoShiftTrack } from './test-audio';

describe('rich on-device audio analysis', () => {
  it('streams progressive peaks and fast findings before complete structure', () => {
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

  it('segments a multi-section song, clusters repeated choruses/verses, and detects fills and stops', () => {
    const samples = structuredSong({
      bpm: 120,
      sections: [
        // Intro (4 bars, sparse, quiet)
        { bars: 4, chords: [196, 220], energy: 0.25, density: 'sparse' },
        // Verse 1 (8 bars, moderate, groove + fill into chorus)
        { bars: 8, chords: [220, 247, 196, 220], energy: 0.45, density: 'groove', fillAtEnd: true },
        // Chorus 1 (8 bars, loud, heavy)
        { bars: 8, chords: [330, 392, 440, 392], energy: 0.95, density: 'heavy' },
        // Verse 2 (8 bars, same chords & level as Verse 1)
        { bars: 8, chords: [220, 247, 196, 220], energy: 0.45, density: 'groove', stopAtEnd: true },
        // Chorus 2 (8 bars, repeats Chorus 1)
        { bars: 8, chords: [330, 392, 440, 392], energy: 0.95, density: 'heavy' },
        // Outro (4 bars, quiet sparse ending)
        { bars: 4, chords: [196, 165], energy: 0.22, density: 'sparse' },
      ],
    });
    const { analysis } = analyseSamples(samples, RATE);

    expect(analysis.tempo?.bpm).toBe(120);
    expect(analysis.tempo?.meter?.meter).toBe('4/4');

    const sections = analysis.sections ?? [];
    expect(sections.length).toBeGreaterThanOrEqual(4);
    expect(sections.length).toBeLessThanOrEqual(9);
    // Repeated high-energy sections should be recognized as chorus.
    expect(sections.filter((s) => s.role === 'chorus').length).toBeGreaterThanOrEqual(2);
    // Opening quiet section recognized as intro; quiet tail as outro.
    expect(sections[0].role).toBe('intro');
    expect(sections.at(-1)!.role).toBe('outro');

    // Cues should capture lifts/drops and the silent stop.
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

  it('does not fabricate sections from pure silence, steady noise, or a flat drum loop', () => {
    const silence = analyseSamples(new Float32Array(RATE * 30), RATE).analysis;
    expect(silence.sections ?? []).toEqual([]);

    const hiss = analyseSamples(levels([0.25, 36]), RATE).analysis;
    expect(hiss.sections ?? []).toEqual([]);

    const steady = analyseSamples(drumTrack({ bpm: 110, seconds: 32 }), RATE).analysis;
    expect((steady.sections ?? []).length).toBeLessThanOrEqual(1);
  });
});
