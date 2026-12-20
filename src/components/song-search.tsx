'use client';

import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { useAppRouter as useRouter } from '@/lib/navigation';
import { FilePlus2, ListPlus, Plus, Search, X } from 'lucide-react';
import { now, parseSongsResponse, uid, type Setlist, type Song } from '@/lib/model-core';
import { songMatches } from '@/lib/chart-names';
import { artistLabel, pluralize } from '@/lib/format';
import { resolveSetlistEntry, setlistCoverSongs } from '@/lib/setlists';
import { api } from '@/lib/music-api';
import { useWorkspace } from './workspace';
import { usePreferences } from './preferences';
import { useToast } from './toast';
import { CoverStack, SongArt } from './song-art';
import { Busy, ErrorMessage } from './ui';
import { FIND_SONG, requestNewChart } from '@/lib/new-chart-events';
import { useOpenChart } from './use-open-chart';
import { focusInPlace, useVisualViewport } from './use-visual-viewport';

export const SEARCH_LABEL = 'Search songs, setlists or create';
export const SEARCH_PLACEHOLDER = `${SEARCH_LABEL}…`;

function useSongMatches(query: string, fetchCatalog = true) {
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
  const busy = fetchCatalog && trimmed.length >= 2 && !currentResult;
  const error = fetchCatalog ? (currentResult?.error ?? '') : '';
  const workingSongs = new Set(library.charts.map((chart) => chart.songId));
  const saved = trimmed
    ? library.songs.filter((song) => workingSongs.has(song.id) && songMatches(song, trimmed))
    : [];
  const savedKeys = new Set(
    library.songs
      .filter((song) => song.providerId && workingSongs.has(song.id))
      .map((song) => `${song.provider}:${song.providerId}`),
  );
  const catalog = fetchCatalog
    ? (currentResult?.songs ?? []).filter(
        (song) => !savedKeys.has(`${song.provider}:${song.providerId}`),
      )
    : [];

  useEffect(() => {
    if (!fetchCatalog || trimmed.length < 2) return;
    const controller = new AbortController();
    api<unknown>({ action: 'search', q: trimmed, provider }, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setResult({ query: trimmed, provider, songs: parseSongsResponse(data), error: '' });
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
  }, [trimmed, provider, fetchCatalog]);

  return { trimmed, saved, catalog, busy, error };
}

export type LibrarySearchBinding = {
  query: string;
  onQueryChange: (query: string) => void;
  firstChartId?: string;
};

/**
 * Shared search controller for PillDock (both Home's always-open bar and
 * Shape-shifter Search panels on Songs, Setlists, Chart, and Settings).
 */
export function usePillSearch({
  prioritizeSetlists = false,
  librarySearch,
  active = true,
  onNavigate,
}: {
  prioritizeSetlists?: boolean;
  librarySearch?: LibrarySearchBinding;
  active?: boolean;
  onNavigate?: () => void;
} = {}) {
  const router = useRouter();
  const { library, mutate } = useWorkspace();
  const { showToast } = useToast();
  const { blank, openSong, openRecording, opening } = useOpenChart();
  const [ownQuery, setOwnQuery] = useState('');
  const [wasActive, setWasActive] = useState(active);
  if (wasActive !== active) {
    setWasActive(active);
    if (!active && !librarySearch) setOwnQuery('');
  }

  const query = librarySearch?.query ?? ownQuery;
  const setQuery = librarySearch?.onQueryChange ?? setOwnQuery;
  const trimmed = query.trim();
  const showResults = active && Boolean(trimmed);
  const fetchCatalog = active && !librarySearch?.firstChartId;
  const { saved, catalog, busy, error } = useSongMatches(active ? query : '', fetchCatalog);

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

  function finish() {
    if (!librarySearch) setOwnQuery('');
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
    onNavigate?.();
  }

  function createBlankChart(title: string) {
    finish();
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
    finish();
    mutate((lib) => {
      lib.setlists.unshift(setlist);
    });
    router.push(`/setlists/${setlist.id}`);
  }

  function chooseRecording(song: Song) {
    // Keep the query and loading state visible until the recording opens.
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
    void openRecording(song);
  }

  function chooseFirst() {
    if (librarySearch?.firstChartId) router.push(`/charts/${librarySearch.firstChartId}/edit`);
    else if (prioritizeSetlists && setlists[0]) {
      finish();
      router.push(`/setlists/${setlists[0].id}`);
    } else if (saved[0]) {
      finish();
      openSong(saved[0].id);
    } else if (setlists[0]) {
      finish();
      router.push(`/setlists/${setlists[0].id}`);
    } else if (catalog[0]) chooseRecording(catalog[0]);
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
            finish();
            router.push(`/setlists/${setlist.id}`);
          }}
        >
          <CoverStack songs={setlistCoverSongs(library, setlist)} />
          <span className="surface-copy">
            <strong>{setlist.name}</strong>
            <small>{pluralize(setlist.entries.length, 'song')}</small>
          </span>
        </button>
      ))}
    </>
  );

  const results = showResults ? (
    <div className="pill-results search-results" role="region" aria-label="Search matches">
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
                finish();
                openSong(song.id);
              }}
            />
          ))}
        </>
      )}
      {!prioritizeSetlists && setlistSection}
      {fetchCatalog && trimmed.length >= 2 && (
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
              onClick={() => chooseRecording(song)}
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
  ) : null;

  return {
    query,
    setQuery,
    trimmed,
    showResults,
    results,
    chooseFirst,
    clear: () => setQuery(''),
  };
}

