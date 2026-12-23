import type { symbols } from '@/components/music-symbols';
import {
  barMeter,
  comparePoint,
  endingEnd,
  closesRepeat,
  groupingOf,
  passesText,
  signatureOf,
  type DrumSheet,
  type Expression,
  type Feel,
  type Jump,
  type Point,
  type TempoUnit,
} from './drums';
import { glyphInk, type Box } from './polyrhythm-notation';
import { lettering, wrapped, type Face } from './score-lettering';

/*
 * Words and signs that stand around the stave: feel, tempo, text, fermatas, endings and jumps.
 * Each kind has a line of its own, and each line keeps clear of the ink that is already there. From
 * the stave outwards come fermatas, words, endings, the signs for jumps, then feel and tempo.
 * Words may also go below, past the dynamics.
 */

type Symbol = keyof typeof symbols;
/** One drawn part of a mark: a glyph, an outline or a stroked line. */
export type MarkPart =
  | { symbol: Symbol; x: number; y: number; scale: number }
  | { d: string; x: number; y: number; scale: number; stroke?: number };
export type PlacedMark = {
  kind: Expression['kind'] | Jump['kind'] | 'ending' | 'grouping';
  parts: MarkPart[];
  box: Box;
};
/** A mark with its baseline at zero, before its line has a height. */
type Block = PlacedMark;

export type MarkSpace = {
  sheet: DrumSheet;
  width: number;
  /** Everything drawn so far, above and below. */
  ink: Box[];
  bars: {
    bar: number;
    /** The barlines either side. */
    left: number;
    right: number;
    /** Whether the bar starts and ends on this line. */
    starts: boolean;
    ends: boolean;
    /** Where its time signature stands, if it shows one. */
    signature?: number;
  }[];
  /** The marks that touch this line, and where the line starts. */
  expressions: Expression[];
  start: Point;
  /** The middle of what sounds at a point on this line. */
  xAt: (p: Point) => number | undefined;
  /** The same, or the middle of the rest for a bar that is silent throughout. */
  heldAt: (p: Point) => number | undefined;
};

const WORDS = 17;
const ITALIC = 18;
const NOTE = 0.53;
/** From the middle of a notehead to its left edge, where words start. */
const HEAD = 6.5;
const GAP = 5;

const word = (text: string, size = WORDS, face: Face = 'bold', x = 0, y = 0): Drawn => {
  const { d, box, advance } = lettering(text, size, face);
  return {
    parts: [{ d, x, y, scale: 1 }],
    box: [x + box[0], y + box[1], x + box[2], y + box[3]],
    next: x + advance,
  };
};
type Drawn = { parts: MarkPart[]; box: Box; next: number };
const sign = (symbol: Symbol, x: number, y: number, scale: number): Drawn => {
  const [left, , right] = glyphInk(symbol, 0, 0, scale);
  const box = glyphInk(symbol, x - left, y, scale);
  return { parts: [{ symbol, x: x - left, y, scale }], box, next: x + right - left };
};
const around = (a: Box, b: Box): Box => [
  Math.min(a[0], b[0]),
  Math.min(a[1], b[1]),
  Math.max(a[2], b[2]),
  Math.max(a[3], b[3]),
];
/** Parts set one after another. Each takes the place where the last one ends. */
function row(...make: ((x: number) => Drawn)[]): Drawn {
  return make.reduce<Drawn>(
    (all, next) => {
      const { parts, box, next: end } = next(all.next);
      return {
        parts: [...all.parts, ...parts],
        box: all.parts.length ? around(all.box, box) : box,
        next: end,
      };
    },
    { parts: [], box: [0, 0, 0, 0], next: 0 },
  );
}
const space = (size: number) => (x: number) => ({
  parts: [],
  box: [x, 0, x, 0] as Box,
  next: x + size,
});
const say = (text: string) => (x: number) => word(text, WORDS, 'bold', x);
const note = (symbol: Symbol) => (x: number) => sign(symbol, x, -3.6, NOTE);

