'use client';

import { memo, useEffect, useMemo, useState } from 'react';
import type { DrumSheet } from '@/lib/drums';
import type { ScorePass } from '@/lib/playback/grooves';
import {
  displayGain,
  levelBetween,
  levelFor,
  peakPyramid,
  type Peaks,
} from '@/lib/reference-media/peaks';
import type { ReferencePlayer } from '@/lib/reference-media/player';
import { passesAt, songSpans, type TimedSpan } from '@/lib/score-recording';
import type { Tape } from '@/lib/score-tape';
import styles from './score-tape.module.css';

/** From one line of the waveform to the next, in CSS pixels. */
const PITCH = 3;

/** The recording over the bars it was heard in, stretched to meet the notes. A tap goes there. */
export const ScoreWave = memo(function ScoreWave({
  player,
  peaks,
  passes,
  sheet,
  tape,
  px,
  offset,
  from,
  to,
  height,
}: {
  player: ReferencePlayer;
  peaks: Peaks;
  passes: readonly ScorePass[];
  sheet: DrumSheet;
  tape: Tape;
  px: (x: number) => number;
  /** From the song's start to the recording's. */
  offset: number;
  /** The part to draw, in CSS pixels. */
  from: number;
  to: number;
  height: number;
}) {
  const pyramid = useMemo(() => peakPyramid(peaks), [peaks]);
  const gain = useMemo(() => displayGain(peaks), [peaks]);
  // A score that loops shows the time through that the recording is at.
  const lapAt = () => passesAt(passes, player.clock.songTime(performance.now()))[0]?.start;
  const [lap, setLap] = useState(lapAt);
  useEffect(() => {
    const update = () => setLap(lapAt());
    update();
    const off = player.subscribe(update);
    const timer = setInterval(() => player.running() && update(), 100);
    return () => {
      off();
      clearInterval(timer);
    };
  });
  const spans = useMemo(
    () => songSpans(sheet, tape, passesAt(passes, lap ?? 0)),
    [sheet, tape, passes, lap],
  );
  const path = useMemo(() => {
    let d = '';
    const middle = height / 2;
    for (const { left, right, from: starts, to: ends } of spans) {
      const [a, b] = [px(left), px(right)];
      if (b < from || a > to) continue;
      const speed = (ends - starts) / (b - a);
      const level = levelFor(pyramid, PITCH * speed);
      for (let x = Math.ceil(Math.max(a, from) / PITCH) * PITCH; x < Math.min(b, to); x += PITCH) {
        const time = starts + (x - a) * speed + offset;
        const { peak } = levelBetween(level, time, time + PITCH * speed);
        const reach = Math.max(0.5, Math.min(1, peak * gain) * (middle - 1));
        d += `M${x} ${(middle - reach).toFixed(1)}v${(reach * 2).toFixed(1)}`;
      }
    }
    return d;
  }, [spans, px, from, to, height, pyramid, gain, offset]);
  return (
    <svg
      className={styles.wave}
      width={px(tape.end)}
      height={height}
      data-score-wave
      aria-hidden="true"
      onClick={(event) => {
        if (!spans.length) return;
        const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
        const away = (s: TimedSpan) => Math.max(px(s.left) - x, x - px(s.right), 0);
        const span = spans.reduce((best, s) => (away(s) < away(best) ? s : best));
        const share = (x - px(span.left)) / (px(span.right) - px(span.left));
        const within = Math.max(0, Math.min(1, share));
        player.clock.seekSong(span.from + (span.to - span.from) * within);
      }}
    >
      <path d={path} />
    </svg>
  );
});
