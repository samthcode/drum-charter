'use client';

import { useEffect, useRef, type RefObject } from 'react';
import {
  beatsPerBar,
  countInBeats,
  countInBeatSounds,
  scheduleClick,
  type ClickSound,
  type CountInLength,
} from '@/lib/count-in';
import { songClicks, type Click, type FollowTimeline, type Tempo } from '@/lib/play-follow';
import type { PlayStatus } from './use-play-follow';

/** How far ahead clicks are handed to Web Audio, and how often the queue is topped up. */
const LOOKAHEAD = 0.14;
const PUMP_MS = 35;
/** Re-align audio time to the song clock when they drift further apart than this. */
const RESYNC = 0.02;

/** Play's count-in, as started: its tempo and meter, and the pattern it uses. */
export type PlayCount = Tempo & { length: CountInLength };

/**
 * Play's click, timed from the follow clock: the count-in before the song, then (with
 * `through`) every beat under the song at the chart's tempo, meter and changes. It stops with
 * a pause, Stop or the end; Resume and From here pick the beat up where the clock is. With
 * the Silent sound (or no Web Audio) only `onBeat` fires, for the screen-edge flash.
 */
export function usePlayClick({
  status,
  run,
  elapsed,
  timeline,
  count,
  through,
  audioRef,
  sound,
  accentBeatOne,
  volume,
  onBeat,
}: {
  status: PlayStatus;
  run: () => object;
  elapsed: (now: number) => number;
  timeline: FollowTimeline | null;
  count: PlayCount | null;
  through: boolean;
  audioRef: RefObject<AudioContext | null>;
  sound: ClickSound;
  accentBeatOne: boolean;
  volume: number;
  onBeat: (isDownbeat: boolean) => void;
}) {
  const onBeatRef = useRef(onBeat);
  useEffect(() => {
    onBeatRef.current = onBeat;
  });

  const running = status === 'countin' || status === 'playing';
  useEffect(() => {
    if (!running || !timeline || !count) return;
    let audio = sound === 'silent' ? null : audioRef.current;
    const beatSeconds = 60 / count.bpm;
    const leadBeats = countInBeats(count.length, count.meter);
    const barBeats = beatsPerBar(count.meter);

    // The count-in's beats run up to the downbeat at 0, skipping the rests of a called one.
    const countClicks = (from: number, to: number): Click[] => {
      const clicks: Click[] = [];
      for (let i = 0; i < leadBeats; i++) {
        const time = -(leadBeats - i) * beatSeconds;
        if (time >= from && time < to && countInBeatSounds(count.length, i, count.meter))
          clicks.push({ time, accent: i % barBeats === 0 });
      }
      return clicks;
    };

    const timers = new Set<number>();
    const pending = new Set<() => void>();
    let current: object | null = null;
    let scheduledTo = 0;
    // Audio time minus song time, fixed for a run so beats don't jitter with each read.
    let offset: number | null = null;

    const pump = () => {
      const now = performance.now();
      const t = elapsed(now);
      const clock = run();
      if (clock !== current) {
        // A run that has just begun (Play, Resume, From here) clicks from where its clock
        // starts, so the downbeat From here lands on is heard even a moment late. Picked up
        // part-way (the chart changed while playing), it carries on from now.
        current = clock;
        const { base } = clock as { base: number };
        scheduledTo = t - base < 0.03 ? Math.min(t, base) : t;
        offset = null;
      }
      if (audio) {
        const fresh = audio.currentTime - t;
        if (offset === null || Math.abs(fresh - offset) > RESYNC) offset = fresh;
      }
      const to = t + LOOKAHEAD;
      if (to <= scheduledTo) return;
      const clicks = countClicks(scheduledTo, to);
      if (through) {
        const fallback = timeline.startTempo ?? { bpm: count.bpm, meter: count.meter };
        clicks.push(...songClicks(timeline, fallback, Math.max(0, scheduledTo), to));
      }
      scheduledTo = to;
      for (const click of clicks) {
        const accent = click.accent && accentBeatOne;
        let cancel: (() => void) | null = null;
        if (audio && offset !== null) {
          cancel = scheduleClick(audio, click.time + offset, { sound, accent, volume });
          pending.add(cancel);
        }
        const id = window.setTimeout(
          () => {
            timers.delete(id);
            if (cancel) pending.delete(cancel);
            onBeatRef.current(accent);
          },
          Math.max(0, (click.time - t) * 1000),
        );
        timers.add(id);
      }
    };

    let interval = 0;
    const begin = () => {
      // A context the browser won't start (no tap woke it) leaves the flash to keep time.
      if (audio?.state !== 'running') audio = null;
      pump();
      interval = window.setInterval(pump, PUMP_MS);
    };
    let cancelled = false;
    if (audio && audio.state !== 'running') {
      void audio.resume().then(
        () => !cancelled && begin(),
        () => !cancelled && begin(),
      );
    } else begin();

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      for (const id of timers) window.clearTimeout(id);
      timers.clear();
      // A click queued just ahead of a pause or Stop stays silent.
      for (const cancel of pending) cancel();
      pending.clear();
    };
  }, [accentBeatOne, audioRef, count, elapsed, run, running, sound, through, timeline, volume]);
}
