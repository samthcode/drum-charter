'use client';

import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { Library } from '@/lib/model-core';
import { asDefaults, defaultMix, parseMix, type Mix } from '@/lib/playback/mix';
import { usePreferences } from './preferences';
import { useWorkspace } from './workspace';

/** Whose mix it is. A chart's scores use their song's. */
export type MixOwner = { kind: 'song' | 'score' | 'defaults'; id: string };
export const DEFAULTS: MixOwner = { kind: 'defaults', id: '' };

/** Mixes not in storage: a fader still being moved, or a song or score that is not saved here. */
const held = new Map<string, { mix: Mix; moving: boolean }>();
const listeners = new Set<() => void>();
function hold(key: string, mix: Mix | null, moving = false) {
  if (mix) held.set(key, { mix, moving });
  else held.delete(key);
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

const isKept = (library: Library, { kind, id }: MixOwner) =>
  kind === 'defaults' ||
  !!(kind === 'song' ? library.songs : library.sheetMusic)?.some((item) => item.id === id);
const storedMix = (library: Library, { kind, id }: MixOwner) =>
  kind === 'song' ? library.songs.find((s) => s.id === id)?.mix : library.scoreMixes?.[id];
function store(library: Library, { kind, id }: MixOwner, mix: Mix | null) {
  if (kind === 'song') {
    const song = library.songs.find((s) => s.id === id);
    if (song && mix) song.mix = mix;
    else delete song?.mix;
    return;
  }
  library.scoreMixes = { ...library.scoreMixes, [id]: mix ?? undefined };
  if (!mix) delete library.scoreMixes[id];
  if (!Object.keys(library.scoreMixes).length) delete library.scoreMixes;
}

/** The mix something plays with: its own once it has been given one, and the defaults until then. */
export function useMix(owner: MixOwner) {
  const { prefs, updatePrefs } = usePreferences();
  const { library, mutate, getLibrary } = useWorkspace();
  const { kind, id } = owner;
  const key = `${kind}:${id}`;
  const usual = useMemo(() => defaultMix(prefs), [prefs]);
  const raw = kind === 'defaults' ? undefined : storedMix(library, owner);
  const stored = useMemo(() => parseMix(raw), [raw]);
  const loose = useSyncExternalStore(
    subscribe,
    () => held.get(key),
    () => undefined,
  );
  const own = loose?.mix ?? stored;
  const mix = own ?? usual;

  const latest = useRef(mix);
  const resting = useRef(mix);
  useEffect(() => {
    latest.current = mix;
    resting.current = stored ?? usual;
  });
  /** Change it. While a fader moves it is only held, until it is let go and settles. */
  const change = useCallback(
    (next: Mix | null, moving = false) => {
      const to: MixOwner = { kind, id };
      latest.current = next ?? latest.current;
      if (kind === 'defaults' && next && !moving) updatePrefs((now) => asDefaults(next, now));
      const kept = isKept(getLibrary(), to);
      hold(key, next && (moving || !kept) ? next : null, moving);
      if (kind !== 'defaults' && !moving && kept) mutate((lib) => store(lib, to, next));
    },
    [kind, id, key, updatePrefs, getLibrary, mutate],
  );
  /** Store what was held, if it came to anything. */
  const settle = useCallback(() => {
    const next = held.get(key)?.mix;
    if (!next) return;
    if (JSON.stringify(next) === JSON.stringify(resting.current)) hold(key, null);
    else change(next);
  }, [key, change]);
  // A score that has just been saved takes the mix it was written with.
  const saved = kind !== 'defaults' && !!loose && !loose.moving && isKept(library, owner);
  useEffect(() => {
    const mine = held.get(key);
    if (saved && mine) change(mine.mix);
  }, [saved, key, change]);

  return {
    owner,
    mix,
    /** Whether it has a mix of its own, which the defaults no longer reach. */
    own: !!own,
    change,
    settle,
    /** The mix as it is now, for something that changes it faster than it is drawn. */
    now: () => latest.current,
  };
}
export type MixControl = ReturnType<typeof useMix>;
