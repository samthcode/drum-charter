import type { DrumSheet } from '../drums';
import type { FollowTimeline } from '../play-follow';
import { quartersIn, scoresByBar, type HeardBar } from '../score-placement';
import { perform, QUARTER, type Performance, type PlayedBar, type Stroke } from './performance';
import type { Position } from './player';

/** One played bar of a score. Its strokes run from 0 to 1 across the bar. */
type GrooveBar = { quarters: number; seconds: number; strokes: Stroke[] };
export type GrooveStroke = { time: number; stroke: Stroke; /** Playing speed. */ rate: number };

function groove(sheet: DrumSheet, swing: number): GrooveBar[] {
  const { bars, strokes } = perform(sheet, { tempo: 60, swing });
  let next = 0;
  return bars.map((bar) => {
    const first = next;
    while (next < strokes.length && strokes[next].time < bar.end - 1e-6) next++;
    const seconds = bar.end - bar.time;
    return {
      quarters: (bar.ticks[1] - bar.ticks[0]) / QUARTER,
      seconds,
      strokes: strokes
        .slice(first, next)
        .map((s) => ({ ...s, time: (s.time - bar.time) / seconds })),
    };
  });
}

type SegmentBar = { start: number; seconds: number; meter: string };

/** Walk every bar of every segment that has placed scores, with `scoresByBar` resolved. */
function walkPlacedSegments(
  timeline: FollowTimeline,
  sections: readonly { id: string; sheets?: DrumSheet[] }[],
  visit: (bars: SegmentBar[], heard: (HeardBar | null)[], end: number) => void,
) {
  for (const segment of timeline.segments) {
    const sheets = sections.find((s) => s.id === segment.id)?.sheets;
    if (!sheets?.some((s) => s.playsFrom)) continue;
    const end = segment.start + segment.duration;
    let at = segment.start;
    const bars = segment.pieces.flatMap((piece) => {
      const from = at;
      at += piece.bars * piece.secondsPerBar;
      return Array.from({ length: Math.ceil(piece.bars - 1e-6) }, (_, i) => ({
        start: from + i * piece.secondsPerBar,
        seconds: piece.secondsPerBar,
        meter: piece.meter,
      }));
    });
    const heard = scoresByBar(
      sheets,
      bars.map((bar) => bar.meter),
    );
    visit(bars, heard, end);
  }
}

/**
 * Every stroke the chart's placed scores give, in the order they are played. `scoresByBar` says
 * which score a bar plays. Every bar is fitted between the click's own barlines, so a score
 * cannot drift from it, whatever the section's tempo and metre do. Nothing runs on past the bar
 * where its score stops or its section ends.
 */
export function chartStrokes(
  timeline: FollowTimeline,
  sections: readonly { id: string; sheets?: DrumSheet[] }[],
  swing: number,
): GrooveStroke[] {
  const found: GrooveStroke[] = [];
  const ready = new Map<DrumSheet, GrooveBar[]>();
  walkPlacedSegments(timeline, sections, (bars, heard, end) => {
    bars.forEach(({ start, seconds, meter }, i) => {
      const playing = heard[i];
      if (!playing) return;
      const { sheet, index } = playing;
      if (!ready.has(sheet)) ready.set(sheet, groove(sheet, swing));
      const bar = ready.get(sheet)![index];
      // A shorter bar plays as much of the score's bar as it has room for.
      const whole = (seconds * bar.quarters) / quartersIn(meter);
      const rate = bar.seconds / whole;
      const barEnd = Math.min(start + seconds, end);
      let stop = i + 1;
      while (heard[stop]?.sheet === sheet && heard[stop]!.index === index + stop - i) stop++;
      const runEnd = Math.min(bars[stop]?.start ?? end, end);
      for (const stroke of bar.strokes) {
        const time = start + stroke.time * whole;
        if (time >= barEnd - 1e-6) continue;
        const room = (runEnd - time) * rate;
        const length = stroke.length && Math.min(stroke.length, room);
        found.push({
          time,
          rate,
          stroke: length === stroke.length ? stroke : { ...stroke, length },
        });
      }
    });
  });
  return found;
}

