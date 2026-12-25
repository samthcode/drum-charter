'use client';

import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';
import {
  barMeter,
  TEMPO_UNITS,
  type Drum,
  type DrumHit,
  type DrumSheet,
  type Feel,
} from '@/lib/drums';
import type { Player, PlayerState, PlaySettings, SoundSettings } from '@/lib/playback/player';
import {
  DEFAULT_PLAYER,
  PART_NAMES,
  PARTS,
  TEMPO_LIMITS,
  type KitId,
  type Part,
  type PlayerMemory,
} from '@/lib/playback/settings';
import { useWakeLock } from '@/lib/wake-lock';
import { useAudioActions } from './audio';
import { usePreferences } from './preferences';
import { usedKeyboardLast } from './ui';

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

/** The parts a score uses, so the mixer only shows and changes what can be heard. */
function partsIn(sheet: DrumSheet): Part[] {
  const used = new Set<string>();
  const add = (hits: readonly DrumHit[]) => {
    for (const h of hits) {
      used.add(h.drum);
      if (h.graceFrom) used.add(h.graceFrom);
    }
  };
  for (const bar of sheet.bars) for (const beat of bar) add(beat.hits);
  for (const rhythm of sheet.polyrhythms ?? []) add(rhythm.hits);
  const drums: Record<Part, Drum[]> = {
    kick: ['kick', 'kick2'],
    snare: ['snare'],
    hat: ['hat', 'open', 'pedal'],
    toms: ['high', 'mid', 'floor', 'floor2'],
    ride: ['ride', 'bell'],
    cymbals: ['crash', 'crash2', 'china', 'splash'],
    cowbell: ['cowbell'],
  };
  return PARTS.filter((part) => drums[part].some((d) => used.has(d)));
}

type Balance = { muted: readonly Part[]; solo: readonly Part[] };
const EVEN: Balance = { muted: [], solo: [] };

/** The sound settings as the player takes them. Mute and solo belong to one open score. */
export function useSoundSettings(): SoundSettings {
  const { prefs } = usePreferences();
  const { playback, clickSound } = prefs;
  return useMemo(
    () => ({
      kit: playback.kit,
      kitParts: playback.parts,
      volume: playback.volume / 100,
      room: playback.room / 100,
      levels: playback.levels,
      humanise: playback.humanise / 100,
      clickSound,
      clickVolume: playback.clickVolume,
      throughSilent: playback.throughSilent,
    }),
    [playback, clickSound],
  );
}

/** Says what a mix leaves out, so a missing drum is never a puzzle. */
export function mixLabel({ muted, solo }: Balance) {
  const name = (list: readonly Part[]) => list.map((part) => PART_NAMES[part]).join(' and ');
  if (solo.length) return { short: 'Solo', long: `${name(solo)} soloed` };
  return muted.length ? { short: 'Mute', long: `${name(muted)} muted` } : null;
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

/** Sound single hits as they are written, if Settings asks for it. Call it inside the tap: phones
 * only let sound start from one. */
export function useAudition() {
  const { prefs } = usePreferences();
  const sound = useSoundSettings();
  const on = prefs.playback.audition;
  useEffect(() => {
    if (on) void loadPlayer().catch(() => undefined);
  }, [on]);
  return (hits: readonly DrumHit[]) => {
    if (on && hits.length) void player?.audition(hits, sound);
  };
}

/** Space plays and pauses, unless the keyboard has been moved to a control it would press. */
export function useSpaceToPlay(toggle: () => void, within: RefObject<HTMLElement | null>) {
  const tabbed = useRef(false);
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === 'Tab') tabbed.current = true;
    if (event.key !== ' ' || event.ctrlKey || event.metaKey || event.altKey) return;
    const top = [...document.querySelectorAll('dialog[open]')].at(-1);
    const target = event.target instanceof Element ? event.target : null;
    if (
      (top && !top.contains(within.current)) ||
      target?.closest('input:not([type="range"]), textarea, select, [contenteditable]') ||
      (tabbed.current && target?.closest('button, a, summary'))
    )
      return;
    // The button last tapped would otherwise be pressed again.
    event.preventDefault();
    event.stopPropagation();
    if (event.type === 'keydown' && !event.repeat) toggle();
  });
  useEffect(() => {
    tabbed.current = usedKeyboardLast();
    const listen = (event: KeyboardEvent) => onKey(event);
    const press = () => {
      tabbed.current = false;
    };
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('keydown', listen, true);
    window.addEventListener('keyup', listen, true);
    return () => {
      window.removeEventListener('pointerdown', press, true);
      window.removeEventListener('keydown', listen, true);
      window.removeEventListener('keyup', listen, true);
    };
  }, []);
}

export type Climb = { by: number; every: number };
/** What is chosen for one open score, and forgotten when it closes. */
export type PlaySession = {
  tempo: number | null;
  speed: number;
  range: readonly [number, number] | null;
  feel?: Feel;
  climb: Climb | null;
  balance: Balance;
  /** Whether it goes round, where that is not the player's own setting. */
  loop?: boolean;
};
export type ScorePlayer = ReturnType<typeof useScorePlayer>;

/** Play one score. `tempo` is the chart's, in quarter notes a minute. Without it the score's own
 * mark sets the tempo, then whatever was used last. */
