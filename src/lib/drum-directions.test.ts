import { describe, expect, it } from 'vitest';
import { symbols } from '@/components/music-symbols';
import { computeSystem } from '@/components/drum-stave';
import { DrumSheetSchema } from './drum-schema';
import {
  KIT,
  canLink,
  emptyBar,
  sameScore,
  scoreRange,
  shiftBars,
  syncMusic,
  type DrumSheet,
  type DrumHit,
} from './drums';
import { paintHit } from './drum-brush';
import { chordLayout, footShift, measureBeats } from './drum-notation';
import { scoreLines } from './score-lines';
import { engraveSheet, printLines, systemShapes } from './print/notation';
import { measure } from './print/fonts';
import { drumTab, repeatedBars } from './print/text';

function study(n: number): DrumSheet {
  return {
    id: 'study',
    revision: 1,
    meter: '4/4',
    bars: Array.from({ length: n }, () => {
      const bar = emptyBar('4/4');
      bar[0].hits.push({ tick: 0, drum: 'snare' });
      return bar;
    }),
  };
}
function render(sheet: DrumSheet, perLine: number) {
  return printLines(sheet, 1200, perLine).map((line) => {
    const layout = computeSystem(sheet.bars, sheet.meter, line, false, false, sheet);
    const shapes = systemShapes(sheet, line, layout);
    return { shapes, layout, paths: shapes.flatMap((s) => (s.kind === 'path' ? [s.d] : [])) };
  });
}
const at = (bar: number, beat = 0, tick = 0) => ({ bar, beat, tick });

