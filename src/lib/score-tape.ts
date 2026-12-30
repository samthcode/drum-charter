import { computeTape, headWidth, tickX, type BarLayout, type Room } from '@/components/drum-stave';
import {
  barMeter,
  beatCells,
  DRUMS,
  gridStep,
  gridTick,
  KIT,
  scoreBeats,
  signAt,
  type BeatCell,
  type BeatPlace,
  type Drum,
  type DrumSheet,
} from './drums';
import { beatAt, spanEnds, stepTimes } from './polyrhythm-edit';

/*
 * The editor's stave, counts and pad share one x. This works out where every step of the score
 * stands along it, in the units the stave is engraved in.
 */

/** Spoken counts for a beat's steps after its number. */
export const HINTS: Record<number, Record<number, string>> = {
  48: {
    1: '',
    2: '&',
    4: 'e & a',
    3: 'trip let',
    6: 'la li & la li',
    8: 'ta e ta & ta a ta',
    5: 'ka ta ki ta',
    7: 'ka di mi ta ki ta',
  },
  72: { 3: '& a', 6: 'ta & ta a ta', 12: '· ta · & · ta · a · ta ·', 2: '&', 4: 'e & a' },
};
/** The spoken count at a tick: `1 e & a`, `1 ta e ta` for 32nds, `1 trip let`,
 * `1 la li & la li`, `1 ta & ta a ta` in compound time, `ka ta ki ta` for fives.
 * Rarer steps read `·`. */
export function countAt(beat: number, tick: number, length: number, cell: BeatCell) {
  if (!tick) return String(beat + 1);
  const { start, length: span, division: n } = cell;
  if (span === length && (n === 5 || n === 7 || (length === 72 && (n === 2 || n === 4))))
    return HINTS[length][n].split(' ')[gridStep(tick - start, span, n) - 1];
  if (length === 72) return tick % 24 ? (tick % 12 ? '·' : 'ta') : ['&', 'a'][tick / 24 - 1];
  if (span === 48 && n === 3) return ['trip', 'let'][tick / 16 - 1];
  if ((span === 48 && n === 6) || (span === 24 && n === 3))
    return { 8: 'la', 16: 'li', 24: '&', 32: 'la', 40: 'li' }[tick] ?? '·';
  return { 12: 'e', 24: '&', 36: 'a' }[tick] ?? (tick % 6 ? '·' : 'ta');
}

/** One step, with the strip of the tape that belongs to it. */
export type Column = {
  bar: number;
  beat: number;
  /** The eighth of a split beat. */
  part: number;
  /** Within its beat or eighth, or through its polyrhythm. */
  step: number;
  /** As its notes have it: from the start of the beat, or the step of the polyrhythm. */
  tick: number;
  /** Its polyrhythm's place in the score, where it belongs to one. */
  rhythm?: number;
  /** Its place in `scoreSteps`, or in its polyrhythm. */
  flat: number;
  x: number;
  left: number;
  right: number;
  /** What is counted there. */
  said: string;
};
export type TapeBar = {
  bar: number;
  /** The last bar it stands for, which a multi-bar rest puts further on. */
  end: number;
  left: number;
  right: number;
  /** Set where the bar has no steps of its own. */
  card?: 'rest' | 'sign';
};
/** A beat with steps of its own, by its place in `scoreBeats`. */
export type TapeBeat = { bar: number; beat: number; flat: number; left: number; right: number };
export type Tape = {
  layout: BarLayout;
  /** Where the music starts, after the clef and metre. */
  start: number;
  /** The final barline. */
  end: number;
  bars: TapeBar[];
  beats: TapeBeat[];
  /** The steps of the beats, and of each polyrhythm. */
  columns: Column[];
  rhythms: Column[][];
};

