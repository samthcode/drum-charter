'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { FilePlus2, ListMusic, Plus, Search } from 'lucide-react';
import { DEFAULT_SEARCH_PROVIDER, SongSchema, type Song } from '@/lib/model';
import { songMatches } from '@/lib/chart-names';
import { resolveSetlistEntry } from '@/lib/setlists';
import { api } from '@/lib/music-api';
import { useWorkspace } from './workspace';
import { SongArt } from './song-art';
import { Busy, ErrorMessage } from './ui';
import { requestNewChart } from './new-chart';
import { useOpenChart } from './use-open-chart';
import { useVisualViewport } from './use-visual-viewport';

export function useSongMatches(query: string) {
  const { library } = useWorkspace();
  const [result, setResult] = useState<{ query: string; songs: Song[]; error: string } | null>(
    null,
  );
  const trimmed = query.trim();
  const currentResult = result?.query === trimmed ? result : null;
  const busy = trimmed.length >= 2 && !currentResult;
  const error = currentResult?.error ?? '';
  const workingSongs = new Set(library.charts.map((chart) => chart.songId));
  const saved = trimmed
    ? library.songs.filter((song) => workingSongs.has(song.id) && songMatches(song, trimmed))
    : [];
  const savedKeys = new Set(
    library.songs
      .filter((song) => song.providerId && workingSongs.has(song.id))
      .map((song) => `${song.provider}:${song.providerId}`),
  );
  const catalog = (currentResult?.songs ?? []).filter(
    (song) => !savedKeys.has(`${song.provider}:${song.providerId}`),
  );

  useEffect(() => {
    if (trimmed.length < 2) return;
    const controller = new AbortController();
    api<unknown>(
      { action: 'search', q: trimmed, provider: DEFAULT_SEARCH_PROVIDER },
      controller.signal,
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        setResult({ query: trimmed, songs: SongSchema.array().parse(data), error: '' });
      })
      .catch((reason) => {
        if (controller.signal.aborted) return;
        setResult({
          query: trimmed,
          songs: [],
          error: reason instanceof Error ? reason.message : 'Search failed.',
        });
      });
    return () => controller.abort();
  }, [trimmed]);

  return { trimmed, saved, catalog, busy, error };
}

export function SongSearch({
  prioritizeSetlists = false,
  librarySearch,
}: {
  prioritizeSetlists?: boolean;
  librarySearch?: { query: string; onQueryChange: (query: string) => void; firstChartId?: string };
}) {
  const dock = useRef<HTMLDivElement>(null);
  useVisualViewport(dock);
  const router = useRouter();
  const { library } = useWorkspace();
  const { blank, openSong, openRecording, opening } = useOpenChart();
  const [ownQuery, setOwnQuery] = useState('');
  const query = librarySearch?.query ?? ownQuery;
  const setQuery = librarySearch?.onQueryChange ?? setOwnQuery;
  const trimmed = query.trim();
  // The library already renders local matches with their main-chart shortcuts.
  // Discovery uses the same cancelable catalog flow once no local chart matches.
  const { saved, catalog, busy, error } = useSongMatches(librarySearch?.firstChartId ? '' : query);
  const setlists =
    prioritizeSetlists && trimmed
      ? library.setlists
          .filter((setlist) => {
            const q = trimmed.toLowerCase();
            return (
              `${setlist.name} ${setlist.notes}`.toLowerCase().includes(q) ||
              setlist.entries.some((entry) => {
                const resolved = resolveSetlistEntry(library, entry);
                return (
                  resolved &&
                  (songMatches(resolved.song, trimmed) ||
                    resolved.chart.content.name.toLowerCase().includes(q))
                );
              })
            );
          })
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      : [];
  const searchLabel = librarySearch
    ? 'Search songs'
    : prioritizeSetlists
      ? 'Search setlists, songs and more'
      : 'Search a song to chart';

  function chooseFirst() {
    if (librarySearch?.firstChartId) router.push(`/charts/${librarySearch.firstChartId}/edit`);
    else if (setlists[0]) router.push(`/setlists/${setlists[0].id}`);
    else if (saved[0]) openSong(saved[0].id);
    else if (catalog[0]) openRecording(catalog[0]);
    else blank(trimmed);
  }

  return (
    <div ref={dock} className={`search-dock no-print ${librarySearch ? 'songs-search' : ''}`}>
      {trimmed && !librarySearch?.firstChartId && (
        <div
          className="search-results"
          role="region"
          aria-label={prioritizeSetlists ? 'Search matches' : 'Song matches'}
        >
          {prioritizeSetlists && (
            <>
              <p className="search-label">Your setlists</p>
              {setlists.length === 0 && (
                <p className="search-status muted small">No matching setlists.</p>
              )}
              {setlists.map((setlist) => (
                <button
                  key={setlist.id}
                  type="button"
                  className="search-hit"
                  onClick={() => router.push(`/setlists/${setlist.id}`)}
                >
                  <span className="surface-badge" aria-hidden="true">
                    <ListMusic size={18} />
                  </span>
                  <span className="surface-copy">
                    <strong>{setlist.name}</strong>
                    <small>
                      {setlist.entries.length} {setlist.entries.length === 1 ? 'song' : 'songs'}
                    </small>
                  </span>
                </button>
              ))}
            </>
          )}
          {opening && (
            <p className="search-status" role="status">
              <Busy>Preparing lyrics and sections…</Busy>
            </p>
          )}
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
                <SongHit
                  key={song.id}
                  song={song}
                  disabled={opening}
                  onClick={() => void openRecording(song)}
                />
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
            placeholder={
              librarySearch
                ? 'Search songs…'
                : prioritizeSetlists
                  ? 'Search setlists, songs and more...'
                  : 'Search a song to chart...'
            }
            aria-label={searchLabel}
            onChange={(event) => setQuery(event.target.value)}
          />
          <button
            type="button"
            className="search-add"
            aria-label="New chart"
            onClick={requestNewChart}
          >
            <Plus size={16} aria-hidden="true" />
          </button>
        </div>
      </form>
    </div>
  );
}

export function SongHit({
  song,
  onClick,
  disabled,
}: {
  song: Song;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button type="button" className="search-hit" onClick={onClick} disabled={disabled}>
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
