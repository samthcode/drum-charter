import { describe, expect, it } from 'vitest';
import { computeSystem } from '@/components/drum-stave';
import { symbols } from '@/components/music-symbols';
import { DrumSheetSchema } from './drum-schema';
import {
  barMeter,
  beatLengths,
  gridTick,
  newDrumSheet,
  polyrhythmsFit,
  toggleHit,
  validPolyrhythm,
  type Drum,
  type DrumHit,
  type DrumMeter,
  type DrumSheet,
  type Polyrhythm,
} from './drums';
import { spellSteps } from './polyrhythm-notation';
import type { Shape } from './print/display';
import { printLines, systemShapes } from './print/notation';
import { scoreLines } from './score-lines';

/*
 * No two signs of a polyrhythm may be drawn over each other. This fills in the real outlines
 * and looks for shared ink. It never checks where anything stands.
 */

type Kind =
  | 'head'
  | 'dot'
  | 'stem'
  | 'beam'
  | 'rest'
  | 'flag'
  | 'mark'
  | 'digit'
  | 'bracket'
  | 'tie'
  | 'metre';
type Ink = { kind: Kind; name: string; cells: () => Set<number>; box: number[]; middle: number };
type Point = [number, number];

const NAMES = new Map(Object.entries(symbols).map(([name, d]) => [d as string, name]));
const KINDS: [RegExp, Kind][] = [
  [/^(black|cross|open|diamond|triangle|slashed)$/, 'head'],
  [/^rest/, 'rest'],
  [/^(up|down)\d/, 'flag'],
  [/^t(\d|colon)$/, 'digit'],
  [/^(accent|marcato|marcatoBelow|closed|half)$/, 'mark'],
  [/^\d$/, 'metre'],
];

