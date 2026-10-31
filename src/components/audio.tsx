'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { usePathname } from 'next/navigation';
import {
  Check,
  ExternalLink,
  Headphones,
  LoaderCircle,
  MoreHorizontal,
  Pause,
  Play,
  RotateCcw,
  Search,
} from 'lucide-react';
import { type PreviewMatch, type Song } from '@/lib/model';
import { stablePreviewMatch, type PreviewCandidate } from '@/lib/preview-matching';
import { safeExternalUrl } from '@/lib/storage';
import { Button, Busy, durationLabel, ErrorMessage, Field, Modal } from './ui';
import { PreviewLayout } from './preview-layout';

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
export async function api<T>(params: Record<string, string>, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/music?${new URLSearchParams(params)}`, {
    signal,
    cache: 'no-store',
  });
  const body = await response.json();
  if (!response.ok)
    throw new Error(
      `${body.error || 'The music provider is unavailable.'}${response.status === 429 && response.headers.get('Retry-After') ? ` Retry after ${response.headers.get('Retry-After')} seconds.` : ''}`,
    );
  return body.data as T;
}

/** One media element for the whole app. Its URL/buffer never enters project/library state. */
export function AudioProvider({ children }: { children: ReactNode }) {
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
  return (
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
                Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 30,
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
  );
}

function previewParams(
  song: Song,
  title = song.title,
  artist = song.artist,
): Record<string, string> {
  return {
    action: 'preview-search',
    title,
    artist,
    album: song.album,
    version: song.version,
    ...(song.duration !== null ? { duration: String(song.duration) } : {}),
  };
}
type Lookup = {
  key: string;
  matches: PreviewCandidate[];
  status: 'loading' | 'ready' | 'error';
  error: string;
};

/** Always visible beneath a song title; metadata lookup never fetches/starts audio. */
export function SongPreview({
  song,
  onChoose,
  compact = false,
}: {
  song: Song;
  onChoose: (match: PreviewMatch | null) => void;
  compact?: boolean;
}) {
  const player = useContext(AudioContext)!;
  const positionId = useId();
  const stop = player.stop;
  const paramsKey = JSON.stringify(previewParams(song));
  const savedId = song.previewMatch?.id ?? null;
  const [lookup, setLookup] = useState<Lookup>({
    key: paramsKey,
    matches: [],
    status: 'loading',
    error: '',
  });
  const [optionsOpen, setOptionsOpen] = useState(false),
    [attempt, setAttempt] = useState(0);
  useEffect(
    () => () => stop(song.id),
    [song.id, song.title, song.artist, song.album, song.duration, song.version, stop],
  );
  useEffect(() => {
    if (savedId !== null || song.provider === 'demo' || !song.title.trim()) return;
    const abort = new AbortController();
    // Avoid duplicate Strict Mode requests and requests on every metadata keystroke.
    const timer = setTimeout(() => {
      api<PreviewCandidate[]>(JSON.parse(paramsKey), abort.signal)
        .then((matches) => {
          if (!abort.signal.aborted)
            setLookup({ key: paramsKey, matches, status: 'ready', error: '' });
        })
        .catch((error) => {
          if (!abort.signal.aborted)
            setLookup({
              key: paramsKey,
              matches: [],
              status: 'error',
              error: error instanceof Error ? error.message : 'Previews unavailable.',
            });
        });
    }, 200);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [paramsKey, savedId, song.provider, song.title, attempt]);
  const currentLookup =
    lookup.key === paramsKey
      ? lookup
      : { key: paramsKey, matches: [], status: 'loading' as const, error: '' };
  const automatic =
    currentLookup.status === 'ready'
      ? currentLookup.matches.find((m) => m.automatic !== false)
      : null;
  const selected = song.previewMatch ?? automatic ?? null;
  const active = player.playback.owner === song.id && player.playback.trackId === selected?.id;
  const playing = active && player.playback.status === 'playing';
  const loadingAudio = active && player.playback.status === 'loading';
  const finding =
    !selected &&
    song.provider !== 'demo' &&
    !!song.title.trim() &&
    currentLookup.status === 'loading';
  const time = active ? player.playback.time : 0,
    duration = active ? player.playback.duration : 30;
  const displayTime = durationLabel(
    active && player.playback.status === 'ended' ? Math.round(duration) : time,
  );
  const displayDuration = durationLabel(Math.round(duration));
  const error =
    active && player.playback.error ? player.playback.error : !selected ? currentLookup.error : '';
  function choose(match: PreviewMatch | null) {
    stop(song.id);
    onChoose(match ? stablePreviewMatch(match) : null);
    setOptionsOpen(false);
  }
  function retry() {
    setLookup({ key: paramsKey, matches: [], status: 'loading', error: '' });
    setAttempt((n) => n + 1);
  }
  return (
    <PreviewLayout
      compact={compact}
      state={selected ? 'matched' : finding ? 'loading' : 'unavailable'}
      controls={
        <div className="song-preview-controls">
          <Button
            kind="secondary"
            className="preview-play"
            title={loadingAudio ? 'Loading preview' : playing ? 'Pause preview' : 'Play preview'}
            disabled={!selected || loadingAudio}
            aria-label={
              loadingAudio
                ? 'Loading song preview'
                : playing
                  ? 'Pause song preview'
                  : `Play 30-second preview${selected ? ` of ${selected.title}` : ''}`
            }
            onClick={() => {
              if (playing) player.pause();
              else if (selected) void player.play(song.id, selected);
            }}
          >
            {loadingAudio ? (
              <LoaderCircle size={15} className="spin" />
            ) : playing ? (
              <Pause size={15} />
            ) : (
              <Play size={15} />
            )}
          </Button>
          <label className="sr-only" htmlFor={`preview-position-${positionId}`}>
            Preview playback position
          </label>
          <input
            id={`preview-position-${positionId}`}
            type="range"
            min={0}
            max={duration}
            step={0.1}
            value={time}
            disabled={!active || loadingAudio}
            aria-valuetext={`${displayTime} of ${displayDuration}`}
            onChange={(event) => {
              if (selected) player.seek(song.id, selected.id, Number(event.target.value));
            }}
          />
          <span className="preview-clock">
            {displayTime} / {displayDuration}
          </span>
          <Button
            kind="ghost"
            aria-label="Choose a different preview"
            title="Preview options"
            aria-haspopup="dialog"
            aria-expanded={optionsOpen}
            onClick={() => setOptionsOpen(true)}
          >
            <MoreHorizontal size={19} />
          </Button>
        </div>
      }
      caption={
        <div className="song-preview-caption" role="status">
          {selected ? (
            <>
              <a
                href={safeExternalUrl(selected.link)}
                target="_blank"
                rel="noreferrer"
                title={`Deezer preview: ${selected.title} — ${selected.artist}`}
              >
                <span className="preview-provider-label">Deezer preview</span>
                <ExternalLink size={10} />
              </a>
              <span title={`${selected.title} — ${selected.artist} · ${selected.album}`}>
                {selected.title} — {selected.artist}
              </span>
              <small>{song.previewMatch ? 'Your choice' : 'Suggested match'}</small>
            </>
          ) : finding ? (
            <Busy>Finding an original recording…</Busy>
          ) : (
            <span>
              {song.provider === 'demo'
                ? 'Original demo · no commercial recording'
                : currentLookup.status === 'ready' && currentLookup.matches.length
                  ? 'Check preview options for a possible match'
                  : 'No matching original preview available'}
              {song.provider !== 'demo' && (
                <button className="inline-link" onClick={retry}>
                  Retry
                </button>
              )}
            </span>
          )}
          {compact && !selected && (
            <span className="preview-compact-status">
              {finding ? (
                <span title="Finding an original recording…">Finding…</span>
              ) : song.provider === 'demo' ? (
                <span title="Original demo · no commercial recording">Demo</span>
              ) : (
                <button
                  type="button"
                  onClick={retry}
                  aria-label="No audio preview available. Retry preview search"
                  title={error || 'No matching preview available. Retry preview search.'}
                >
                  No audio
                </button>
              )}
            </span>
          )}
        </div>
      }
    >
      {error && <ErrorMessage>{error}</ErrorMessage>}
      {optionsOpen && (
        <PreviewOptions
          song={song}
          selected={selected}
          seed={currentLookup.status === 'ready' ? currentLookup.matches : null}
          onChoose={choose}
          onClose={() => setOptionsOpen(false)}
        />
      )}
    </PreviewLayout>
  );
}
function PreviewOptions({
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
    <Modal title="Choose a song preview" onClose={onClose} wide>
      <p className="muted small">
        The best matching original recording is selected automatically. Choose another release if
        needed. Covers/remixes are excluded unless explicitly requested in the search title.
      </p>
      <form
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
        <Button type="submit" disabled={busy}>
          <Search size={15} />
          Search recordings
        </Button>
      </form>
      {busy && (
        <p role="status">
          <Busy>Finding preview recordings…</Busy>
        </p>
      )}
      <ErrorMessage>{error}</ErrorMessage>
      {!busy && choices.length === 0 && (
        <p className="callout">
          No original recording with an available preview was found. Try a shorter title and the
          primary artist. You can keep editing without audio.
        </p>
      )}
      <div className="preview-choices">
        {choices.map((match) => (
          <button
            key={match.id}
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
            {selected?.id === match.id ? <Check size={18} /> : <Headphones size={18} />}
          </button>
        ))}
      </div>
      <div className="button-row end">
        {song.previewMatch && (
          <Button onClick={() => onChoose(null)}>
            <RotateCcw size={15} />
            Use automatic match
          </Button>
        )}
        <Button onClick={onClose}>Close</Button>
      </div>
    </Modal>
  );
}
