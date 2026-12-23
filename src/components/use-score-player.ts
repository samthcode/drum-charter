'use client';

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { barMeter, TEMPO_UNITS, type DrumSheet, type Feel } from '@/lib/drums';
import type { Player, PlayerState, PlaySettings, SoundSettings } from '@/lib/playback/player';
import {
  DEFAULT_PLAYER,
  TEMPO_LIMITS,
  type KitId,
  type Part,
  type PlayerMemory,
} from '@/lib/playback/settings';
import { useAudioActions } from './audio';
import { usePreferences } from './preferences';

/* The player and its kits stay out of the first page load. */

let player: Player | null = null;
let loading: Promise<Player> | null = null;
const waiting = new Set<() => void>();
export function loadPlayer(): Promise<Player> {
  loading ??= import('@/lib/playback/player').then(
    (module) => {
      player = module.createPlayer();
      for (const listener of waiting) listener();
      return player;
    },
    (error) => {
      loading = null;
      throw error;
    },
  );
  return loading;
}
function subscribe(listener: () => void) {
  let off = player?.subscribe(listener);
  const ready = () => {
    off ??= player!.subscribe(listener);
    listener();
  };
  waiting.add(ready);
  return () => {
    waiting.delete(ready);
    off?.();
  };
}
const idle: PlayerState = {
  status: 'stopped',
  owner: null,
  round: 0,
  speed: 1,
  fallback: false,
};
const read = () => player?.state() ?? idle;

/** Mute and solo last until the app is closed. A part left muted for good would only puzzle. */
type Balance = { muted: readonly Part[]; solo: readonly Part[] };
let balance: Balance = { muted: [], solo: [] };
const balanceListeners = new Set<() => void>();
function setBalance(next: Balance) {
  balance = next;
  for (const listener of balanceListeners) listener();
}
const watchBalance = (listener: () => void) => {
  balanceListeners.add(listener);
  return () => void balanceListeners.delete(listener);
};

/** The sound settings as the player takes them. */
export function useSoundSettings(): SoundSettings {
  const { prefs } = usePreferences();
  const { muted, solo } = useSyncExternalStore(
    watchBalance,
    () => balance,
    () => balance,
  );
  const { playback, clickSound } = prefs;
  return useMemo(
    () => ({
      kit: playback.kit,
      kitParts: playback.parts,
      volume: playback.volume / 100,
      room: playback.room / 100,
      levels: playback.levels,
      muted,
      solo,
      humanise: playback.humanise / 100,
      clickSound,
      clickVolume: playback.clickVolume,
      throughSilent: playback.throughSilent,
    }),
    [playback, clickSound, muted, solo],
  );
}

/** Quarter notes in the beat a drummer counts, and its name. */
export function countedBeat(sheet: DrumSheet) {
  const [top, bottom] = barMeter(sheet, 0)
    .split('/')
    .map((n) => parseInt(n, 10));
  if (bottom === 8 && top > 3 && top % 3 === 0)
    return { quarters: 1.5, dotted: true, name: 'dotted crotchets' };
  return { quarters: 1, dotted: false, name: 'crotchets' };
}
/** The tempo a score asks for at its start, if it does. */
function ownTempo(sheet: DrumSheet) {
  for (const e of sheet.expressions ?? [])
    if (e.kind === 'tempo' && !e.at.bar && !e.at.beat && !e.at.tick)
      return Math.round((e.bpm * TEMPO_UNITS[e.unit]) / 48);
}

const TRYING: PlayerMemory = { ...DEFAULT_PLAYER, loop: true, countIn: 'none' };

export type Climb = { by: number; every: number };
export type ScorePlayer = ReturnType<typeof useScorePlayer>;

/** Play one score. `tempo` is the chart's, in quarter notes a minute. Without it the score's own
 * mark sets the tempo, then whatever was used last. */
