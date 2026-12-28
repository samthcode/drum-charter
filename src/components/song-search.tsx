'use client';

import { useEffect, useId, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useAppRouter as useRouter } from '@/lib/navigation';
import { CornerDownLeft, FilePlus2, ListPlus, LoaderCircle, Plus, Search, X } from 'lucide-react';
import { now, parseSongsResponse, uid, type Setlist, type Song } from '@/lib/model-core';
import { artistLabel, pluralize } from '@/lib/format';
import { MAX_SETLISTS, setlistCoverSongs } from '@/lib/setlists';
import { searchLibrary, type ContentsHit, type SetlistHit, type SongHit } from '@/lib/search';
import { mainChart } from '@/lib/chart-names';
import { api } from '@/lib/music-api';
import { useWorkspace } from './workspace';
import { usePreferences } from './preferences';
import { useToast } from './toast';
import { CoverStack, SongArt } from './song-art';
import { Busy, ErrorMessage } from './ui';
import { requestNewChart } from '@/lib/new-chart-events';
import { useOpenChart } from './use-open-chart';
import { focusInPlace, useVisualViewport } from './use-visual-viewport';

export const SEARCH_LABEL = 'Search songs, setlists or create';
export const SEARCH_PLACEHOLDER = `${SEARCH_LABEL}…`;

/** Rows each group shows before "Show all". */
const SHOWN = { songs: 6, setlists: 4, contents: 3 } as const;
type Group = keyof typeof SHOWN;

const recordingKey = (song: Song) => `${song.provider}:${song.providerId}`;

/** Online recordings for a query, looked up after a pause in typing. */
export function useCatalogue(query: string) {
  const { prefs } = usePreferences();
  const provider = prefs.searchProvider;
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    query: string;
    provider: string;
    attempt: number;
    songs: Song[];
    error: string;
  } | null>(null);
  const current =
    result?.query === query && result.provider === provider && result.attempt === attempt
      ? result
      : null;
  const enabled = query.length >= 2;

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const finish = (songs: Song[], error: string) => {
      if (!controller.signal.aborted) setResult({ query, provider, attempt, songs, error });
    };
    api<unknown>({ action: 'search', q: query, provider }, controller.signal)
      .then((data) => finish(parseSongsResponse(data), ''))
      .catch((reason) => finish([], reason instanceof Error ? reason.message : 'Search failed.'));
    return () => controller.abort();
  }, [query, provider, attempt, enabled]);

  return {
    enabled,
    busy: enabled && !current,
    songs: current?.songs ?? [],
    error: current?.error ?? '',
    retry: () => setAttempt((value) => value + 1),
  };
}

type Row = {
  key: string;
  /** What Enter or a tap does. */
  run: () => void;
  icon: ReactNode;
  title: string;
  detail?: string;
  className?: string;
};

/**
 * The one search behind every search bar: saved songs and setlists, online recordings, and
 * creating from the query. One row is always highlighted when there is something to open. Enter
 * opens that row and arrow keys move it, so what Enter does is never a surprise: it is the closest
 * name in the library, else the first recording, and never a new empty chart.
 */
