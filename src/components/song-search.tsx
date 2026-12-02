'use client';

import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useRouter } from 'next/navigation';
import { FilePlus2, ListPlus, Plus, Search, X } from 'lucide-react';
import { now, SongSchema, uid, type Setlist, type Song } from '@/lib/model';
import { songMatches } from '@/lib/chart-names';
import { artistLabel, pluralize } from '@/lib/format';
import { resolveSetlistEntry } from '@/lib/setlists';
import { api } from '@/lib/music-api';
import { useWorkspace } from './workspace';
import { usePreferences } from './preferences';
import { useToast } from './toast';
import { SongArt } from './song-art';
import { Busy, ErrorMessage, ListBadge } from './ui';
import { FIND_SONG, requestNewChart } from './new-chart';
import { useOpenChart } from './use-open-chart';
import { useVisualViewport } from './use-visual-viewport';

export const SEARCH_LABEL = 'Search songs, setlists or create';
export const SEARCH_PLACEHOLDER = `${SEARCH_LABEL}…`;

function useSongMatches(query: string) {
  const { library } = useWorkspace();
  const { prefs } = usePreferences();
  const provider = prefs.searchProvider;
  const [result, setResult] = useState<{
    query: string;
    provider: string;
    songs: Song[];
    error: string;
  } | null>(null);
  const trimmed = query.trim();
  const currentResult = result?.query === trimmed && result?.provider === provider ? result : null;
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
    api<unknown>({ action: 'search', q: trimmed, provider }, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setResult({ query: trimmed, provider, songs: SongSchema.array().parse(data), error: '' });
      })
      .catch((reason) => {
        if (controller.signal.aborted) return;
        setResult({
          query: trimmed,
          provider,
          songs: [],
          error: reason instanceof Error ? reason.message : 'Search failed.',
        });
      });
    return () => controller.abort();
  }, [trimmed, provider]);

  return { trimmed, saved, catalog, busy, error };
}