const outlines = new Map<string, Point[][]>();
/** The corners of an outline, with its curves cut into short lines. */
function outline(d: string) {
  const known = outlines.get(d);
  if (known) return known;
  const shapes: Point[][] = [];
  outlines.set(d, shapes);
  let at: Point = [0, 0];
  const curve = (points: Point[]) => {
    const from = at;
    for (let k = 1; k <= 6; k++) {
      let level = [from, ...points];
      while (level.length > 1)
        level = level.slice(1).map(([x, y], i) => {
          const [a, b] = level[i];
          return [a + ((x - a) * k) / 6, b + ((y - b) * k) / 6];
        });
      shapes.at(-1)!.push((at = level[0]));
    }
  };
  for (const [, command, rest] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
    const n = (rest.match(/-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g) ?? []).map(Number);
    const pairs = Array.from({ length: n.length >> 1 }, (_, i): Point => [n[2 * i], n[2 * i + 1]]);
    if (command === 'M') shapes.push([]);
    if (command === 'M' || command === 'L') for (at of pairs) shapes.at(-1)!.push(at);
    else if (command === 'H') shapes.at(-1)!.push((at = [n[0], at[1]]));
    else if (command === 'V') shapes.at(-1)!.push((at = [at[0], n[0]]));
    else if (command === 'v') shapes.at(-1)!.push((at = [at[0], at[1] + n[0]]));
    else if (command === 'C' || command === 'Q') {
      const size = command === 'C' ? 3 : 2;
      for (let i = 0; i < pairs.length; i += size) curve(pairs.slice(i, i + size));
    } else if (command !== 'Z') throw new Error(`Unknown path command ${command}`);
  }
  return shapes;
}
/** The half-unit squares inside some outlines. */
function filled(shapes: Point[][]) {
  const cells = new Set<number>();
  const ys = shapes.flat().map((p) => p[1]);
  for (let row = Math.floor(Math.min(...ys) * 2); row <= Math.max(...ys) * 2; row++) {
    const y = (row + 0.5) / 2;
    const edges: Point[] = [];
    for (const shape of shapes)
      shape.forEach(([ax, ay], i) => {
        const [bx, by] = shape[(i + 1) % shape.length];
        if (ay <= y !== by <= y)
          edges.push([ax + ((y - ay) / (by - ay)) * (bx - ax), by > ay ? 1 : -1]);
      });
    edges.sort((a, b) => a[0] - b[0]);
    edges.reduce((winding, [x, turn], i) => {
      if (winding)
        for (let c = Math.round(edges[i - 1][0] * 2); c < Math.round(x * 2); c++)
          cells.add(c * 10000 + row);
      return winding + turn;
    }, 0);
  }
  return cells;
}
const thick = ([ax, ay]: Point, [bx, by]: Point, width: number): Point[] => {
  const length = Math.hypot(bx - ax, by - ay) || 1;
  const [x, y] = [((ay - by) / length) * (width / 2), ((bx - ax) / length) * (width / 2)];
  return [
    [ax + x, ay + y],
    [bx + x, by + y],
    [bx - x, by - y],
    [ax - x, ay - y],
  ];
};
/** What each shape of a drawn line is, leaving out the stave, its clef and its barlines. */
function inkOf(shape: Shape): Ink[] {
  const ink = (kind: Kind, name: string, shapes: Point[][]): Ink[] => {
    const xs = shapes.flat().map((p) => p[0]);
    const ys = shapes.flat().map((p) => p[1]);
    const box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    // Filling in is slow, so it waits until the box of another sign touches this one.
    let found: Set<number> | undefined;
    const cells = () => (found ??= filled(shapes));
    return [{ kind, name, cells, box, middle: (box[0] + box[2]) / 2 }];
  };
  if (shape.kind === 'line') {
    if (shape.opacity) return [];
    const { x1, y1, x2, y2, width } = shape;
    const line = [thick([x1, y1], [x2, y2], width)];
    if (Math.abs(x1 - x2) < 0.01)
      return width > 1.05 && width <= 1.5 && y1 !== y2 ? ink('stem', 'stem', line) : [];
    return width === 5 ? ink('beam', 'beam', line) : [];
  }
  if (shape.kind === 'circle') {
    const { cx, cy, r } = shape;
    const round = Array.from({ length: 12 }, (_, i): Point => {
      const turn = (i * Math.PI) / 6;
      return [cx + r * Math.cos(turn), cy + r * Math.sin(turn)];
    });
    return ink('dot', 'dot', [round]);
  }
  const name = NAMES.get(shape.d) ?? '';
  const placed = outline(shape.d).map((points) =>
    points.map(([x, y]): Point => [shape.tx + shape.s * x, shape.ty + shape.s * y]),
  );
  if (shape.stroke && shape.stroke !== 1.4)
    return ink(
      'bracket',
      'bracket',
      placed.flatMap((points) =>
        points.slice(1).map((point, i) => thick(points[i], point, shape.stroke!)),
      ),
    );
  // The only filled shape without a name is a swell's tie, as no score here has a flam.
  const kind = name ? KINDS.find(([pattern]) => pattern.test(name))?.[1] : 'tie';
  return kind ? ink(kind, name, placed) : [];
}
/** Whether two signs that share ink belong together, as a notehead does with its own stem. */
function joined(a: Ink, b: Ink, shared: number) {
  const apart = Math.abs(a.middle - b.middle);
  const pair = [a.kind, b.kind].sort().join();
  // A chord's heads touch: one above the other, or either side of their stem.
  if (pair === 'head,head') return shared < 16 && (apart < 0.6 || Math.abs(apart - 12) < 0.6);
  // Otherwise a stem may only stand at the edge of a head.
  if (pair === 'head,stem') return shared < 5 || Math.abs(apart - 6) < 1.3;
  if (pair === 'flag,stem') return true;
  if (pair === 'flag,head') return shared < 16;
  if (pair === 'beam,beam') return true;
  if (pair === 'beam,stem') {
    const [beam, stem] = a.kind === 'beam' ? [a, b] : [b, a];
    const y = (beam.box[1] + beam.box[3]) / 2;
    return Math.min(Math.abs(stem.box[1] - y), Math.abs(stem.box[3] - y)) < 21;
  }
  // Two stems may run on from each other through a shared head.
  if (pair === 'stem,stem') return apart < 1;
  return pair === 'metre,metre' || (pair === 'digit,digit' && shared < 4);
}
/** Every line of a score, printed and on screen, and each of its bars in the editor. */
function engraved(sheet: DrumSheet) {
  const views = [
    ...printLines(sheet, 560, 'auto').map((stave) => ({ stave, editing: false })),
    ...scoreLines(sheet, 340, false).map((stave) => ({ stave, editing: false })),
    ...sheet.bars.map((bar, i) => ({
      stave: { ranges: [{ bar: i, from: 0, to: bar.length }], showMeter: true, width: 0 },
      editing: true,
    })),
  ];
  return views.map(({ stave, editing }) => {
    const meter = barMeter(sheet, stave.ranges[0].bar);
    return { stave, layout: computeSystem(sheet.bars, meter, stave, editing, false, sheet) };
  });
}
/** How many silences of a rhythm, or of the beats inside one, have no rest to show them. */
const lostRests = (sheet: DrumSheet) =>
  engraved(sheet)
    .flatMap(({ layout }) => layout.regions)
    .reduce((lost, { source, from, to, rests }) => {
      const silent = source.voices
        .flatMap((v) => v.events)
        .filter((e) => !e.hits.length && e.at >= from - 1e-6 && e.at < to - 1e-6);
      return lost + silent.length - rests.flatMap((r) => r.voices).length;
    }, 0);