export function usePillSearch({
  prioritizeSetlists = false,
  active = true,
  onNavigate,
}: {
  /** Prefer a setlist when its name matches as closely as a song's. */
  prioritizeSetlists?: boolean;
  active?: boolean;
  onNavigate?: () => void;
} = {}) {
  const router = useRouter();
  const { library, mutate, ready } = useWorkspace();
  const { showToast } = useToast();
  const { blank, openRecording, cancelOpening, opening } = useOpenChart();
  const baseId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const [query, setQueryText] = useState('');
  const [cursor, setCursor] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<readonly Group[]>([]);
  /** Enter was pressed before there was anything to open; open the first result to arrive. */
  const [waiting, setWaiting] = useState(false);
  const [openingKey, setOpeningKey] = useState<string | null>(null);

  function setQuery(next: string) {
    setQueryText(next);
    setCursor(null);
    setExpanded([]);
    setWaiting(false);
    if (opening) cancelOpening();
  }
  const [wasActive, setWasActive] = useState(active);
  if (wasActive !== active) {
    setWasActive(active);
    if (!active) {
      setQueryText('');
      setCursor(null);
      setExpanded([]);
      setWaiting(false);
    }
  }
  // Leaving search gives up on the recording it was opening.
  useEffect(() => {
    if (!active) cancelOpening();
  }, [active, cancelOpening]);

  const trimmed = query.trim();
  const showResults = active && Boolean(trimmed);
  const searched = showResults ? trimmed : '';
  const catalogue = useCatalogue(searched);
  const found = useMemo(
    () => searchLibrary(library, searched, prioritizeSetlists),
    [library, searched, prioritizeSetlists],
  );
  const { songs, recordings } = useMemo(() => {
    const charted = new Set(library.charts.map((chart) => chart.songId));
    const saved = new Map(
      library.songs
        .filter((song) => song.providerId && charted.has(song.id))
        .map((song) => [recordingKey(song), song]),
    );
    const listed = new Set(found.songs.map((hit) => hit.song.id));
    // A saved recording found online under a title that has since been changed here.
    const renamed: SongHit[] = [];
    const recordings: Song[] = [];
    for (const recording of catalogue.songs) {
      const song = saved.get(recordingKey(recording));
      if (!song) recordings.push(recording);
      else if (!listed.has(song.id)) {
        listed.add(song.id);
        const chartId = mainChart(library.charts, song)!.id;
        renamed.push({ kind: 'song', key: `song-${song.id}`, song, rank: 4, chartId });
      }
    }
    return { songs: [...found.songs, ...renamed], recordings };
  }, [library, found, catalogue.songs]);

  function finish() {
    setQuery('');
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
    onNavigate?.();
  }

  function go(href: string) {
    finish();
    router.push(href);
  }

  function createSetlist(name: string) {
    const clean = name.trim().slice(0, 300);
    if (!clean) return;
    if (library.setlists.length >= MAX_SETLISTS) {
      showToast(`Setlist limit: ${MAX_SETLISTS} setlists`, { tone: 'notice' });
      return;
    }
    const setlist: Setlist = { id: uid(), name: clean, notes: '', updatedAt: now(), entries: [] };
    mutate((lib) => {
      lib.setlists.unshift(setlist);
    });
    go(`/setlists/${setlist.id}`);
  }

  const songRow = ({ key, song, chartId, arrangement }: SongHit): Row => ({
    key,
    run: () => go(`/charts/${chartId}/edit`),
    icon: <SongArt song={song} />,
    title: song.title,
    detail: [artistLabel(song.artist), arrangement ?? song.album].filter(Boolean).join(' · '),
  });
  const setlistRow = (hit: SetlistHit | ContentsHit): Row => ({
    key: hit.key,
    run: () => go(`/setlists/${hit.setlist.id}`),
    icon: <CoverStack songs={setlistCoverSongs(library, hit.setlist)} />,
    title: hit.setlist.name,
    detail: `${pluralize(hit.setlist.entries.length, 'song')}${
      hit.kind === 'contents' && hit.song ? ` · has ${hit.song.title}` : ''
    }`,
  });
  function limited<T>(group: Group, items: readonly T[], row: (item: T) => Row): Row[] {
    // One more row is worth showing outright rather than hiding behind a row of its own.
    if (expanded.includes(group) || items.length <= SHOWN[group] + 1) return items.map(row);
    return [
      ...items.slice(0, SHOWN[group]).map(row),
      {
        key: `more-${group}`,
        className: 'search-more',
        icon: null,
        title: `Show all ${items.length} ${group === 'songs' ? 'songs' : 'setlists'}`,
        run: () => {
          // Keyboard users carry on from the first row this reveals.
          if (cursor === `more-${group}`) setCursor(row(items[SHOWN[group]]).key);
          setExpanded((groups) => [...groups, group]);
        },
      },
    ];
  }

  const setlistGroup = {
    label: 'Your setlists',
    rows: limited('setlists', found.setlists, setlistRow),
  };
  const songGroup = { label: 'Your songs', rows: limited('songs', songs, songRow) };
  const libraryGroups = [
    ...(found.best?.kind === 'setlist' ? [setlistGroup, songGroup] : [songGroup, setlistGroup]),
    { label: 'Setlists with a match', rows: limited('contents', found.contents, setlistRow) },
  ].filter((group) => group.rows.length > 0);
  const recordingRows = recordings.map((song): Row => ({
    key: `recording-${song.id}`,
    run: () => {
      // Keep the query and the row's progress visible until the recording opens.
      if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
      setCursor(null);
      setOpeningKey(`recording-${song.id}`);
      void openRecording(song);
    },
    icon: <SongArt song={song} />,
    title: song.title,
    detail: [artistLabel(song.artist), song.album].filter(Boolean).join(' · '),
  }));
  const createRows: Row[] = [
    {
      key: 'create-chart',
      className: 'search-create',
      icon: <FilePlus2 size={16} aria-hidden="true" />,
      title: `Create empty chart "${trimmed}"`,
      run: () => {
        finish();
        blank(trimmed);
      },
    },
    {
      key: 'create-setlist',
      className: 'search-create',
      icon: <ListPlus size={16} aria-hidden="true" />,
      title: `Create setlist "${trimmed}"`,
      run: () => createSetlist(trimmed),
    },
  ];

  const rows = showResults
    ? [...libraryGroups.flatMap((group) => group.rows), ...recordingRows, ...createRows]
    : [];
  const searching = showResults && (!ready || catalogue.busy);
  const best = rows.find(
    (row) => row.key === (found.best?.key ?? songs[0]?.key ?? recordingRows[0]?.key),
  );
  const highlighted = rows.find((row) => row.key === cursor) ?? best;
  const rowId = (key: string) => `${baseId}-${key}`;

  function submit() {
    if (!trimmed || opening) return;
    if (highlighted) highlighted.run();
    else if (searching) setWaiting(true);
  }

  const openFirst = useRef(() => {});
  useEffect(() => {
    openFirst.current = () => {
      setWaiting(false);
      best?.run();
    };
  });
  useEffect(() => {
    if (!waiting || searching) return;
    const timer = setTimeout(() => openFirst.current());
    return () => clearTimeout(timer);
  }, [waiting, searching]);

  function move(step: 1 | -1) {
    if (!rows.length) return;
    const index = highlighted ? rows.indexOf(highlighted) : step > 0 ? -1 : 0;
    const next = rows[(index + step + rows.length) % rows.length];
    setCursor(next.key);
    setWaiting(false);
    requestAnimationFrame(() => {
      const panel = panelRef.current;
      const row = document.getElementById(rowId(next.key));
      if (!panel || !row) return;
      const view = panel.getBoundingClientRect();
      const box = row.getBoundingClientRect();
      // The first row brings its group's heading back with it.
      if (next === rows[0]) panel.scrollTop = 0;
      else if (box.top < view.top) panel.scrollTop -= view.top - box.top + 8;
      else if (box.bottom > view.bottom) panel.scrollTop += box.bottom - view.bottom + 8;
    });
  }

  const renderRow = (row: Row) => (
    <SearchRow
      key={row.key}
      id={rowId(row.key)}
      row={row}
      highlighted={opening ? row.key === openingKey : row === highlighted}
      opening={opening && row.key === openingKey}
      disabled={opening}
    />
  );

  const results = showResults ? (
    <div
      ref={panelRef}
      id={baseId}
      className="pill-results search-results"
      role="region"
      aria-label="Search matches"
    >
      <span className="sr-only" role="status">
        {opening ? 'Preparing lyrics and sections…' : ''}
      </span>
      {libraryGroups.map((group) => (
        <div key={group.label} role="group" aria-label={group.label}>
          <p className="search-label" aria-hidden="true">
            {group.label}
          </p>
          {group.rows.map(renderRow)}
        </div>
      ))}
      {catalogue.enabled && (
        <div role="group" aria-label="Catalogue">
          <p className="search-label" aria-hidden="true">
            Catalogue
          </p>
          {catalogue.busy && (
            <p className="search-status" role="status" data-waiting={waiting || undefined}>
              <Busy>
                {waiting ? 'Opening the first recording found…' : 'Searching recordings…'}
              </Busy>
            </p>
          )}
          {catalogue.error && (
            <div className="search-error">
              <ErrorMessage>{catalogue.error}</ErrorMessage>
              <button type="button" onClick={catalogue.retry}>
                Try again
              </button>
            </div>
          )}
          {!catalogue.busy && !catalogue.error && recordings.length === 0 && (
            <p className="search-status muted small" role="status">
              No catalogue matches.
            </p>
          )}
          {recordingRows.map(renderRow)}
        </div>
      )}
      {createRows.map(renderRow)}
    </div>
  ) : null;

  return {
    query,
    setQuery,
    trimmed,
    showResults,
    results,
    submit,
    clear: () => setQuery(''),
    cancelOpening,
    /** The field's part in moving the highlight. */
    inputProps: {
      type: 'search',
      value: query,
      maxLength: 160,
      autoComplete: 'off',
      enterKeyHint: highlighted ? 'go' : 'search',
      'aria-label': SEARCH_LABEL,
      'aria-controls': showResults ? baseId : undefined,
      'aria-activedescendant': highlighted && !opening ? rowId(highlighted.key) : undefined,
      onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.target.value),
      onKeyDown: (event: React.KeyboardEvent<HTMLInputElement>) => {
        if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        if (!showResults || opening) return;
        event.preventDefault();
        move(event.key === 'ArrowDown' ? 1 : -1);
      },
    } as const,
  };
}