export function SongSearch({
  prioritizeSetlists = false,
  librarySearch,
  dock,
}: {
  prioritizeSetlists?: boolean;
  librarySearch?: { query: string; onQueryChange: (query: string) => void; firstChartId?: string };
  dock?: {
    open: boolean;
    hidden: boolean;
    focused: boolean;
    onOpen: () => void;
    onClose: () => void;
  };
}) {
  const dockRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  useVisualViewport(dockRef);
  const router = useRouter();
  const { library, mutate } = useWorkspace();
  const { showToast } = useToast();
  const { blank, openSong, openRecording, opening } = useOpenChart();
  const [ownQuery, setOwnQuery] = useState('');
  const [prevDockOpen, setPrevDockOpen] = useState(Boolean(dock?.open));
  if (dock && prevDockOpen !== dock.open) {
    setPrevDockOpen(dock.open);
    if (!dock.open) setOwnQuery('');
  }
  const query = librarySearch?.query ?? ownQuery;
  const setQuery = librarySearch?.onQueryChange ?? setOwnQuery;
  const trimmed = query.trim();
  const showResults = dock
    ? !dock.focused && dock.open && Boolean(trimmed)
    : Boolean(trimmed) && !librarySearch?.firstChartId;
  // The library already renders local matches with their main-chart shortcuts.
  // Discovery uses the same cancelable catalog flow once no local chart matches.
  const matchQuery = dock ? (dock.open ? query : '') : librarySearch?.firstChartId ? '' : query;
  const { saved, catalog, busy, error } = useSongMatches(matchQuery);
  const setlists = showResults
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

  const dockOnOpen = dock?.onOpen;
  useEffect(() => {
    if (!dockOnOpen) return;
    const focus = () => dockOnOpen();
    window.addEventListener(FIND_SONG, focus);
    return () => window.removeEventListener(FIND_SONG, focus);
  }, [dockOnOpen]);

  function openDockSearch() {
    flushSync(() => {
      dock?.onOpen();
    });
    inputRef.current?.focus();
  }

  function closeDockSearch(restoreFocus = false) {
    dock?.onClose();
    setOwnQuery('');
    inputRef.current?.blur();
    if (restoreFocus)
      requestAnimationFrame(() => toggleRef.current?.focus({ preventScroll: true }));
  }

  function createBlankChart(title: string) {
    if (dock) closeDockSearch();
    blank(title);
  }

  function createSetlist(name: string) {
    const clean = name.trim().slice(0, 300);
    if (!clean) return;
    if (library.setlists.length >= 500) {
      showToast('Setlist limit: 500 setlists');
      return;
    }
    const setlist: Setlist = {
      id: uid(),
      name: clean,
      notes: '',
      updatedAt: now(),
      entries: [],
    };
    if (dock) closeDockSearch();
    mutate((lib) => {
      lib.setlists.unshift(setlist);
    });
    router.push(`/setlists/${setlist.id}`);
  }

  function chooseFirst() {
    if (librarySearch?.firstChartId) router.push(`/charts/${librarySearch.firstChartId}/edit`);
    else if (prioritizeSetlists && setlists[0]) {
      if (dock) closeDockSearch();
      router.push(`/setlists/${setlists[0].id}`);
    } else if (saved[0]) {
      if (dock) closeDockSearch();
      openSong(saved[0].id);
    } else if (setlists[0]) {
      if (dock) closeDockSearch();
      router.push(`/setlists/${setlists[0].id}`);
    } else if (catalog[0]) void openRecording(catalog[0]);
    else if (trimmed) createBlankChart(trimmed);
  }

  const setlistSection = (prioritizeSetlists || setlists.length > 0) && (
    <>
      <p className="search-label">Your setlists</p>
      {setlists.length === 0 && <p className="search-status muted small">No matching setlists.</p>}
      {setlists.map((setlist) => (
        <button
          key={setlist.id}
          type="button"
          className="search-hit"
          onClick={() => {
            if (dock) closeDockSearch();
            router.push(`/setlists/${setlist.id}`);
          }}
        >
          <ListBadge name={setlist.name} />
          <span className="surface-copy">
            <strong>{setlist.name}</strong>
            <small>{pluralize(setlist.entries.length, 'song')}</small>
          </span>
        </button>
      ))}
    </>
  );

  const results = showResults && (
    <div
      className={dock ? 'search-results dock-results' : 'search-results'}
      role="region"
      aria-label="Search matches"
    >
      {prioritizeSetlists && setlistSection}
      {opening && (
        <p className="search-status" role="status">
          <Busy>Preparing lyrics and sections…</Busy>
        </p>
      )}
      {saved.length > 0 && (
        <>
          <p className="search-label">Your songs</p>
          {saved.map((song) => (
            <SongHit
              key={song.id}
              song={song}
              onClick={() => {
                if (dock) closeDockSearch();
                openSong(song.id);
              }}
            />
          ))}
        </>
      )}
      {!prioritizeSetlists && setlistSection}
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
      <button
        type="button"
        className="search-hit search-create"
        onClick={() => createBlankChart(trimmed)}
      >
        <FilePlus2 size={16} aria-hidden="true" />
        <span>{`Create empty chart "${trimmed}"`}</span>
      </button>
      <button
        type="button"
        className="search-hit search-create"
        onClick={() => createSetlist(trimmed)}
      >
        <ListPlus size={16} aria-hidden="true" />
        <span>{`Create setlist "${trimmed}"`}</span>
      </button>
    </div>
  );

  if (dock) {
    return (
      <>
        {results}
        <form
          className="dock-search dock-expander"
          data-expanded={dock.open}
          inert={dock.hidden}
          aria-hidden={dock.hidden}
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            if (trimmed) chooseFirst();
          }}
        >
          <button
            ref={toggleRef}
            type="button"
            className="dock-search-toggle"
            aria-label="Search songs"
            aria-expanded={dock.open}
            onClick={openDockSearch}
          >
            <Search size={18} aria-hidden="true" />
          </button>
          <input
            ref={inputRef}
            type="search"
            aria-label={SEARCH_LABEL}
            placeholder={SEARCH_PLACEHOLDER}
            value={query}
            maxLength={160}
            onChange={(event) => setQuery(event.target.value)}
            onFocus={dock.onOpen}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.stopPropagation();
                closeDockSearch(true);
              }
            }}
          />
          <button
            type="button"
            className="dock-close"
            aria-label="Close search"
            inert={!dock.open}
            aria-hidden={!dock.open}
            onClick={() => closeDockSearch(true)}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </form>
      </>
    );
  }

  return (
    <div ref={dockRef} className={`search-dock no-print ${librarySearch ? 'songs-search' : ''}`}>
      {results}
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
            ref={inputRef}
            type="search"
            value={query}
            maxLength={160}
            placeholder={SEARCH_PLACEHOLDER}
            aria-label={SEARCH_LABEL}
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

function SongHit({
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
          {artistLabel(song.artist)}
          {song.album ? ` · ${song.album}` : ''}
        </small>
      </span>
    </button>
  );
}