/** Notes and rests that stand before something that sounds earlier. */
const misplaced = (sheet: DrumSheet) =>
  engraved(sheet)
    .flatMap(({ layout }) => layout.regions)
    .flatMap(({ columns, rests }) => {
      const drawn = [...columns, ...rests].sort((a, b) => a.at - b.at || a.x - b.x);
      return drawn.filter((d, i) =>
        drawn.slice(0, i).some((e) => e.at < d.at - 0.01 && e.x >= d.x),
      );
    });
function overlaps(sheet: DrumSheet) {
  return engraved(sheet).flatMap(({ stave, layout }) => {
    const near = (x: number) => layout.regions.some((r) => x > r.start - 25 && x < r.end - 6);
    const all = systemShapes(sheet, stave, layout).flatMap(inkOf);
    return all.flatMap((a, i) =>
      all.slice(i + 1).flatMap((b) => {
        if (a.box[0] > b.box[2] || b.box[0] > a.box[2]) return [];
        if (a.box[1] > b.box[3] || b.box[1] > a.box[3]) return [];
        if (!near((a.middle + b.middle) / 2)) return [];
        const shared = [...a.cells()].filter((cell) => b.cells().has(cell)).length;
        if (shared < 3 || joined(a, b, shared)) return [];
        return [`${a.name} on ${b.name} near ${Math.round(a.middle)}`];
      }),
    );
  });
}

function score(meter: DrumMeter, bars: number, polyrhythms: Polyrhythm[]): DrumSheet {
  const { bars: blank, ...sheet } = newDrumSheet(meter);
  return {
    ...sheet,
    bars: Array.from({ length: bars }, () => structuredClone(blank[0])),
    polyrhythms,
  };
}
const every = (steps: number, drum: Drum): DrumHit[] =>
  Array.from({ length: steps }, (_, tick) => ({ tick, drum }));
/** Kick and snare on alternate beats. */
function groove(sheet: DrumSheet) {
  sheet.bars
    .flat()
    .forEach((beat, i) => (beat.hits = [{ tick: 0, drum: i % 2 ? 'snare' : 'kick' }]));
  return sheet;
}

