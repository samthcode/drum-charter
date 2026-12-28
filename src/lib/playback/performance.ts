import {
  barMeter,
  beatCells,
  beatLengths,
  coveredBeats,
  DYNAMICS,
  feelAt,
  gridStep,
  hasGrace,
  isFoot,
  scoreBeats,
  slot,
  strokeOf,
  type Drum,
  type DrumHit,
  type DrumSheet,
  type Feel,
  type Point,
  TEMPO_UNITS,
} from '../drums';
import { playOrder } from '../drum-form';
import { beatGroups } from '../drum-metres';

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
  /** How hard, from 0 to 1. Only an accent goes past 1, so it still stands out in *ff*. */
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
export type Beat = {
  time: number;
  /** 0 the first beat of the bar, 1 the first of another group of beats, 2 any other beat and 3
   * halfway through one. */
  weight: 0 | 1 | 2 | 3;
};
/** A bar as played. A repeated bar comes up once for each time through. */
export type PlayedBar = {
  bar: number;
  /** Which time through this bar is, from 1. */
  pass: number;
  /** Where the bar starts and ends in the written score, in ticks. */
  ticks: readonly [number, number];
  time: number;
  end: number;
  /** Beats of the click, with the halfway points between them. */
  beats: Beat[];
  /** Its metre in seconds, at the tempo it starts in: what to count before coming in here. A held
   * note or a rit. inside the bar is not counted. */
  count: { beats: number[]; length: number };
};
export type Performance = {
  strokes: Stroke[];
  moments: Moment[];
  bars: PlayedBar[];
  duration: number;
  /** Quarter notes a minute at the start. */
  tempo: number;
};

/** How far a swung pair leans: the first note's share of the two. */
export const SWING_RANGE = [0.5, 0.75] as const;
export const TRIPLET_SWING = 2 / 3;

export type PerformOptions = {
  /** Quarter notes a minute, for a score that does not say. */
  tempo: number;
  /** The long note's share of a swung pair. */
  swing?: number;
  /** Play everything with this feel, whatever the score says. */
  feel?: Feel;
  /** An inclusive range of written bars to play once through, in place of the whole score. */
  range?: readonly [number, number];
};

const LEVELS: Record<(typeof DYNAMICS)[number], number> = {
  pp: 0.2,
  p: 0.32,
  mp: 0.46,
  mf: 0.62,
  f: 0.78,
  ff: 0.88,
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
    barEnd: (bar: number) => beats[starts[bar + 1]]?.start ?? last.start + last.length,
    at: (p: Point) => beats[starts[p.bar] + p.beat].start + p.tick,
  };
}

/** How loud the score is at each tick: a written dynamic holds until the next, and a hairpin
 * moves smoothly to where it leads. */
