'use client';

import { useEffect, useRef, type RefObject } from 'react';
import {
  countInBeats,
  countInBeatSounds,
  scheduleClick,
  type ClickSound,
  type CountInLength,
} from '@/lib/count-in';
import { barLength } from '@/lib/section-tempo';
import { clicksPerBar } from '@/lib/tempo-unit';
import { songClicks, type Click, type FollowTimeline, type Tempo } from '@/lib/play-follow';
import { songOffset } from '@/lib/song-clock';
import type { PlayStatus } from './use-play-follow';

/** How far ahead clicks are handed to Web Audio, and how often the queue is topped up. */
const LOOKAHEAD = 0.14;
const PUMP_MS = 35;
/**
 * How late a run's first click may be found (the tap's render, a slow device) and still
 * sound, a moment late, rather than be skipped.
 */
const LATE_START = 0.15;
/** Lead given to a click that is due now or already past, so its whole envelope plays. */
const MIN_AHEAD = 0.01;

/** Play's count-in, as started: its tempo and meter, and the pattern it uses. */
export type PlayCount = Tempo & { length: CountInLength };

/**
 * Play's click, timed from the follow clock: the count-in before the song, then (with
 * `through`) every beat under the song at the chart's tempo, meter and changes. It stops with
 * a pause, Stop or the end; Resume and From here pick the beat up where the clock is. With
 * the Silent sound (or no Web Audio) only `onBeat` fires, for the screen-edge flash. `rate` is
 * given when a recording keeps the clock, which may run slow and be sent anywhere.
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
  rate,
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
  rate?: () => number;
}) {
  const onBeatRef = useRef(onBeat);
  useEffect(() => {
    onBeatRef.current = onBeat;
  });

  const running = status === 'countin' || status === 'playing';
  useEffect(() => {
    if (!running || !timeline || !count) return;
    let audio = sound === 'silent' ? null : audioRef.current;
    const leadBeats = countInBeats(count.length, count.meter, count.unit);
    const barBeats = clicksPerBar(count.meter, count.unit);
    const beatSeconds = barLength(count) / barBeats;

    // The count-in's beats run up to the downbeat at 0, skipping the rests of a called one.
    const countClicks = (from: number, to: number): Click[] => {
      const clicks: Click[] = [];
      for (let i = 0; i < leadBeats; i++) {
        const time = -(leadBeats - i) * beatSeconds;
        if (
          time >= from &&
          time < to &&
          countInBeatSounds(count.length, i, count.meter, count.unit)
        )
          clicks.push({ time, accent: i % barBeats === 0 });
      }
      return clicks;
    };

    const timers = new Set<number>();
    const pending = new Set<() => void>();
    let current: object | null = null;
    let scheduledTo = 0;
    /** Drop everything queued just ahead. */
    const hush = () => {
      for (const id of timers) window.clearTimeout(id);
      timers.clear();
      for (const cancel of pending) cancel();
      pending.clear();
    };

    const pump = () => {
      const now = performance.now();
      const t = elapsed(now);
      const clock = run();
      if (clock !== current) {
        // A run that has just begun (Play, Resume, From here) clicks from its first beat (the
        // count-in's first, or where its clock starts), so that beat is heard even a moment
        // late. Picked up part-way (the chart changed while playing), it carries on from now.
        if (rate && current) hush();
        current = clock;
        const { base } = clock as { base: number };
        const first = t < 0 ? -leadBeats * beatSeconds : base;
        scheduledTo = t - first < LATE_START ? Math.min(t, first) : t;
      }
      const speed = rate?.() ?? 1;
      // Still loading, or held: a click now would come before its beat.
      if (!speed) return;
      const offset = audio && !rate ? songOffset(clock, audio, t) : null;
      const to = t + LOOKAHEAD;
      if (to <= scheduledTo) return;
      const clicks = countClicks(scheduledTo, to);
      if (through) {
        const fallback = timeline.startTempo ?? count;
        clicks.push(...songClicks(timeline, fallback, Math.max(0, scheduledTo), to));
      }
      scheduledTo = to;
      for (const click of clicks) {
        const accent = click.accent && accentBeatOne;
        let cancel: (() => void) | null = null;
        const at =
          audio && rate
            ? audio.currentTime + (click.time - t) / speed
            : offset === null
              ? null
              : click.time + offset;
        // A click due now or just past starts a moment from now: scheduled in the past, its
        // short envelope would already have ended and it would make no sound. One long past
        // (the page was throttled) stays silent rather than join a burst.
        if (audio && at !== null && at > audio.currentTime - LATE_START) {
          cancel = scheduleClick(audio, Math.max(at, audio.currentTime + MIN_AHEAD), {
            sound,
            accent,
            volume,
          });
          pending.add(cancel);
        }
        const id = window.setTimeout(
          () => {
            timers.delete(id);
            if (cancel) pending.delete(cancel);
            onBeatRef.current(accent);
          },
          Math.max(0, ((click.time - t) / speed) * 1000),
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
      // A click queued just ahead of a pause or Stop stays silent.
      hush();
    };
  }, [
    accentBeatOne,
    audioRef,
    count,
    elapsed,
    rate,
    run,
    running,
    sound,
    through,
    timeline,
    volume,
  ]);
}
