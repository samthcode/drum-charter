import type { DrumSheet } from '../drums';
import { beatsPerBar } from '../count-in';
import type { FollowTimeline } from '../play-follow';
import { perform, QUARTER, type Stroke } from './performance';

/** One played bar of a section's score. Times run from 0 to 1 across the bar. */
type GrooveBar = { quarters: number; seconds: number; strokes: Stroke[] };
export type GrooveStroke = { time: number; stroke: Stroke; /** Playing speed. */ rate: number };

const quartersIn = (meter: string) => {
  const [top, bottom] = meter.split('/').map((n) => parseInt(n, 10));
  return (top * 4) / bottom;
};

/** The score a section plays: the first one shown in it. */
const scoreOf = (sheets: readonly DrumSheet[] | undefined) => sheets?.find((s) => !s.hidden);

/** Get each section's attached score ready to sound under the song. */
export function sectionGrooves(
  sections: readonly { id: string; sheets?: DrumSheet[] }[],
  swing: number,
): Map<string, GrooveBar[]> {
  const grooves = new Map<string, GrooveBar[]>();
  for (const { id, sheets } of sections) {
    const sheet = scoreOf(sheets);
    if (!sheet) continue;
    const { bars, strokes } = perform(sheet, { tempo: 60, swing });
    let next = 0;
    grooves.set(
      id,
      bars.map((bar) => {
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
      }),
    );
  }
  return grooves;
}

/** The strokes that fall between two moments of the song. Each score starts with its section and
 * goes round until the section ends. Every bar is fitted between the click's own barlines, so
 * the score cannot drift from it, and a bar in another metre stays silent. */
export function grooveStrokes(
  timeline: FollowTimeline,
  grooves: ReadonlyMap<string, readonly GrooveBar[]>,
  from: number,
  to: number,
): GrooveStroke[] {
  const found: GrooveStroke[] = [];
  for (const segment of timeline.segments) {
    const end = segment.start + segment.duration;
    if (segment.start >= to) break;
    const bars = grooves.get(segment.id);
    if (end <= from || !bars?.length || !segment.tempo) continue;
    const quarters = quartersIn(segment.tempo.meter);
    const beats = beatsPerBar(segment.tempo.meter);
    let at = segment.start;
    let played = 0;
    for (const piece of segment.pieces) {
      for (let i = 0; i < piece.bars - 1e-6; i++, played++) {
        const start = at + i * piece.secondsPerBar;
        if (start >= to) break;
        const bar = bars[played % bars.length];
        const fits = piece.beats === beats && Math.abs(bar.quarters - quarters) < 1e-6;
        if (!fits || start + piece.secondsPerBar <= from) continue;
        const rate = bar.seconds / piece.secondsPerBar;
        for (const stroke of bar.strokes) {
          const time = start + stroke.time * piece.secondsPerBar;
          if (time >= from && time < to && time < end - 1e-6) found.push({ time, stroke, rate });
        }
      }
      at += piece.bars * piece.secondsPerBar;
    }
  }
  return found;
}
