'use client';

import { useEffect, useMemo, useRef, type RefObject } from 'react';
import type { DrumSheet } from '@/lib/drums';
import type { FollowTimeline } from '@/lib/play-follow';
import type { ChartSound } from '@/lib/playback/chart-sound';
import { songOffset } from '@/lib/song-clock';
import type { PlayStatus } from './use-play-follow';
import { useSoundSettings } from './use-score-player';
import { usePreferences } from './preferences';

/** Grace notes start a moment before their beat, so scores look a little further ahead than the click. */
const LOOKAHEAD = 0.24;
const PUMP_MS = 40;

/**
 * Sound each section's attached score under Play, if Settings asks for it. It only listens to the
 * follow clock: it never starts, delays or moves it. A kit still loading joins in when it can.
 */
export function usePlayGrooves({
  status,
  run,
  elapsed,
  timeline,
  sections,
  audioRef,
}: {
  status: PlayStatus;
  run: () => object;
  elapsed: (now: number) => number;
  timeline: FollowTimeline | null;
  sections: readonly { id: string; sheets?: DrumSheet[] }[];
  audioRef: RefObject<AudioContext | null>;
}) {
  const { prefs } = usePreferences();
  const { grooves: on, swing } = prefs.playback;
  const settings = useSoundSettings();
  const sound = useRef<{ context: AudioContext; player: Promise<ChartSound> } | null>(null);
  const active = on && (status === 'countin' || status === 'playing');
  const wanted = useMemo(
    () => (on ? sections.filter((s) => s.sheets?.some((sheet) => !sheet.hidden)) : []),
    [on, sections],
  );
  const { kit, kitParts, volume, room, levels, humanise, throughSilent } = settings;

  useEffect(() => {
    const context = audioRef.current;
    if (!active || !timeline || !wanted.length || !context) return;
    let stopped = false;
    let interval = 0;
    let playing: ChartSound | null = null;
    const session = (navigator as unknown as { audioSession?: { type: string } }).audioSession;
    if (session && throughSilent) session.type = 'playback';
    if (sound.current?.context !== context)
      sound.current = {
        context,
        player: import('@/lib/playback/chart-sound').then((m) => m.createChartSound(context)),
      };
    const begin = async () => {
      const [player, { grooveStrokes, sectionGrooves }] = await Promise.all([
        sound.current!.player,
        import('@/lib/playback/grooves'),
      ]);
      const grooves = sectionGrooves(wanted, swing / 100);
      const strokes = [...grooves.values()].flat().flatMap((bar) => bar.strokes);
      await player.use(strokes, { kit, parts: kitParts }, { volume, room, levels });
      if (stopped) return;
      playing = player;
      let clock: object | null = null;
      let scheduledTo = 0;
      const pump = () => {
        const t = elapsed(performance.now());
        if (run() !== clock) {
          clock = run();
          // The first beat may already be due when Play has no count-in.
          scheduledTo = t < 0.15 ? 0 : t;
        }
        const to = t + LOOKAHEAD;
        if (context.state !== 'running' || to <= scheduledTo) return;
        const offset = songOffset(clock!, context, t);
        const due = grooveStrokes(timeline, grooves, Math.max(0, scheduledTo), to);
        scheduledTo = to;
        for (const stroke of due) player.strike(stroke, stroke.time + offset, humanise);
      };
      pump();
      interval = window.setInterval(pump, PUMP_MS);
    };
    void begin().catch(() => undefined);
    return () => {
      stopped = true;
      window.clearInterval(interval);
      playing?.hush();
      if (session) session.type = 'auto';
    };
  }, [
    active,
    audioRef,
    elapsed,
    humanise,
    kit,
    kitParts,
    levels,
    room,
    run,
    swing,
    throughSilent,
    timeline,
    volume,
    wanted,
  ]);
  /** Whether Play has scores to sound, and so needs its audio awake. */
  return wanted.length > 0;
}