/** The strokes that fall between two moments of the song. */
export const strokesBetween = (strokes: readonly GrooveStroke[], from: number, to: number) =>
  strokes.filter(({ time }) => time >= from && time < to);

/** Where a moment falls within one played bar of a score, never leaking into the next bar. */
function placeInBar(
  music: Performance,
  index: number,
  time: number,
  pass: number,
): Position | null {
  const bar = music.bars[index];
  if (!bar) return null;
  const clamped = Math.max(bar.time, Math.min(bar.end, time));
  const { moments, duration } = music;
  let low = 0;
  let high = moments.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (moments[middle].time <= clamped + 1e-6 && moments[middle].time < bar.end - 1e-6)
      low = middle + 1;
    else high = middle;
  }
  const i = low - 1;
  const last = moments[i];
  const from =
    last && last.time >= bar.time - 1e-6 && last.time < bar.end - 1e-6
      ? last
      : { time: bar.time, tick: bar.ticks[0] };
  const next = moments[i + 1];
  const to =
    next && next.time > from.time + 1e-6 && next.time < bar.end - 1e-6
      ? next
      : { time: bar.end, tick: bar.ticks[1] };
  const share = to.time > from.time ? (clamped - from.time) / (to.time - from.time) : 0;
  return {
    time: clamped,
    index,
    bar: bar.bar,
    pass,
    from: from.tick,
    to: to.tick,
    share: Math.max(0, Math.min(1, share)),
    progress: duration ? Math.min(1, clamped / duration) : 0,
  };
}

type ChartScoreSlot = {
  start: number;
  end: number;
  whole: number;
  sheet: DrumSheet;
  index: number;
  perf: Performance;
  bar: PlayedBar;
  slot: number;
};

export type ChartScorePosition = {
  sheetId: string;
  position: Position;
};

export type ChartScoreTrack = {
  /** Which placed score is playing at song time `t`, and where inside it. */
  at: (time: number, countIn?: boolean) => ChartScorePosition | null;
};

/**
 * Maps song time from Play & follow onto the exact score and position currently playing, using
 * the same bar-line mapping as `chartStrokes` so the visual playhead never drifts from the beat.
 */
export function chartScoreTrack(
  timeline: FollowTimeline,
  sections: readonly { id: string; sheets?: DrumSheet[] }[],
  swing: number,
): ChartScoreTrack {
  const slots: ChartScoreSlot[] = [];
  const ready = new Map<DrumSheet, Performance>();
  walkPlacedSegments(timeline, sections, (bars, heard, end) => {
    bars.forEach(({ start, seconds, meter }, i) => {
      const playing = heard[i];
      if (!playing) return;
      const barEnd = Math.min(start + seconds, end);
      if (barEnd <= start + 1e-6) return;
      const { sheet, index } = playing;
      let perf = ready.get(sheet);
      if (!perf) {
        perf = perform(sheet, { tempo: 60, swing });
        ready.set(sheet, perf);
      }
      const bar = perf.bars[index];
      if (!bar) return;
      const quarters = (bar.ticks[1] - bar.ticks[0]) / QUARTER;
      const whole = (seconds * quarters) / quartersIn(meter);
      slots.push({ start, end: barEnd, whole, sheet, index, perf, bar, slot: slots.length });
    });
  });

  return {
    at(time: number, countIn = false) {
      if (!slots.length) return null;
      if (countIn) {
        const first = slots[0];
        if (first.start > 1e-6) return null;
        const position = placeInBar(first.perf, first.index, first.bar.time, first.slot + 1);
        return position ? { sheetId: first.sheet.id, position: { ...position, count: 1 } } : null;
      }
      if (time < 0) return null;
      let low = 0;
      let high = slots.length;
      while (low < high) {
        const mid = (low + high) >> 1;
        if (slots[mid].start <= time) low = mid + 1;
        else high = mid;
      }
      const slot = slots[low - 1];
      if (!slot || time >= slot.end) return null;
      const fraction = (time - slot.start) / slot.whole;
      const scoreTime = slot.bar.time + fraction * (slot.bar.end - slot.bar.time);
      const position = placeInBar(slot.perf, slot.index, scoreTime, slot.slot + 1);
      return position ? { sheetId: slot.sheet.id, position } : null;
    },
  };
}
