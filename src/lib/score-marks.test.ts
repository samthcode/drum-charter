import { describe, expect, it } from 'vitest';
import { computeSystem } from '@/components/drum-stave';
import { DrumSheetSchema } from './drum-schema';
import {
  barMeter,
  conflicts,
  emptyBar,
  FEELS,
  gridTicks,
  beatLengths,
  groupings,
  grouped,
  METRES,
  newDrumSheet,
  setMeters,
  signatureOf,
  validExpression,
  type DrumHit,
  type DrumMeter,
  type DrumSheet,
  type Ending,
  type Expression,
} from './drums';
import { inkOf, sharedInk } from './engraved-ink';
import { printLines, systemShapes } from './print/notation';
import { lettering } from './score-lettering';
import { scoreLines } from './score-lines';

/** The room the editor gives a step and a card. */
const ROOM = { step: 32, card: 280 };

/** Numbers that are the same on every run. */
function dice(seed: number) {
  let state = seed;
  const next = () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
  return {
    chance: (p: number) => next() < p,
    pick: <T>(list: readonly T[]) => list[Math.floor(next() * list.length)],
    upTo: (n: number) => Math.floor(next() * n),
  };
}
const TEXTS = ['Fill', 'Half-time', 'Stop', 'build to the chorus', 'à la New Orleans, very loose'];
/** A crowded score: accents, stickings, tuplets, dynamics and rhythms under every kind of mark. */
function crowded(seed: number): DrumSheet {
  const { chance, pick, upTo } = dice(seed);
  const signature = pick(METRES);
  const meter = grouped(signature, pick(['', ...groupings(signature)]));
  const count = 3 + upTo(3);
  const sheet = newDrumSheet(signature);
  const meters: DrumMeter[] = Array.from({ length: count }, () =>
    chance(0.2) ? pick(['3/8', '10/8 2+3+2+3', '7/4']) : meter,
  );
  sheet.bars = meters.map((m) =>
    emptyBar(m).map((beat, b) => {
      if (chance(0.15)) return beat;
      if (beatLengths(m)[b] === 48) beat.division = pick([1, 2, 3, 4, 6]);
      for (const tick of gridTicks(beat, beatLengths(m)[b])) {
        const hit: DrumHit = { tick, drum: pick(['hat', 'crash', 'ride']) };
        if (chance(0.8)) beat.hits.push(hit);
        if (chance(0.2)) hit.mark = pick(['accent', 'marcato']);
        if (chance(0.2)) hit.hand = pick(['L', 'R']);
        if (chance(0.05) && hit.drum === 'crash') hit.technique = 'choke';
        if (chance(0.2)) beat.hits.push({ tick, drum: 'snare', mark: 'accent' });
        if (chance(0.3)) beat.hits.push({ tick, drum: pick(['kick', 'pedal']) });
      }
      return beat;
    }),
  );
  setMeters(sheet, meters);
  if (chance(0.3) && sheet.bars[0].length > 1)
    sheet.polyrhythms = [
      {
        bar: 0,
        beat: 0,
        beats: 2,
        steps: 5,
        hits: [0, 1, 2, 3, 4].map((tick) => ({ tick, drum: 'cowbell' })),
      },
    ];
  if (chance(0.7)) {
    const endings: Ending[] = [
      { bar: count - 2, passes: [1, 2] },
      { bar: count - 1, passes: [3] },
    ];
    sheet.passages = [{ start: 0, end: count - 1, plays: 3, ...(chance(0.7) ? { endings } : {}) }];
  }
  if (chance(0.5))
    sheet.jumps = [
      { bar: 0, kind: 'segno' },
      { bar: 0, kind: 'to-coda' },
      { bar: count - 2, kind: 'dal-segno', until: 'coda' },
      { bar: count - 1, kind: 'coda' },
    ];
  const place = () => {
    const bar = upTo(count);
    const beat = upTo(sheet.bars[bar].length);
    const tick = pick(gridTicks(sheet.bars[bar][beat], beatLengths(meters[bar])[beat]));
    return { bar, beat, tick };
  };
  const expressions: Expression[] = [];
  for (let i = 0; i < 14; i++) {
    const at = place();
    const end = place();
    const made: Expression = pick<Expression>([
      { kind: 'feel', at: { bar: at.bar, beat: 0, tick: 0 }, value: pick(FEELS) },
      { kind: 'tempo', at, bpm: 40 + upTo(300), unit: pick(['quarter', 'dotted-quarter', 'half']) },
      { kind: 'a-tempo', at },
      { kind: 'rit', at, end },
      { kind: 'accel', at, end },
      { kind: 'fermata', at },
      { kind: 'text', at, text: pick(TEXTS), ...(chance(0.4) ? { below: true } : {}) },
      { kind: 'dynamic', at, value: pick(['pp', 'mf', 'ff']) },
      { kind: 'crescendo', at, end },
    ]);
    if (validExpression(sheet, made) && !expressions.some((e) => conflicts(e, made)))
      expressions.push(made);
  }
  return { ...sheet, expressions };
}
/** Each line of a score as printed, in a column on a phone, small in a wide one, and in the editor. */
const views = (sheet: DrumSheet) =>
  [
    ...printLines(sheet, 560, 'auto'),
    ...scoreLines(sheet, 300, false),
    ...scoreLines(sheet, 700, false, 1, 0.4),
    ...sheet.bars.map((bar, i) => ({
      ranges: [{ bar: i, from: 0, to: bar.length }],
      showMeter: true,
      width: 0,
      editing: true,
    })),
  ].map((stave) => {
    const meter = barMeter(sheet, stave.ranges[0].bar);
    const layout = computeSystem(
      sheet.bars,
      meter,
      stave,
      'editing' in stave && ROOM,
      false,
      sheet,
    );
    const drawn = systemShapes(sheet, stave, layout).flatMap(inkOf);
    // Marks come after the music, one shape for each of their parts.
    let at = drawn.length - layout.marks.reduce((sum, mark) => sum + mark.parts.length, 0);
    const music = drawn.slice(0, at);
    const marks = layout.marks.map((mark) => ({
      mark,
      ink: drawn.slice(at, (at += mark.parts.length)),
    }));
    return { layout, music, marks };
  });

