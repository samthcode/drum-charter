import { describe, expect, it } from 'vitest';
import { emptyBar, type DrumHit, type DrumSheet } from './drums';
import { handStrokes, setHands, stick, STICKINGS, swapHands } from './sticking';

/** Sixteenths on the snare, with a kick on each beat and a hat over beat one. */
function sheet(bars = 1): DrumSheet {
  return {
    revision: 1,
    id: 's',
    meter: '4/4',
    bars: Array.from({ length: bars }, () =>
      emptyBar('4/4').map((_, beat) => ({
        division: 4,
        hits: [
          ...(beat ? [] : [{ tick: 0, drum: 'hat' } as DrumHit]),
          ...[0, 12, 24, 36].map((tick): DrumHit => ({ tick, drum: 'snare' })),
          { tick: 0, drum: 'kick' },
        ],
      })),
    ),
  };
}
const line = (s: DrumSheet, drum: DrumHit['drum']) =>
  s.bars
    .flat()
    .flatMap((b) => b.hits.filter((h) => h.drum === drum).map((h) => h.hand ?? '-'))
    .join('');

describe('sticking', () => {
  it('walks the hands from note to note across beats and bars, past the feet', () => {
    const strokes = handStrokes(sheet(2));
    expect(strokes).toHaveLength(32);
    expect(strokes[17]).toMatchObject({ bar: 1, beat: 0, tick: 12 });
    expect(strokes[0].hits.map((h) => h.drum)).toEqual(['hat', 'snare']);
  });

  it('plays a pattern over the strokes and splits two drums between the hands', () => {
    const plain = sheet();
    const next = stick(plain, handStrokes(plain), STICKINGS[1].hands);
    expect(line(next, 'hat')).toBe('R');
    expect(line(next, 'snare')).toBe('LLRRLRLLRLRRLRLL');
    expect(line(next, 'kick')).toBe('----');
    expect(line(plain, 'snare')).toBe('-'.repeat(16));
    const led = swapHands(next, handStrokes(next));
    expect(line(led, 'hat')).toBe('L');
    expect(line(led, 'snare')).toBe('RRLLRLRRLRLLRLRR');
    expect(setHands(led, handStrokes(led), () => undefined)).toEqual(plain);
  });

  it('leaves out bars that repeat another', () => {
    const linked = { ...sheet(2), signs: [{ bar: 1, kind: 'one' as const }] };
    expect(handStrokes(linked).every((s) => s.bar === 0)).toBe(true);
  });

  it('sticks the steps of a polyrhythm', () => {
    const s = sheet();
    s.polyrhythms = [
      {
        bar: 0,
        beat: 0,
        beats: 4,
        steps: 3,
        hits: [0, 1, 2].map((tick) => ({ tick, drum: 'floor' as const })),
      },
    ];
    const strokes = handStrokes(s, 0);
    expect(strokes.map((x) => x.beat)).toEqual([0, 1, 2]);
    const next = stick(s, strokes, 'RL');
    expect(next.polyrhythms![0].hits.map((h) => h.hand)).toEqual(['R', 'L', 'R']);
    expect(line(next, 'snare')).toBe('-'.repeat(16));
  });
});