export function useScorePlayer({
  owner,
  sheet,
  tempo: chartTempo,
  trying,
}: {
  owner: string;
  sheet: DrumSheet;
  tempo?: number;
  /** For trying out sounds: it goes round and round with no count-in, on this kit if one is named. */
  trying?: { kit?: KitId };
}) {
  const { prefs, setPref } = usePreferences();
  const audio = useAudioActions();
  const usual = useSoundSettings();
  const tryKit = trying?.kit;
  const sound = useMemo(
    () => (tryKit ? { ...usual, kit: tryKit, kitParts: {} } : usual),
    [usual, tryKit],
  );
  const shared = useSyncExternalStore(subscribe, read, () => idle);
  const memory = trying ? TRYING : prefs.player;
  const [chosen, setChosen] = useState<number | null>(null);
  const [speed, setSpeed] = useState(1);
  const [range, setRange] = useState<readonly [number, number] | null>(null);
  const [feel, setFeel] = useState<Feel | undefined>(undefined);
  const [climb, setClimb] = useState<Climb | null>(null);
  const natural = chartTempo ?? ownTempo(sheet) ?? memory.tempo;
  const tempo = chosen ?? natural;
  const { swing } = prefs.playback;

  const play = useMemo<PlaySettings>(
    () => ({
      tempo,
      speed,
      loop: memory.loop || !!climb,
      range: range ?? undefined,
      swing: swing / 100,
      feel,
      click: memory.click,
      clickHalves: memory.clickHalves,
      countIn: memory.countIn,
      // From a slow start it works up to the written tempo, then beyond it.
      climb: climb ? { ...climb, to: speed < 1 ? 1 : speed + 0.3 } : undefined,
    }),
    [tempo, speed, memory, climb, range, swing, feel],
  );

  const mine = shared.owner === owner;
  const status = mine ? shared.status : 'stopped';

  // Have the engine ready, so the first tap can start sound at once as iPhones require.
  useEffect(() => void loadPlayer().catch(() => undefined), []);
  useEffect(() => () => player?.stop(owner), [owner]);
  // Every change reaches the music as it plays.
  const latest = useRef({ sheet, play, sound });
  useEffect(() => {
    const before = latest.current;
    latest.current = { sheet, play, sound };
    if (player?.state().owner !== owner) return;
    if (before.sheet !== sheet || before.play !== play || before.sound !== sound)
      player.update({
        ...(before.sheet !== sheet && { sheet }),
        ...(before.play !== play && { play }),
        ...(before.sound !== sound && { sound }),
      });
  }, [owner, sheet, play, sound]);

  function start(bar?: number) {
    audio.stop();
    const go = (ready: Player) => ready.play(owner, { sheet, play, sound, bar });
    if (player) go(player);
    else void loadPlayer().then(go, () => undefined);
  }
  return {
    owner,
    status,
    active: status !== 'stopped',
    running: status === 'playing' || status === 'counting',
    round: mine ? shared.round : 0,
    /** The speed heard now, which speeding up raises. */
    speedNow: mine && status !== 'stopped' ? shared.speed : speed,
    fallback: mine && shared.fallback,
    start,
    toggle() {
      if (status === 'paused') player?.resume();
      else if (status === 'stopped') start();
      else player?.pause();
    },
    stop: () => player?.stop(owner),
    /** Go to a bar. It carries on from there if it is playing. */
    seek: (bar: number) => player?.seek(bar),
    position: () => (player?.state().owner === owner ? player.position() : null),
    /** Everything that is struck in one time through. */
    strokes: () => (player?.state().owner === owner && player.music()?.strokes) || [],
    tempo,
    /** The tempo it would have without a change here, and where that comes from. */
    natural,
    setTempo(next: number) {
      const value = Math.max(TEMPO_LIMITS[0], Math.min(TEMPO_LIMITS[1], Math.round(next)));
      setChosen(value === natural ? null : value);
      if (chartTempo === undefined && ownTempo(sheet) === undefined) {
        setChosen(null);
        setPref('player', { ...memory, tempo: value });
      }
    },
    speed,
    setSpeed,
    range,
    setRange,
    feel,
    setFeel,
    climb,
    setClimb,
    memory,
    remember: (patch: Partial<PlayerMemory>) => setPref('player', { ...memory, ...patch }),
    balance: { muted: sound.muted ?? [], solo: sound.solo ?? [] },
    setBalance,
  };
}