describe('written music and linked passages', () => {
  it('follows adjacent music, keeps a written exception and detaches only the interrupted link', () => {
    const s = study(4);
    s.signs = [
      { bar: 1, kind: 'written' },
      { bar: 2, kind: 'one' },
      { bar: 3, kind: 'one' },
    ];
    expect([...repeatedBars(s, false)]).toEqual([2, 3]);
    expect([...repeatedBars(s)]).toEqual([2, 3]);
    s.bars[1][0].hits[0].stroke = 'drag';
    syncMusic(s);
    expect(s.bars[3]).toEqual(s.bars[1]);
    expect(drumTab(s, false)).toContain('×3');
    expect(render(s, 4)[0].paths.filter((d) => d === symbols.repeat1Bar)).toHaveLength(2);
    shiftBars(s, 2, 1);
    s.bars.splice(2, 0, emptyBar('4/4'));
    syncMusic(s);
    expect(canLink(s, 3, 1)).toBe(true);
    expect([...repeatedBars(s, true)]).toEqual([4]);
    expect(s.signs).toEqual([
      { bar: 1, kind: 'written' },
      { bar: 4, kind: 'one' },
    ]);
    expect(s.bars[3][0].hits[0].stroke).toBe('drag');
    expect(DrumSheetSchema.parse(s)).toEqual(s);
  });
  it('allows explicit links after empty bars or source-bar hairpins, while blocking hairpins on the repeat bar', () => {
    const empty = study(2);
    empty.bars[0] = emptyBar('4/4');
    empty.bars[1] = emptyBar('4/4');
    expect([...repeatedBars(empty, true)]).toEqual([]);
    expect(canLink(empty, 1, 1)).toBe(true);
    empty.signs = [{ bar: 1, kind: 'one' }];
    expect(DrumSheetSchema.safeParse(empty).success).toBe(true);

    const crescendo = study(2);
    crescendo.expressions = [{ kind: 'crescendo', at: at(0, 0), end: at(0, 3) }];
    expect(canLink(crescendo, 1, 1)).toBe(true);
    crescendo.signs = [{ bar: 1, kind: 'one' }];
    expect(DrumSheetSchema.safeParse(crescendo).success).toBe(true);

    const spanning = study(2);
    spanning.expressions = [{ kind: 'crescendo', at: at(0, 0), end: at(1, 3) }];
    expect(canLink(spanning, 1, 1)).toBe(false);
  });
  it('centres a linked bar independently of its source grace and keeps it at a system start', () => {
    const s = study(2);
    s.bars[0][0].hits[0].stroke = 'drag';
    s.signs = [{ bar: 1, kind: 'one' }];
    syncMusic(s);
    const { layout, shapes } = render(s, 2)[0];
    const sign = shapes.find((v) => v.kind === 'path' && v.d === symbols.repeat1Bar);
    if (sign?.kind !== 'path') throw Error('Missing sign');
    const bar = layout.parts[1];
    expect(sign.tx - (bar.layouts[0].start - bar.lead)).toBeCloseTo(layout.width - sign.tx);
    expect(render(s, 1)[1].paths).toContain(symbols.repeat1Bar);
    expect(render(scoreRange(s, 1, 2), 1)[0].paths).not.toContain(symbols.repeat1Bar);
  });
  it('keeps a paired sign over its shared seam across reader and print line breaks', () => {
    const s = study(4);
    s.signs = [{ bar: 2, kind: 'two' }];
    const { shapes, paths } = render(s, 4)[0];
    expect(paths.filter((d) => d === symbols.repeat2Bars)).toHaveLength(1);
    const pair = shapes.find((s) => s.kind === 'path' && s.d === symbols.repeat2Bars);
    if (pair?.kind !== 'path') throw Error('Missing paired sign');
    expect(paths).toContain(symbols.label2);
    expect(
      shapes.some(
        (s) =>
          s.kind === 'line' &&
          s.x1 === pair.tx &&
          s.x2 === pair.tx &&
          s.y1 < pair.ty &&
          s.y2 > pair.ty,
      ),
    ).toBe(true);
    for (const n of [1, 2, 3])
      expect(
        render(s, n)
          .flatMap((l) => l.paths)
          .filter((d) => d === symbols.repeat2Bars),
      ).toHaveLength(1);
    for (const large of [true, false])
      for (const width of [260, 310, 560, 1150]) {
        const lines = scoreLines(s, width, large);
        const pairLine = lines.find((l) => l.ranges.some((r) => r.bar === 2))!;
        expect(pairLine.ranges.map((r) => r.bar)).toContain(3);
        expect(
          systemShapes(s, pairLine, computeSystem(s.bars, s.meter, pairLine, false, false, s)).some(
            (v) => v.kind === 'path' && v.d === symbols.repeat2Bars,
          ),
        ).toBe(true);
      }
    expect(scoreRange(s, 1, 4).signs).toEqual([]);
    s.bars[3][0].hits = [];
    expect(DrumSheetSchema.safeParse(s).success).toBe(false);
  });
  it.each([
    { bars: 8, perLine: 4 },
    { bars: 6, perLine: 4 },
    { bars: 4, perLine: 3 },
  ])('centres a run of $bars bars across systems of $perLine', ({ bars, perLine }) => {
    const s = study(bars);
    s.signs = Array.from({ length: bars - 1 }, (_, i) => ({ bar: i + 1, kind: 'one' }));
    s.passages = [{ start: 0, end: bars - 1, plays: 3 }];
    const options = {
      width: 840,
      space: 9,
      perLine,
      simile: false,
      barNumbers: 'none',
      face: 'edwin-r',
      italic: 'edwin-i',
      ink: 'black',
      sub: 'grey',
    } as const;
    const lines = engraveSheet(s, options);
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      const labels = line.items.filter((i) => i.kind === 'text');
      const music = line.items.find((i) => i.kind === 'music')!;
      const signs = music.shapes.flatMap((v) =>
        v.kind === 'path' && v.d === symbols.repeat1Bar ? [v.tx * music.scale] : [],
      );
      expect(labels).toHaveLength(signs.length);
      labels.forEach((v, i) => {
        expect(v.text).toBe(String(Math.max(1, line.firstBar) + i + 1));
        expect(v.x + measure(v.text, v.face, v.size) / 2).toBeCloseTo(signs[i]);
      });
    }
    // Automatic shortening writes the source again at each system start.
    const automatic = engraveSheet(study(bars), { ...options, simile: true });
    for (const line of automatic) {
      const labels = line.items.filter((i) => i.kind === 'text');
      const full = Math.min(perLine, bars - line.firstBar) === 4;
      expect(labels.map((v) => v.text)).toEqual(full ? ['2', '3', '4'] : []);
    }
  });
  it('keeps adjacent ranges separate, counts total plays, and rebases complete excerpts', () => {
    const s = study(5);
    s.passages = [
      { start: 1, end: 2, plays: 4 },
      { start: 3, end: 4, plays: 2 },
    ];
    expect(sameScore(s, study(5))).toBe(false);
    expect(canLink(s, 3, 1)).toBe(false);
    const range = scoreRange(s, 1, 4);
    expect(range.passages).toEqual([{ start: 0, end: 1, plays: 4 }]);
    const paths = render(s, 3).flatMap((line) => line.paths);
    expect(paths.filter((d) => d === symbols.repeatDots)).toHaveLength(4);
    expect(paths).toContain(symbols.label4);
    expect(paths).not.toContain(symbols.label2);
    shiftBars(s, 1, -1);
    s.bars.splice(1, 1);
    expect(s.passages[0]).toEqual({ start: 1, end: 1, plays: 4 });
    expect(DrumSheetSchema.safeParse(s).success).toBe(true);
    s.passages[1].start = 1;
    expect(DrumSheetSchema.safeParse(s).success).toBe(false);
  });
});

