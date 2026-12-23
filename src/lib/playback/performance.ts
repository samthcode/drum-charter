import {
  barMeter,
  beatCells,
  beatLengths,
  coveredBeats,
  DYNAMICS,
  gridStep,
  hasGrace,
  isFoot,
  passageAt,
  scoreBeats,
  slot,
  strokeOf,
  type Drum,
  type DrumHit,
  type DrumSheet,
  type Point,
} from '../drums';

/** Ticks in a quarter note, as the score stores them. */
export const QUARTER = 48;

/** The instruments of a kit. The open hat and pedal are ways to play the hi-hat, the bell a way
 * to play the ride. */
export const VOICES = [
  'kick',
  'kick2',
  'snare',
  'hat',
  'high',
  'mid',
  'floor',
  'floor2',
  'ride',
  'crash',
  'crash2',
  'china',
  'splash',
  'cowbell',
] as const;
export type Voice = (typeof VOICES)[number];

/** How a stroke is played. A kit without its own recording of one falls back (`FALLBACKS`). */
export type Sound =
  'hit' | 'rimshot' | 'cross' | 'buzz' | 'half' | 'open' | 'pedal' | 'foot' | 'bell' | 'swell';

export const voiceOf = (drum: Drum): Voice =>
  drum === 'pedal' ? 'hat' : (slot(drum) as Exclude<Drum, 'open' | 'bell' | 'pedal'>);

/** One stroke to play. `time` and `length` are seconds at the score's own tempo, so a player
 * running at another speed scales them. */
export type Stroke = {
  time: number;
  voice: Voice;
  sound: Sound;
  /** How hard, from 0 to 1. */
  velocity: number;
  /** Where it falls: 0 the start of a bar, 1 a beat, 2 half a beat, 3 anything finer. */
  weight: 0 | 1 | 2 | 3;
  /** Lead-in strokes just before this one, and the drum that plays them. */
  grace?: { count: 1 | 2; voice: Voice };
  /** How long a buzz or a swell goes on. */
  length?: number;
  /** The strength a swell grows to. */
  to?: number;
  /** Closed or grabbed straight after the stroke. */
  damped?: boolean;
  ghost?: boolean;
  hand?: 'L' | 'R';
};
/** A moment to show on the stave: `tick` counts from the start of the written score. */
export type Moment = { time: number; tick: number; onset: boolean };
export type Beat = { time: number; index: number; half?: boolean };
/** A bar as played. A repeated bar comes up once for each time through. */
export type PlayedBar = {
  bar: number;
  /** Which time through this bar is, from 1. */
  pass: number;
  time: number;
  end: number;
  /** Beats of the click, with the halfway points between them. */
  beats: Beat[];
};
export type Performance = {
  strokes: Stroke[];
  moments: Moment[];
  bars: PlayedBar[];
  duration: number;
  /** Quarter notes a minute at the start. */
  tempo: number;
};

export type PerformOptions = {
  /** Quarter notes a minute. */
  tempo: number;
  /** An inclusive range of written bars to play once through, in place of the whole score. */
  range?: readonly [number, number];
};

const LEVELS: Record<(typeof DYNAMICS)[number], number> = {
  pp: 0.2,
  p: 0.32,
  mp: 0.46,
  mf: 0.62,
  f: 0.78,
  ff: 0.94,
};
const DEFAULT_LEVEL = LEVELS.mf;
/** What a hairpin gains or loses when nothing written says where it goes. */
const HAIRPIN = 0.24;

/** Every beat's start, and a way from a place in the score to ticks from its first bar. */
function scoreClock(sheet: DrumSheet) {
  const beats = scoreBeats(sheet);
  const starts = sheet.bars.map((_, bar) => beats.findIndex((b) => b.bar === bar));
  const last = beats.at(-1)!;
  return {
    beats,
    end: last.start + last.length,
    barStart: (bar: number) => beats[starts[bar]].start,
    at: (p: Point) => beats[starts[p.bar] + p.beat].start + p.tick,
  };
}

/** How loud the score is at each tick: a written dynamic holds until the next, and a hairpin
 * moves smoothly to where it leads. */
