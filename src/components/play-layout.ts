import {
  barMeter,
  meterChanges,
  restAt,
  signAt,
  writeOut,
  type DrumMeter,
  type DrumSheet,
} from '@/lib/drums';
import type { Performance } from '@/lib/playback/performance';
import { scoreLines, type StaveLine } from '@/lib/score-lines';
import { computeSystem, staveNotes, systemPieces, type BarLayout } from './drum-stave';
import { beatStarts, drawnAt, drawnBeats, type Beats } from './score-stage';

/* Where everything goes in the full-screen player. Bars are laid out in the order they are
 * played, so whatever comes next, over a repeat or a D.C., is always the next thing along. The
 * engraver draws every line. This only chooses which bars share one, and how large it is. */

export type OrderedBar = { bar: number; pass: number };
export type PlaySpot = OrderedBar & {
  endBar?: number;
  index: number;
  lastIndex?: number;
  left: number;
  width: number;
};
type Drawing = {
  sheet: DrumSheet;
  meter: DrumMeter;
  stave: StaveLine;
  layout: ReturnType<typeof computeSystem>;
  piece?: number;
};
/** A line of music, or one bar of a sliding line. All sizes are in pixels. */
export type PlayItem = {
  key: string;
  drawing: Drawing;
  /** Its place along the way the music moves, and where anything drawn in it ends. */
  start: number;
  size: number;
  reach: number;
  width: number;
  height: number;
  /** How far down the staff is drawn, under the bar numbers. */
  drop: number;
  spots: PlaySpot[];
};
type Note = { tick: number; x: number; y: number };
/** An unbroken stretch of the drawn music that a playhead can cross. */
type Path = {
  first: number;
  last: number;
  /** Score ticks it covers. */
  from: number;
  to: number;
  /** Pixels from the start of the layout. */
  left: number;
  top: number;
  height: number;
  /** Where the staff's middle line is. */
  x: (tick: number) => number;
  end: number;
  notes: Note[];
  item: number;
};
export type PlayLayout = {
  mode: 'lines' | 'slide';
  scale: number;
  order: readonly OrderedBar[];
  items: PlayItem[];
  paths: Path[];
  /** The length of one time through, and the size across it. */
  total: number;
  cross: number;
  /** The score tick a bar starts on. */
  tickOf: (bar: number) => number;
  /** Everything fits, so nothing needs to move. */
  still: boolean;
  /** How far in from the edge the line being played is kept. */
  anchor: number;
  /** Whether a whole bar past the playhead is always in view. Only a very wide bar on a narrow
   * screen stops it. */
  ahead: boolean;
};
export type PlayRoom = { width: number; height: number };

/** Room for the bar numbers over a line, and between lines. */
const NUMBERS = 18;
const GAP = 6;
/** Between one stretch of a sliding line and the place a repeat goes back to. */
const JUMP = 16;
const SMALLEST = 0.7;
/** Large enough to read from behind a kit without splitting bars to gain more. */
const READABLE = 1;
/** The largest a score is drawn unless asked. Beyond this a reader sees less music, not more. */
const cosy = ({ width, height }: PlayRoom) => Math.min(2.4, Math.sqrt(width * height) / 310);

function systemOf(sheet: DrumSheet, stave: StaveLine) {
  const meter = barMeter(sheet, stave.ranges[0].bar);
  return computeSystem(sheet.bars, meter, stave, false, false, sheet);
}

/** The least room a line needs. Trying one size after another asks for the same lines again. */
const sizes = new WeakMap<DrumSheet, Map<string, { width: number; height: number }>>();
function leastOf(sheet: DrumSheet, { ranges, showMeter }: StaveLine) {
  if (!sizes.has(sheet)) sizes.set(sheet, new Map());
  const known = sizes.get(sheet)!;
  const key = `${showMeter} ${ranges.map((r) => `${r.bar}:${r.from}-${r.to}${r.restBars ? `r${r.restBars}` : ''}${r.change ?? ''}`)}`;
  if (!known.has(key)) {
    const { width, height } = systemOf(sheet, { ranges, showMeter, width: 0 });
    known.set(key, { width, height });
  }
  return known.get(key)!;
}