describe('engraved drum directions', () => {
  it('bows grace curves symmetrically across the kit, including ghosted drags', () => {
    const drums = ['high', 'mid', 'snare', 'floor', 'floor2'] as const;
    for (const graceFrom of drums)
      for (const drum of drums)
        for (const stroke of ['flam', 'drag'] as const)
          for (const mark of [undefined, 'ghost'] as const) {
            const s = study(1);
            s.bars[0][0].hits = [{ tick: 0, drum, stroke, mark, graceFrom }];
            const arc = render(s, 1)[0].paths.find((d) =>
              /^M[-\d.e ]+ C[-\d.e ]+ C[-\d.e ]+Z$/.test(d),
            );
            expect(arc, [graceFrom, drum, stroke, mark].join(' ')).toBeDefined();
            const [x, y, x1, y1, x2, y2, end, finish] = arc!
              .split(/[MCZ ]+/)
              .slice(1)
              .map(Number);
            const side = (u: number, v: number) => (end - x) * (v - y) - (finish - y) * (u - x);
            expect(side(x1, y1)).toBeCloseTo(side(x2, y2));
            expect
              .soft(Math.sign(side(x1, y1)), [graceFrom, drum, stroke, mark].join(' '))
              .toBe(KIT[graceFrom].y - KIT[drum].y >= 1 ? -1 : 1);
          }
  });
  it('uses a circled cross for China and centres every buzz between the top lines', () => {
    const s = study(1);
    const buzz: DrumHit = { tick: 0, drum: 'snare', stroke: 'buzz' };
    s.bars[0][0].hits = [buzz];
    s.bars[0][1].hits = [
      { tick: 0, drum: 'china' },
      buzz,
      { tick: 24, drum: 'snare', stroke: 'buzz' },
    ];
    const { shapes, paths, layout } = render(s, 1)[0];
    expect(paths).toContain(symbols.open);
    const lines = shapes.flatMap((v) =>
      v.kind === 'line' && v.x2 - v.x1 > layout.width / 2 ? [v.y1] : [],
    );
    const marks = shapes.flatMap((v) => (v.kind === 'path' && v.d === symbols.buzz ? [v.ty] : []));
    expect(marks).toHaveLength(3);
    for (const y of marks) expect(y - lines[0]).toBeCloseTo(lines[1] - y);
  });
  it('separates physical unisons, seconds and the opposing foot stem', () => {
    const s = study(1),
      b = s.bars[0][0];
    b.hits = [];
    for (const drum of [
      'cowbell',
      'high',
      'crash2',
      'splash',
      'floor2',
      'kick',
      'ride',
      'bell',
    ] as const)
      paintHit(b, { drum, tick: 0 }, {});
    expect(b.hits).toHaveLength(7);
    expect(b.hits.some((h) => h.drum === 'ride')).toBe(false);
    expect(footShift(b.hits)).toBeGreaterThan(0);
    const feet = chordLayout(
      (['kick', 'kick2', 'pedal'] as const).map((drum) => ({ tick: 0, drum })),
      true,
    );
    expect(new Set(feet.map((h) => h.offset)).size).toBe(2);
    const chord = chordLayout(b.hits, false);
    for (const a of chord)
      for (const other of chord)
        if (a !== other && Math.abs(a.y - other.y) < 10) expect(a.offset).not.toBe(other.offset);
    expect(DrumSheetSchema.parse(s)).toEqual(s);
  });
  it('retains legacy chords, while new strokes belong to one hand and survive a text export', () => {
    const s = study(1),
      b = s.bars[0][0];
    b.hits = [
      { drum: 'high', tick: 0, mark: 'flam' },
      { drum: 'snare', tick: 0, mark: 'flam' },
    ];
    expect(DrumSheetSchema.parse(s)).toEqual(s);
    paintHit(b, { drum: 'high', tick: 0 }, { mark: 'accent' });
    expect(b.hits[0]).toMatchObject({ stroke: 'flam', mark: 'accent' });
    expect(DrumSheetSchema.parse(s)).toEqual(s);
    const drag: DrumHit = {
      drum: 'snare',
      tick: 0,
      mark: 'ghost',
      stroke: 'drag',
      graceFrom: 'floor2',
      hand: 'L',
    };
    b.hits[1] = drag;
    expect(DrumSheetSchema.safeParse(s).success).toBe(false);
    b.hits = [drag];
    expect(DrumSheetSchema.parse(s)).toEqual(s);
    expect(drumTab(s)).toContain('ghost drag from Floor 2 L');
    expect(render(s, 1)[0].paths).toContain(symbols.labelL);
  });
  it('keeps buzzes on the shared hand stem through forward and backward beam hooks', () => {
    const s = study(1);
    s.bars[0][0].hits = [
      { tick: 0, drum: 'hat' },
      { tick: 0, drum: 'snare', stroke: 'buzz' },
      { tick: 12, drum: 'hat' },
      { tick: 36, drum: 'hat' },
      { tick: 36, drum: 'snare', stroke: 'buzz' },
    ];
    const { shapes } = render(s, 1)[0];
    const heads = (d: string) =>
      shapes.flatMap((s) => (s.kind === 'path' && s.d === d ? [s.tx] : []));
    const [first, next] = heads(symbols.cross);
    const [z] = heads(symbols.buzz);
    expect(z).toBeGreaterThan(first);
    expect(z).toBeLessThan(next);
    const stems = shapes.filter(
      (s) => s.kind === 'line' && s.x1 === s.x2 && s.y2 < s.y1 && s.x1 > first && s.x1 < next,
    );
    expect(stems).toHaveLength(1);
    expect(heads(symbols.black)).toEqual([first, heads(symbols.cross).at(-1)]);
    expect(stems.some((s) => s.kind === 'line' && s.x1 === z)).toBe(true);
    // The hooks reach the same stem as the Z.
    for (const stem of heads(symbols.buzz)) {
      const beams = shapes.filter(
        (s) =>
          s.kind === 'line' &&
          s.y1 === s.y2 &&
          s.y1 < 0 &&
          Math.min(s.x1, s.x2) <= stem &&
          Math.max(s.x1, s.x2) >= stem,
      );
      expect(beams).toHaveLength(2);
    }
  });
  it('moves the Z without changing the chord, even with ghost brackets, seconds or a swell', () => {
    const others = [
      'hat',
      'open',
      'ride',
      'bell',
      'crash',
      'china',
      'splash',
      'high',
      'mid',
      'cowbell',
      'floor',
      'floor2',
    ] as const;
    for (const drum of others)
      for (const mark of [undefined, 'ghost', 'accent'] as const) {
        const s = study(1);
        const snare: DrumHit = { drum: 'snare', tick: 0, mark };
        s.bars[0][0].hits = [snare, { tick: 0, drum }, { tick: 0, drum: 'kick' }];
        if (drum === 'crash') {
          s.bars[0][1].hits = [{ drum, tick: 0 }];
          s.expressions = [{ kind: 'swell', drum, at: at(0), end: at(0, 1) }];
        }
        const plain = render(s, 1)[0].shapes;
        snare.stroke = 'buzz';
        const buzz = render(s, 1)[0].shapes;
        const glyphs = new Set<string>([symbols.black, symbols[KIT[drum].head]]);
        const relative = (ink: typeof plain) => {
          const points = ink.flatMap((h) =>
            h.kind === 'path' && glyphs.has(h.d) ? [[h.tx, h.ty]] : [],
          );
          // Compare the three simultaneous heads, excluding a later release.
          expect(points.length).toBeGreaterThanOrEqual(3);
          return points.slice(0, 3).map(([x, y]) => [x - points[0][0], y]);
        };
        expect(relative(buzz)).toEqual(relative(plain));
        const z = buzz.find((h) => h.kind === 'path' && h.d === symbols.buzz);
        if (z?.kind !== 'path') throw Error('Missing buzz');
        const lines = buzz.flatMap((h) =>
          h.kind === 'line' && h.y1 === h.y2 && h.opacity !== undefined ? [h.y1] : [],
        );
        const space = lines[1] - lines[0];
        const slot = (lines[0] - z.ty) / space + 0.5;
        expect(slot).toBeCloseTo(Math.round(slot));
        expect(
          buzz.some(
            (h) =>
              h.kind === 'line' && h.x1 === z.tx && h.x2 === z.tx && h.y1 > z.ty && h.y2 < z.ty,
          ),
        ).toBe(true);
        if (mark === 'ghost' || ['ride', 'open', 'mid', 'high', 'bell', 'cowbell'].includes(drum))
          expect(z.ty).toBeLessThan(lines[0]);
        if (drum === 'crash')
          expect(
            buzz.some(
              (h) => h.kind === 'path' && h.d === symbols.roll && h.tx === z.tx && h.ty < z.ty,
            ),
          ).toBe(true);
      }
  });
  it('does not draw a slur through the hand stem to reach a displaced second', () => {
    const s = study(1);
    s.bars[0][0].hits.push({ tick: 0, drum: 'mid', stroke: 'flam', graceFrom: 'floor2' });
    const { paths } = render(s, 1)[0];
    expect(paths).toContain(symbols.up8);
    expect(paths.some((d) => /^M[-\d.e ]+ C[-\d.e ]+ C[-\d.e ]+Z$/.test(d))).toBe(false);
  });
  it('keeps a tied release plain and carries separately drawn volume and tie spans across systems', () => {
    const s = study(2);
    s.bars[0][3].hits = [{ tick: 0, drum: 'crash' }];
    s.bars[1][0].hits = [{ tick: 0, drum: 'crash', technique: 'choke' }];
    s.expressions = [
      { kind: 'swell', drum: 'crash', at: at(0, 3), end: at(1) },
      { kind: 'crescendo', at: at(0, 3), end: at(1) },
      { kind: 'dynamic', at: at(0, 3), value: 'pp' },
      { kind: 'dynamic', at: at(1), value: 'ff' },
    ];
    expect(DrumSheetSchema.parse(s)).toEqual(s);
    const [first, last] = render(s, 1);
    expect(first.paths).toContain(symbols.roll);
    expect(last.paths).not.toContain(symbols.roll);
    expect(last.paths).toContain(symbols.labelchoke);
    expect(first.paths).toContain(symbols.pp);
    expect(last.paths).toContain(symbols.ff);
    for (const line of [first, last]) {
      expect(line.paths.some((d) => /^M.* C.* C.*Z$/.test(d))).toBe(true);
    }
    const wedge = (line: typeof first) =>
      line.shapes.flatMap((s) =>
        s.kind === 'line' && s.y1 > 40 && s.y2 > 40 && s.x2 > s.x1 && s.y1 !== s.y2 ? [s.x1] : [],
      );
    expect(wedge(first)).toHaveLength(2);
    expect(wedge(last)).toHaveLength(0);
    s.expressions[1] = { kind: 'crescendo', at: at(0, 3), end: at(1, 2) };
    const continued = render(s, 1)[1];
    const clef = continued.shapes.find((s) => s.kind === 'path' && s.d === symbols.clef);
    if (clef?.kind !== 'path') throw Error('Missing clef');
    expect(wedge(continued).length).toBeGreaterThanOrEqual(2);
    expect(Math.min(...wedge(continued))).toBeGreaterThan(clef.tx);
    s.bars[1][0].hits = [];
    syncMusic(s);
    expect(s.expressions.some((e) => e.kind === 'swell')).toBe(false);
  });
  it('makes room for dense drag groups and dynamic endpoints before breaking systems', () => {
    const s = study(1);
    for (const b of s.bars[0]) {
      b.division = 8;
      b.hits = Array.from({ length: 8 }, (_, i) => ({
        drum: 'snare',
        tick: 6 * i,
        stroke: 'drag',
        mark: 'ghost',
        graceFrom: 'high',
      }));
    }
    const measured = measureBeats({ beats: s.bars[0], lengths: [48, 48, 48, 48] });
    for (const l of measured)
      for (const [i, a] of l.steps.slice(1).entries()) {
        const previous = l.steps[i];
        expect(l.width * (l.place(a.at) - l.place(previous.at))).toBeGreaterThan(
          previous.right + a.left,
        );
      }
    for (const line of scoreLines(s, 360, true)) {
      const layout = computeSystem(s.bars, s.meter, line, false, false, s);
      for (const shape of systemShapes(s, line, layout)) {
        if (shape.kind !== 'path') continue;
        expect(shape.d).not.toMatch(/NaN|Infinity/);
        expect(shape.tx).toBeGreaterThanOrEqual(0);
        expect(shape.tx).toBeLessThan(layout.width);
        expect(shape.ty).toBeGreaterThan(-layout.above);
        expect(shape.ty).toBeLessThan(layout.height - layout.above);
      }
    }
  });
});
