'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { useAppPathname } from '@/lib/navigation';
import { type PreviewMatch, type Song } from '@/lib/model';
import { useWorkspaceActions } from './workspace';
import { usePreferences } from './preferences';
import {
  canFindPreview,
  createPreviewDiscovery,
  idlePreview,
  previewKey,
} from '@/lib/preview-discovery';
import { createBpmDiscovery } from '@/lib/bpm-discovery';
import { stablePreviewMatch } from '@/lib/preview-matching';
import { api } from '@/lib/music-api';

type Preview = { url: string; title: string; artist: string; link: string };
type Playback = {
  owner: string | null;
  trackId: number | null;
  status: 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error';
  time: number;
  duration: number;
  error: string;
};
const emptyPlayback = (): Playback => ({
  owner: null,
  trackId: null,
  status: 'idle',
  time: 0,
  duration: 30,
  error: '',
});
const AudioContext = createContext<{
  playback: Playback;
  play: (owner: string, match: PreviewMatch) => Promise<void>;
  pause: () => void;
  seek: (owner: string, id: number, time: number) => void;
  stop: (owner?: string) => void;
} | null>(null);
const AudioActionsContext = createContext<
  | (Omit<NonNullable<ReturnType<typeof useAudioPlayer>>, 'playback'> & {
      /** The recording above a chart, which stops for anything else. Returns the way out. */
      registerReference: (pause: () => void) => () => void;
    })
  | null
>(null);
const PreviewDiscoveryContext = createContext<ReturnType<typeof createPreviewDiscovery> | null>(
  null,
);
const BpmDiscoveryContext = createContext<ReturnType<typeof createBpmDiscovery> | null>(null);
export const usePreviewDiscovery = () => useContext(PreviewDiscoveryContext)!;
export const useBpmDiscovery = () => useContext(BpmDiscoveryContext)!;
export const useAudioActions = () => useContext(AudioActionsContext)!;
const useAudioPlayer = () => useContext(AudioContext)!;
/** One media element for the whole app. Its URL/buffer never enters project/library state. */
export function AudioProvider({ children }: { children: ReactNode }) {
  const [discovery] = useState(createPreviewDiscovery);
  const [bpmDiscovery] = useState(() => createBpmDiscovery());
  useEffect(() => () => discovery.dispose(), [discovery]);
  useEffect(() => () => bpmDiscovery.dispose(), [bpmDiscovery]);
  const audio = useRef<HTMLAudioElement>(null),
    request = useRef(0),
    controller = useRef<AbortController | null>(null),
    mediaUrl = useRef('');
  const [playback, setPlayback] = useState<Playback>(emptyPlayback);
  const current = useRef<Playback>(emptyPlayback());
  const pauseReference = useRef<(() => void) | null>(null);
  const registerReference = useCallback((pause: () => void) => {
    pauseReference.current = pause;
    return () => {
      if (pauseReference.current === pause) pauseReference.current = null;
    };
  }, []);
  const pathname = useAppPathname();
  const update = useCallback((patch: Partial<Playback>) => {
    current.current = { ...current.current, ...patch };
    setPlayback(current.current);
  }, []);
  /** Stop this owner's preview, or with none named, whatever plays: a score is about to. */
  const stop = useCallback(
    (owner?: string) => {
      if (!owner) pauseReference.current?.();
      if (owner && current.current.owner !== owner) return;
      request.current++;
      controller.current?.abort();
      mediaUrl.current = '';
      audio.current?.pause();
      audio.current?.removeAttribute('src');
      audio.current?.load();
      update(emptyPlayback());
    },
    [update],
  );
  useEffect(() => () => stop(), [pathname, stop]);
  const play = useCallback(
    async (owner: string, match: PreviewMatch) => {
      const element = audio.current;
      if (!element) return;
      pauseReference.current?.();
      const previous = current.current;
      const canResume =
        previous.owner === owner &&
        previous.trackId === match.id &&
        previous.status !== 'error' &&
        previous.status !== 'loading' &&
        element.getAttribute('src');
      let token = request.current;
      if (!canResume) {
        token = ++request.current;
        controller.current?.abort();
        const abort = new AbortController();
        controller.current = abort;
        mediaUrl.current = '';
        element.pause();
        element.removeAttribute('src');
        element.load();
        update({ owner, trackId: match.id, status: 'loading', time: 0, duration: 30, error: '' });
        try {
          const result = await api<Preview>(
            { action: 'preview', id: String(match.id) },
            abort.signal,
          );
          if (abort.signal.aborted || token !== request.current) return;
          mediaUrl.current = result.url;
          element.src = result.url;
        } catch (error) {
          if (!abort.signal.aborted && token === request.current)
            update({
              status: 'error',
              error:
                error instanceof Error
                  ? error.message
                  : 'Preview unavailable. Choose another recording.',
            });
          return;
        }
      } else {
        if (element.currentTime >= previous.duration - 0.05) element.currentTime = 0;
        update({ error: '' });
      }
      try {
        await element.play();
        if (token === request.current) update({ status: 'playing', error: '' });
      } catch (error) {
        if (token !== request.current) return;
        const denied = error instanceof Error && error.name === 'NotAllowedError';
        update({
          status: denied ? 'paused' : 'error',
          error: denied
            ? 'Press Play again to allow audio in this browser.'
            : 'Preview unavailable or expired. Press Play to refresh it, or choose another recording.',
        });
      }
    },
    [update],
  );
  const pause = useCallback(() => {
    audio.current?.pause();
    if (current.current.owner) update({ status: 'paused' });
  }, [update]);
  const seek = useCallback(
    (owner: string, id: number, time: number) => {
      if (current.current.owner !== owner || current.current.trackId !== id || !audio.current)
        return;
      try {
        const value = Math.min(current.current.duration, Math.max(0, time));
        audio.current.currentTime = value;
        update({ time: value });
      } catch {
        /* Media may still be loading. */
      }
    },
    [update],
  );
  function isCurrent(element: HTMLAudioElement) {
    return !!current.current.owner && !!mediaUrl.current && element.currentSrc === mediaUrl.current;
  }
  const value = useMemo(
    () => ({ playback, play, pause, seek, stop }),
    [playback, play, pause, seek, stop],
  );
  const actions = useMemo(
    () => ({ play, pause, seek, stop, registerReference }),
    [play, pause, seek, stop, registerReference],
  );
  return (
    <BpmDiscoveryContext value={bpmDiscovery}>
      <PreviewDiscoveryContext value={discovery}>
        <AudioActionsContext value={actions}>
          <AudioContext value={value}>
            {children}
            <audio
              ref={audio}
              hidden
              preload="none"
              aria-hidden="true"
              onLoadedMetadata={(event) => {
                if (isCurrent(event.currentTarget))
                  update({
                    duration: Math.min(
                      30,
                      Number.isFinite(event.currentTarget.duration)
                        ? event.currentTarget.duration
                        : 30,
                    ),
                  });
              }}
              onTimeUpdate={(event) => {
                const element = event.currentTarget;
                if (!isCurrent(element)) return;
                const time = Math.min(current.current.duration, element.currentTime);
                update({ time });
                if (element.currentTime >= current.current.duration) {
                  element.pause();
                  update({ status: 'ended' });
                }
              }}
              onPause={(event) => {
                if (
                  isCurrent(event.currentTarget) &&
                  event.currentTarget.paused &&
                  current.current.status === 'playing'
                )
                  update({ status: 'paused' });
              }}
              onEnded={(event) => {
                if (isCurrent(event.currentTarget))
                  update({ status: 'ended', time: current.current.duration });
              }}
              onError={(event) => {
                if (isCurrent(event.currentTarget)) {
                  event.currentTarget.pause();
                  update({
                    status: 'error',
                    error:
                      'Preview unavailable or expired. Press Play to refresh it, or choose another recording.',
                  });
                }
              }}
            />
          </AudioContext>
        </AudioActionsContext>
      </PreviewDiscoveryContext>
    </BpmDiscoveryContext>
  );
}

