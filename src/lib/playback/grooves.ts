import type { DrumSheet } from '../drums';
import type { FollowTimeline } from '../play-follow';
import { pieceDuration, pieceTimeAtBar } from '../section-tempo';
import { quartersIn, scoresByBar, type HeardBar } from '../score-placement';
import {
  lastBefore,
  perform,
  placeAt,
  QUARTER,
  type Performance,
  type PlayedBar,
  type Position,
  type Stroke,
} from './performance';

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
      at += pieceDuration(piece);
      return Array.from({ length: Math.ceil(piece.bars - 1e-6) }, (_, i) => {
        const barStart = pieceTimeAtBar(piece, i);
        const barEnd = pieceTimeAtBar(piece, Math.min(piece.bars, i + 1));
        return {
          start: from + barStart,
          seconds: barEnd - barStart,
          meter: piece.meter,
        };
      });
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

/** Place a moment within one played bar, clamped just inside its end so `placeAt` never leaks
 * into the next bar of the score. */
function placeInBar(
  perf: Performance,
  bar: PlayedBar,
  time: number,
  pass: number,
): Position | null {
  const clamped = Math.max(bar.time, Math.min(bar.end - 2e-6, time));
  const pos = placeAt(perf, clamped);
  return pos ? { ...pos, pass } : null;
}

type ChartScoreSlot = {
  start: number;
  end: number;
  whole: number;
  sheet: DrumSheet;
  perf: Performance;
  bar: PlayedBar;
  index: number;
  slot: number;
};

export type ChartScorePosition = {
  sheetId: string;
  position: Position;
};

/** One bar of a score as the song plays it: `index` is its place in playing order, and `whole` how
 * long it would last if its section did not cut it short. */
export type ScorePass = {
  bar: number;
  index: number;
  start: number;
  end: number;
  whole: number;
  /** When it reaches a place in the bar, in ticks from its barline. */
  at: (tick: number) => number;
};

export type ChartScoreTrack = {
  /** Every bar played, in the order of the song. */
  passes: ScorePass[];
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
      slots.push({ start, end: barEnd, whole, sheet, perf, bar, index, slot: slots.length });
    });
  });

  return {
    passes: slots.map(({ bar, perf: { moments }, index, start, end, whole }) => ({
      bar: bar.bar,
      index,
      start,
      end,
      whole,
      at(tick) {
        const place = bar.ticks[0] + tick;
        const after = (i: number) =>
          moments[i + 1]?.time < bar.end - 1e-6
            ? moments[i + 1]
            : { time: bar.end, tick: bar.ticks[1] };
        let i = lastBefore(moments, bar.time);
        while (after(i).tick <= place && after(i).time < bar.end - 1e-6) i++;
        const [from, to] = [moments[i], after(i)];
        const time =
          from.time + ((place - from.tick) / (to.tick - from.tick)) * (to.time - from.time);
        return start + ((time - bar.time) / (bar.end - bar.time)) * whole;
      },
    })),
    at(time: number, countIn = false) {
      if (!slots.length) return null;
      if (countIn) {
        const first = slots[0];
        if (first.start > 1e-6) return null;
        const position = placeInBar(first.perf, first.bar, first.bar.time, first.slot + 1);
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
      const position = placeInBar(slot.perf, slot.bar, scoreTime, slot.slot + 1);
      return position ? { sheetId: slot.sheet.id, position } : null;
    },
  };
}