/** How a score breaks into lines, with the least room each one needs. */
type Breaks = {
  lines: StaveLine[];
  heights: number[];
  widest: number;
};
/** Bars that share a line, never fewer than a sign over two bars needs. */
type Group = {
  ranges: StaveLine['ranges'];
  showMeter: boolean;
  height: number;
  /** Its width at the start of a line, and after another bar. */
  first: number;
  next: number;
};
type Part = StaveLine & { height: number };
type Measured = {
  groups: Group[];
  /** The parts of each split bar, for each width of column asked about. */
  parts: Map<number, Map<number, Part[]>>;
};
/** The first bar on a line shows its metre beside the clef, not as a change. */
const opening = ({ bar, from, to, restBars }: StaveLine['ranges'][number]) => ({
  bar,
  from,
  to,
  ...(restBars ? { restBars } : {}),
});
function partsOf(sheet: DrumSheet, column: number) {
  const { parts } = measured(sheet);
  const before = parts.get(column);
  if (before) return before;
  const bars = new Map<number, Part[]>();
  for (const line of scoreLines(sheet, column, true)) {
    const [{ bar, from, to }] = line.ranges;
    if (!from && to === sheet.bars[bar].length) continue;
    const { width, height } = leastOf(sheet, line);
    bars.set(bar, [...(bars.get(bar) ?? []), { ...line, width, height }]);
  }
  parts.set(column, bars);
  return bars;
}
const known = new WeakMap<DrumSheet, Measured>();
function measured(sheet: DrumSheet): Measured {
  const before = known.get(sheet);
  if (before) return before;
  const groups: Group[] = [];
  const whole = (bar: number) => ({
    bar,
    from: 0,
    to: sheet.bars[bar].length,
    ...(bar && meterChanges(sheet, bar) ? { change: barMeter(sheet, bar) } : {}),
  });
  for (let bar = 0; bar < sheet.bars.length; bar++) {
    const mrest = restAt(sheet, bar);
    let start: StaveLine['ranges'][number];
    let change: DrumMeter | undefined;
    let rest: StaveLine['ranges'] = [];
    if (mrest && mrest.bar === bar) {
      change = bar && meterChanges(sheet, bar) ? barMeter(sheet, bar) : undefined;
      start = { bar, from: 0, to: sheet.bars[bar].length, restBars: mrest.bars };
      bar = mrest.bar + mrest.bars - 1;
    } else {
      const sign = signAt(sheet, bar);
      const [{ change: c, ...first }, ...others] =
        sign?.kind === 'two' ? [whole(bar), whole(++bar)] : [whole(bar)];
      start = first;
      change = c;
      rest = others;
    }
    const showMeter = !start.bar || !!change;
    const { width, height } = leastOf(sheet, { ranges: [start, ...rest], showMeter, width: 0 });
    const ranges = [{ ...start, ...(change ? { change } : {}) }, ...rest];
    const last = groups.at(-1);
    let next = width;
    if (last) {
      const [first, ...others] = last.ranges;
      const stave = {
        ranges: [opening(first), ...others, ...ranges],
        showMeter: last.showMeter,
        width: 0,
      };
      next = leastOf(sheet, stave).width - last.first;
    }
    groups.push({ ranges, showMeter, height, first: width, next });
  }
  const mine: Measured = { groups, parts: new Map() };
  known.set(sheet, mine);
  return mine;
}
/** More than this many bars on a line are hard to keep a place in. */
const MOST_BARS = 4;
/** The fullest lines that fit this many stave units. Only a bar too wide for a line of its own is
 * split, where the engraver splits it. */
function breaksFor(sheet: DrumSheet, units: number): Breaks {
  const { groups } = measured(sheet);
  const breaks: Breaks = { lines: [], heights: [], widest: 0 };
  const add = (ranges: StaveLine['ranges'], showMeter: boolean, width: number, height: number) => {
    breaks.lines.push({ ranges, showMeter, width });
    breaks.heights.push(height);
    breaks.widest = Math.max(breaks.widest, width);
  };
  let room = 0;
  for (const { ranges, showMeter, height, first, next } of groups) {
    const [start, ...rest] = ranges;
    if (first > units && ranges.length === 1) {
      // The engraver splits a bar that would be drawn below a certain size in this column.
      // Rounded, so that sizes a little apart ask for the same split.
      const column = Math.floor((units < 450 ? units * 0.81 : units * 1.26) / 16) * 16;
      const parts = partsOf(sheet, column).get(start.bar);
      if (parts) {
        for (const part of parts) add(part.ranges, part.showMeter, part.width, part.height);
        room = 0;
        continue;
      }
    }
    const line = breaks.lines.at(-1);
    if (line && next <= room && line.ranges.length + ranges.length <= MOST_BARS) {
      line.ranges.push(...ranges);
      line.width += next;
      room -= next;
      breaks.widest = Math.max(breaks.widest, line.width);
      breaks.heights.push(Math.max(breaks.heights.pop()!, height));
    } else {
      add([opening(start), ...rest], showMeter, first, height);
      room = units - first;
    }
  }
  return breaks;
}

