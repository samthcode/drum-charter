import { describe, expect, it } from 'vitest';
import { DRUMS, DYNAMICS, KIT, METRES, newDrumSheet, type DrumHit, type DrumSheet } from '../drums';
import { emptyBar } from '../drums';
import { DrumSheetSchema } from '../drum-schema';
import { loudnessFor } from './kits';
import { dynamicLevels, perform, VOICES, voiceOf, writtenTempo } from './performance';
import { randomFrom, realise } from './realise';

type Dynamic = (typeof DYNAMICS)[number];
const at = (bar: number, beat = 0, tick = 0) => ({ bar, beat, tick });
/** Bars of 4/4 with the given hits on each beat's grid. */
function score(...bars: { division?: number; hits?: DrumHit[] }[][]): DrumSheet {
  const sheet = newDrumSheet('4/4');
  sheet.bars = bars.map((bar) =>
    emptyBar('4/4').map((beat, i) => ({ ...beat, ...bar[i], hits: bar[i]?.hits ?? [] })),
  );
  return sheet;
}
const quarters = (n: number) =>
  Array.from({ length: n }, () =>
    Array.from({ length: 4 }, () => ({ division: 2, hits: [{ tick: 0, drum: 'snare' as const }] })),
  );
const times = (sheet: DrumSheet, options = {}) =>
  perform(sheet, { tempo: 60, ...options }).strokes.map((s) => +s.time.toFixed(4));

