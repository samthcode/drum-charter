'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { usePathname } from 'next/navigation';
import { ExternalLink, Headphones, Play, X } from 'lucide-react';
import type { Song } from '@/lib/model';
import { safeExternalUrl } from '@/lib/storage';
import { Button, Busy, durationLabel, ErrorMessage } from './ui';

type Preview = { url: string; title: string; artist: string; link: string };
type Match = {
  id: number;
  title: string;
  artist: string;
  album: string;
  duration: number;
  version: string;
  link: string;
};
const AudioContext = createContext<{
  play: (id: number) => Promise<void>;
  stop: () => void;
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
export function AudioProvider({ children }: { children: ReactNode }) {
  const audio = useRef<HTMLAudioElement>(null),
    request = useRef(0);
  const [preview, setPreview] = useState<Preview | null>(null),
    [error, setError] = useState('');
  const pathname = usePathname();
  const stop = useCallback(() => {
    request.current++;
    audio.current?.pause();
    audio.current?.removeAttribute('src');
    audio.current?.load();
    setPreview(null);
    setError('');
  }, []);
  useEffect(() => () => stop(), [pathname, stop]);
  const play = async (id: number) => {
    const token = ++request.current;
    audio.current?.pause();
    audio.current?.removeAttribute('src');
    audio.current?.load();
    setError('');
    const result = await api<Preview>({ action: 'preview', id: String(id) });
    if (request.current !== token) return;
    setPreview(result);
    if (audio.current) {
      audio.current.src = result.url;
      try {
        await audio.current.play();
      } catch {
        setError('Press Play in the player to start this preview.');
      }
    }
  };
  return (
    <AudioContext value={{ play, stop }}>
      {children}
      <aside
        className={`audio-player no-print ${preview ? '' : 'player-hidden'}`}
        aria-label="Song preview player"
      >
        <Headphones size={20} />
        <div className="player-title">
          <strong>{preview?.title}</strong>
          <span>
            {preview?.artist} · Preview provided by Deezer{error && ` · ${error}`}
          </span>
        </div>
        <audio
          ref={audio}
          controls
          preload="none"
          aria-label="30-second Deezer preview"
          onError={() => setError('Preview expired or unavailable. Select it again to refresh.')}
          onTimeUpdate={() => {
            if (audio.current && audio.current.currentTime >= 30) audio.current.pause();
          }}
        />
        {preview && (
          <a
            href={safeExternalUrl(preview.link)}
            target="_blank"
            rel="noreferrer"
            className="icon-link"
            aria-label="Open recording in Deezer"
          >
            <ExternalLink size={18} />
          </a>
        )}
        <Button kind="ghost" onClick={stop} aria-label="Close and stop preview">
          <X size={18} />
        </Button>
      </aside>
    </AudioContext>
  );
}
export function PreviewPicker({ song }: { song: Song }) {
  const player = useContext(AudioContext)!;
  const stop = player.stop;
  useEffect(() => () => stop(), [song.id, stop]);
  const [matches, setMatches] = useState<Match[] | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function find() {
    setBusy(true);
    setError('');
    try {
      setMatches(
        await api<Match[]>({ action: 'preview-search', title: song.title, artist: song.artist }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Previews unavailable.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="preview-picker no-print">
      <Button kind="ghost" onClick={find} disabled={busy}>
        {busy ? (
          <Busy />
        ) : (
          <>
            <Headphones size={16} />
            Find 30-second preview
          </>
        )}
      </Button>
      {matches && (
        <div className="preview-matches">
          <p className="muted small">
            Choose the matching recording. Clips may come from anywhere in the song.
          </p>
          {matches.length === 0 && (
            <p>No preview matches. Continue charting or use an external listening link.</p>
          )}
          {matches.map((m) => (
            <div key={m.id} className="preview-match">
              <div>
                <strong>
                  {m.title} {m.version}
                </strong>
                <span>
                  {m.artist} · {m.album} · {durationLabel(m.duration)}
                </span>
              </div>
              <Button
                aria-label={`Play 30-second preview of ${m.title}`}
                onClick={async () => {
                  setError('');
                  try {
                    await player.play(m.id);
                  } catch (e) {
                    setError(e instanceof Error ? e.message : 'Playback failed.');
                  }
                }}
              >
                <Play size={14} />
                Play 30s
              </Button>
            </div>
          ))}
          <Button kind="ghost" onClick={() => setMatches(null)}>
            Hide matches
          </Button>
        </div>
      )}
      <ErrorMessage>{error}</ErrorMessage>
    </div>
  );
}