export function dynamicLevels(sheet: DrumSheet): (tick: number) => number {
  const { at } = scoreClock(sheet);
  type Mark = { tick: number; level: number };
  const marks: Mark[] = [{ tick: -1, level: DEFAULT_LEVEL }];
  for (const e of sheet.expressions ?? [])
    if (e.kind === 'dynamic') marks.push({ tick: at(e.at), level: LEVELS[e.value] });
  const latest = (tick: number) =>
    marks.reduce((best, m) => (m.tick <= tick && m.tick >= best.tick ? m : best)).level;
  const slopes = (sheet.expressions ?? [])
    .flatMap((e) =>
      e.kind === 'crescendo' || e.kind === 'diminuendo'
        ? [{ from: at(e.at), to: at(e.end), sign: e.kind === 'crescendo' ? 1 : -1 }]
        : [],
    )
    .sort((a, b) => a.from - b.from)
    .map(({ from, to, sign }) => {
      const path = [{ tick: from, level: latest(from) }];
      path.push(
        ...marks.filter((m) => m.tick > from && m.tick <= to).sort((a, b) => a.tick - b.tick),
      );
      const last = path.at(-1)!;
      if (last.tick < to) {
        const level = Math.max(LEVELS.pp / 2, Math.min(1, last.level + sign * HAIRPIN));
        path.push({ tick: to, level });
        marks.push({ tick: to, level });
      }
      return path;
    });
  return (tick) => {
    const slope = slopes.find((path) => path[0].tick <= tick && tick < path.at(-1)!.tick);
    if (!slope) return latest(tick);
    const i = slope.findIndex((p) => p.tick > tick);
    const [a, b] = [slope[i - 1], slope[i]];
    return a.level + ((b.level - a.level) * (tick - a.tick)) / (b.tick - a.tick);
  };
}

const ACCENT = 0.18;
const MARCATO = 0.27;

function velocityOf(hit: DrumHit, level: number) {
  if (hit.mark === 'ghost') return Math.max(0.1, level * 0.38);
  const lift = hit.mark === 'accent' ? ACCENT : hit.mark === 'marcato' ? MARCATO : 0;
  return Math.min(1, level + lift);
}

function soundOf({ drum, technique, stroke }: DrumHit): Sound {
  if (stroke === 'buzz') return 'buzz';
  if (technique === 'cross-stick') return 'cross';
  if (technique === 'rimshot') return 'rimshot';
  if (technique === 'half-open') return 'half';
  if (technique === 'bark' || drum === 'open') return 'open';
  if (drum === 'pedal') return 'pedal';
  return drum === 'bell' ? 'bell' : 'hit';
}

type Written = Omit<Stroke, 'time' | 'length'> & { tick: number; until?: number };

/** Every stroke of the score at its exact place, in ticks from the first bar. */
function writtenStrokes(sheet: DrumSheet): Written[] {
  const clock = scoreClock(sheet);
  const level = dynamicLevels(sheet);
  const swells = (sheet.expressions ?? []).flatMap((e) =>
    e.kind === 'swell' ? [{ from: clock.at(e.at), to: clock.at(e.end), drum: e.drum }] : [],
  );
  const strokes: Written[] = [];
  const add = (hit: DrumHit, tick: number, weight: Stroke['weight'], until: () => number) => {
    const at = level(tick);
    const stroke: Written = {
      tick,
      voice: voiceOf(hit.drum),
      sound: soundOf(hit),
      velocity: velocityOf(hit, at),
      weight,
    };
    if (hit.mark === 'ghost') stroke.ghost = true;
    if (hit.hand) stroke.hand = hit.hand;
    if (hasGrace(hit))
      stroke.grace = {
        count: strokeOf(hit) === 'drag' ? 2 : 1,
        voice: voiceOf(hit.graceFrom ?? hit.drum),
      };
    if (hit.stroke === 'buzz') stroke.until = until();
    if (hit.technique === 'bark' || hit.technique === 'choke') stroke.damped = true;
    const swell = swells.find((s) => Math.abs(s.from - tick) < 0.01 && s.drum === hit.drum);
    if (swell) {
      // The roll takes the place of the stroke it grows from.
      stroke.sound = 'swell';
      stroke.until = swell.to;
      stroke.to = Math.min(1, level(swell.to - 0.01) + 0.1);
      stroke.velocity = Math.min(at, stroke.to) * 0.35;
      delete stroke.grace;
    }
    strokes.push(stroke);
  };
  for (const { bar, beat, start, length } of clock.beats) {
    const music = sheet.bars[bar][beat];
    const cells = beatCells(music, length);
    const placed = music.hits.map((hit) => {
      const cell = cells.findLast((c) => c.start <= hit.tick)!;
      const step = gridStep(hit.tick - cell.start, cell.length, cell.division);
      return { hit, tick: cell.start + (step * cell.length) / cell.division };
    });
    for (const { hit, tick } of placed) {
      const next = () =>
        Math.min(
          length,
          ...placed.flatMap((p) => (p.tick > tick && !isFoot(p.hit.drum) ? [p.tick] : [])),
        );
      const weight = !tick ? (beat ? 1 : 0) : tick % 24 && tick % 16 ? 3 : 2;
      add(hit, start + tick, weight, () => start + next());
    }
  }
  for (const rhythm of sheet.polyrhythms ?? []) {
    const beats = coveredBeats(sheet, rhythm, clock.beats);
    if (!beats.length) continue;
    const [{ start }] = beats;
    const span = beats.reduce((sum, b) => sum + b.length, 0);
    const at = (step: number) => start + (step * span) / rhythm.steps;
    for (const hit of rhythm.hits) {
      const next = Math.min(
        rhythm.steps,
        ...rhythm.hits.flatMap((h) => (h.tick > hit.tick && !isFoot(h.drum) ? [h.tick] : [])),
      );
      add(hit, at(hit.tick), hit.tick ? 2 : rhythm.beat ? 1 : 0, () => at(next));
    }
  }
  return strokes.sort((a, b) => a.tick - b.tick);
}