describe('timing', () => {
  it('places every grid exactly, including quintuplets and septuplets', () => {
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const hits = Array.from({ length: n }, (_, i) => ({
        tick: Math.round((i * 48) / n),
        drum: 'snare' as const,
      }));
      const played = perform(score([{ division: n, hits }]), { tempo: 60 }).strokes;
      played.forEach((s, i) => expect(s.time).toBeCloseTo(i / n, 9));
      expect(played).toHaveLength(n);
    }
  });

  it('gives every metre its full length and a click on each beat', () => {
    for (const meter of METRES) {
      const { duration, bars } = perform(newDrumSheet(meter), { tempo: 60 });
      const [top, bottom] = meter.split('/').map(Number);
      expect(duration).toBeCloseTo((top * 4) / bottom, 9);
      expect(bars[0].beats[0]).toEqual({ time: 0, weight: 0 });
    }
  });

  it('spaces polyrhythms evenly across a barline', () => {
    const sheet = score([], []);
    sheet.polyrhythms = [
      {
        bar: 0,
        beat: 2,
        beats: 4,
        steps: 5,
        hits: Array.from({ length: 5 }, (_, tick) => ({ tick, drum: 'cowbell' })),
      },
    ];
    expect(DrumSheetSchema.safeParse(sheet).success).toBe(true);
    expect(times(sheet)).toEqual([2, 2.8, 3.6, 4.4, 5.2]);
  });

  it('swings plain halves and leaves triplets alone', () => {
    const sheet = score([
      { division: 2, hits: [0, 24].map((tick) => ({ tick, drum: 'ride' })) },
      { division: 4, hits: [0, 12, 24, 36].map((tick) => ({ tick, drum: 'ride' })) },
      { division: 3, hits: [0, 16, 32].map((tick) => ({ tick, drum: 'ride' })) },
    ]);
    expect(times(sheet)[1]).toBe(0.5);
    sheet.expressions = [{ kind: 'feel', at: at(0), value: 'swing-8' }];
    const third = (n: number) => +(n / 6).toFixed(4);
    expect(times(sheet)).toEqual([0, 4, 6, 8, 10, 11, 12, 14, 16].map(third));
    sheet.expressions = [{ kind: 'feel', at: at(0), value: 'swing-16' }];
    expect(times(sheet).slice(0, 6)).toEqual([0, 3, 6, 8, 9, 11].map(third));
    expect(times(sheet, { feel: 'straight' })[1]).toBe(0.5);
    // A lighter swing leans less.
    expect(times(sheet, { feel: 'swing-8', swing: 0.6 })[1]).toBe(0.6);
  });

  it('follows repeats and endings in order', () => {
    const sheet = score(...quarters(4));
    sheet.passages = [
      {
        start: 0,
        end: 2,
        plays: 2,
        endings: [
          { bar: 1, passes: [1] },
          { bar: 2, passes: [2] },
        ],
      },
    ];
    const { bars, duration } = perform(sheet, { tempo: 60 });
    expect(bars.map((b) => [b.bar, b.pass])).toEqual([
      [0, 1],
      [1, 1],
      [0, 2],
      [2, 2],
      [3, 1],
    ]);
    expect(duration).toBeCloseTo(20);
    // A chosen range plays just those bars.
    expect(perform(sheet, { tempo: 60, range: [1, 2] }).bars.map((b) => b.bar)).toEqual([1, 2]);
  });

  it('ends a score marked to repeat almost for ever', () => {
    const sheet = score(...quarters(4));
    sheet.passages = [{ start: 0, end: 3, plays: 999 }];
    expect(perform(sheet, { tempo: 60 }).bars.length).toBeLessThanOrEqual(2000);
  });

  it('honours tempo marks, rit., a tempo and fermatas', () => {
    const sheet = score(...quarters(4));
    sheet.expressions = [
      { kind: 'tempo', at: at(0), bpm: 120, unit: 'quarter' },
      { kind: 'tempo', at: at(1), bpm: 60, unit: 'quarter' },
    ];
    expect(writtenTempo(sheet)).toBe(120);
    // The score's own tempo wins over the player's starting point.
    expect(perform(sheet, { tempo: 90 }).bars.map((b) => b.time)).toEqual([0, 2, 6, 10]);

    sheet.expressions = [
      { kind: 'rit', at: at(1), end: at(2) },
      { kind: 'tempo', at: at(2), bpm: 30, unit: 'quarter' },
      { kind: 'a-tempo', at: at(3) },
    ];
    const { bars, strokes } = perform(sheet, { tempo: 60 });
    const lengths = bars.map((b) => b.end - b.time);
    expect(lengths[0]).toBeCloseTo(4);
    // Slowing evenly from 60 to 30 over four beats takes 8 ln 2 seconds.
    expect(lengths[1]).toBeCloseTo(8 * Math.log(2));
    expect(lengths[2]).toBeCloseTo(8);
    expect(lengths[3]).toBeCloseTo(8);
    const gaps = strokes.slice(4, 8).map((s, i) => strokes[i + 5].time - s.time);
    expect(gaps).toEqual([...gaps].sort((a, b) => a - b));

    sheet.expressions = [{ kind: 'fermata', at: at(3, 3) }];
    const held = perform(sheet, { tempo: 60 });
    expect(held.duration).toBeCloseTo(17);
    expect(held.strokes.at(-1)!.time).toBeCloseTo(15);
  });

  it('holds a swung note from where it sounds', () => {
    const sheet = score([{ division: 2, hits: [0, 24].map((tick) => ({ tick, drum: 'ride' })) }]);
    sheet.expressions = [{ kind: 'feel', at: at(0), value: 'swing-8' }];
    const plain = times(sheet);
    sheet.expressions.push({ kind: 'fermata', at: at(0, 0, 24) });
    expect(times(sheet)).toEqual(plain);
    expect(perform(sheet, { tempo: 60 }).duration).toBeGreaterThan(4.5);
  });

  it('returns to the tempo that belongs to a repeated bar', () => {
    const sheet = score(...quarters(2));
    sheet.passages = [{ start: 0, end: 1, plays: 2 }];
    sheet.expressions = [{ kind: 'rit', at: at(1), end: at(1, 3) }];
    const [a, b, c, d] = perform(sheet, { tempo: 60 }).bars.map((x) => x.end - x.time);
    expect(b).toBeGreaterThan(a);
    expect([c, d]).toEqual([expect.closeTo(a), expect.closeTo(b)]);
  });
});