/** Resolve missing metadata on open; saved choices always win over a late automatic result. */
export function useSongPreview(song: Song) {
  const { prefs } = usePreferences();
  const player = useAudioPlayer();
  const discovery = usePreviewDiscovery();
  const { mutate } = useWorkspaceActions();
  const lookup = useSyncExternalStore(
    discovery.subscribe,
    () => discovery.read(song),
    () => idlePreview,
  );
  const songRef = useRef(song);
  useEffect(() => {
    songRef.current = song;
  }, [song]);
  const key = previewKey(song),
    savedId = song.previewMatch?.id ?? null;
  useEffect(() => {
    if (savedId === null && prefs.autoFetchPreview) void discovery.ensure(songRef.current);
  }, [discovery, key, prefs.autoFetchPreview, savedId]);
  const automatic = lookup.matches.find((match) => match.automatic !== false) ?? null;
  useEffect(() => {
    if (savedId !== null || !automatic) return;
    mutate((current) => {
      const stored = current.songs.find((item) => item.id === song.id);
      if (stored && !stored.previewMatch && previewKey(stored) === key)
        stored.previewMatch = stablePreviewMatch(automatic);
    });
  }, [automatic, key, mutate, savedId, song.id]);
  const selected = song.previewMatch ?? automatic;
  const active = player.playback.owner === song.id && player.playback.trackId === selected?.id;
  const playing = active && player.playback.status === 'playing';
  const loading = active && player.playback.status === 'loading';
  const finding =
    !selected &&
    canFindPreview(song) &&
    (lookup.status === 'loading' || (prefs.autoFetchPreview && lookup.status === 'idle'));
  const error =
    active && player.playback.error ? player.playback.error : !selected ? lookup.error : '';
  function choose(match: PreviewMatch | null) {
    player.stop(song.id);
    mutate((current) => {
      const stored = current.songs.find((item) => item.id === song.id);
      if (stored) stored.previewMatch = match ? stablePreviewMatch(match) : null;
    });
    if (!match) void discovery.ensure({ ...song, previewMatch: null }, true);
  }
  const stopAudio = player.stop;
  const stop = useCallback(() => stopAudio(song.id), [stopAudio, song.id]);
  function toggle() {
    if (playing) player.pause();
    else if (selected) void player.play(song.id, selected);
  }
  return {
    selected,
    lookup,
    active,
    playing,
    loading,
    finding,
    error,
    choose,
    toggle,
    time: active ? player.playback.time : 0,
    duration: active ? player.playback.duration : 30,
    seek: (time: number) => {
      if (selected) player.seek(song.id, selected.id, time);
    },
    stop,
    retry: () => discovery.ensure({ ...song, previewMatch: null }, true),
  };
}
export type SongPreviewController = ReturnType<typeof useSongPreview>;