const stroke = (d: string, width: number): MarkPart => ({
  d,
  x: 0,
  y: 0,
  scale: 1,
  stroke: width,
});
/** Two notes under one or two beams. */
const pair = (beams: 1 | 2) => (x: number) => {
  const a = sign('noteQuarter', x, -3.6, NOTE);
  const b = sign('noteQuarter', x + 12.5, -3.6, NOTE);
  const [, top, right] = a.box;
  const stem = right - 0.4;
  return {
    parts: [
      ...a.parts,
      ...b.parts,
      ...Array.from({ length: beams }, (_, i) =>
        stroke(`M${stem - 0.3} ${top + 1.35 + i * 4}H${stem + 12.9}`, 2.7),
      ),
    ],
    box: around(a.box, b.box),
    next: b.next,
  };
};
/** A longer and a shorter note as one triplet. */
const triplet = (long: Symbol, short: Symbol) => (x: number) => {
  const a = sign(long, x, -3.6, NOTE);
  // A flag needs more room than a stem.
  const b = sign(short, Math.max(x + 14.5, a.next + 2.5), -3.6, NOTE);
  const top = Math.min(a.box[1], b.box[1]) - 3;
  const middle = (x + b.box[2]) / 2;
  const number = glyphInk('t3', middle, top + 2, 0.56);
  return {
    parts: [
      ...a.parts,
      ...b.parts,
      stroke(
        `M${x} ${top + 2}V${top - 1}H${middle - 5}M${middle + 5} ${top - 1}H${b.box[2]}V${top + 2}`,
        0.9,
      ),
      { symbol: 't3', x: middle, y: top + 2, scale: 0.56 } as const,
    ],
    box: around(around(a.box, b.box), [x, number[1], b.box[2], number[3]]),
    next: b.next,
  };
};
const swung = (from: 1 | 2, long: Symbol, short: Symbol) => [
  space(5),
  say('('),
  space(1),
  pair(from),
  space(4),
  say('='),
  space(4),
  triplet(long, short),
  space(1),
  say(')'),
];
const FEEL_MARKS: Record<Feel, ((x: number) => Drawn)[]> = {
  straight: [say('Straight')],
  'swing-8': [say('Swing'), ...swung(1, 'noteQuarter', 'note8')],
  'swing-16': [say('Swing 16ths'), ...swung(2, 'note8', 'note16')],
  shuffle: [say('Shuffle'), ...swung(1, 'noteQuarter', 'note8')],
};
const UNIT_MARKS: Record<TempoUnit, ((x: number) => Drawn)[]> = {
  eighth: [note('note8')],
  quarter: [note('noteQuarter')],
  'dotted-quarter': [note('noteQuarter'), space(2), note('noteDot')],
  half: [note('noteHalf')],
};
const JUMP_MARKS: Record<Jump['kind'], (jump: Jump) => ((x: number) => Drawn)[]> = {
  segno: () => [(x) => sign('segno', x, 0, 0.62)],
  coda: () => [(x) => sign('coda', x, 0, 0.62)],
  'to-coda': () => [say('To Coda'), space(4), (x) => sign('coda', x, 0.5, 0.47)],
  fine: () => [say('Fine')],
  'da-capo': (jump) => [say('D.C.' + until(jump))],
  'dal-segno': (jump) => [say('D.S.' + until(jump))],
};
const until = (jump: Jump) =>
  'until' in jump && jump.until ? (jump.until === 'fine' ? ' al Fine' : ' al Coda') : '';
const SPAN_WORDS = { rit: 'rit.', accel: 'accel.' } as const;

const shifted = (block: Block, x: number, y: number): Block => ({
  ...block,
  parts: block.parts.map((p) => ({ ...p, x: p.x + x, y: p.y + y })),
  box: [block.box[0] + x, block.box[1] + y, block.box[2] + x, block.box[3] + y],
});

/** The beat grouping to print at a bar, where the time signature alone would not say it. */
export function shownGrouping(sheet: DrumSheet, bar: number) {
  const meter = barMeter(sheet, bar);
  const before = bar ? barMeter(sheet, bar - 1) : undefined;
  if (meter === before) return '';
  const same = before && signatureOf(before) === signatureOf(meter);
  return same || meter !== signatureOf(meter) ? groupingOf(meter) : '';
}

/** Whether anything here stands around the stave. Most scores have nothing. */
export const hasMarks = (sheet: DrumSheet) =>
  !!sheet.jumps?.length ||
  !!sheet.passages?.some((p) => p.endings) ||
  !!sheet.expressions?.some(
    (e) => !['dynamic', 'crescendo', 'diminuendo', 'swell'].includes(e.kind),
  ) ||
  [sheet.meter, ...(sheet.meters ?? [])].some((m) => m !== signatureOf(m));