describe('strokes', () => {
  it('sounds every instrument and technique', () => {
    for (const drum of DRUMS) {
      const [stroke] = perform(score([{ hits: [{ tick: 0, drum }] }]), { tempo: 60 }).strokes;
      expect(VOICES, KIT[drum].name).toContain(stroke.voice);
      expect(stroke.voice).toBe(voiceOf(drum));
    }
    const sound = (hit: DrumHit) => perform(score([{ hits: [hit] }]), { tempo: 60 }).strokes[0];
    expect(sound({ tick: 0, drum: 'snare', technique: 'cross-stick' }).sound).toBe('cross');
    expect(sound({ tick: 0, drum: 'snare', technique: 'rimshot' }).sound).toBe('rimshot');
    expect(sound({ tick: 0, drum: 'hat', technique: 'half-open' }).sound).toBe('half');
    expect(sound({ tick: 0, drum: 'hat', technique: 'bark' })).toMatchObject({
      sound: 'open',
      damped: true,
    });
    expect(sound({ tick: 0, drum: 'crash', technique: 'choke' }).damped).toBe(true);
    expect(sound({ tick: 0, drum: 'pedal', technique: 'splash' }).sound).toBe('foot');
    expect(sound({ tick: 0, drum: 'snare', stroke: 'buzz' })).toMatchObject({
      sound: 'buzz',
      length: 1,
    });
  });

  it('keeps ghosts under plain notes under accents at every dynamic', () => {
    const marks = ['ghost', undefined, 'accent', 'marcato'] as const;
    for (const value of ['pp', 'p', 'mp', 'mf', 'f'] as const) {
      const sheet = score(marks.map((mark) => ({ hits: [{ tick: 0, drum: 'snare', mark }] })));
      sheet.expressions = [{ kind: 'dynamic', at: at(0), value }];
      const played = perform(sheet, { tempo: 60 }).strokes.map((s) => s.velocity);
      expect(played).toEqual([...new Set(played)].sort((a, b) => a - b));
    }
  });

  it('makes an accent plainly louder at every dynamic, on every drum', () => {
    const marks = [undefined, 'accent', 'marcato'] as const;
    for (const value of DYNAMICS)
      for (const drum of DRUMS) {
        const sheet = score(marks.map((mark) => ({ hits: [{ tick: 0, drum, mark }] })));
        sheet.expressions = [{ kind: 'dynamic', at: at(0), value }];
        const [plain, accent, marcato] = perform(sheet, { tempo: 60 }).strokes.flatMap((s) =>
          realise(s).map((h) => loudnessFor(h.voice, h.sound, h.velocity)),
        );
        expect(accent - plain, `${drum} ${value}`).toBeGreaterThan(3);
        expect(marcato - accent, `${drum} ${value}`).toBeGreaterThan(1);
      }
  });

  it('leads a hairpin to a dynamic written on the next beat or stroke', () => {
    const run = (from: Dynamic, to: Dynamic, kind: 'crescendo' | 'diminuendo') => {
      const sheet = score(...quarters(2));
      sheet.expressions = [
        { kind: 'dynamic', at: at(0), value: from },
        { kind, at: at(0), end: at(0, 3, 24) },
        { kind: 'dynamic', at: at(1), value: to },
      ];
      const level = dynamicLevels(sheet);
      return [level(0), level(3 * 48 + 24), level(4 * 48)];
    };
    for (const [from, to, kind] of [
      ['p', 'ff', 'crescendo'],
      ['f', 'ff', 'crescendo'],
      ['f', 'mf', 'diminuendo'],
    ] as const) {
      const [start, end, next] = run(from, to, kind);
      expect(start).not.toBe(end);
      expect(end).toBe(next);
    }
    // A sudden drop after a crescendo is a surprise, not where it was going.
    const [start, end, next] = run('mf', 'p', 'crescendo');
    expect(end).toBeGreaterThan(start);
    expect(next).toBeLessThan(start);
  });

  it('ramps through hairpins to the dynamic they lead to', () => {
    const sheet = score(...quarters(3));
    sheet.expressions = [
      { kind: 'dynamic', at: at(0), value: 'p' },
      { kind: 'crescendo', at: at(0), end: at(2) },
      { kind: 'dynamic', at: at(2), value: 'ff' },
    ];
    const level = dynamicLevels(sheet);
    const steps = Array.from({ length: 9 }, (_, i) => level(i * 48));
    steps.slice(1).forEach((n, i) => expect(n).toBeGreaterThan(steps[i]));
    expect(level(12 * 48 - 1)).toBe(level(8 * 48));
    // With nowhere written to go, it still moves and then holds.
    sheet.expressions = [{ kind: 'diminuendo', at: at(0), end: at(1) }];
    const down = dynamicLevels(sheet);
    expect(down(192)).toBeLessThan(down(96));
    expect(down(96)).toBeLessThan(down(0));
    expect(down(400)).toBe(down(192));
  });

  it('rolls a swell up to the cymbal it ends on', () => {
    const sheet = score(
      [{ hits: [{ tick: 0, drum: 'crash' }] }],
      [{ hits: [{ tick: 0, drum: 'crash', mark: 'accent' }] }],
    );
    sheet.expressions = [{ kind: 'swell', drum: 'crash', at: at(0), end: at(1) }];
    const [roll, end] = perform(sheet, { tempo: 60 }).strokes;
    expect(roll).toMatchObject({ sound: 'swell', length: 4 });
    expect(end).toMatchObject({ sound: 'hit', time: 4 });
    const hits = realise(roll, { humanise: 0.5, random: randomFrom(1) });
    expect(hits.length).toBeGreaterThan(40);
    expect(Math.max(...hits.map((h) => h.offset))).toBeLessThan(4);
    const mean = (list: typeof hits) => list.reduce((sum, h) => sum + h.velocity, 0) / list.length;
    const third = Math.floor(hits.length / 3);
    const [a, b, c] = [0, 1, 2].map((i) => mean(hits.slice(i * third, (i + 1) * third)));
    expect(a).toBeLessThan(b);
    expect(b).toBeLessThan(c);
    // Slower playing makes a longer roll, not a slower one.
    expect(realise(roll, { rate: 0.5 }).length).toBeGreaterThan(hits.length * 1.8);
  });
});

