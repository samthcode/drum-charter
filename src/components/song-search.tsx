'use client';

import { useEffect, useState } from 'react';
import { FilePlus2, Plus, Search } from 'lucide-react';
import { DEFAULT_SEARCH_PROVIDER, SongSchema, type Song } from '@/lib/model';
import { songMatches } from '@/lib/chart-names';
import { api } from './audio';
import { useWorkspace } from './workspace';
import { SongArt } from './song-art';
import { Busy, ErrorMessage } from './ui';
import { useOpenChart } from './use-open-chart';

export function useSongMatches(query: string) {
  const { library } = useWorkspace();
  const [remote, setRemote] = useState<Song[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const trimmed = query.trim();
  const saved = trimmed ? library.songs.filter((song) => songMatches(song, trimmed)) : [];
  const savedKeys = new Set(
    library.songs
      .filter((song) => song.providerId)
      .map((song) => `${song.provider}:${song.providerId}`),
  );
  const catalog = (remote ?? []).filter(
    (song) => !savedKeys.has(`${song.provider}:${song.providerId}`),
  );

  useEffect(() => {
    if (trimmed.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setBusy(true);
      api<unknown>(
        { action: 'search', q: trimmed, provider: DEFAULT_SEARCH_PROVIDER },
        controller.signal,
      )
        .then((data) => {
          if (controller.signal.aborted) return;
          setRemote(SongSchema.array().parse(data));
          setError('');
        })
        .catch((reason) => {
          if (controller.signal.aborted) return;
          setRemote([]);
          setError(reason instanceof Error ? reason.message : 'Search failed.');
        })
        .finally(() => {
          if (!controller.signal.aborted) setBusy(false);
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed]);

  return { trimmed, saved, catalog, busy, error };
}

export function SongSearch() {
  const { blank, openSong, openRecording } = useOpenChart();
  const [query, setQuery] = useState('');
  const { trimmed, saved, catalog, busy, error } = useSongMatches(query);

  function chooseFirst() {
    if (saved[0]) openSong(saved[0].id);
    else if (catalog[0]) openRecording(catalog[0]);
    else blank(trimmed);
  }

  return (
    <div className="search-dock no-print">
      {trimmed && (
        <div className="search-results" role="region" aria-label="Song matches">
          {saved.length > 0 && (
            <>
              <p className="search-label">Your songs</p>
              {saved.map((song) => (
                <SongHit key={song.id} song={song} onClick={() => openSong(song.id)} />
              ))}
            </>
          )}
          {trimmed.length >= 2 && (
            <>
              <p className="search-label">Catalog</p>
              {busy && (
                <p className="search-status" role="status">
                  <Busy>Searching recordings…</Busy>
                </p>
              )}
              <ErrorMessage>{error}</ErrorMessage>
              {!busy && catalog.length === 0 && !error && (
                <p className="search-status muted small">No catalog matches.</p>
              )}
              {catalog.map((song) => (
                <SongHit key={song.id} song={song} onClick={() => openRecording(song)} />
              ))}
            </>
          )}
          <button type="button" className="search-hit search-create" onClick={() => blank(trimmed)}>
            <FilePlus2 size={16} aria-hidden="true" />
            <span>{`Create a blank chart for "${trimmed}"`}</span>
          </button>
          <button
            type="button"
            className="search-hit search-create"
            onClick={() => blank(trimmed, false, 'lyrics')}
          >
            <FilePlus2 size={16} aria-hidden="true" />
            <span>{`Lyrics only for "${trimmed}"`}</span>
          </button>
        </div>
      )}
      <form
        className="search-pill-wrap"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          if (trimmed) chooseFirst();
        }}
      >
        <div className="search-pill">
          <Search size={18} aria-hidden="true" />
          <input
            type="search"
            value={query}
            maxLength={160}
            placeholder="Search a song to chart..."
            aria-label="Search a song to chart"
            onChange={(event) => setQuery(event.target.value)}
          />
          <button
            type="button"
            className="search-add"
            aria-label="New chart"
            onClick={() => blank(trimmed)}
          >
            <Plus size={16} aria-hidden="true" />
          </button>
        </div>
      </form>
    </div>
  );
}

export function SongHit({ song, onClick }: { song: Song; onClick: () => void }) {
  return (
    <button type="button" className="search-hit" onClick={onClick}>
      <SongArt song={song} />
      <span className="surface-copy">
        <strong>{song.title}</strong>
        <small>
          {song.artist || 'Artist not set'}
          {song.album ? ` · ${song.album}` : ''}
        </small>
      </span>
    </button>
  );
}
