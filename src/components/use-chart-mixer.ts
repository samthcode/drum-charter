'use client';

import { useEffect, useMemo, useState, useSyncExternalStore, type RefObject } from 'react';
import { volumeIsFixed } from '@/lib/audio-session';
import { setClickLevel } from '@/lib/count-in';
import {
  faderGain,
  isHeard,
  isPart,
  levelIn,
  mixLabel,
  mutedIn,
  withMuted,
} from '@/lib/playback/mix';
import type { DrumSheet } from '@/lib/drums';
import { PARTS, type Strip } from '@/lib/playback/settings';
import { levelBetween } from '@/lib/reference-media/peaks';
import { useMix } from './use-mix';
import type { ReferenceMedia } from './use-reference-media';
import { partsIn } from './use-score-player';

const NONE: readonly Strip[] = [];
const noChanges = () => () => {};
/** The meter reads a little more than a frame of a recording at a time. */
const FRAME = 0.03;

/** A chart's mix: its song's, or the defaults. What it plays along with decides what is in. */
export function useChartMixer({
  songId,
  sections,
  reference,
  audioRef,
}: {
  songId: string;
  sections: readonly { sheets?: DrumSheet[] }[];
  reference: ReferenceMedia;
  audioRef: RefObject<AudioContext | null>;
}) {
  const control = useMix({ kind: 'song', id: songId });
  const { mix, change, now } = control;
  const recording = reference.clock !== null;
  const [chosen, setChosen] = useState({ songId, solo: NONE });
  const parts = useMemo(() => {
    const placed = sections.flatMap((s) => s.sheets ?? []).filter((sheet) => sheet.playsFrom);
    const used = new Set(placed.flatMap(partsIn));
    return PARTS.filter((part) => used.has(part));
  }, [sections]);
  // Soloing something that is not there would leave silence.
  const solo = useMemo(() => {
    const here = (strip: Strip) =>
      strip === 'recording'
        ? recording
        : strip === 'drums'
          ? !!parts.length
          : !isPart(strip) || parts.includes(strip);
    return chosen.songId === songId ? chosen.solo.filter(here) : NONE;
  }, [chosen, songId, recording, parts]);
  const muted = useMemo(() => mutedIn(mix, recording), [mix, recording]);

  const clickLevel = levelIn(mix.levels, 'click');
  useEffect(() => {
    if (audioRef.current) setClickLevel(audioRef.current, clickLevel);
  }, [audioRef, clickLevel]);

  const { session, audio, alignment } = reference;
  // YouTube plays at its own level where only the phone's buttons can change that, and so does a
  // file that can't be decoded.
  const levelFixed = useSyncExternalStore(
    session?.player.subscribe ?? noChanges,
    () => session?.player.get().levelFixed ?? false,
    () => false,
  );
  const fixed = levelFixed || (session?.source === 'youtube' && volumeIsFixed());
  const heard = isHeard('recording', muted, solo);
  const level = fixed ? 1 : faderGain(levelIn(mix.levels, 'recording'));
  // It is lined up with the chart by ear, so nothing may leave it silent there.
  const through = alignment ? level || 1 : heard ? level : 0;
  useEffect(() => session?.player.setLevel(through), [session, through]);

  return {
    control,
    mix,
    muted,
    solo,
    recording,
    /** The drums its scores play. */
    parts,
    clickLevel,
    /** Whether the click carries on under the song. */
    clicks: isHeard('click', muted, solo),
    fixed: fixed ? (['recording'] as const) : NONE,
    /** Says what is missing that would usually be heard. */
    label: mixLabel(
      muted.filter((strip) =>
        isPart(strip) ? parts.includes(strip) : strip === 'recording' && recording,
      ),
      solo,
    ),
    mute: (strip: Strip, on: boolean) => change(withMuted(now(), strip, on, recording)),
    toggleSolo: (strip: Strip) =>
      setChosen({
        songId,
        solo: solo.includes(strip) ? solo.filter((s) => s !== strip) : [...solo, strip],
      }),
    /** Lets the recording back in, if it has been muted or something else is soloed. */
    unsilence:
      recording && !heard
        ? () => {
            if (muted.includes('recording')) change(withMuted(now(), 'recording', false, true));
            setChosen({ songId, solo: NONE });
          }
        : undefined,
    /** How loud the recording is just now, from its waveform. */
    recordingLevel() {
      if (session?.source !== 'audio' || !audio?.peaks) return 0;
      const { player } = session;
      if (!player.clock.rate()) return 0;
      const at = player.time(performance.now());
      return levelBetween(audio.peaks, at, at + FRAME).peak * through;
    },
  };
}
export type ChartMixer = ReturnType<typeof useChartMixer>;
