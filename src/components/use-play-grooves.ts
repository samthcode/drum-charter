'use client';

import { useEffect, useMemo, useRef } from 'react';
import { playThroughSilent } from '@/lib/audio-session';
import { clickFader } from '@/lib/count-in';
import type { DrumSheet } from '@/lib/drums';
import { keepAhead } from '@/lib/keep-ahead';
import type { FollowTimeline } from '@/lib/play-follow';
import type { ChartSound } from '@/lib/playback/chart-sound';
import { openMeters, type Meters } from '@/lib/playback/meters';
import { isHeard, type Mix } from '@/lib/playback/mix';
import type { Stroke } from '@/lib/playback/performance';
import type { Strip } from '@/lib/playback/settings';
import type { MediaClock } from '@/lib/reference-media/player';
import { laps } from '@/lib/reference-media/sync';
import { songOffset } from '@/lib/song-clock';
import type { PlayStatus } from './use-play-follow';
import { usePreferences } from './preferences';

/** Grace notes start a moment before their beat, so scores look a little further ahead than the click. */
const LOOKAHEAD = 0.24;
const PUMP_MS = 40;
/** How late a stroke may be found, as for the click, and still be played at once. */
const LATE_START = 0.15;

/**
 * Sound the scores placed in each section under Play, unless the mix has the drums out. It only
 * listens to the follow clock: it never starts, delays or moves it. A kit still loading joins in
 * when it can. `media` is given when a recording keeps the clock.
 */
export function usePlayGrooves({
  status,
  run,
  elapsed,
  timeline,
  sections,
  context,
  mix,
  muted,
  solo,
  media,
}: {
  status: PlayStatus;
  run: () => object;
  elapsed: (now: number) => number;
  timeline: FollowTimeline | null;
  sections: readonly { id: string; sheets?: DrumSheet[] }[];
  context: AudioContext | null;
  mix: Mix;
  muted: readonly Strip[];
  solo: readonly Strip[];
  media: MediaClock | null;
}) {
  const { swing, room, humanise, throughSilent } = usePreferences().prefs.playback;
  const sound = useRef<{ context: AudioContext; player: ChartSound } | null>(null);
  const meters = useRef<(Meters & { of: object }) | null>(null);
  const placed = useMemo(
    () => sections.filter((s) => s.sheets?.some((sheet) => sheet.playsFrom)),
    [sections],
  );
  const wanted = placed.length > 0 && isHeard('drums', muted, solo);
  const active = wanted && (status === 'countin' || status === 'playing');

  const { kit, parts, levels } = mix;
  const settings = {
    balance: { levels, muted, solo, room: room / 100 },
    choice: { kit, parts },
    humanise: humanise / 100,
  };
  const latest = useRef(settings);
  useEffect(() => {
    latest.current = settings;
  });
  useEffect(
    () => sound.current?.player.setMix(latest.current.balance),
    [levels, muted, solo, room],
  );
  /** Get the kit chosen now. Whatever is playing keeps the one it has until then. */
  const loadKit = useRef<(() => Promise<void>) | null>(null);
  useEffect(() => void loadKit.current?.().catch(() => undefined), [kit, parts]);

  useEffect(() => {
    if (!active || !timeline || !context) return;
    let stopped = false;
    let rest = () => {};
    let playing: ChartSound | null = null;
    const release = throughSilent ? playThroughSilent() : null;
    const begin = async () => {
      const [{ createChartSound }, { chartStrokes, strokesBetween }] = await Promise.all([
        import('@/lib/playback/chart-sound'),
        import('@/lib/playback/grooves'),
      ]);
      if (stopped) return;
      if (sound.current?.context !== context)
        sound.current = { context, player: createChartSound(context) };
      const { player } = sound.current;
      const strokes = chartStrokes(timeline, placed, swing / 100);
      player.setMix(latest.current.balance);
      loadKit.current = () =>
        player.use(
          strokes.map(({ stroke }) => stroke),
          latest.current.choice,
        );
      await loadKit.current();
      if (stopped) return;
      playing = player;
      let clock: object | null = null;
      let scheduledTo = 0;
      /** What was lately handed over: when it was due, and when a hand that wanders strikes it. */
      let handed: { stroke: Stroke; at: number; starts: number }[] = [];
      const pump = (ahead: number) => {
        const progress = media?.progress();
        const t = progress?.time ?? elapsed(performance.now());
        handed = handed.filter(({ at }) => at > context.currentTime - 0.5);
        if (run() !== clock) {
          // Sent somewhere else, what was on its way is no longer due. All of it is taken back that
          // has not begun, even if it was handed over only a moment ago.
          const now = context.currentTime;
          if (clock) player.cancel(now);
          handed = handed.filter(({ starts }) => starts < now);
          clock = run();
          // The first beat may already be due when Play has no count-in, or by the time a
          // recording says that it has started.
          const from = (clock as { base: number }).base;
          scheduledTo = t - from < LATE_START ? Math.min(t, from) : t;
        }
        const speed = media?.rate() ?? 1;
        // Still loading, or held: a stroke now would come before its beat.
        if (!speed) return;
        const to = t + ahead * speed;
        if (context.state !== 'running' || to <= scheduledTo) return;
        // From memory, a recording shares this clock, so each stroke has its exact moment.
        const offset = progress?.origin ?? (media ? null : songOffset(clock!, context, t));
        const due = laps(Math.max(0, scheduledTo), to, progress?.loop).flatMap((piece) =>
          strokesBetween(strokes, piece.from, piece.to).map((stroke) => ({
            ...stroke,
            time: stroke.time + piece.shift,
          })),
        );
        scheduledTo = to;
        for (const stroke of due) {
          const at =
            offset === null
              ? context.currentTime + (stroke.time - t) / speed
              : stroke.time + offset;
          if (at < context.currentTime - LATE_START) continue;
          // One that has already sounded is not struck again.
          if (handed.some((h) => h.stroke === stroke.stroke && Math.abs(h.at - at) < 0.02))
            continue;
          const played = { ...stroke, rate: stroke.rate * speed };
          const starts = player.strike(
            played,
            Math.max(at, context.currentTime),
            latest.current.humanise,
          );
          handed.push({ stroke: stroke.stroke, at, starts });
        }
      };
      rest = keepAhead(pump, LOOKAHEAD, PUMP_MS, media?.subscribe);
    };
    void begin().catch(() => undefined);
    return () => {
      stopped = true;
      loadKit.current = null;
      rest();
      playing?.hush();
      release?.();
    };
  }, [active, context, elapsed, media, placed, run, swing, throughSilent, timeline]);

  return useMemo(
    () => ({
      /** Whether Play has scores to sound, and so needs its audio awake. */
      wanted,
      /** How loud the click or a drum is just now. Call `unmeter` once nothing shows it. */
      meter(strip: Strip) {
        if (!context) return 0;
        const drums = sound.current?.context === context ? sound.current.player : null;
        if (meters.current?.of !== (drums ?? context)) {
          meters.current?.close();
          const taps = { ...drums?.taps, click: clickFader(context) };
          meters.current = { of: drums ?? context, ...openMeters(context, taps) };
        }
        return meters.current.read(strip);
      },
      unmeter() {
        meters.current?.close();
        meters.current = null;
      },
    }),
    [context, wanted],
  );
}