/** Repeat signs stand for the bar before them on the page. After a jump that is another bar, and
 * at the start of a loop there is none, so the music is written out instead. */
function afterJump(sheet: DrumSheet, bar: number): DrumSheet {
  const sign = signAt(sheet, bar);
  if (!sign || sign.kind === 'written') return sheet;
  const copy = { ...sheet, signs: [...sheet.signs!] };
  writeOut(copy, sign);
  return copy;
}

type Stretch = {
  sheet: DrumSheet;
  stave: StaveLine;
  /** The written line it is cut from, and the played bars on it. */
  line: number;
  first: number;
  last: number;
};
/** Written lines cut down to the bars that are played from each, in playing order. */
function playedLines(sheet: DrumSheet, lines: StaveLine[], order: readonly OrderedBar[]) {
  const linesOf = new Map<number, number[]>();
  lines.forEach((line, i) => {
    for (const r of line.ranges) {
      const span = r.restBars ?? 1;
      for (let b = r.bar; b < r.bar + span; b++) linesOf.set(b, [...(linesOf.get(b) ?? []), i]);
    }
  });
  const stretches: Stretch[] = [];
  let open: { line: number; first: number; last: number; drawn: DrumSheet } | undefined;
  const close = () => {
    if (!open) return;
    const { line, first, last } = open;
    let { drawn } = open;
    const [from, to] = [order[first].bar, order[last].bar];
    const ranges: StaveLine['ranges'] = [];
    for (const r of lines[line].ranges) {
      const end = r.bar + (r.restBars ?? 1) - 1;
      if (end < from || r.bar > to) continue;
      if (!r.restBars) {
        ranges.push(r);
        continue;
      }
      const clipStart = Math.max(r.bar, from);
      const clipEnd = Math.min(end, to);
      const span = clipEnd - clipStart + 1;
      if (clipStart !== r.bar || span !== r.restBars) {
        drawn = {
          ...drawn,
          rests: (drawn.rests ?? []).filter((rest) => rest.bar !== r.bar),
        };
      }
      ranges.push({
        bar: clipStart,
        from: 0,
        to: sheet.bars[clipStart].length,
        ...(clipStart === r.bar && r.change ? { change: r.change } : {}),
        ...(span >= 2 ? { restBars: span } : {}),
      });
    }
    const whole =
      ranges.length === lines[line].ranges.length &&
      ranges.every(
        (r, i) =>
          r.bar === lines[line].ranges[i].bar && r.restBars === lines[line].ranges[i].restBars,
      );
    const [{ change, ...start }, ...rest] = ranges;
    const stave = {
      ranges: [start, ...rest],
      showMeter: whole ? lines[line].showMeter : !!change,
      width: 0,
    };
    stretches.push({ sheet: drawn, stave, line, first, last });
    open = undefined;
  };
  order.forEach(({ bar }, index) => {
    const jumped = order[index - 1]?.bar !== bar - 1;
    for (const line of linesOf.get(bar)!) {
      if (open && open.line === line && !jumped) open.last = index;
      else {
        close();
        open = { line, first: index, last: index, drawn: jumped ? afterJump(sheet, bar) : sheet };
      }
    }
  });
  close();
  return stretches;
}

const tickNotes = (
  sheet: DrumSheet,
  layout: ReturnType<typeof computeSystem>,
  starts: ReturnType<typeof beatStarts>,
) =>
  staveNotes(layout as unknown as BarLayout).map((n) => ({
    tick: starts(n.bar, n.beat) + n.tick,
    x: n.x,
    y: n.y + layout.above,
  }));
const endTick = (beats: Beats) => beats.at(-1)!.at + beats.at(-1)!.layout.length;

