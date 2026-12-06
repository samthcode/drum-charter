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
import { usePathname } from 'next/navigation';
import { Check, Headphones, RotateCcw, Search } from 'lucide-react';
import { type PreviewMatch, type Song } from '@/lib/model';
import { useWorkspace } from './workspace';
import { usePreferences } from './preferences';
import {
  canFindPreview,
  createPreviewDiscovery,
  idlePreview,
  previewKey,
  previewParams,
} from '@/lib/preview-discovery';
import { canLookupBpm, createBpmDiscovery, idleBpm } from '@/lib/bpm-discovery';
import { applyAutoTimingToChart } from '@/lib/bar-detection';
import type { Chart } from '@/lib/model';
import { stablePreviewMatch, type PreviewCandidate } from '@/lib/preview-matching';
import { Button, Busy, durationLabel, ErrorMessage, Field, PillSheet } from './ui';
import { PillHeroButton } from './pill-dock';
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
const AudioActionsContext = createContext<Omit<
  NonNullable<ReturnType<typeof useAudioPlayer>>,
  'playback'
> | null>(null);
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
  const pathname = usePathname();
  const update = useCallback((patch: Partial<Playback>) => {
    current.current = { ...current.current, ...patch };
    setPlayback(current.current);
  }, []);
  const stop = useCallback(
    (owner?: string) => {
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
  const actions = useMemo(() => ({ play, pause, seek, stop }), [play, pause, seek, stop]);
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
              className="no-print"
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
  const { mutate } = useWorkspace();
  const lookup = useSyncExternalStore(
    discovery.subscribe,
    () => discovery.read(song),
    () => idlePreview,
  );
  const key = previewKey(song),
    savedId = song.previewMatch?.id ?? null;
  useEffect(() => {
    if (savedId === null && prefs.autoFetchPreview) void discovery.ensure(song);
  }, [discovery, key, prefs.autoFetchPreview, savedId, song]);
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

/**
 * Resolve automatic BPM on open (FreqBlog -> Deezer) via the persistent client cache.
 * Stores BPM on the song and populates auto BPM / bar counts / timing spots on the chart
 * without ever overwriting user-edited BPM or bars.
 */
export function useAutoBpm(song: Song | undefined, chart: Chart | undefined, enabled = true) {
  const { prefs } = usePreferences();
  const bpmDiscovery = useBpmDiscovery();
  const { mutate } = useWorkspace();
  const retriedPendingRef = useRef<string | null>(null);

  const active = Boolean(enabled && prefs.autoFetchPreview && song && chart && canLookupBpm(song));
  const songId = song?.id ?? '';
  const chartId = chart?.id ?? '';
  const songTitle = song?.title ?? '';
  const songArtist = song?.artist ?? '';
  const songBpm = song?.bpm ?? null;
  const chartBpm = chart?.content.bpm ?? null;
  const chartBpmAuto = chart?.content.bpmAuto;
  const needsLookup = active && songBpm === null;

  const lookup = useSyncExternalStore(
    bpmDiscovery.subscribe,
    () => (song ? bpmDiscovery.read(song) : idleBpm),
    () => idleBpm,
  );

  // Start async BPM lookup when the song has no stored BPM yet.
  useEffect(() => {
    if (!needsLookup || !song) return;
    void bpmDiscovery.ensure(song);
  }, [bpmDiscovery, needsLookup, song, songArtist, songTitle]);

  // If FreqBlog returned 202 (backfill in progress), retry once after Retry-After (~15s).
  useEffect(() => {
    if (!needsLookup || !song || lookup.status !== 'pending') return;
    const retryKey = `${songId}:${songTitle}:${songArtist}`;
    if (retriedPendingRef.current === retryKey) return;
    const delayMs = Math.max(5_000, Math.min(30_000, (lookup.retryAfter || 15) * 1000));
    const timer = window.setTimeout(() => {
      retriedPendingRef.current = retryKey;
      void bpmDiscovery.ensure(song, true);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [
    bpmDiscovery,
    lookup.retryAfter,
    lookup.status,
    needsLookup,
    song,
    songArtist,
    songId,
    songTitle,
  ]);

  // Apply resolved BPM (from cache/network or already on song) to the song and chart.
  const resolvedBpm = songBpm ?? (lookup.status === 'found' ? lookup.bpm : null);
  const resolvedSource = song?.bpmSource ?? (lookup.status === 'found' ? lookup.source : null);
  useEffect(() => {
    if (!active || !resolvedBpm || !songId || !chartId) return;
    const shouldSaveSong = songBpm === null;
    const shouldPopulateChart = chartBpm === null && chartBpmAuto !== false;
    if (!shouldSaveSong && !shouldPopulateChart) return;
    mutate((current) => {
      const storedSong = current.songs.find((item) => item.id === songId);
      if (storedSong && storedSong.bpm == null) {
        storedSong.bpm = resolvedBpm;
        if (resolvedSource) storedSong.bpmSource = resolvedSource;
      }
      const storedChart = current.charts.find((item) => item.id === chartId);
      if (storedChart && storedChart.content.bpm == null && storedChart.content.bpmAuto !== false) {
        storedChart.content.bpm = resolvedBpm;
        storedChart.content.bpmAuto = true;
        applyAutoTimingToChart(storedChart, {
          duration: storedSong?.duration ?? null,
          allowTempoAdjustment: true,
        });
      }
    });
  }, [
    active,
    chartBpm,
    chartBpmAuto,
    chartId,
    mutate,
    resolvedBpm,
    resolvedSource,
    songBpm,
    songId,
  ]);

  return lookup;
}

export function PreviewOptions({
  song,
  selected,
  seed,
  onChoose,
  onClose,
}: {
  song: Song;
  selected: PreviewMatch | null;
  seed: PreviewCandidate[] | null;
  onChoose: (match: PreviewMatch | null) => void;
  onClose: () => void;
}) {
  const [initialSeed] = useState(seed);
  const [title, setTitle] = useState(song.title),
    [artist, setArtist] = useState(song.artist);
  const [matches, setMatches] = useState<PreviewCandidate[]>(seed ?? []),
    [busy, setBusy] = useState(seed === null),
    [error, setError] = useState('');
  const controller = useRef<AbortController | null>(null);
  const initialParams = JSON.stringify(previewParams(song));
  useEffect(() => {
    if (initialSeed !== null) return;
    const abort = new AbortController();
    controller.current = abort;
    api<PreviewCandidate[]>(JSON.parse(initialParams), abort.signal)
      .then((result) => {
        if (!abort.signal.aborted) setMatches(result);
      })
      .catch((error) => {
        if (!abort.signal.aborted)
          setError(error instanceof Error ? error.message : 'Previews unavailable.');
      })
      .finally(() => {
        if (!abort.signal.aborted) setBusy(false);
      });
    return () => abort.abort();
  }, [initialParams, initialSeed]);
  useEffect(() => () => controller.current?.abort(), []);
  async function search() {
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setError('');
    try {
      const result = await api<PreviewCandidate[]>(
        previewParams(song, title, artist),
        abort.signal,
      );
      if (!abort.signal.aborted) setMatches(result);
    } catch (error) {
      if (!abort.signal.aborted)
        setError(error instanceof Error ? error.message : 'Previews unavailable.');
    } finally {
      if (!abort.signal.aborted) setBusy(false);
    }
  }
  const choices: PreviewCandidate[] =
    selected && !matches.some((m) => m.id === selected.id) ? [selected, ...matches] : matches;
  return (
    <PillSheet
      title="Choose a song preview"
      subtitle="The best matching original recording is selected automatically. Choose another release if needed."
      size="tall"
      onClose={onClose}
      actions={
        <>
          {song.previewMatch && (
            <button
              type="button"
              className="pill-cell pill-vdiv"
              aria-label="Use automatic match"
              onClick={() => onChoose(null)}
            >
              <small aria-hidden="true">Reset</small>
              <strong>
                <RotateCcw size={13} aria-hidden="true" />
                <span>Auto match</span>
              </strong>
            </button>
          )}
          <span className="pill-sheet-context">{choices.length} recordings</span>
          <PillHeroButton
            type="submit"
            form="preview-options-search-form"
            aria-label="Search recordings"
            disabled={!title.trim()}
            aria-busy={busy}
          >
            <Search size={14} aria-hidden="true" />
            Search
          </PillHeroButton>
        </>
      }
    >
      <form
        id="preview-options-search-form"
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
        className="preview-search-form"
      >
        <div className="field-grid">
          <Field label="Preview search title">
            <input
              required
              maxLength={300}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </Field>
          <Field label="Preview search artist">
            <input maxLength={300} value={artist} onChange={(e) => setArtist(e.target.value)} />
          </Field>
        </div>
      </form>
      {busy && (
        <p role="status">
          <Busy>Finding preview recordings…</Busy>
        </p>
      )}
      {error && (
        <div className="button-row">
          <ErrorMessage>{error}</ErrorMessage>
          <Button kind="ghost" onClick={() => void search()} disabled={!title.trim() || busy}>
            Retry
          </Button>
        </div>
      )}
      {!busy && !error && choices.length === 0 && (
        <p className="callout">
          No original recording with an available preview was found. Try a shorter title and the
          primary artist. You can keep editing without audio.
        </p>
      )}
      <div className="preview-choices">
        {choices.map((match) => (
          <button
            key={match.id}
            type="button"
            className={`preview-choice ${selected?.id === match.id ? 'selected' : ''}`}
            aria-pressed={selected?.id === match.id}
            onClick={() => onChoose(match)}
          >
            <span>
              <strong>
                {match.title}
                {match.version && ` · ${match.version}`}
              </strong>
              <span>
                {match.artist} · {match.album} · {durationLabel(match.duration)} recording
              </span>
              {'matchReason' in match && match.matchReason && <small>{match.matchReason}</small>}
            </span>
            {selected?.id === match.id ? (
              <Check size={18} aria-hidden="true" />
            ) : (
              <Headphones size={18} aria-hidden="true" />
            )}
          </button>
        ))}
      </div>
    </PillSheet>
  );
}
