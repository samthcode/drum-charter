import { describe, expect, it } from 'vitest';
import {
  brushChoices,
  BRUSHES,
  brushFor,
  brushHits,
  describeBrush,
  paintHit,
  toggleBrush,
  type Brush,
} from './drum-brush';
import { DrumSheetSchema } from './drum-schema';
import { DRUMS, type DrumBeat, type DrumHit } from './drums';

const empty = (): DrumBeat => ({ division: 2, hits: [] });
const valid = (hits: DrumHit[]) =>
  DrumSheetSchema.safeParse({
    revision: 1,
    id: 's',
    meter: '2/4',
    bars: [[{ division: 2, hits }, empty()]],
  }).success;

describe('the brush', () => {
  it('paints every drum with every pair of choices into a hit the schema accepts', () => {
    for (const drum of DRUMS)
      for (const a of BRUSHES)
        for (const b of BRUSHES) {
          const brush = toggleBrush(toggleBrush({}, a.brush), b.brush);
          const beat = empty();
          paintHit(beat, { tick: 0, drum }, brush);
          expect(beat.hits).toHaveLength(1);
          expect(valid(beat.hits), `${drum} ${describeBrush(brush)}`).toBe(true);
          // The same tap again takes it off.
          paintHit(beat, { tick: 0, drum }, brush);
          expect(beat.hits).toEqual([]);
          paintHit(beat, { tick: 0, drum }, a.brush);
          paintHit(beat, { tick: 0, drum }, b.brush);
          expect(valid(beat.hits), `${drum} ${a.id} then ${b.id}`).toBe(true);
        }
  });

  it('gives a hit only what its drum can take', () => {
    const brush: Brush = { technique: 'cross-stick', hand: 'L' };
    expect(brushFor('snare', brush)).toEqual(brush);
    expect(brushFor('hat', brush)).toEqual({ hand: 'L' });
    expect(brushFor('kick', brush)).toEqual({});
    // A plain tap on a drum the brush does not suit still removes its hit.
    const beat = empty();
    paintHit(beat, { tick: 0, drum: 'kick' }, brush);
    paintHit(beat, { tick: 0, drum: 'kick' }, brush);
    expect(beat.hits).toEqual([]);
  });

  it('adds to a hit without losing what it has', () => {
    const beat = empty();
    beat.hits = [{ tick: 0, drum: 'snare', stroke: 'flam', graceFrom: 'high', hand: 'R' }];
    paintHit(beat, { tick: 0, drum: 'snare' }, { mark: 'accent' });
    expect(beat.hits).toEqual([
      { tick: 0, drum: 'snare', stroke: 'flam', graceFrom: 'high', hand: 'R', mark: 'accent' },
    ]);
    paintHit(beat, { tick: 0, drum: 'snare' }, { stroke: 'buzz' });
    expect(beat.hits[0]).toEqual({
      tick: 0,
      drum: 'snare',
      stroke: 'buzz',
      hand: 'R',
      mark: 'accent',
    });
    // The other hat variant replaces it.
    beat.hits = [{ tick: 0, drum: 'hat', mark: 'accent' }];
    paintHit(beat, { tick: 0, drum: 'open' }, {});
    expect(beat.hits).toEqual([{ tick: 0, drum: 'open' }]);
  });

  it('never puts graces under both hands', () => {
    const beat = empty();
    for (const drum of ['snare', 'high'] as const)
      paintHit(beat, { tick: 0, drum }, { stroke: 'drag' });
    expect(beat.hits.map((h) => h.stroke)).toEqual([undefined, 'drag']);
    const hits: DrumHit[] = [
      { tick: 0, drum: 'high' },
      { tick: 0, drum: 'snare' },
    ];
    const [flams] = brushHits([{ hits, choose: () => true }], { stroke: 'flam' })!;
    expect(flams.filter((h) => h.stroke)).toHaveLength(1);
  });

  it('brushes a run of hits on, then off, and says when none can take it', () => {
    const hits: DrumHit[] = [
      { tick: 0, drum: 'snare' },
      { tick: 0, drum: 'kick' },
      { tick: 24, drum: 'snare', mark: 'accent' },
    ];
    const layers = (list: DrumHit[]) => [{ hits: list, choose: (h: DrumHit) => h.tick < 24 }];
    const accent: Brush = { mark: 'accent' };
    const [on] = brushHits(layers(hits), accent)!;
    expect(on.map((h) => h.mark)).toEqual(['accent', 'accent', 'accent']);
    const [off] = brushHits(layers(on), accent)!;
    expect(off.map((h) => h.mark)).toEqual([undefined, undefined, 'accent']);
    expect(brushHits(layers(hits), { technique: 'choke' })).toBeUndefined();
  });

  it('holds one choice of each sort and names them', () => {
    const brush = toggleBrush(toggleBrush({}, { mark: 'ghost' }), { stroke: 'drag' });
    expect(describeBrush(brush)).toBe('Ghost drag');
    expect(brushChoices(toggleBrush(brush, { mark: 'accent' })).map((c) => c.id)).toEqual([
      'accent',
      'drag',
    ]);
    expect(toggleBrush(brush, { stroke: 'drag' })).toEqual({ mark: 'ghost' });
    expect(toggleBrush({ technique: 'rimshot' }, { stroke: 'buzz' })).toEqual({ stroke: 'buzz' });
  });
});