/** Closer to a barline than this, a step reaches back over it, as inside a polyrhythm. */
const TIGHT = 8;
/** Each step reaches halfway to the next, or to the barline between them. */
function share(
  steps: Omit<Column, 'left' | 'right'>[],
  walls: (step: { bar: number }) => readonly [number, number],
): Column[] {
  const reach = (from: Omit<Column, 'left' | 'right'>, to?: Omit<Column, 'left' | 'right'>) => {
    const wall = walls(from)[1];
    if (!to || (walls(to)[0] >= wall && to.x - wall >= TIGHT)) return wall;
    return (from.x + to.x) / 2;
  };
  return steps.map((step, i) => {
    const wall = walls(step)[0];
    const before = steps[i - 1];
    return {
      ...step,
      left: before ? Math.max(reach(before, step), step.x - wall < TIGHT ? 0 : wall) : wall,
      right: reach(step, steps[i + 1]),
    };
  });
}

export function buildTape(sheet: DrumSheet, room: Room | false): Tape {
  const layout = computeTape(sheet, room);
  const start = headWidth(barMeter(sheet, 0));
  const end = layout.width;
  const all = scoreBeats(sheet);
  const bars = layout.parts.map((part, i): TapeBar => {
    const next = layout.parts[i + 1];
    const sign = signAt(sheet, part.indexBar);
    return {
      bar: part.indexBar,
      end: part.endBar,
      left: i ? part.layouts[0].start - part.lead : start,
      right: next ? next.layouts[0].start - next.lead : end,
      card: part.restBars ? 'rest' : sign && sign.kind !== 'written' ? 'sign' : undefined,
    };
  });
  const barOf = new Map(bars.map((b, i) => [b.bar, { ...b, part: layout.parts[i] }]));
  const xOf = ({ bar, beat }: BeatPlace, tick: number) => {
    const part = barOf.get(bar)?.part;
    return part && tickX(part.layouts[beat - part.from], tick);
  };

  let flat = 0;
  const own = all.flatMap((place) => {
    const { bar, beat, length } = place;
    const shown = barOf.get(bar);
    return beatCells(sheet.bars[bar][beat], length).flatMap((cell, part) =>
      Array.from({ length: cell.division }, (_, step) => {
        const tick = cell.start + gridTick(step, cell.length, cell.division);
        const at = { bar, beat, part, step, tick, flat: flat++ };
        if (!shown || shown.card) return [];
        return [{ ...at, x: xOf(place, tick)!, said: countAt(beat, tick, length, cell) }];
      }).flat(),
    );
  });
  const wallsOf = (bar: number) => {
    const { left, right } = barOf.get(bar)!;
    return [left, right] as const;
  };
  const columns = share(own, ({ bar }) => wallsOf(bar));
  const beats: TapeBeat[] = [];
  for (const { bar, beat, left, right } of columns) {
    const last = beats.at(-1);
    if (last?.bar === bar && last.beat === beat) last.right = right;
    else
      beats.push({
        bar,
        beat,
        flat: all.findIndex((b) => b.bar === bar && b.beat === beat),
        left,
        right,
      });
  }

  const rhythms = (sheet.polyrhythms ?? []).map((p, rhythm) => {
    const [first, last] = spanEnds(all, p).map((i) => beats.find((b) => b.flat === i));
    // Behind a repeat sign there is nothing to play.
    if (!first || !last) return [];
    const times = stepTimes(sheet, p).slice(0, -1);
    const steps = times.map((time, step) => {
      const place = beatAt(all, time);
      const { bar, beat } = place;
      const x = xOf(place, time - place.start)!;
      return { bar, beat, part: 0, step, tick: step, rhythm, flat: step, x, said: `${step + 1}` };
    });
    return share(steps, () => [first.left, last.right]);
  });
  return { layout, start, end, bars, beats, columns, rhythms };
}

