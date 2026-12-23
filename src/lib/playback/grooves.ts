import type { DrumSheet } from '../drums';
import type { FollowTimeline } from '../play-follow';
import { quartersIn, scoresByBar } from '../score-placement';
import { perform, QUARTER, type Stroke } from './performance';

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
  }
  return found;
}

/** The strokes that fall between two moments of the song. */
export const strokesBetween = (strokes: readonly GrooveStroke[], from: number, to: number) =>
  strokes.filter(({ time }) => time >= from && time < to);