/** A score marked to repeat for hours still has to end somewhere. */
const PLAYED_BARS_MAX = 2000;

/** The bars in the order they are played, following every repeat. */
export function playOrder(sheet: DrumSheet): { bar: number; pass: number }[] {
  const order: { bar: number; pass: number }[] = [];
  for (let bar = 0; bar < sheet.bars.length && order.length < PLAYED_BARS_MAX;) {
    const passage = passageAt(sheet, bar);
    const end = passage?.end ?? bar;
    for (let pass = 1; pass <= (passage?.plays ?? 1); pass++)
      for (let i = bar; i <= end && order.length < PLAYED_BARS_MAX; i++)
        order.push({ bar: i, pass });
    bar = end + 1;
  }
  return order;
}

/** Turn a score into everything a player needs: what to strike and when, the beats of the click
 * and the moments to show. It never changes the score. */
export function perform(sheet: DrumSheet, { tempo, range }: PerformOptions): Performance {
  const clock = scoreClock(sheet);
  const written = writtenStrokes(sheet);
  const order = range
    ? Array.from({ length: range[1] - range[0] + 1 }, (_, i) => ({ bar: range[0] + i, pass: 1 }))
    : playOrder(sheet);
  const second = 60 / (tempo * QUARTER);
  const result: Performance = { strokes: [], moments: [], bars: [], duration: 0, tempo };
  const byBar = sheet.bars.map((_, bar) => {
    const start = clock.barStart(bar);
    const lengths = beatLengths(barMeter(sheet, bar));
    const end = start + lengths.reduce((sum, n) => sum + n, 0);
    return {
      start,
      end,
      lengths,
      strokes: written.filter((s) => s.tick >= start - 1e-6 && s.tick < end - 1e-6),
    };
  });
  let played = 0;
  for (const { bar, pass } of order) {
    const { start, end, lengths, strokes } = byBar[bar];
    const offset = played - start;
    const time = (tick: number) => (tick + offset) * second;
    const onsets = new Set<number>();
    for (const { tick, until, ...stroke } of strokes) {
      onsets.add(tick);
      result.strokes.push({
        ...stroke,
        time: time(tick),
        ...(until === undefined ? {} : { length: time(until) - time(tick) }),
      });
    }
    let beat = start;
    const beats: Beat[] = [];
    for (const [index, length] of lengths.entries()) {
      beats.push({ time: time(beat), index });
      for (let part = 24; part < length; part += 24)
        beats.push({ time: time(beat + part), index, half: true });
      if (!onsets.has(beat)) result.moments.push({ time: time(beat), tick: beat, onset: false });
      beat += length;
    }
    for (const tick of onsets) result.moments.push({ time: time(tick), tick, onset: true });
    result.bars.push({ bar, pass, time: time(start), end: time(end), beats });
    played += end - start;
  }
  result.moments.sort((a, b) => a.time - b.time);
  result.duration = played * second;
  return result;
}
