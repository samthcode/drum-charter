import { describe, expect, it } from 'vitest';
import { newDrumSheet, type DrumSheet } from '@/lib/drums';
import { writeBars } from '@/lib/playback/demos';
import { perform } from '@/lib/playback/performance';
import { pickBars } from './score-player';
import { stageLines } from './score-stage';

const full = {
  hat: 'xxxx xxxx xxxx xxxx',
  snare: '.... X..g .... X..g',
  kick: 'x... ..x. x... ....',
};
const long = writeBars('4/4', Array(6).fill(full));
const tuplets: DrumSheet = {
  ...writeBars('4/4', [{ hat: 'xxx xxx xxx xxx', kick: 'x.. ... x.. ...' }, full]),
  polyrhythms: [
    {
      bar: 1,
      beat: 0,
      beats: 2,
      steps: 5,
      hits: [0, 1, 2, 3, 4].map((tick) => ({ tick, drum: 'high' as const })),
    },
  ],
};
const mixed: DrumSheet = {
  ...newDrumSheet('4/4'),
  bars: [...writeBars('4/4', [full]).bars, ...writeBars('6/8', [{ ride: 'xxx xxx' }]).bars],
  meters: ['4/4', '6/8'],
};

describe('the playhead', () => {
  for (const [name, sheet] of Object.entries({ long, tuplets, mixed }))
    for (const width of [320, 760])
      it(`moves along every line and reaches each note as it sounds: ${name} at ${width}`, () => {
        const lines = stageLines(sheet, width);
        const moments = perform(sheet, { tempo: 100 }).moments.filter((m) => m.onset);
        // The lines take the whole score between them, with nothing left out or shown twice.
        expect(lines[0].from).toBe(0);
        lines.slice(1).forEach((line, i) => expect(line.from).toBeCloseTo(lines[i].to, 6));
        for (const line of lines) {
          let last = -Infinity;
          for (let tick = line.from; tick < line.to; tick += 3) {
            const x = line.x(tick);
            expect(x).toBeGreaterThanOrEqual(last - 1e-6);
            expect(x).toBeLessThanOrEqual(line.width);
            last = x;
          }
          // It passes through the notes it stands for.
          for (const note of line.notes)
            expect(Math.abs(line.x(note.tick) - note.x)).toBeLessThan(14);
        }
        const drawn = lines.flatMap((line) => line.notes.map((n) => n.tick));
        for (const { tick } of moments)
          expect(
            drawn.some((at) => Math.abs(at - tick) < 0.51),
            `tick ${tick}`,
          ).toBe(true);
      });

  it('matches inline chart scores across scales without skipping notes or lines', () => {
    for (const width of [280, 540])
      for (const musicScale of [0.5, 0.75, 1, 1.2]) {
        const lines = stageLines(long, width, { large: false, scale: 1, musicScale });
        expect(lines[0].from).toBe(0);
        lines.slice(1).forEach((line, i) => expect(line.from).toBeCloseTo(lines[i].to, 6));
        for (const line of lines) {
          let last = -Infinity;
          for (let tick = line.from; tick < line.to; tick += 6) {
            const x = line.x(tick);
            expect(x).toBeGreaterThanOrEqual(last - 1e-6);
            expect(x).toBeLessThanOrEqual(line.width);
            last = x;
          }
        }
      }
  });
});

describe('pickBars', () => {
  it('starts with one bar, stretches to the next one tapped and then starts again', () => {
    const one = pickBars(null, 3);
    expect(one).toEqual([3, 3]);
    expect(pickBars(one, 5)).toEqual([3, 5]);
    expect(pickBars(one, 1)).toEqual([1, 3]);
    expect(pickBars([1, 3], 2)).toEqual([2, 2]);
  });

  it('keeps multi-bar rests as whole units when picking loop bars', () => {
    const withRest = { rests: [{ bar: 1, bars: 4 }] };
    expect(pickBars(null, 1, withRest)).toEqual([1, 4]);
    expect(pickBars([0, 0], 1, withRest)).toEqual([0, 4]);
    expect(pickBars([1, 4], 5, withRest)).toEqual([1, 5]);
    expect(pickBars([1, 4], 0, withRest)).toEqual([0, 4]);
    expect(pickBars([0, 4], 1, withRest)).toEqual([1, 4]);
  });
});