function lineLayout(
  sheet: DrumSheet,
  order: readonly OrderedBar[],
  units: number,
  scale: number,
): Pick<PlayLayout, 'items' | 'paths' | 'total' | 'cross' | 'tickOf'> {
  const starts = beatStarts(sheet);
  const items: PlayItem[] = [];
  const paths: Path[] = [];
  let top = 0;
  const { lines } = breaksFor(sheet, units);
  for (const { sheet: drawn, stave, first, last } of playedLines(sheet, lines, order)) {
    const least = leastOf(drawn, stave).width;
    // Fill the line, unless that would pull a short one apart.
    const line = { ...stave, width: Math.max(least, least < units / 2 ? least * 1.5 : units) };
    const layout = systemOf(drawn, line);
    const beats = drawnBeats(layout, starts);
    const [width, height] = [(layout.width + 2) * scale, layout.height * scale];
    items.push({
      key: `${first}:${stave.ranges[0].from}`,
      drawing: { sheet: drawn, meter: barMeter(sheet, stave.ranges[0].bar), stave: line, layout },
      start: top,
      size: height + NUMBERS + GAP,
      reach: top + height + NUMBERS + GAP,
      width,
      height,
      drop: NUMBERS,
      spots: spotsOf(layout, order, first, scale),
    });
    paths.push({
      first,
      last,
      from: beats[0].at,
      to: endTick(beats),
      left: 0,
      top: top + NUMBERS,
      height,
      x: (tick) => drawnAt(beats, tick) * scale,
      end: width - 3 * scale,
      notes: tickNotes(drawn, layout, starts),
      item: items.length - 1,
    });
    top += height + NUMBERS + GAP;
  }
  const cross = Math.max(...items.map((i) => i.width));
  return { items, paths, total: top, cross, tickOf: (bar) => starts(bar, 0) };
}

function spotsOf(
  { parts, width }: ReturnType<typeof computeSystem>,
  order: readonly OrderedBar[],
  first: number,
  scale: number,
): PlaySpot[] {
  const lefts = parts.map((p, i) => (i ? p.layouts[0].start - p.lead : 0));
  let cursor = first;
  return parts.map((part, i) => {
    const count = part.endBar - part.indexBar + 1;
    const spot: PlaySpot = {
      ...order[cursor],
      ...(part.endBar > part.indexBar
        ? { endBar: part.endBar, lastIndex: cursor + count - 1 }
        : {}),
      index: cursor,
      left: lefts[i] * scale,
      width: ((lefts[i + 1] ?? width + 2) - lefts[i]) * scale,
    };
    cursor += count;
    return spot;
  });
}

/** The height from the top of the line being played to the end of the bar after any in it. */
function heightAhead(
  lines: readonly { first: number; last: number; size: number }[],
  bars: number,
  loops: boolean,
) {
  let most = 0;
  lines.forEach(({ last, size }, i) => {
    let room = size;
    for (let j = i + 1; j < i + lines.length; j++) {
      const round = Math.floor(j / lines.length);
      const next = lines[j % lines.length];
      if (round > 0 && !loops) break;
      if (next.first + round * bars > last + 1) break;
      room += next.size;
    }
    most = Math.max(most, room);
  });
  return most - GAP;
}

export type PlayWish = {
  /** What to draw at, as a percentage, or 0 for whatever suits the screen. */
  size: number;
  loops: boolean;
};

