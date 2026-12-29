'use client';

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAppRouter as useRouter } from '@/lib/navigation';
import { CornerDownLeft, FilePlus2, ListPlus, LoaderCircle, Search, X, Zap } from 'lucide-react';
import { now, parseSongsResponse, uid, type Setlist, type Song } from '@/lib/model-core';
import { artistLabel, bpmLabel, pluralize } from '@/lib/format';
import { MAX_SETLISTS, setlistCoverSongs } from '@/lib/setlists';
import { searchLibrary, type ContentsHit, type SetlistHit, type SongHit } from '@/lib/search';
import { mainChart, recentSongs } from '@/lib/chart-names';
import { chartStats, homeMainChart } from '@/lib/home';
import type { Rgb } from '@/lib/cover-colours';
import { api } from '@/lib/music-api';
import { quickInputHref, requestFindSong } from '@/lib/new-chart-events';
import { useWorkspace } from './workspace';
import { usePreferences } from './preferences';
import { useToast } from './toast';
import { CoverStack, SongArt } from './song-art';
import { CoverWash } from './cover-wash';
import { ErrorMessage, PillSheet } from './ui';
import { useOpenChart } from './use-open-chart';
import { focusInPlace } from './use-visual-viewport';

export const SEARCH_LABEL = 'Search songs, setlists or create';
export const SEARCH_PLACEHOLDER = 'Search or create…';

/** Rows each library group shows before "Show all". */
const SHOWN = { songs: 6, setlists: 4, contents: 3 } as const;
type Group = keyof typeof SHOWN;

/** Subtle default CoverWash palette matching CoverWash Bloom (orchid, gold, rose). */
const SEARCH_WASH_FALLBACK: readonly [Rgb, Rgb, Rgb] = [
  [150, 100, 220],
  [138, 106, 42],
  [138, 58, 92],
];

const SKELETON_ROWS = [
  { title: '64%', artist: '42%' },
  { title: '78%', artist: '50%' },
  { title: '54%', artist: '36%' },
] as const;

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
  washSong?: Song;
  staggerIndex?: number;
};

/**
 * Resting trigger button inside PillDock on Home, Songs, Setlists, and empty Setlist detail.
 * Opens the shared SearchSheet synchronously inside the click gesture so iOS raises the keyboard.
 */
export function PillSearchTrigger({
  prioritizeSetlists = false,
  divided = false,
  placeholder = SEARCH_PLACEHOLDER,
}: {
  prioritizeSetlists?: boolean;
  divided?: boolean;
  placeholder?: string;
}) {
  return (
    <button
      type="button"
      className={`pill-search-trigger ${divided ? 'pill-vdiv' : ''}`}
      aria-haspopup="dialog"
      onClick={() => requestFindSong({ prioritizeSetlists })}
    >
      <Search size={17} aria-hidden="true" />
      <span>{placeholder}</span>
    </button>
  );
}

/**
 * Unified Search PillSheet ("Living Spotlight"): zero-query Jump-Back-In cover tiles + Quick/Blank
 * start cards, live library & catalogue search with seamless shimmer skeletons, subtle CoverWash,
 * pinned creation footer, and bottom-rail search input beside ×.
 */