export function useScorePlayer({
  owner,
  sheet,
  tempo: chartTempo,
  trying,
  loop: loops,
  countIn = true,
  session,
}: {
  owner: string;
  sheet: DrumSheet;
  tempo?: number;
  /** For trying out sounds: it goes round and round with no count-in, on this kit if one is named. */
  trying?: { kit?: KitId };
  /** Decides what goes round in place of the player's own loop: a range of bars or everything. */
  loop?: { on: boolean; range?: readonly [number, number] };
  /** Off, it starts at once whatever is remembered. */
  countIn?: boolean;
  /** What another view of the score had chosen, to begin with. */
  session?: PlaySession;
}) {
  const { prefs, setPref } = usePreferences();
  const audio = useAudioActions();
  const usual = useSoundSettings();
  const tryKit = trying?.kit;
  const [chosenBalance, setBalance] = useState(session?.balance ?? EVEN);
  const parts = useMemo(() => partsIn(sheet), [sheet]);
  // A solo whose drums have been taken out would leave silence with nothing to turn off.
  const balance = useMemo<Balance>(() => {
    const here = (list: readonly Part[]) => list.filter((part) => parts.includes(part));
    return { muted: here(chosenBalance.muted), solo: here(chosenBalance.solo) };
  }, [chosenBalance, parts]);
  const sound = useMemo(
    () => ({ ...usual, ...balance, ...(tryKit && { kit: tryKit, kitParts: {} }) }),
    [usual, balance, tryKit],
  );
  const shared = useSyncExternalStore(subscribe, read, () => idle);
  const [ownLoop, setOwnLoop] = useState(session?.loop);
  const kept = trying ? TRYING : prefs.player;
  const memory = useMemo(
    () => (ownLoop === undefined ? kept : { ...kept, loop: ownLoop }),
    [kept, ownLoop],
  );
  const [chosen, setChosen] = useState(session?.tempo ?? null);
  const [speed, setSpeed] = useState(session?.speed ?? 1);
  const [ownRange, setRange] = useState(session?.range ?? null);
  const [from, to] = (loops ? loops.range : ownRange) ?? [];
  // The same bars must stay the same object, or every render would change the music.
  const range = useMemo(
    () => (from === undefined || to === undefined ? null : ([from, to] as const)),
    [from, to],
  );
  const looping = loops ? loops.on : memory.loop;
  const [feel, setFeel] = useState(session?.feel);
  const [climb, setClimb] = useState(session?.climb ?? null);
  const natural = chartTempo ?? ownTempo(sheet) ?? memory.tempo;
  const tempo = chosen ?? natural;
  const { swing } = prefs.playback;

  const play = useMemo<PlaySettings>(
    () => ({
      tempo,
      speed,
      loop: looping || !!climb,
      range: range ?? undefined,
      swing: swing / 100,
      feel,
      click: memory.click,
      clickHalves: memory.clickHalves,
      countIn: countIn ? memory.countIn : 'none',
      // From a slow start it works up to the written tempo, then beyond it.
      climb: climb ? { ...climb, to: speed < 1 ? 1 : speed + 0.3 } : undefined,
    }),
    [tempo, speed, memory, looping, climb, range, swing, feel, countIn],
  );

  const mine = shared.owner === owner;
  const status = mine ? shared.status : 'stopped';
  const running = status === 'playing' || status === 'counting';
  // Hands are on sticks, so nobody can touch the screen to keep it on.
  useWakeLock(running && prefs.keepAwake !== 'off');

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

  function start(bar?: number, index?: number) {
    audio.stop();
    if (player) player.play(owner, { sheet, play, sound, bar, index });
    else
      void loadPlayer().then(
        (ready) => ready.play(owner, { ...latest.current, bar, index }),
        () => undefined,
      );
  }
  return {
    owner,
    status,
    active: status !== 'stopped',
    running,
    round: mine ? shared.round : 0,
    /** A new value each time the music is moved or changed, even while it is paused. */
    moved: mine ? shared : idle,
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
    /** Go to a bar, or to one of the times it is played. It carries on from there if it is
     * playing. */
    seek: (bar: number, index?: number) => player?.seek(bar, index),
    position: () => (player?.state().owner === owner ? player.position() : null),
    /** The music being played, one time through. */
    music: () => (player?.state().owner === owner ? player.music() : null),
    /** Everything that is struck in it. */
    strokes: () => (player?.state().owner === owner && player.music()?.strokes) || [],
    tempo,
    /** The tempo it would have without a change here, and where that comes from. */
    natural,
    setTempo(next: number) {
      const value = Math.max(TEMPO_LIMITS[0], Math.min(TEMPO_LIMITS[1], Math.round(next)));
      setChosen(value === natural ? null : value);
      if (chartTempo === undefined && ownTempo(sheet) === undefined) {
        setChosen(null);
        setPref('player', { ...kept, tempo: value });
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
    remember(patch: Partial<PlayerMemory>) {
      if (ownLoop !== undefined && patch.loop !== undefined) setOwnLoop(patch.loop);
      setPref('player', { ...kept, ...patch });
    },
    /** The parts that can be heard, and which are muted or soloed while this score is open. */
    parts,
    balance,
    setBalance,
    /** Everything chosen here, for another view of the same score to take on. */
    session: {
      tempo: chosen,
      speed,
      range: ownRange,
      feel,
      climb,
      balance,
      loop: ownLoop,
    } as PlaySession,
    adopt(next: PlaySession) {
      setChosen(next.tempo);
      setSpeed(next.speed);
      setRange(next.range);
      setFeel(next.feel);
      setClimb(next.climb);
      setBalance(next.balance);
    },
  };
}