/** Lines that move up the page. A score that fits keeps still, laid out as it is written. */
export function layLines(
  sheet: DrumSheet,
  order: readonly OrderedBar[],
  room: PlayRoom,
  { size, loops }: PlayWish,
): PlayLayout {
  const written = sheet.bars.map((_, bar) => ({ bar, pass: 1 }));
  const played = [...new Set(order.map((o) => o.bar))].sort((a, b) => a - b);
  const part = played.map((bar) => ({ bar, pass: 1 }));
  const pages = part.length < written.length ? [written, part] : [written];
  const { groups } = measured(sheet);
  const heard = groups.filter((g) =>
    g.ranges.some((r) => played.some((b) => b >= r.bar && b < r.bar + (r.restBars ?? 1))),
  );
  const length = heard.reduce((sum, g) => sum + Math.min(g.next, g.first), 0);
  const lowest = Math.min(...heard.map((g) => g.height));
  /** How many bars are too wide for a line of their own, and so are split. */
  const splitsAt = (scale: number) =>
    groups.filter((g) => g.ranges.length === 1 && g.first > room.width / scale).length;
  const attempt = (scale: number, { splits = Infinity, page = false } = {}): PlayLayout | null => {
    const units = room.width / scale;
    // However the bars fall, a page needs this many lines. That alone rules out a long score.
    const fewest = Math.max(length / units, heard.length / MOST_BARS);
    if (page && fewest * (lowest * scale + NUMBERS + GAP) - GAP > room.height) return null;
    if (splitsAt(scale) > splits) return null;
    const breaks = breaksFor(sheet, units);
    if (breaks.widest > units * 1.001) return null;
    // Spreading a line out hardly changes its height, so a guess rules most sizes out quickly.
    const guess = (bars: readonly OrderedBar[]) =>
      playedLines(sheet, breaks.lines, bars).map(({ line, first, last }) => ({
        first,
        last,
        size: breaks.heights[line] * scale * 0.96 + NUMBERS + GAP,
      }));
    for (const order of pages) {
      if (guess(order).reduce((sum, l) => sum + l.size, -GAP) > room.height) continue;
      const layout = lineLayout(sheet, order, units, scale);
      const spare = room.height - (layout.total - GAP);
      if (spare < 0) continue;
      const anchor = spare / 2;
      return { mode: 'lines', scale, order, ...layout, still: true, anchor, ahead: true };
    }
    if (page) return null;
    const last = scale <= SMALLEST;
    if (!last && heightAhead(guess(order), order.length, loops) > room.height) return null;
    const layout = lineLayout(sheet, order, units, scale);
    const lines = layout.paths.map((p) => ({ ...p, size: layout.items[p.item].size }));
    const spare = room.height - heightAhead(lines, order.length, loops);
    if (spare < 0 && !last) return null;
    const anchor = Math.max(0, Math.min(spare / 2, room.height * 0.2));
    return { mode: 'lines', scale, order, ...layout, still: false, anchor, ahead: spare >= 0 };
  };
  const wanted = size ? size / 100 : cosy(room);
  if (!size) {
    const fewSplits = splitsAt(Math.min(wanted, READABLE));
    // Music so dense that most of its bars are split at any size may as well be large.
    const splits = fewSplits * 2 > splitsAt(wanted) ? Infinity : fewSplits;
    // Seeing everything at once is worth a little size, and so is keeping each bar in one piece.
    const from = (least: number, how: Parameters<typeof attempt>[1]) => {
      for (let scale = wanted; ; scale = Math.max(least, scale * 0.95)) {
        const layout = attempt(scale, how);
        if (layout || scale <= least) return layout;
      }
    };
    const best =
      from(wanted * 0.7, { page: true, splits }) ?? from(Math.min(wanted, READABLE), { splits });
    if (best) return best;
  }
  for (let scale = wanted; ; scale = Math.max(SMALLEST, scale * 0.95)) {
    const layout = attempt(scale);
    if (layout) return layout;
    if (scale <= SMALLEST) return smallest(sheet, order, room);
  }
}
/** One beat too wide for the screen even at the smallest size: shrink until it fits. */
function smallest(sheet: DrumSheet, order: readonly OrderedBar[], room: PlayRoom): PlayLayout {
  let scale = SMALLEST;
  while (scale > 0.1 && breaksFor(sheet, room.width / scale).widest * scale > room.width)
    scale *= 0.9;
  const layout = lineLayout(sheet, order, room.width / scale, scale);
  return { mode: 'lines', scale, order, ...layout, still: false, anchor: 0, ahead: false };
}

/** Where the fixed playhead of a sliding line stands: near the left, as what matters is ahead. */
export const slideHead = (width: number) => Math.round(Math.max(36, width * 0.2 - 25));