/** The steps to tap: those of the beats, with a polyrhythm's own in place of the beats it covers. */
export function columnsFor({ columns, rhythms }: Tape, rhythm?: number) {
  const own = rhythm === undefined ? [] : rhythms[rhythm];
  if (!own.length) return columns;
  const [from, to] = [own[0].left, own.at(-1)!.right];
  const at = (c: Column) => c.x < from || c.x >= to;
  return [
    ...columns.filter((c) => at(c) && c.x < from),
    ...own,
    ...columns.filter((c) => at(c) && c.x >= to),
  ];
}
/** The step whose strip holds an x, or the nearest to it. */
export function columnAt<T extends { left: number; right: number }>(
  columns: readonly T[],
  x: number,
) {
  let [low, high] = [0, columns.length - 1];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (x >= columns[middle].right) low = middle + 1;
    else high = middle;
  }
  const before = columns[low - 1];
  return before && x < columns[low].left && x - before.right < columns[low].left - x
    ? low - 1
    : low;
}

/* ───────────── The drums down the side ───────────── */

/** The drums that are always there. Any other joins them once the score uses it. */
export const MAIN_DRUMS: readonly Drum[] = [
  'crash',
  'hat',
  'open',
  'ride',
  'high',
  'mid',
  'snare',
  'floor',
  'kick',
  'pedal',
];
/** Drums as the names down the side have them. */
export const SHORT_NAMES: Record<Drum, string> = {
  crash: 'Crash',
  crash2: 'Crash 2',
  splash: 'Splash',
  china: 'China',
  ride: 'Ride',
  bell: 'Bell',
  hat: 'Hat',
  open: 'Open',
  cowbell: 'Cowbell',
  high: 'High',
  mid: 'Mid',
  snare: 'Snare',
  floor: 'Floor',
  floor2: 'Floor 2',
  kick: 'Kick',
  kick2: 'Kick 2',
  pedal: 'Pedal',
};
/** Which drum has a place to itself when others share it. */
const RANK: readonly Drum[] = [
  ...MAIN_DRUMS.filter((d) => d !== 'open'),
  ...DRUMS.filter((d) => !MAIN_DRUMS.includes(d)),
  'open',
];
export type StavePlace = {
  /** In staff spaces down from the top line. */
  y: number;
  drum: Drum;
  /** Those that share the line or space. */
  others: Drum[];
  top: number;
  bottom: number;
  line: boolean;
};
const HEADROOM = 0.42;
/** The everyday drums take a little of the room between them and the rest. */
const FAVOUR = 0.09;

/** Every line and space with a drum on it, and how much of the pad's height it answers for. */
export function stavePlaces(sheet: DrumSheet, everything: boolean) {
  const used = new Set<Drum>();
  for (const { hits } of [...sheet.bars.flat(), ...(sheet.polyrhythms ?? [])])
    for (const { drum } of hits) used.add(drum);
  const drums = DRUMS.filter((d) => everything || MAIN_DRUMS.includes(d) || used.has(d));
  const lines = [...new Set(drums.map((d): number => KIT[d].y))].sort((a, b) => a - b);
  const top = lines[0] - HEADROOM;
  const bottom = lines.at(-1)! + HEADROOM;
  const places = lines.map((y): StavePlace => {
    const [drum, ...others] = drums
      .filter((d) => KIT[d].y === y)
      .sort((a, b) => RANK.indexOf(a) - RANK.indexOf(b));
    return { y, drum, others, top, bottom, line: Number.isInteger(y) };
  });
  const weight = (p: StavePlace) => (MAIN_DRUMS.includes(p.drum) ? FAVOUR : 0);
  for (const [i, place] of places.entries()) {
    const next = places[i + 1];
    if (!next) break;
    place.bottom = next.top = (place.y + next.y) / 2 + weight(place) - weight(next);
  }
  return { places, top, bottom };
}
/** The drum at a height. A finger that has slid passes through each drum that shares a place, with
 * the main one nearest the middle of the stave. */
export function drumAt(places: readonly StavePlace[], y: number, slid: boolean): Drum {
  const place = places.find((p) => y < p.bottom) ?? places.at(-1)!;
  if (!slid || !place.others.length) return place.drum;
  const stops = [...place.others.toReversed(), place.drum];
  const share = (y - place.top) / (place.bottom - place.top);
  return stops[Math.max(0, Math.min(stops.length - 1, Math.floor(share * stops.length)))];
}