describe('how polyrhythms are engraved', () => {
  it('names a rhythm by its notes, not its beats', () => {
    const label = (steps: number, beats: number) =>
      spellSteps(steps, Array<number>(beats).fill(48)).label;
    expect(label(3, 4)).toBe('3:4');
    expect(label(5, 8)).toBe('5:8');
    // Within one beat a plain number says enough.
    expect(label(5, 1)).toBe('5');
    // An even division of the beats needs no bracket.
    expect(label(4, 4)).toBeUndefined();
    expect(label(8, 4)).toBeUndefined();
  });

  it('counts slow steps over an odd run of dotted beats in dotted beats', () => {
    const spelt = (steps: number, beats: number) => {
      const { value, dotted, label } = spellSteps(steps, Array<number>(beats).fill(72));
      return `${label} ${value}${dotted ? '.' : ''}`;
    };
    for (const steps of [2, 4, 5]) expect(spelt(steps, 3)).toBe(`${steps}:3 4.`);
    expect(spelt(7, 3)).toBe('7:9 8');
    // Two dotted beats hold three crotchets, and one beat keeps its plain duplet.
    expect(spelt(5, 2)).toBe('5:3 4');
    expect(spelt(2, 1)).toBe('2 8');
  });

  it('keeps slow steps in 9/8 clear, with their dots and rests', () => {
    for (const steps of [2, 4, 5])
      for (const drum of ['ride', 'high', 'snare', 'kick'] as const)
        for (const [beats, hits] of [
          [3, every(steps, drum)],
          [3, every(steps, drum).filter((h) => h.tick % 2)],
          [5, every(steps, drum)],
        ] as const) {
          const sheet = groove(score('9/8', 2, [{ bar: 0, beat: 0, beats, steps, hits }]));
          const name = `${steps} ${drum} over ${beats}, ${hits.length} notes`;
          expect(overlaps(sheet), name).toEqual([]);
          expect(lostRests(sheet), name).toBe(0);
        }
  });

  it('beams a rhythm by the beat only where it needs no number', () => {
    const beams = (meter: DrumMeter, beats: number, steps: number) => {
      const sheet = score(meter, 1, [
        { bar: 0, beat: 0, beats, steps, hits: every(steps, 'high') },
      ]);
      const { regions } = engraved(sheet).at(-1)!.layout;
      return regions.flatMap((r) => r.beams.map((b) => b.xs.length));
    };
    expect(beams('4/4', 4, 16)).toEqual([4, 4, 4, 4]);
    expect(beams('4/4', 4, 8)).toEqual([2, 2, 2, 2]);
    expect(beams('6/8', 2, 12)).toEqual([6, 6]);
    expect(beams('7/8', 3, 7)).toEqual([2, 2, 3]);
    expect(beams('4/4', 4, 9)).toEqual([9]);
  });

  it('draws nothing for a rhythm without notes', () => {
    const [stave] = scoreLines(groove(score('4/4', 1, [])), 340, false);
    const drawn = (polyrhythms: Polyrhythm[]) => {
      const sheet = groove(score('4/4', 1, polyrhythms));
      return systemShapes(
        sheet,
        stave,
        computeSystem(sheet.bars, '4/4', stave, false, false, sheet),
      );
    };
    expect(drawn([{ bar: 0, beat: 0, beats: 4, steps: 3, hits: [] }])).toEqual(drawn([]));
  });

  it('keeps every count over every length clear of the beats', () => {
    for (let steps = 2; steps <= 16; steps++)
      for (const [beat, beats] of [
        [0, 4],
        [1, 1],
        [1, 2],
        [2, 5],
      ]) {
        const sheet = groove(
          score('4/4', 2, [{ bar: 0, beat, beats, steps, hits: every(steps, 'high') }]),
        );
        expect(overlaps(sheet), `${steps} over ${beats} from beat ${beat + 1}`).toEqual([]);
      }
  });

  it('keeps two rhythms over the same beats clear of each other', () => {
    for (let a = 2; a <= 9; a++)
      for (let b = a + 1; b <= 9; b++) {
        const over = { bar: 0, beat: 0, beats: 4 };
        const sheet = groove(
          score('4/4', 1, [
            { ...over, steps: a, hits: every(a, 'ride') },
            { ...over, steps: b, hits: every(b, 'mid') },
          ]),
        );
        expect(overlaps(sheet), `${a} against ${b}`).toEqual([]);
      }
  });

  it('beams the same rhythm alike in every bar of a longer one', () => {
    const nine = { beat: 0, beats: 4, steps: 9, hits: every(9, 'hat') };
    const sheet = groove(
      score('4/4', 2, [
        { bar: 0, beat: 0, beats: 8, steps: 3, hits: every(3, 'floor') },
        { ...nine, bar: 0 },
        { ...nine, bar: 1 },
      ]),
    );
    const [stave] = scoreLines(sheet, 2000, false);
    const { regions } = computeSystem(sheet.bars, '4/4', stave, false, false, sheet);
    const beams = regions.flatMap((r) => r.beams);
    expect(beams.map((b) => b.events.length)).toEqual([9, 9]);
  });

  it('hangs each stem from the edge of the heads it shares', () => {
    // The ghost note is pushed aside by the hi-hat, and the lower stem has to follow it.
    const over = { bar: 0, beat: 0, beats: 2 };
    const cowbell = { tick: 0, drum: 'cowbell', mark: 'ghost' } as const;
    const sheet = score('2/4', 1, [
      { ...over, steps: 3, hits: [{ tick: 0, drum: 'hat', mark: 'accent' }, cowbell] },
      { ...over, steps: 5, hits: [cowbell, { tick: 0, drum: 'kick' }] },
    ]);
    expect(overlaps(sheet)).toEqual([]);
  });

  it('keeps the dot of a beat that shares its head, whichever way the stems point', () => {
    for (const steps of [4, 5, 7]) {
      const over = { bar: 0, beat: 0, beats: 2, steps };
      const drawn = (hits: DrumHit[]) => {
        const sheet = score('6/8', 1, [{ ...over, hits }]);
        for (const beat of sheet.bars[0]) beat.hits.push({ tick: 0, drum: 'snare' });
        const [stave] = scoreLines(sheet, 2000, false);
        const layout = computeSystem(sheet.bars, '6/8', stave, false, false, sheet);
        expect(overlaps(sheet)).toEqual([]);
        return systemShapes(sheet, stave, layout).filter((s) => s.kind === 'circle').length;
      };
      expect(drawn(every(steps, 'snare')), `${steps} steps`).toBe(2);
      expect(drawn(every(steps, 'kick')), `${steps} steps`).toBe(2);
    }
  });

  it('nudges notes for a flam rather than send its bar to another line', () => {
    const lines = (flam: boolean) => {
      const sheet = score('4/4', 2, []);
      for (const beat of sheet.bars.flat()) {
        beat.division = 2;
        for (const tick of [0, 24]) toggleHit(beat, { tick, drum: 'hat' });
      }
      const hits: DrumHit[] = Array.from({ length: 5 }, (_, tick) => ({ tick, drum: 'snare' }));
      if (flam) hits[2].stroke = 'flam';
      sheet.polyrhythms = [{ bar: 0, beat: 0, beats: 4, steps: 5, hits }];
      return printLines(sheet, 560, 'auto').length;
    };
    expect(lines(true)).toBe(lines(false));
  });

  it('draws every rest, whatever the beat after it opens with', () => {
    for (const steps of [3, 5, 7, 9])
      for (const beats of [1, 2])
        for (const stroke of ['flam', 'drag'] as const) {
          const hits = every(steps, 'hat').slice(0, -1);
          const sheet = score('4/4', 1, [{ bar: 0, beat: 0, beats, steps, hits }]);
          sheet.bars[0][beats].hits.push({ tick: 0, drum: 'snare', stroke });
          expect(lostRests(sheet), `${steps} over ${beats}, ${stroke}`).toBe(0);
          expect(overlaps(sheet), `${steps} over ${beats}, ${stroke}`).toEqual([]);
        }
  });

  it('keeps notes and rests in time order beside a crowded beat', () => {
    const sheet = score('4/4', 1, [
      { bar: 0, beat: 0, beats: 4, steps: 3, hits: every(3, 'ride') },
    ]);
    sheet.bars[0][0].division = 8;
    for (let i = 0; i < 8; i++) sheet.bars[0][0].hits.push({ tick: i * 6, drum: 'snare' });
    sheet.bars[0][2].hits.push({ tick: 0, drum: 'kick' });
    expect(misplaced(sheet)).toEqual([]);
    expect(lostRests(sheet)).toBe(0);
  });

  it('keeps the numbers off the staff', () => {
    for (const drum of ['ride', 'snare', 'kick'] as const)
      for (const [beats, steps] of [
        [1, 5],
        [2, 7],
        [4, 9],
      ]) {
        const sheet = score('4/4', 1, [
          { bar: 0, beat: 0, beats, steps, hits: every(steps, drum) },
        ]);
        for (const beat of sheet.bars[0]) {
          beat.division = 2;
          beat.hits.push({ tick: 0, drum: 'hat' }, { tick: 24, drum: 'hat' });
        }
        const struck = engraved(sheet)
          .flatMap(({ layout }) => layout.regions.flatMap((r) => r.brackets))
          .filter(({ y }) => y + 6 > 0 && y - 6 < 40);
        expect(struck, `${steps} over ${beats} on ${drum}`).toEqual([]);
      }
  });

  it('lifts a swell over a rhythm', () => {
    for (const from of [0, 1, 2])
      for (const drum of ['crash', 'ride'] as const) {
        const sheet = groove(
          score('4/4', 1, [{ bar: 0, beat: 0, beats: 4, steps: 3, hits: every(3, 'hat') }]),
        );
        for (const beat of [from, 3]) sheet.bars[0][beat].hits.push({ tick: 0, drum });
        const at = (beat: number) => ({ bar: 0, beat, tick: 0 });
        sheet.expressions = [{ kind: 'swell', drum, at: at(from), end: at(3) }];
        expect(DrumSheetSchema.safeParse(sheet).success).toBe(true);
        expect(overlaps(sheet), `${drum} from beat ${from + 1}`).toEqual([]);
      }
  });

  it('never beams across a barline, with or without a new time signature', () => {
    for (const meter of ['4/4', '3/4'] as const) {
      const sheet = groove({
        ...score('4/4', 2, [{ bar: 0, beat: 2, beats: 5, steps: 13, hits: every(13, 'ride') }]),
        meters: ['4/4', meter],
      });
      if (meter === '3/4') sheet.bars[1].pop();
      const [stave] = scoreLines(sheet, 2000, false);
      const { regions } = computeSystem(sheet.bars, '4/4', stave, false, false, sheet);
      const barline = 4 * 48;
      for (const { events } of regions.flatMap((r) => r.beams))
        expect(new Set(events.map((e) => (e as { at: number }).at < barline)).size).toBe(1);
      expect(overlaps(sheet)).toEqual([]);
    }
  });

  it('keeps arbitrary music clear', () => {
    let seed = 7;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const pick = <T>(all: readonly T[]) => all[Math.floor(random() * all.length)];
    const drums: Drum[] = ['ride', 'hat', 'crash', 'high', 'snare', 'floor', 'kick', 'pedal'];
    const play = (target: { hits: DrumHit[] }, tick: number) => {
      const mark = random() < 0.15 ? pick(['accent', 'ghost', 'marcato'] as const) : undefined;
      const drum = pick(drums);
      if (!target.hits.some((h) => h.tick === tick && h.drum === drum))
        toggleHit(target, { tick, drum, ...(mark && { mark }) });
    };
    let checked = 0;
    for (let i = 0; i < 90; i++) {
      const sheet = score(pick(['4/4', '3/4', '6/8', '9/8', '5/4', '7/8']), 1 + (i % 3), []);
      sheet.bars.forEach((bar) =>
        beatLengths(sheet.meter).forEach((length, beat) => {
          const division = pick(length === 72 ? [2, 3, 6] : [1, 2, 3, 4]);
          bar[beat].division = division;
          for (let step = 0; step < division; step++)
            if (random() < 0.5) play(bar[beat], gridTick(step, length, division));
        }),
      );
      for (let n = 0; n < 3; n++) {
        const steps = 2 + Math.floor(random() * 9);
        const rhythm: Polyrhythm = {
          bar: Math.floor(random() * sheet.bars.length),
          beat: Math.floor(random() * sheet.bars[0].length),
          beats: 1 + Math.floor(random() * 6),
          steps,
          hits: [],
        };
        for (let step = 0; step < steps; step++) if (random() < 0.8) play(rhythm, step);
        const next = { ...sheet, polyrhythms: [...sheet.polyrhythms!, rhythm] };
        if (validPolyrhythm(next, rhythm) && polyrhythmsFit(next))
          sheet.polyrhythms = next.polyrhythms;
      }
      if (!DrumSheetSchema.safeParse(sheet).success) continue;
      checked++;
      expect(overlaps(sheet), `score ${i}: ${JSON.stringify(sheet.polyrhythms)}`).toEqual([]);
      expect(lostRests(sheet), `score ${i}: ${JSON.stringify(sheet.polyrhythms)}`).toBe(0);
      expect(misplaced(sheet), `score ${i}: ${JSON.stringify(sheet.polyrhythms)}`).toEqual([]);
    }
    expect(checked).toBeGreaterThan(60);
    // About a hundred scores are drawn, which a busy machine can take a while over.
  }, 20_000);
});