/** One line that slides past the playhead. A repeat or a jump starts it afresh from its clef. */
export function laySlide(
  sheet: DrumSheet,
  order: readonly OrderedBar[],
  room: PlayRoom,
  { size, loops, stepped }: PlayWish & { stepped: boolean },
): PlayLayout {
  const starts = beatStarts(sheet);
  const drawn = new Map<string, ReturnType<typeof draw>>();
  function draw(first: number, last: number) {
    const [from, to] = [order[first].bar, order[last].bar];
    let music = afterJump(sheet, from);
    const ranges: StaveLine['ranges'] = [];
    for (let bar = from; bar <= to; bar++) {
      const mrest = restAt(sheet, bar);
      const change =
        ranges.length > 0 && meterChanges(sheet, bar) ? barMeter(sheet, bar) : undefined;
      if (mrest) {
        const clipEnd = Math.min(mrest.bar + mrest.bars - 1, to);
        const span = clipEnd - bar + 1;
        if (mrest.bar !== bar || span !== mrest.bars) {
          music = { ...music, rests: (music.rests ?? []).filter((r) => r.bar !== mrest.bar) };
        }
        ranges.push({
          bar,
          from: 0,
          to: sheet.bars[bar].length,
          ...(change ? { change } : {}),
          ...(span >= 2 ? { restBars: span } : {}),
        });
        bar = clipEnd;
      } else {
        ranges.push({ bar, from: 0, to: sheet.bars[bar].length, ...(change ? { change } : {}) });
      }
    }
    const showMeter = !first || barMeter(sheet, order[first - 1].bar) !== barMeter(sheet, from);
    const stave = { ranges, showMeter, width: 0 };
    const layout = systemOf(music, stave);
    return {
      drawing: { sheet: music, meter: barMeter(sheet, from), stave, layout },
      pieces: systemPieces(layout),
      beats: drawnBeats(layout, starts),
      notes: tickNotes(music, layout, starts),
    };
  }
  const runs: { first: number; last: number; music: ReturnType<typeof draw> }[] = [];
  let first = 0;
  order.forEach(({ bar }, last) => {
    if (order[last + 1]?.bar === bar + 1) return;
    const showsMeter =
      !first || barMeter(sheet, order[first - 1].bar) !== barMeter(sheet, order[first].bar);
    const key = `${order[first].bar}-${bar}-${showsMeter}-${!first}`;
    let music = drawn.get(key);
    if (!music) drawn.set(key, (music = draw(first, last)));
    runs.push({ first, last, music });
    first = last + 1;
  });

  // Where each bar's first beat is, in stave units.
  const downbeats: number[] = [];
  let left = 0;
  const lefts = runs.map(({ first, last, music }) => {
    for (let i = first; i <= last; i++)
      downbeats[i] = left + drawnAt(music.beats, starts(order[i].bar, 0));
    const at = left;
    left += music.drawing.layout.width + 2 + JUMP;
    return at;
  });
  const total = left;
  const downbeat = (i: number) =>
    downbeats[i % order.length] + Math.floor(i / order.length) * total;
  const reach = stepped ? 2 : 1;
  const widest = Math.max(
    ...order.flatMap((_, i) =>
      i + reach < order.length || loops
        ? [downbeat(i + reach) - downbeat(i)]
        : [total - downbeats[i]],
    ),
  );
  const above = Math.max(...runs.map((r) => r.music.drawing.layout.above));
  const below = Math.max(
    ...runs.map(({ music }) => music.drawing.layout.height - music.drawing.layout.above),
  );
  const head = slideHead(room.width);
  const most = Math.min(
    (room.height - NUMBERS) / (above + below),
    (room.width - head - 8) / widest,
  );
  const scale = Math.max(
    Math.min(SMALLEST, (room.height - NUMBERS) / (above + below)),
    Math.min(size ? size / 100 : cosy(room), most),
  );

  const items: PlayItem[] = [];
  const paths = runs.map(({ first, last, music }, r): Path => {
    const { drawing, pieces, beats, notes } = music;
    const start = lefts[r] * scale;
    const rise = (above - drawing.layout.above) * scale;
    const firstItem = items.length;
    let cursor = first;
    pieces.forEach((piece, i) => {
      const part = drawing.layout.parts[i];
      const count = part.endBar - part.indexBar + 1;
      const width = (piece.right - piece.left) * scale;
      items.push({
        key: `${cursor}`,
        drawing: { ...drawing, piece: i },
        start: start + piece.left * scale,
        size: width,
        reach: start + piece.reach * scale,
        width,
        height: drawing.layout.height * scale,
        drop: NUMBERS + rise,
        spots: [
          {
            ...order[cursor],
            ...(part.endBar > part.indexBar
              ? { endBar: part.endBar, lastIndex: cursor + count - 1 }
              : {}),
            index: cursor,
            left: 0,
            width,
          },
        ],
      });
      cursor += count;
    });
    return {
      first,
      last,
      from: beats[0].at,
      to: endTick(beats),
      left: start,
      top: NUMBERS + rise,
      height: drawing.layout.height * scale,
      x: (tick) => drawnAt(beats, tick) * scale,
      end: (drawing.layout.width - 2) * scale,
      notes,
      item: firstItem,
    };
  });
  return {
    mode: 'slide',
    scale,
    order,
    items,
    paths,
    total: total * scale,
    cross: NUMBERS + (above + below) * scale,
    tickOf: (bar) => starts(bar, 0),
    still: false,
    anchor: head,
    ahead: scale <= most * 1.001,
  };
}