describe('marks around the stave', () => {
  it('keeps every mark clear of the music, of the others and inside its line', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const sheet = crowded(seed);
      const parsed = DrumSheetSchema.safeParse(sheet);
      expect(parsed.success, `score ${seed} is valid`).toBe(true);
      for (const { layout, music, marks } of views(sheet)) {
        const clashes = marks.flatMap(({ mark, ink }, i) => [
          ...ink.flatMap((a) =>
            [...music, ...marks.slice(i + 1).flatMap((m) => m.ink)]
              .filter((b) => sharedInk(a, b) > 0)
              .map((b) => `${mark.kind} on ${b.name || b.kind} near ${Math.round(b.middle)}`),
          ),
          ...ink
            .filter(
              ({ box }) =>
                box[0] < -1 ||
                box[2] > layout.width + 3 ||
                box[1] < -layout.above ||
                box[3] > layout.height - layout.above,
            )
            .map(() => `${mark.kind} outside`),
        ]);
        expect(clashes, `score ${seed}`).toEqual([]);
      }
    }
  }, 30_000);

  it('draws each mark once, however the score breaks into lines', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const sheet = crowded(seed);
      const lines = printLines(sheet, 420, 'auto').map((stave) =>
        computeSystem(sheet.bars, sheet.meter, stave, false, false, sheet),
      );
      const drawn = (kind: string) =>
        lines.flatMap((l) => l.marks).filter((m) => m.kind === kind).length;
      const count = (kind: string) => sheet.expressions!.filter((e) => e.kind === kind).length;
      for (const kind of ['fermata', 'text', 'a-tempo']) expect(drawn(kind)).toBe(count(kind));
      for (const { kind } of sheet.jumps ?? []) expect(drawn(kind)).toBe(1);
      // One that runs over a line break has a part on each line.
      for (const kind of ['rit', 'accel']) expect(drawn(kind)).toBeGreaterThanOrEqual(count(kind));
    }
  });

  it('puts a repeat sign at the end of each ending that goes back, and none after the last', () => {
    const sheet = newDrumSheet('4/4');
    sheet.bars = Array.from({ length: 4 }, () => emptyBar('4/4'));
    sheet.passages = [
      {
        start: 0,
        end: 3,
        plays: 3,
        endings: [
          { bar: 1, passes: [1] },
          { bar: 2, passes: [2] },
          { bar: 3, passes: [3] },
        ],
      },
    ];
    const [line] = printLines(sheet, 2000, 4);
    const { parts } = computeSystem(sheet.bars, '4/4', line, false, false, sheet);
    expect(parts.map((p) => !!p.closing)).toEqual([false, true, true, false]);
  });

  it('shows how an odd metre is grouped only where its time signature does not say', () => {
    const shown = (...meters: DrumMeter[]) => {
      const sheet = newDrumSheet(signatureOf(meters[0]));
      sheet.bars = meters.map(emptyBar);
      setMeters(sheet, meters);
      const [line] = printLines(sheet, 4000, 9);
      const { marks } = computeSystem(sheet.bars, meters[0], line, false, false, sheet);
      return marks.length;
    };
    expect(shown('7/8', '7/8', '5/8')).toBe(0);
    expect(shown('7/8 3+2+2', '7/8 3+2+2')).toBe(1);
    expect(shown('7/8 3+2+2', '7/8')).toBe(2);
    expect(shown('7/8 3+2+2', '5/8')).toBe(1);
  });

  it('has an outline for every character that a score can store', () => {
    for (const char of 'Zz09&?!’é½ŵŶ…–“') {
      const { d, advance } = lettering(char, 10);
      expect(d, char).not.toBe('');
      expect(advance).toBeGreaterThan(0);
    }
    expect(lettering('rit. accel. a tempo', 10, 'italic').d).not.toBe('');
  });
});