export function PillSearchBar({
  search,
  inputRef,
  placeholder = SEARCH_PLACEHOLDER,
  divided = false,
  onFocus,
  onEscape,
  suffix,
}: {
  search: ReturnType<typeof usePillSearch>;
  inputRef?: RefObject<HTMLInputElement | null>;
  placeholder?: string;
  divided?: boolean;
  onFocus?: () => void;
  onEscape?: () => void;
  suffix?: ReactNode;
}) {
  const localRef = useRef<HTMLInputElement>(null);
  const resolvedRef = inputRef ?? localRef;
  return (
    <form
      className={`pill-search-form ${divided ? 'pill-vdiv' : ''}`}
      role="search"
      onSubmit={(event) => {
        event.preventDefault();
        if (search.trimmed) search.chooseFirst();
      }}
    >
      <Search size={17} aria-hidden="true" />
      <input
        ref={resolvedRef}
        type="search"
        value={search.query}
        maxLength={160}
        placeholder={placeholder}
        aria-label={SEARCH_LABEL}
        onChange={(event) => search.setQuery(event.target.value)}
        onFocus={onFocus}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !event.nativeEvent.isComposing && onEscape) {
            event.stopPropagation();
            onEscape();
          }
        }}
      />
      {search.query && (
        <button
          type="button"
          className="pill-icon-cell pill-tight"
          aria-label="Clear search"
          onClick={() => {
            search.clear();
            focusInPlace(resolvedRef.current);
          }}
        >
          <X size={15} aria-hidden="true" />
        </button>
      )}
      {suffix}
    </form>
  );
}

/** Fallback SongSearch used by Shell when FIND_SONG triggers on a page without a search pill. */
export function SongSearch({
  prioritizeSetlists = false,
  librarySearch,
  dock,
}: {
  prioritizeSetlists?: boolean;
  librarySearch?: LibrarySearchBinding;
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
  const keyboardInteractions = useVisualViewport(dockRef);

  const search = usePillSearch({
    prioritizeSetlists,
    librarySearch,
    active: dock ? !dock.focused && dock.open : true,
    onNavigate: dock ? () => closeDockSearch(false) : undefined,
  });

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
    focusInPlace(inputRef.current);
  }

  function closeDockSearch(restoreFocus = false) {
    dock?.onClose();
    search.clear();
    inputRef.current?.blur();
    if (restoreFocus)
      requestAnimationFrame(() => toggleRef.current?.focus({ preventScroll: true }));
  }

  if (dock) {
    return (
      <>
        {search.results}
        <form
          className="dock-search dock-expander"
          data-expanded={dock.open}
          inert={dock.hidden}
          aria-hidden={dock.hidden}
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            if (search.trimmed) search.chooseFirst();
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
            value={search.query}
            maxLength={160}
            onChange={(event) => search.setQuery(event.target.value)}
            onFocus={dock.onOpen}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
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
    <div
      ref={dockRef}
      {...keyboardInteractions}
      className={`search-dock no-print ${librarySearch ? 'songs-search' : ''}`}
    >
      {search.results}
      <form
        className="search-pill-wrap"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          if (search.trimmed) search.chooseFirst();
        }}
      >
        <div className="search-pill">
          <Search size={18} aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            value={search.query}
            maxLength={160}
            placeholder={SEARCH_PLACEHOLDER}
            aria-label={SEARCH_LABEL}
            onChange={(event) => search.setQuery(event.target.value)}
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
