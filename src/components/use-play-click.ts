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
import type { MediaClock } from '@/lib/reference-media/player';
import { recordingClicks } from '@/lib/reference-media/sync';
import type { Click, FollowTimeline, Tempo } from '@/lib/play-follow';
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
 * the Silent sound (or no Web Audio) only `onBeat` fires, for the screen-edge flash. A recording
 * may run slow, repeat a section or be sent anywhere.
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
  media,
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
  media: MediaClock | null;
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
    const pending = new Map<() => void, number>();
    let soundedThrough = -Infinity;
    let current: object | null = null;
    let scheduledTo = 0;
    // The visual flash can arrive before the audio. Retire beats on the audio
    // clock, so a Loop press exactly on a beat neither cuts it off nor repeats it.
    const retire = (cancelFuture: boolean) => {
      for (const [cancel, starts] of pending) {
        if (audio && starts <= audio.currentTime) soundedThrough = Math.max(soundedThrough, starts);
        else if (cancelFuture) cancel();
        else continue;
        pending.delete(cancel);
      }
      if (!cancelFuture) return;
      for (const id of timers) window.clearTimeout(id);
      timers.clear();
    };

    const pump = () => {
      const now = performance.now();
      const progress = media?.progress();
      const t = progress?.time ?? elapsed(now);
      const clock = run();
      retire(!!media && clock !== current);
      if (clock !== current) {
        // A run that has just begun (Play, Resume, From here) clicks from its first beat (the
        // count-in's first, or where its clock starts), so that beat is heard even a moment
        // late. Picked up part-way (the chart changed while playing), it carries on from now.
        current = clock;
        const { base } = clock as { base: number };
        const first = t < 0 ? -leadBeats * beatSeconds : base;
        scheduledTo = t - first < LATE_START ? Math.min(t, first) : t;
      }
      const speed = media?.rate() ?? 1;
      // Still loading, or held: a click now would come before its beat.
      if (!speed) return;
      // A buffered recording shares this context, so every beat has an exact audio
      // deadline, even if the page takes time to queue it.
      const offset = progress?.origin ?? (audio && !media ? songOffset(clock, audio, t) : null);
      const to = t + LOOKAHEAD;
      if (to <= scheduledTo) return;
      const clicks = countClicks(scheduledTo, to);
      if (through) {
        const fallback = timeline.startTempo ?? count;
        clicks.push(
          ...recordingClicks(
            timeline,
            fallback,
            progress?.loop ? Math.max(scheduledTo, t - LATE_START) : scheduledTo,
            to,
            progress?.loop,
          ),
        );
      }
      scheduledTo = to;
      for (const click of clicks) {
        const accent = click.accent && accentBeatOne;
        const at =
          offset !== null
            ? click.time + offset
            : audio && media
              ? audio.currentTime + (click.time - t) / speed
              : null;
        // A click due now or just past starts a moment from now: scheduled in the past, its
        // short envelope would already have ended and it would make no sound. One long past
        // (the page was throttled) stays silent rather than join a burst.
        if (
          audio &&
          at !== null &&
          at > audio.currentTime - LATE_START &&
          (!progress || at > soundedThrough + 1 / audio.sampleRate)
        ) {
          const starts =
            progress && at > audio.currentTime ? at : Math.max(at, audio.currentTime + MIN_AHEAD);
          const cancel = scheduleClick(audio, starts, {
            sound,
            accent,
            volume,
          });
          pending.set(cancel, starts);
        }
        const id = window.setTimeout(
          () => {
            timers.delete(id);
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

    // Replace queued beats immediately. Waiting for the next pump can miss the turn.
    const unsubscribe = media?.subscribe(() => {
      if (current && run() !== current) pump();
    });
    return () => {
      unsubscribe?.();
      cancelled = true;
      window.clearInterval(interval);
      // A click queued just ahead of a pause or Stop stays silent.
      retire(true);
    };
  }, [
    accentBeatOne,
    audioRef,
    count,
    elapsed,
    media,
    run,
    running,
    sound,
    through,
    timeline,
    volume,
  ]);
}