describe('realise', () => {
  const stroke = (hit: DrumHit) => perform(score([{ hits: [hit] }]), { tempo: 60 }).strokes[0];
  it('plays graces before the beat, on their own drum and quieter, at any speed', () => {
    const drag = stroke({ tick: 0, drum: 'high', stroke: 'drag', graceFrom: 'snare' });
    for (const rate of [0.5, 1, 1.5]) {
      const hits = realise(drag, { rate });
      expect(hits.map((h) => h.voice)).toEqual(['snare', 'snare', 'high']);
      expect(hits[0].offset).toBeGreaterThan(-0.12);
      expect(hits[0].offset).toBeLessThan(hits[1].offset);
      expect(hits[2].offset).toBe(0);
      expect(hits[1].velocity).toBeLessThan(hits[2].velocity / 2);
    }
  });
  it('bounces a buzz stroke when the kit has no recording of one', () => {
    const buzz = stroke({ tick: 0, drum: 'snare', stroke: 'buzz' });
    const hits = realise(buzz, { has: () => false });
    expect(hits.length).toBeGreaterThan(8);
    expect(hits.at(-1)!.velocity).toBeLessThan(hits[0].velocity);
    expect(realise(buzz, { has: () => true })).toHaveLength(1);
  });
  it('is exact without humanising, and repeatable and close with it', () => {
    const hat = stroke({ tick: 0, drum: 'hat' });
    expect(realise(hat)).toEqual([
      { offset: 0, voice: 'hat', sound: 'hit', velocity: hat.velocity, exact: true },
    ]);
    const loose = (seed: number) => realise(hat, { humanise: 1, random: randomFrom(seed) })[0];
    expect(loose(3)).toEqual(loose(3));
    for (let seed = 0; seed < 200; seed++) expect(Math.abs(loose(seed).offset)).toBeLessThan(0.012);
    expect(loose(1).offset).not.toBe(loose(2).offset);
  });
});