type Place = { index: number; bar: number; from: number; to: number; share: number };
/** Which stretch a place is on, or -1. */
export function pathAt({ order, paths, still }: PlayLayout, at: Place): number {
  const index =
    still || order[at.index]?.bar !== at.bar ? order.findIndex((o) => o.bar === at.bar) : at.index;
  return paths.findIndex(
    (p) => index >= p.first && index <= p.last && at.from >= p.from - 1e-6 && at.from < p.to - 1e-6,
  );
}
/** How far along its stretch a place is, in pixels. Without motion it steps from note to note. */
export function alongPath(path: Path, at: Place, stepped: boolean) {
  const from = path.x(at.from);
  if (stepped) return from;
  const to = at.to < path.to - 1e-6 ? path.x(at.to) : path.end;
  return from + (Math.max(from, to) - from) * at.share;
}

/** The way a sliding line moves. Notes are not spaced evenly in time, so following each one
 * exactly would make the line lurch. This evens its speed out over about a beat, and the playhead
 * makes up the few pixels between the two. */
export function slideTrack(layout: PlayLayout, music: Performance, blur: number) {
  const times: number[] = [];
  const places: number[] = [];
  let moment = 0;
  let path = 0;
  const add = (time: number, x: number) => {
    if (times.length && time <= times.at(-1)! + 1e-6) return;
    times.push(time);
    places.push(x);
  };
  music.bars.forEach((bar, index) => {
    while (layout.paths[path] && layout.paths[path].last < index) path++;
    const on = layout.paths[path];
    if (!on) return;
    add(bar.time, on.left + on.x(bar.ticks[0]));
    for (; music.moments[moment]?.time < bar.end - 1e-6; moment++)
      add(music.moments[moment].time, on.left + on.x(music.moments[moment].tick));
  });
  const { duration } = music;
  const firstPlace = places[0] ?? 0;
  // One more point brings it round to where the next time through starts.
  add(duration, firstPlace + layout.total);
  const sums = [0];
  for (let i = 1; i < times.length; i++)
    sums.push(sums[i - 1] + ((places[i] + places[i - 1]) / 2) * (times[i] - times[i - 1]));
  /** The area under the line up to a moment in one time through. */
  const areaIn = (time: number) => {
    let low = 0;
    let high = times.length - 1;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (times[middle] <= time) low = middle;
      else high = middle;
    }
    const part = time - times[low];
    const slope = (places[high] - places[low]) / (times[high] - times[low] || 1);
    return sums[low] + places[low] * part + (slope * part * part) / 2;
  };
  /** Each time through lies one length further on. */
  const inRound = (time: number) => {
    const round = Math.floor(time / duration);
    return { round, rest: time - round * duration };
  };
  const area = (time: number) => {
    const { round, rest } = inRound(time);
    const before = round * sums.at(-1)! + (layout.total * duration * round * (round - 1)) / 2;
    return before + round * layout.total * rest + areaIn(rest);
  };
  const middle = (time: number) => {
    const at = Math.max(
      1,
      times.findIndex((t) => t > time),
    );
    const share = (time - times[at - 1]) / (times[at] - times[at - 1]);
    return places[at - 1] + (places[at] - places[at - 1]) * Math.min(1, share);
  };
  return {
    /** Where the playhead is, exactly on the notes. */
    exact: (time: number) => middle(Math.min(duration, time)),
    /** Where the line is moved to. */
    eased: (time: number) => (area(time + blur) - area(time - blur)) / (2 * blur),
  };
}