export function placeMarks(at: MarkSpace): PlacedMark[] {
  const { sheet, bars, width, expressions, start, xAt, heldAt } = at;
  const ink = at.ink.slice();
  const placed: PlacedMark[] = [];
  const inside = (e: Expression) => comparePoint(e.at, start) >= 0;

  /** Keep a mark on the line. One that is too long starts further left, or shrinks. */
  const block = (kind: Block['kind'], x: number, { parts, box }: Drawn): Block => {
    const room = width - 2;
    const across = box[2] - box[0];
    if (across > room) {
      const s = room / across;
      return {
        kind,
        parts: parts.map((p) => ({
          ...p,
          x: 1 + (p.x - box[0]) * s,
          y: p.y * s,
          scale: p.scale * s,
        })),
        box: [1, box[1] * s, 1 + room, box[3] * s],
      };
    }
    const left = Math.max(1 - box[0], Math.min(x, width - 1 - box[2]));
    return shifted({ kind, parts, box }, left, 0);
  };
  /** Give marks one height, as near the stave as the ink allows. Those that would meet each other
   * take further lines. */
  function settle(blocks: Block[], out: -1 | 1 = -1, together = true, apart = GAP) {
    const lines: Block[][] = [];
    for (const b of blocks.toSorted((a, c) => a.box[0] - c.box[0])) {
      const free = lines.find((l) => l.every((o) => o.box[2] + apart <= b.box[0]));
      if (free && together) free.push(b);
      else lines.push([b]);
    }
    for (const line of lines) {
      let y = out < 0 ? Infinity : -Infinity;
      for (const { box } of line) {
        const [near, far] = out < 0 ? ([1, 3] as const) : ([3, 1] as const);
        const edges = ink.filter((o) => o[0] < box[2] + 2 && o[2] > box[0] - 2).map((o) => o[near]);
        const clear =
          out < 0
            ? Math.min(-6, ...edges) - GAP - box[far]
            : Math.max(46, ...edges) + GAP - box[far];
        y = out < 0 ? Math.min(y, clear) : Math.max(y, clear);
      }
      for (const b of line) {
        const done = shifted(b, 0, y);
        ink.push(done.box);
        placed.push(done);
      }
    }
  }
  const here = (kinds: Expression['kind'][]) => expressions.filter((e) => kinds.includes(e.kind));

  settle(
    here(['fermata']).flatMap((e) => {
      const x = inside(e) ? heldAt(e.at) : undefined;
      if (x === undefined) return [];
      const { parts, box } = sign('fermata', 0, 0, 0.9);
      return [shifted({ kind: 'fermata', parts, box }, x - box[2] / 2, 0)];
    }),
    -1,
    false,
  );

  for (const below of [false, true])
    settle(
      expressions.flatMap((e): Block[] => {
        if (e.kind !== 'text' || !e.below !== !below || !inside(e)) return [];
        const x = xAt(e.at);
        if (x === undefined) return [];
        const lines = wrapped(e.text, WORDS, width - 2).map((l, i) =>
          word(l, WORDS, 'bold', 0, i * WORDS * 1.15),
        );
        const drawn = lines.reduce((a, b) => ({
          parts: [...a.parts, ...b.parts],
          box: around(a.box, b.box),
          next: 0,
        }));
        return [block('text', x - HEAD, drawn)];
      }),
      below ? 1 : -1,
    );
  settle(
    bars.flatMap(({ bar, starts, left, signature }): Block[] => {
      const grouping = starts && shownGrouping(sheet, bar);
      return grouping ? [block('grouping', signature ?? left + 4, word(grouping, 14))] : [];
    }),
  );

  for (const p of sheet.passages ?? []) {
    if (!p.endings) continue;
    settle(
      p.endings.flatMap((ending, i): Block[] => {
        const last = endingEnd(p, i);
        const covered = bars.filter((b) => b.bar >= ending.bar && b.bar <= last);
        if (!covered.length) return [];
        const [from, to] = [covered[0], covered.at(-1)!];
        const opens = from.bar === ending.bar && from.starts;
        const done = to.bar === last && to.ends;
        const left = opens ? from.left + 1.5 : Math.max(from.left, 1);
        const right = done ? to.right - 2.5 : Math.max(to.right, width - 1);
        const hook = 15;
        const text = opens ? word(passesText(ending.passes), 14, 'bold', left + 5, 14) : undefined;
        const line = stroke(
          `M${left} ${opens ? hook : 0}${opens ? 'V0' : ''}H${right}` +
            (done && closesRepeat(p, last) ? `V${hook}` : ''),
          1.3,
        );
        const box: Box = [left, -0.7, right, hook];
        return [
          {
            kind: 'ending',
            parts: [line, ...(text?.parts ?? [])],
            box: text ? around(box, text.box) : box,
          },
        ];
      }),
      -1,
      true,
      3,
    );
  }

  const opened = new Set(
    sheet.jumps?.flatMap((j) => (j.kind === 'segno' || j.kind === 'coda' ? [j.bar] : [])),
  );
  settle(
    (sheet.jumps ?? []).flatMap((jump): Block[] => {
      const at = bars.find((b) => b.bar === jump.bar);
      const opens = jump.kind === 'segno' || jump.kind === 'coda';
      const home = opens ? at?.starts && at : bars.find((b) => b.bar === jump.bar && b.ends);
      if (!home) return [];
      const drawn = row(...JUMP_MARKS[jump.kind](jump));
      // Right beside `D.C. al Coda`, the coda of the next bar would read as part of the words.
      const next = opened.has(jump.bar + 1) && bars.some((b) => b.bar === jump.bar + 1);
      const right = home.right - (next ? 22 : 4);
      return [block(jump.kind, opens ? home.left + 4 : right - drawn.box[2], drawn)];
    }),
  );

  settle([
    ...bars.flatMap(({ bar, starts, signature }): Block[] => {
      const found = expressions.filter(
        (e) => e.at.bar === bar && !e.at.beat && !e.at.tick && inside(e),
      );
      const feel = found.find((e) => e.kind === 'feel');
      const tempo = found.find((e) => e.kind === 'tempo');
      if (!starts || (!feel && !tempo)) return [];
      const x = signature ?? (xAt({ bar, beat: 0, tick: 0 }) ?? 0) - HEAD;
      return [
        block(
          feel ? 'feel' : 'tempo',
          x,
          row(
            ...(feel ? FEEL_MARKS[feel.value] : []),
            ...(feel && tempo ? [space(14)] : []),
            ...(tempo ? tempoMark(tempo) : []),
          ),
        ),
      ];
    }),
    ...expressions.flatMap((e): Block[] => {
      const x = inside(e) ? xAt(e.at) : undefined;
      if (e.kind === 'tempo')
        return x === undefined || (!e.at.beat && !e.at.tick)
          ? []
          : [block('tempo', x - HEAD, row(...tempoMark(e)))];
      if (e.kind === 'a-tempo')
        return x === undefined
          ? []
          : [block('a-tempo', x - HEAD, word('a tempo', ITALIC, 'italic'))];
      if (e.kind !== 'rit' && e.kind !== 'accel') return [];
      // Its line may start on an earlier system and end on a later one.
      if (x === undefined && inside(e)) return [];
      if (!comparePoint(e.end, start)) return [];
      const name = x === undefined ? undefined : SPAN_WORDS[e.kind];
      const most = name ? lettering(name, ITALIC, 'italic').box[2] : 0;
      const from = Math.min((x ?? xAt(start) ?? 0) - HEAD, width - 1 - most);
      const words = name && word(name, ITALIC, 'italic', from);
      const to = (xAt(e.end) ?? width + HEAD) - HEAD - 6;
      const dashes: string[] = [];
      for (let at = words ? words.box[2] + 5 : from; at + 4 <= to; at += 9)
        dashes.push(`M${at} -3H${Math.min(at + 5, to)}`);
      const parts = [
        ...(words?.parts ?? []),
        ...(dashes.length ? [stroke(dashes.join(''), 1.2)] : []),
      ];
      if (!parts.length) return [];
      const line: Box = [from, -4, dashes.length ? to : from, -2];
      return [{ kind: e.kind, parts, box: words ? around(words.box, line) : line }];
    }),
  ]);
  return placed;
}
const tempoMark = ({ bpm, unit }: Extract<Expression, { kind: 'tempo' }>) => [
  ...UNIT_MARKS[unit],
  space(4),
  say('='),
  space(4),
  say(String(bpm)),
];