function SearchRow({
  id,
  row,
  highlighted,
  opening,
  disabled,
}: {
  id: string;
  row: Row;
  highlighted: boolean;
  opening: boolean;
  disabled: boolean;
}) {
  return (
    <button
      type="button"
      id={id}
      className={`search-hit ${row.className ?? ''}`}
      data-highlighted={highlighted || undefined}
      disabled={disabled}
      aria-busy={opening || undefined}
      onClick={row.run}
    >
      {row.icon}
      {row.detail === undefined ? (
        <span>{row.title}</span>
      ) : (
        <span className="surface-copy">
          <strong>{row.title}</strong>
          <small>{opening ? 'Preparing lyrics and sections…' : row.detail}</small>
        </span>
      )}
      {opening ? (
        <LoaderCircle size={16} className="spin search-hit-end" aria-hidden="true" />
      ) : (
        highlighted && <CornerDownLeft size={14} className="search-hit-end" aria-hidden="true" />
      )}
    </button>
  );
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
        search.submit();
      }}
    >
      <Search size={17} aria-hidden="true" />
      <input
        {...search.inputProps}
        ref={resolvedRef}
        placeholder={placeholder}
        onFocus={onFocus}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && !event.nativeEvent.isComposing && onEscape) {
            event.stopPropagation();
            onEscape();
            return;
          }
          search.inputProps.onKeyDown(event);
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

/** Fallback used by Shell when FIND_SONG triggers on a page without a search pill. */
export function SongSearch() {
  const dockRef = useRef<HTMLDivElement>(null);
  const keyboardInteractions = useVisualViewport(dockRef);
  const search = usePillSearch();
  return (
    <div ref={dockRef} {...keyboardInteractions} className="search-dock">
      {search.results}
      <form
        className="search-pill-wrap"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          search.submit();
        }}
      >
        <div className="search-pill">
          <Search size={18} aria-hidden="true" />
          <input {...search.inputProps} placeholder={SEARCH_PLACEHOLDER} />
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