export function dynamicLevels(sheet: DrumSheet): (tick: number) => number {
  const clock = scoreClock(sheet);
  const { at } = clock;
  const beats = clock.beats.map((b) => b.start);
  const onsets = [
    ...clock.beats.flatMap((b) => sheet.bars[b.bar][b.beat].hits.map((h) => b.start + h.tick)),
    ...(sheet.polyrhythms ?? []).flatMap((rhythm) => {
      const span = coveredBeats(sheet, rhythm, clock.beats);
      const length = span.reduce((sum, b) => sum + b.length, 0);
      return rhythm.hits.flatMap((h) =>
        span.length ? [span[0].start + (h.tick * length) / rhythm.steps] : [],
      );
    }),
  ].sort((a, b) => a - b);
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
      const start = latest(from);
      // The dynamic it leads to is often written just past its end, on the next beat or stroke.
      const next = [beats, onsets].map((list) => list.find((tick) => tick > to) ?? to);
      const goal = marks
        .filter((m) => m.tick > to && m.tick <= Math.max(...next))
        .sort((a, b) => a.tick - b.tick)
        .find((m) => (m.level - start) * sign > 0);
      const path = [{ tick: from, level: start }];
      path.push(
        ...marks.filter((m) => m.tick > from && m.tick <= to).sort((a, b) => a.tick - b.tick),
      );
      const last = path.at(-1)!;
      if (last.tick < to) {
        const level =
          goal?.level ?? Math.max(LEVELS.pp / 2, Math.min(1, last.level + sign * HAIRPIN));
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

/** How much an accent adds, and the least it multiplies by. The second keeps it at least 3 dB over
 * a plain note on every drum, however loud the music already is. */
const LIFTS = { accent: [0.18, 1.34], marcato: [0.27, 1.55] } as const;

function velocityOf(hit: DrumHit, level: number) {
  if (hit.mark === 'ghost') return Math.max(0.1, level * 0.38);
  if (hit.mark !== 'accent' && hit.mark !== 'marcato') return level;
  const [more, times] = LIFTS[hit.mark];
  return Math.max(level + more, level * times);
}

function soundOf({ drum, technique, stroke }: DrumHit): Sound {
  if (stroke === 'buzz') return 'buzz';
  if (technique === 'cross-stick') return 'cross';
  if (technique === 'rimshot') return 'rimshot';
  if (technique === 'half-open') return 'half';
  if (technique === 'bark' || drum === 'open') return 'open';
  if (drum === 'pedal') return technique === 'splash' ? 'foot' : 'pedal';
  return drum === 'bell' ? 'bell' : 'hit';
}

type Written = Omit<Stroke, 'time' | 'length'> & {
  /** Its place in the written score, and where swing moves it to. */
  tick: number;
  swung: number;
  until?: number;
};

/** Where swing moves a place in a pair of notes `length` ticks long. */
function lean(tick: number, length: number, share: number) {
  const half = length / 2;
  return tick < half ? tick * share * 2 : length * share + (tick - half) * (1 - share) * 2;
}
/** Where a place in a beat falls once swung. Triplets and other tuplets already have a lilt. */
function swungTick(tick: number, length: number, feel: Feel, share: number) {
  if (feel === 'straight') return tick;
  if (feel === 'swing-16') return tick - (tick % 24) + lean(tick % 24, 24, share);
  return length === QUARTER ? lean(tick, QUARTER, share) : tick;
}

/** Every stroke of the score at its exact place, in ticks from the first bar. */
function writtenStrokes(sheet: DrumSheet, swing: (bar: number) => SwingAt): Written[] {
  const clock = scoreClock(sheet);
  const level = dynamicLevels(sheet);
  const swells = (sheet.expressions ?? []).flatMap((e) =>
    e.kind === 'swell' ? [{ from: clock.at(e.at), to: clock.at(e.end), drum: e.drum }] : [],
  );
  const strokes: Written[] = [];
  const add = (
    hit: DrumHit,
    tick: number,
    swung: number,
    weight: Stroke['weight'],
    until: () => number,
  ) => {
    const at = level(tick);
    const stroke: Written = {
      tick,
      swung,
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
    const { feel, share } = swing(bar);
    const placed = music.hits.map((hit) => {
      const cell = cells.findLast((c) => c.start <= hit.tick)!;
      const step = gridStep(hit.tick - cell.start, cell.length, cell.division);
      const tick = cell.start + (step * cell.length) / cell.division;
      // Only plain halves, quarters and eighths of a beat lean.
      const plain = Number.isInteger(tick / 3) && !(cell.division % 3 && cell.length === 72);
      const tuplet = cell.length === 72 ? !plain : ![1, 2, 4, 8].includes(cell.division);
      return { hit, tick, swung: tuplet ? tick : swungTick(tick, length, feel, share) };
    });
    for (const { hit, tick, swung } of placed) {
      const next = () =>
        Math.min(
          length,
          ...placed.flatMap((p) => (p.tick > tick && !isFoot(p.hit.drum) ? [p.swung] : [])),
        );
      const weight = !tick ? (beat ? 1 : 0) : tick % 24 && tick % 16 ? 3 : 2;
      add(hit, start + tick, start + swung, weight, () => start + next());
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
      const tick = at(hit.tick);
      add(hit, tick, tick, hit.tick ? 2 : rhythm.beat ? 1 : 0, () => at(next));
    }
  }
  return strokes.sort((a, b) => a.tick - b.tick);
}
type SwingAt = { feel: Feel; share: number };

/** How far a rit. or accel. goes when nothing written says where it arrives. */
const RIT = 0.72;
const ACCEL = 1.32;
/** A fermata never adds more than this many ticks of waiting. */
const HOLD_MAX = 4 * QUARTER;

/** The tempo written at the very start, in quarter notes a minute. */
export function writtenTempo(sheet: DrumSheet): number | undefined {
  for (const e of sheet.expressions ?? [])
    if (e.kind === 'tempo' && !e.at.bar && !e.at.beat && !e.at.tick)
      return (e.bpm * TEMPO_UNITS[e.unit]) / QUARTER;
}

type TempoMark = {
  kind: 'tempo' | 'a-tempo' | 'rit' | 'accel';
  from: number;
  to: number;
  tempo: number;
};
type Slope = { from: number; to: number; start: number; end: number };
/** Seconds from the start of the written score to any tick, through every change of tempo. It
 * follows written order, so a repeat comes back at the tempo that belongs there. */
function scoreTime(
  sheet: DrumSheet,
  base: number,
  onsets: (readonly [tick: number, swung: number])[],
) {
  const clock = scoreClock(sheet);
  const marks = (sheet.expressions ?? [])
    .flatMap((e): TempoMark[] => {
      const from = clock.at(e.at);
      if (e.kind === 'tempo')
        return [{ kind: e.kind, from, to: from, tempo: (e.bpm * TEMPO_UNITS[e.unit]) / QUARTER }];
      if (e.kind === 'a-tempo') return [{ kind: e.kind, from, to: from, tempo: 0 }];
      if (e.kind === 'rit' || e.kind === 'accel')
        return [{ kind: e.kind, from, to: clock.at(e.end), tempo: 0 }];
      return [];
    })
    .sort((a, b) => a.from - b.from || a.to - b.to);
  let tempo = base;
  let own = base;
  let at = 0;
  const slopes: Slope[] = [];
  const hold = (to: number) => {
    if (to > at) slopes.push({ from: at, to, start: tempo, end: tempo });
    at = Math.max(at, to);
  };
  for (const mark of marks) {
    hold(mark.from);
    if (mark.kind === 'tempo') tempo = own = mark.tempo;
    else if (mark.kind === 'a-tempo') tempo = own;
    else {
      const slowing = mark.kind === 'rit';
      const goal = marks.find((m) => m.kind === 'tempo' && m.from === mark.to)?.tempo;
      const arrives = goal && (slowing ? goal < tempo : goal > tempo);
      const end = arrives ? goal : tempo * (slowing ? RIT : ACCEL);
      slopes.push({ from: at, to: mark.to, start: tempo, end });
      at = mark.to;
      tempo = end;
    }
  }
  hold(clock.end);
  const holds = (sheet.expressions ?? []).flatMap((e) => {
    if (e.kind !== 'fermata') return [];
    const at = clock.at(e.at);
    // Wait from where the note really sounds, which swing may have moved.
    const from = onsets.find(([tick]) => Math.abs(tick - at) < 0.01)?.[1] ?? at;
    const to = onsets.find(([tick]) => tick > at + 0.01)?.[1] ?? clock.barEnd(e.at.bar);
    return [{ from, to, extra: Math.min(HOLD_MAX, to - from) }];
  });

  /** Seconds along part of a slope. The tempo changes evenly along the notes. */
  const along = ({ from, to, start, end }: Slope, tick: number) => {
    const ticks = Math.min(tick, to) - from;
    if (ticks <= 0) return 0;
    const gain = (end - start) / (to - from);
    const quarters =
      Math.abs(gain) < 1e-9 ? ticks / start : Math.log1p((gain * ticks) / start) / gain;
    return (quarters * 60) / QUARTER;
  };
  const tempoAt = (tick: number) => {
    const s = slopes.find((slope) => tick < slope.to) ?? slopes.at(-1)!;
    return s.start + ((s.end - s.start) * (tick - s.from)) / (s.to - s.from);
  };
  const waits = holds.map((h) => ({ ...h, seconds: (h.extra * 60) / (tempoAt(h.from) * QUARTER) }));
  return {
    tempoAt,
    at: (tick: number) =>
      slopes.reduce((sum, slope) => sum + along(slope, tick), 0) +
      waits.reduce(
        (sum, { from, to, seconds }) =>
          sum + seconds * Math.max(0, Math.min(1, (tick - from) / (to - from))),
        0,
      ),
    /** Whether a held note has stopped the beat. */
    held: (tick: number) => waits.some((w) => tick > w.from + 0.01 && tick < w.to - 0.01),
  };
}

/** Turn a score into everything a player needs: what to strike and when, the beats of the click
 * and the moments to show. It never changes the score. */
export function perform(
  sheet: DrumSheet,
  { tempo, range, swing = TRIPLET_SWING, feel }: PerformOptions,
): Performance {
  const clock = scoreClock(sheet);
  const swingAt = (bar: number): SwingAt => ({ feel: feel ?? feelAt(sheet, bar), share: swing });
  const written = writtenStrokes(sheet, swingAt);
  const own = writtenTempo(sheet) ?? tempo;
  const seconds = scoreTime(
    sheet,
    own,
    // Where a swung and an even stroke share a place, the later one counts.
    [
      ...new Map(
        [...written].sort((a, b) => a.swung - b.swung).map((s) => [s.tick, s.swung] as const),
      ),
    ].sort((a, b) => a[0] - b[0]),
  );
  const order = range
    ? Array.from({ length: range[1] - range[0] + 1 }, (_, i) => ({ bar: range[0] + i, pass: 1 }))
    : playOrder(sheet).slice(0, PLAYED_BARS_MAX);
  /** A bar's music timed from its own barline, the same each time it comes round. */
  type BarMusic = Omit<Performance, 'bars' | 'tempo'> & Pick<PlayedBar, 'beats' | 'count'>;
  const bars = new Map<number, BarMusic>();
  const barMusic = (bar: number) => {
    const start = clock.barStart(bar);
    const end = clock.barEnd(bar);
    const zero = seconds.at(start);
    const time = (tick: number) => seconds.at(tick) - zero;
    const meter = barMeter(sheet, bar);
    const share = swingAt(bar);
    const moments = new Map<number, Moment>();
    const strokes = written
      .filter((s) => s.tick >= start - 1e-6 && s.tick < end - 1e-6)
      .map(({ tick, swung, until, ...stroke }): Stroke => {
        moments.set(tick, { time: time(swung), tick, onset: true });
        const at = time(swung);
        return { ...stroke, time: at, ...(until !== undefined && { length: time(until) - at }) };
      });
    const stressed = new Set<number>();
    beatGroups(meter).reduce((beat, size) => (stressed.add(beat), beat + size), 0);
    const beats: Beat[] = [];
    const steady = 60 / (seconds.tempoAt(start) * QUARTER);
    const count = { beats: [] as number[], length: (end - start) * steady };
    let beat = start;
    for (const [index, length] of beatLengths(meter).entries()) {
      const weight = !index ? 0 : stressed.has(index) ? 1 : 2;
      count.beats.push((beat - start) * steady);
      if (!seconds.held(beat)) beats.push({ time: time(beat), weight });
      for (let part = 24; part < length; part += 24) {
        const tick = beat + swungTick(part, length, share.feel, share.share);
        if (!seconds.held(tick)) beats.push({ time: time(tick), weight: 3 });
      }
      if (!moments.has(beat)) moments.set(beat, { time: time(beat), tick: beat, onset: false });
      beat += length;
    }
    const music = {
      strokes,
      beats,
      count,
      moments: [...moments.values()].sort((a, b) => a.time - b.time),
      duration: time(end),
    };
    bars.set(bar, music);
    return music;
  };
  const result: Performance = { strokes: [], moments: [], bars: [], duration: 0, tempo: own };
  let played = 0;
  for (const { bar, pass } of order) {
    const music = bars.get(bar) ?? barMusic(bar);
    const later = <T extends { time: number }>(items: T[]) =>
      items.map((item) => ({ ...item, time: item.time + played }));
    result.strokes.push(...later(music.strokes));
    result.moments.push(...later(music.moments));
    result.bars.push({
      bar,
      pass,
      ticks: [clock.barStart(bar), clock.barEnd(bar)],
      time: played,
      end: played + music.duration,
      beats: later(music.beats),
      count: music.count,
    });
    played += music.duration;
  }
  result.duration = played;
  return result;
}

/** A score marked to repeat for hours still has to end somewhere. */
const PLAYED_BARS_MAX = 2000;

/** Where the music is at this instant, for drawing. */
export type Position = {
  time: number;
  /** Which of the played bars this is, counting every time through. */
  index: number;
  bar: number;
  pass: number;
  /** The place last passed and the one being moved towards, in ticks from the start of the
   * written score, and how far along the way it is from 0 to 1. */
  from: number;
  to: number;
  share: number;
  /** How far through the whole performance, from 0 to 1. */
  progress: number;
  /** The number to show while counting in. */
  count?: number;
};

/** The last item at or before a time, or -1. */
export function lastBefore(items: readonly { time: number }[], time: number) {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (items[middle].time <= time + 1e-6) low = middle + 1;
    else high = middle;
  }
  return low - 1;
}

/** The place in the written score at a moment of the music. */
export function placeAt(music: Performance, time: number): Position | null {
  const { bars, moments, duration } = music;
  const index = Math.max(0, lastBefore(bars, time));
  const bar = bars[index];
  if (!bar) return null;
  const i = lastBefore(moments, time);
  const start = { time: bar.time, tick: bar.ticks[0] };
  const last = moments[i];
  const from = last && last.time >= bar.time - 1e-6 ? last : start;
  const next = moments[i + 1];
  // A repeat or a jump leaps back. Run to the end of this bar rather than across the page.
  const to = next && next.time < bar.end - 1e-6 ? next : { time: bar.end, tick: bar.ticks[1] };
  const share = to.time > from.time ? (time - from.time) / (to.time - from.time) : 0;
  return {
    time,
    index,
    bar: bar.bar,
    pass: bar.pass,
    from: from.tick,
    to: to.tick,
    share: Math.max(0, Math.min(1, share)),
    progress: duration ? Math.min(1, time / duration) : 0,
  };
}