export function SearchSheet({
  prioritizeSetlists = false,
  onClose,
}: {
  prioritizeSetlists?: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const { library, mutate, ready } = useWorkspace();
  const { prefs } = usePreferences();
  const { showToast } = useToast();
  const { blank, openRecording, cancelOpening, opening } = useOpenChart();
  const baseId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQueryText] = useState('');
  const [cursor, setCursor] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<readonly Group[]>([]);
  /** Enter was pressed before there was anything to open; open the first result to arrive. */
  const [waiting, setWaiting] = useState(false);
  const [openingKey, setOpeningKey] = useState<string | null>(null);
  const [hoveredSong, setHoveredSong] = useState<Song | null>(null);
  const [lastWashSong, setLastWashSong] = useState<Song | null>(null);

  useEffect(() => () => cancelOpening(), [cancelOpening]);

  function setQuery(next: string) {
    setQueryText(next);
    setCursor(null);
    setExpanded([]);
    setWaiting(false);
    setHoveredSong(null);
    if (opening) cancelOpening();
  }

  const trimmed = query.trim();
  const showResults = Boolean(trimmed);
  const catalogue = useCatalogue(trimmed);
  const found = useMemo(
    () => searchLibrary(library, trimmed, prioritizeSetlists),
    [library, trimmed, prioritizeSetlists],
  );
  const recents = useMemo(
    () => recentSongs(library.songs, library.charts, 6),
    [library.songs, library.charts],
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

  function closeAndNavigate(href: string) {
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
    onClose();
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
    closeAndNavigate(`/setlists/${setlist.id}`);
  }

  const songRow = ({ key, song, chartId, arrangement }: SongHit): Row => ({
    key,
    run: () => closeAndNavigate(`/charts/${chartId}/edit`),
    icon: <SongArt song={song} />,
    title: song.title,
    detail: [artistLabel(song.artist), arrangement ?? song.album].filter(Boolean).join(' · '),
    washSong: song,
  });

  const setlistRow = (hit: SetlistHit | ContentsHit): Row => ({
    key: hit.key,
    run: () => closeAndNavigate(`/setlists/${hit.setlist.id}`),
    icon: <CoverStack songs={setlistCoverSongs(library, hit.setlist)} />,
    title: hit.setlist.name,
    detail: `${pluralize(hit.setlist.entries.length, 'song')}${
      hit.kind === 'contents' && hit.song ? ` · has ${hit.song.title}` : ''
    }`,
  });

  function limited<T>(group: Group, items: readonly T[], row: (item: T) => Row): Row[] {
    if (expanded.includes(group) || items.length <= SHOWN[group] + 1) return items.map(row);
    return [
      ...items.slice(0, SHOWN[group]).map(row),
      {
        key: `more-${group}`,
        className: 'search-more',
        icon: null,
        title: `Show all ${items.length} ${group === 'songs' ? 'songs' : 'setlists'}`,
        run: () => {
          const nextKey = row(items[SHOWN[group]]).key;
          const hadFocus = document.activeElement?.id === rowId(`more-${group}`);
          if (cursor === `more-${group}` || hadFocus) setCursor(nextKey);
          setExpanded((groups) => [...groups, group]);
          if (hadFocus) {
            requestAnimationFrame(() => document.getElementById(rowId(nextKey))?.focus());
          }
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

  const recordingRows = recordings.map((song, index): Row => ({
    key: `recording-${song.id}`,
    className: 'search-rec-hit',
    run: () => {
      if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
      setCursor(null);
      setOpeningKey(`recording-${song.id}`);
      void openRecording(song);
    },
    icon: <SongArt song={song} />,
    title: song.title,
    detail: [artistLabel(song.artist), song.album].filter(Boolean).join(' · '),
    washSong: song,
    staggerIndex: index,
  }));

  const setlistCreateRow: Row = {
    key: 'create-setlist',
    className: 'search-create',
    icon: <ListPlus size={16} aria-hidden="true" />,
    title: `Create setlist "${trimmed}"`,
    run: () => createSetlist(trimmed),
  };

  // Keyboard navigation walks library matches, recordings, and Create setlist.
  // Enter opens the highlighted match, else waits for the first recording, and never creates a chart.
  const rows = showResults
    ? [...libraryGroups.flatMap((group) => group.rows), ...recordingRows, setlistCreateRow]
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
    if (next.washSong) setHoveredSong(next.washSong);
    requestAnimationFrame(() => {
      const row = document.getElementById(rowId(next.key));
      row?.scrollIntoView({ block: 'nearest' });
    });
  }

  // Hold the previous song's wash while a new catalogue query is in flight so the wash
  // never flashes back to the default palette mid-typing before results arrive.
  const activeWashSong = hoveredSong
    ? hoveredSong
    : showResults
      ? (songs[0]?.song ?? recordings[0] ?? null)
      : (recents[0]?.song ?? null);
  const washBusy = showResults && catalogue.busy && !hoveredSong && !songs[0]?.song;
  const settledWashSong = washBusy ? lastWashSong : activeWashSong;
  if (!washBusy && settledWashSong !== lastWashSong) {
    setLastWashSong(settledWashSong);
  }
  const washSongs = useMemo(() => (settledWashSong ? [settledWashSong] : []), [settledWashSong]);

  const preloadSongs = useMemo(() => recordings.slice(0, 3), [recordings]);

  const statusAnnouncement = opening
    ? 'Preparing lyrics and sections…'
    : !showResults
      ? ''
      : waiting && searching
        ? 'Opening the first recording found…'
        : catalogue.busy
          ? 'Searching recordings…'
          : catalogue.error
            ? catalogue.error
            : catalogue.enabled && recordings.length === 0 && libraryGroups.length === 0
              ? 'No recordings matched.'
              : '';

  const renderRow = (row: Row, keyOverride?: string) => (
    <SearchRow
      key={keyOverride ?? row.key}
      id={rowId(row.key)}
      row={row}
      highlighted={opening ? row.key === openingKey : row === highlighted}
      opening={opening && row.key === openingKey}
      disabled={opening}
      onHover={row.washSong ? () => setHoveredSong(row.washSong!) : undefined}
      onFocus={() => {
        setCursor(row.key);
        setWaiting(false);
        if (row.washSong) setHoveredSong(row.washSong);
      }}
    />
  );

  const openQuickInput = () => {
    closeAndNavigate(quickInputHref(trimmed));
  };

  const openBlankChart = () => {
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
    onClose();
    blank(trimmed);
  };

  const footer = showResults ? (
    <div className="search-create-pair">
      <button
        type="button"
        className="search-tile search-tile-quick"
        disabled={opening}
        onClick={openQuickInput}
      >
        <Zap size={16} className="search-tile-icon" aria-hidden="true" />
        <span className="search-tile-copy">
          <strong>Quick input</strong>
          <small>&ldquo;{trimmed}&rdquo;</small>
        </span>
      </button>
      <button
        type="button"
        className="search-tile search-tile-blank"
        disabled={opening}
        onClick={openBlankChart}
      >
        <FilePlus2 size={16} className="search-tile-icon" aria-hidden="true" />
        <span className="search-tile-copy">
          <strong>Blank chart</strong>
          <small>&ldquo;{trimmed}&rdquo;</small>
        </span>
      </button>
    </div>
  ) : undefined;

  return (
    <PillSheet
      title="Search"
      ariaLabel="Search"
      hideTitle
      closeLabel="Close search"
      className="search-pill-sheet"
      initialFocus="[data-search-input]"
      morphKey={showResults ? 'results' : 'zero'}
      pageKey="search"
      onClose={onClose}
      wash={
        <CoverWash
          songs={washSongs}
          preload={preloadSongs}
          fallback={SEARCH_WASH_FALLBACK}
          keepPrevious
          fixedPools
          className="search-sheet-wash"
        />
      }
      footer={footer}
      actions={
        <form
          className="pill-search-form search-sheet-form"
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Search size={17} aria-hidden="true" />
          <input
            ref={inputRef}
            data-search-input
            type="search"
            value={query}
            maxLength={160}
            autoComplete="off"
            enterKeyHint={highlighted ? 'go' : 'search'}
            aria-label={SEARCH_LABEL}
            aria-controls={showResults ? baseId : undefined}
            aria-activedescendant={highlighted && !opening ? rowId(highlighted.key) : undefined}
            placeholder={SEARCH_PLACEHOLDER}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey)
                return;
              if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
              if (!showResults || opening) return;
              event.preventDefault();
              move(event.key === 'ArrowDown' ? 1 : -1);
            }}
          />
          {query && (
            <button
              type="button"
              className="pill-icon-cell pill-tight search-sheet-clear"
              aria-label="Clear search"
              onClick={() => {
                setQuery('');
                focusInPlace(inputRef.current);
              }}
            >
              <X size={15} aria-hidden="true" />
            </button>
          )}
        </form>
      }
    >
      <span className="sr-only" role="status">
        {statusAnnouncement}
      </span>

      {!showResults ? (
        <div className="search-zero">
          {recents.length > 0 && (
            <section className="search-zero-group" aria-labelledby={`${baseId}-jump`}>
              <div className="search-section-head">
                <h3 id={`${baseId}-jump`} className="search-label">
                  Jump back in
                </h3>
                <kbd className="search-kbd" aria-hidden="true">
                  /
                </kbd>
              </div>
              <div className="search-jump-shelf">
                {recents.map(({ song, chart }) => {
                  const target = homeMainChart(library.charts, song, prefs.homeSongTarget) ?? chart;
                  const { bpm } = chartStats(target);
                  return (
                    <button
                      key={song.id}
                      type="button"
                      className="search-jump-card"
                      onMouseEnter={() => setHoveredSong(song)}
                      onFocus={() => setHoveredSong(song)}
                      onClick={() => closeAndNavigate(`/charts/${target.id}/edit`)}
                    >
                      <SongArt song={song} cover className="search-jump-art" />
                      <strong className="search-jump-title">{song.title}</strong>
                      <small className="search-jump-meta">
                        {bpm ? bpmLabel(target.content) : artistLabel(song.artist) || 'Chart'}
                      </small>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          <section className="search-zero-group" aria-labelledby={`${baseId}-start`}>
            <div className="search-section-head">
              <h3 id={`${baseId}-start`} className="search-label">
                Start a chart
              </h3>
              {recents.length === 0 && (
                <kbd className="search-kbd" aria-hidden="true">
                  /
                </kbd>
              )}
            </div>
            <div className="search-create-pair">
              <button
                type="button"
                className="search-tile search-tile-quick"
                onClick={openQuickInput}
              >
                <Zap size={16} className="search-tile-icon" aria-hidden="true" />
                <span className="search-tile-copy">
                  <strong>Quick input</strong>
                  <small>Bars &amp; BPM</small>
                </span>
              </button>
              <button
                type="button"
                className="search-tile search-tile-blank"
                onClick={openBlankChart}
              >
                <FilePlus2 size={16} className="search-tile-icon" aria-hidden="true" />
                <span className="search-tile-copy">
                  <strong>Blank chart</strong>
                  <small>No title needed</small>
                </span>
              </button>
            </div>
          </section>
        </div>
      ) : (
        <div id={baseId} className="search-results" role="region" aria-label="Search matches">
          {libraryGroups.map((group) => (
            <div key={group.label} role="group" aria-label={group.label} className="search-group">
              <p className="search-label" aria-hidden="true">
                {group.label}
              </p>
              {group.rows.map((row) => renderRow(row))}
            </div>
          ))}

          <div className="search-group search-rec-group" role="group" aria-label="Catalogue">
            <div className="search-section-head search-rec-head">
              <p className="search-label" aria-hidden="true">
                Recordings
              </p>
              <span className="search-rec-meta">
                {waiting && searching
                  ? 'Opening the first recording found…'
                  : catalogue.busy
                    ? 'Searching recordings…'
                    : catalogue.enabled && !catalogue.error
                      ? recordings.length > 0
                        ? pluralize(recordings.length, 'recording')
                        : 'No matches'
                      : ''}
              </span>
            </div>

            {!catalogue.enabled ? (
              <p className="search-rec-note">Keep typing to search recordings…</p>
            ) : catalogue.busy ? (
              <div
                className="search-skel-list"
                role="group"
                aria-busy="true"
                aria-label="Searching recordings"
              >
                {SKELETON_ROWS.map((row, index) => (
                  <div key={index} className="search-skel-row">
                    <span className="onboarding-skel-box search-skel-art" />
                    <span className="search-skel-lines">
                      <span
                        className="onboarding-skel-box search-skel-l1"
                        style={{ '--skel-w': row.title } as React.CSSProperties}
                      />
                      <span
                        className="onboarding-skel-box search-skel-l2"
                        style={{ '--skel-w': row.artist } as React.CSSProperties}
                      />
                    </span>
                  </div>
                ))}
              </div>
            ) : catalogue.error ? (
              <div className="search-error">
                <ErrorMessage>{catalogue.error}</ErrorMessage>
                <button
                  type="button"
                  className="search-retry"
                  onClick={() => {
                    catalogue.retry();
                    focusInPlace(inputRef.current);
                  }}
                >
                  Try again
                </button>
              </div>
            ) : recordings.length === 0 ? (
              <p className="search-rec-note">
                No catalogue matches for{' '}
                <strong className="search-quoted">&ldquo;{trimmed}&rdquo;</strong>
              </p>
            ) : (
              <div className="search-rec-list">
                {recordingRows.map((row) => renderRow(row, `${trimmed}:${row.key}`))}
              </div>
            )}
          </div>

          {renderRow(setlistCreateRow)}
        </div>
      )}
    </PillSheet>
  );
}

function SearchRow({
  id,
  row,
  highlighted,
  opening,
  disabled,
  onHover,
  onFocus,
}: {
  id: string;
  row: Row;
  highlighted: boolean;
  opening: boolean;
  disabled: boolean;
  onHover?: () => void;
  onFocus?: () => void;
}) {
  return (
    <button
      type="button"
      id={id}
      className={`search-hit ${row.className ?? ''}`}
      style={
        row.staggerIndex !== undefined
          ? ({
              '--stagger-delay': `${Math.min(row.staggerIndex, 4) * 55}ms`,
            } as React.CSSProperties)
          : undefined
      }
      data-highlighted={highlighted || undefined}
      disabled={disabled}
      aria-busy={opening || undefined}
      onMouseEnter={onHover}
      onFocus={onFocus}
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
