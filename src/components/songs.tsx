'use client';

import { AppLink as Link } from './app-link';
import {
  memo,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import {
  ArrowUpRight,
  ChevronDown,
  CopyCheck,
  Crown,
  Download,
  Layers,
  ListFilter,
  ListPlus,
  Plus,
  Printer,
  Share,
  Trash2,
  X,
} from 'lucide-react';
import { downloadProjectBackup } from '@/lib/backup';
import { chartDisplayNames, songHubHref } from '@/lib/chart-names';
import { SELECTED_SONGS_EXPORT, rememberExportSelection } from '@/lib/export-selection';
import { artistLabel, bpmLabel, pluralize } from '@/lib/format';
import { setMainChart, type Chart, type Song } from '@/lib/model-core';
import { getLastNavigationKind, useAppRouter as useRouter } from '@/lib/navigation';
import {
  chosenFilters,
  filterSongs,
  liveFilters,
  songDetail,
  songList,
  sortSongs,
  type SongFacts,
  type SongFilters,
} from '@/lib/song-list';
import { ActionMenu } from './action-menu';
import { ArrangementPreview } from './arrangement-preview';
import { SongArt } from './song-art';
import { CoverWash } from './cover-wash';
import { coverWashSongs } from '@/lib/setlists';
import { PillSearchBar, usePillSearch } from './song-search';
import { FIND_SONG, requestNewChart } from '@/lib/new-chart-events';
import { lazyView } from '@/lib/lazy-view';
import { useSongSort } from './collection-sort';
import { SongFilterChips, SongFilterSheet, songSortLabel } from './song-filters';
import { useToast } from './toast';
import { useBackupCheck } from './use-backup-check';
import { Button, EmptyState } from './ui';
import { PillCell, PillDock, PillHeroButton, PillIconCell } from './pill-dock';
import { PillMenuButton } from './shell';
import { useWorkspace, useWorkspaceActions } from './workspace';
import { focusInPlace } from './use-visual-viewport';
import checkbox from './checkbox.module.css';
import styles from './songs.module.css';

const DeleteItemDialog = lazyView(() => import('./delete-item').then((m) => m.DeleteItemDialog));
const AddToSetlistSheet = lazyView(() =>
  import('./add-to-setlist-sheet').then((m) => m.AddToSetlistSheet),
);

/** Kept while the app is open, so opening a chart and going back finds the list as it was: its
 * filters, and the row that was opened where it stood on screen. */
const kept: { filters: SongFilters; row?: { id: string; top: number } } = { filters: {} };

const findRow = (id: string) =>
  document.querySelector<HTMLElement>(`[data-song-id="${CSS.escape(id)}"]`);

export function SongsView() {
  const { library } = useWorkspace();
  const { showToast } = useToast();
  const { reportBackup } = useBackupCheck();
  const router = useRouter();
  const [expandedId, setExpandedId] = useState<string | null>(null);
  /** Song ids in the order they were chosen, or null when not choosing. */
  const [chosen, setChosen] = useState<readonly string[] | null>(null);
  const [sheet, setSheet] = useState<'filter' | 'setlist' | 'delete' | null>(null);
  const [order, setOrder] = useSongSort();
  const [storedFilters, setStoredFilters] = useState(kept.filters);
  const selectButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const names = useMemo(() => chartDisplayNames(library.charts), [library.charts]);
  const all = useMemo(
    () => sortSongs(songList({ songs: library.songs, charts: library.charts }), order),
    [library.songs, library.charts, order],
  );
  const filters = useMemo(() => liveFilters(all, storedFilters), [all, storedFilters]);
  const songs = useMemo(() => filterSongs(all, filters), [all, filters]);
  const wash = useMemo(() => coverWashSongs(all.map(({ song }) => song)), [all]);
  const filtering = chosenFilters(all, filters).length;

  const selecting = chosen !== null;
  // The dock answers at once; a long list of rows changes over just behind it.
  const rowsSelecting = useDeferredValue(selecting);
  const bySong = useMemo(() => new Map(all.map((facts) => [facts.song.id, facts])), [all]);
  const picked = (chosen ?? []).flatMap((id) => bySong.get(id) ?? []);
  const allPicked = songs.length > 0 && songs.every(({ song }) => chosen?.includes(song.id));

  const search = usePillSearch({ active: !selecting });

  // The browser puts the page back by distance, but rows off screen only have a guessed height
  // until they are shown, so settle on the row itself.
  useLayoutEffect(() => {
    const row = kept.row;
    if (!row || !getLastNavigationKind().startsWith('pop')) return;
    let frame = 0;
    let left = 4;
    const settle = () => {
      const element = findRow(row.id);
      if (element) window.scrollBy(0, element.getBoundingClientRect().top - row.top);
      if (element && --left) frame = requestAnimationFrame(settle);
    };
    settle();
    return () => cancelAnimationFrame(frame);
  }, []);

  const toTop = () => window.scrollTo({ top: 0, behavior: 'instant' });
  function changeFilters(next: SongFilters) {
    kept.filters = next;
    setStoredFilters(next);
    toTop();
  }

  const stopSelecting = useCallback(() => {
    setChosen(null);
    requestAnimationFrame(() => (selectButton.current ?? heading.current)?.focus());
  }, []);

  useEffect(() => {
    if (!selecting) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
      if (document.querySelector('dialog[open], [role="menu"]')) return;
      event.preventDefault();
      stopSelecting();
    };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [selecting, stopSelecting]);

  useEffect(() => {
    const open = () => {
      flushSync(() => {
        setChosen(null);
        setSheet(null);
      });
      focusInPlace(searchInputRef.current);
    };
    window.addEventListener(FIND_SONG, open);
    return () => window.removeEventListener(FIND_SONG, open);
  }, []);

  // Shift-click takes everything between the last choice and this one, as shown.
  const lastChoice = useRef<string | null>(null);
  const shownIds = useRef<string[]>([]);
  useEffect(() => {
    shownIds.current = songs.map(({ song }) => song.id);
  }, [songs]);
  const choose = useCallback((id: string, checked: boolean, range: boolean) => {
    const ids = shownIds.current;
    const from = range && lastChoice.current ? ids.indexOf(lastChoice.current) : -1;
    const to = ids.indexOf(id);
    lastChoice.current = id;
    let changed = [id];
    if (from >= 0 && to >= 0) {
      changed = ids.slice(Math.min(from, to), Math.max(from, to) + 1);
      if (to < from) changed.reverse();
    }
    setChosen((current) =>
      checked
        ? [...(current ?? []), ...changed.filter((item) => !current?.includes(item))]
        : (current ?? []).filter((item) => !changed.includes(item)),
    );
  }, []);
  const toggleExpanded = useCallback(
    (id: string) => setExpandedId((current) => (current === id ? null : id)),
    [],
  );

  return (
    <div className="setlists-page songs-page" data-select-scope>
      {/* Blends the top of the whole list as sorted, so it holds still while filters change. */}
      <CoverWash songs={wash} />
      <header className="setlists-heading">
        <div>
          <h1 ref={heading} tabIndex={-1}>
            Songs
          </h1>
          <p className="muted" role={filtering ? 'status' : undefined}>
            {filtering
              ? `${songs.length} of ${pluralize(all.length, 'song')}`
              : `${pluralize(all.length, 'song')} · ${pluralize(library.charts.length, 'arrangement')}`}
          </p>
        </div>
      </header>
      {filtering > 0 && <SongFilterChips songs={all} filters={filters} onFilters={changeFilters} />}
      <div className="songs-scroll">
        <div
          className="songs-body"
          onClickCapture={(event) => {
            const row = (event.target as Element).closest<HTMLElement>('[data-song-id]');
            if (row) kept.row = { id: row.dataset.songId!, top: row.getBoundingClientRect().top };
          }}
        >
          {songs.map((facts) => (
            <SongRow
              key={facts.song.id}
              facts={facts}
              names={names}
              expanded={!rowsSelecting && expandedId === facts.song.id}
              onToggle={toggleExpanded}
              position={rowsSelecting ? (chosen?.indexOf(facts.song.id) ?? -1) + 1 : null}
              onChoose={choose}
            />
          ))}
          {!songs.length &&
            (all.length ? (
              <EmptyState
                title="No songs match these filters"
                action={
                  <Button kind="secondary" onClick={() => changeFilters({})}>
                    Clear filters
                  </Button>
                }
              >
                Take one off above, or clear them all.
              </EmptyState>
            ) : (
              <EmptyState
                title="Your songs start here"
                action={
                  <Button kind="primary" onClick={requestNewChart}>
                    <Plus size={16} aria-hidden="true" /> New chart
                  </Button>
                }
              >
                Search below to find a song, or use New chart to start from scratch.
              </EmptyState>
            ))}
        </div>
      </div>
      <PillDock
        above={search.results}
        anchor={<PillMenuButton />}
        modeBar={
          selecting ? (
            <>
              <PillIconCell label="Stop selecting" onClick={stopSelecting}>
                <X size={18} aria-hidden="true" />
              </PillIconCell>
              <PillCell
                flex
                className={styles.selectCell}
                kicker={`${picked.length} selected`}
                value={allPicked ? 'Select none' : 'Select all'}
                disabled={!songs.length}
                onClick={() =>
                  setChosen((current) =>
                    allPicked
                      ? []
                      : [
                          ...(current ?? []),
                          ...songs
                            .map(({ song }) => song.id)
                            .filter((id) => !current?.includes(id)),
                        ],
                  )
                }
              />
              {picked.length > 0 && (
                <>
                  <ActionMenu
                    label="Export the selected songs"
                    className={styles.menu}
                    triggerClassName="pill-icon-cell pill-tight"
                    trigger={<Share size={17} aria-hidden="true" />}
                    groups={[
                      {
                        items: [
                          {
                            label: 'Print / Export',
                            description: 'One PDF, Markdown or text file',
                            icon: <Printer size={16} aria-hidden="true" />,
                            onClick: () => {
                              rememberExportSelection(picked.map(({ main }) => main.id));
                              router.push(SELECTED_SONGS_EXPORT);
                            },
                          },
                          {
                            label: 'Download project',
                            description: 'Every arrangement, as a backup',
                            icon: <Download size={16} aria-hidden="true" />,
                            onClick: () => {
                              void reportBackup(
                                downloadProjectBackup(
                                  library,
                                  picked.length === 1
                                    ? picked[0].song.title
                                    : pluralize(picked.length, 'song'),
                                  {
                                    chartIds: picked.flatMap(({ charts }) =>
                                      charts.map((chart) => chart.id),
                                    ),
                                  },
                                ),
                                'Project backup downloaded',
                              );
                            },
                          },
                        ],
                      },
                    ]}
                  />
                  <PillIconCell
                    label={`Delete ${pluralize(picked.length, 'song')}`}
                    tight
                    divided={false}
                    onClick={() => setSheet('delete')}
                  >
                    <Trash2 size={17} aria-hidden="true" />
                  </PillIconCell>
                  <PillHeroButton
                    aria-label={`Add ${pluralize(picked.length, 'song')} to a setlist`}
                    onClick={() => setSheet('setlist')}
                  >
                    <ListPlus size={16} aria-hidden="true" />
                    Setlist
                  </PillHeroButton>
                </>
              )}
            </>
          ) : undefined
        }
        idle={
          <>
            <PillSearchBar
              search={search}
              inputRef={searchInputRef}
              divided={all.length > 0}
              onEscape={() => {
                search.clear();
                searchInputRef.current?.blur();
              }}
            />
            {all.length > 1 && (
              <PillIconCell
                label={`Sort and filter: ${songSortLabel(order)}${filtering ? `, ${pluralize(filtering, 'filter')}` : ''}`}
                tight
                className={filtering ? styles.filtering : ''}
                aria-haspopup="dialog"
                aria-expanded={sheet === 'filter'}
                onClick={() => {
                  search.cancelOpening();
                  setSheet('filter');
                }}
              >
                <ListFilter size={17} aria-hidden="true" />
              </PillIconCell>
            )}
            {all.length > 0 && (
              <PillIconCell
                ref={selectButton}
                label="Select songs"
                divided={false}
                onClick={() => {
                  setExpandedId(null);
                  lastChoice.current = null;
                  setChosen([]);
                }}
              >
                <CopyCheck size={17} aria-hidden="true" />
              </PillIconCell>
            )}
          </>
        }
      />
      {sheet === 'filter' && (
        <SongFilterSheet
          songs={all}
          filters={filters}
          onFilters={changeFilters}
          order={order}
          onOrder={(next) => {
            setOrder(next);
            toTop();
          }}
          onClose={() => setSheet(null)}
        />
      )}
      {sheet === 'setlist' && (
        <Suspense fallback={null}>
          <AddToSetlistSheet
            chartIds={picked.map(({ main }) => main.id)}
            onClose={() => setSheet(null)}
            onAdded={stopSelecting}
          />
        </Suspense>
      )}
      {sheet === 'delete' && (
        <Suspense fallback={null}>
          <DeleteItemDialog
            target={{ kind: 'songs', ids: chosen ?? [] }}
            onClose={() => setSheet(null)}
            onDeleted={(undo) => {
              const count = picked.length;
              setSheet(null);
              stopSelecting();
              showToast(`${pluralize(count, 'song')} deleted`, {
                action: { label: 'Undo', onClick: undo },
              });
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

const SongRow = memo(function SongRow({
  facts,
  names,
  expanded,
  onToggle,
  position,
  onChoose,
}: {
  facts: SongFacts;
  names: Map<string, string>;
  expanded: boolean;
  onToggle: (id: string) => void;
  /** Its place in the selection, 0 when not chosen, or null when not choosing. */
  position: number | null;
  onChoose: (id: string, checked: boolean, range: boolean) => void;
}) {
  const panelId = useId();
  const { song, main, charts } = facts;
  const alternatives = charts.filter((chart) => chart.id !== main.id);
  const several = alternatives.length > 0;
  const identity = (
    <>
      <SongArt song={song} />
      <span className="library-song-copy">
        <strong>{song.title}</strong>
        <span>{artistLabel(song.artist)}</span>
        <small>
          {several && (
            <>
              <Crown size={11} className="inline-crown" aria-hidden="true" />{' '}
              <span className="sr-only">Main arrangement: </span>
              {names.get(main.id)} ·{' '}
            </>
          )}
          {/* A phrase such as "8 to check" moves to the next line whole. */}
          {songDetail(facts).replace(/(?<!·) (?!·)/g, '\u00a0')}
        </small>
      </span>
    </>
  );
  if (position !== null)
    return (
      <article
        className={`library-song ${styles.row}`}
        aria-label={song.title}
        data-song-id={song.id}
      >
        <label
          className={`library-song-row ${styles.choice}`}
          data-chosen={position > 0 || undefined}
        >
          <span className="library-song-main">{identity}</span>
          <span className={styles.check}>
            {position > 0 && <span aria-hidden="true">{position}</span>}
            <input
              type="checkbox"
              className={checkbox.checkbox}
              aria-label={`Select ${song.title}`}
              checked={position > 0}
              onChange={(event) =>
                onChoose(
                  song.id,
                  event.target.checked,
                  (event.nativeEvent as MouseEvent).shiftKey === true,
                )
              }
            />
          </span>
        </label>
      </article>
    );
  return (
    <article
      className={`library-song ${styles.row}`}
      aria-label={song.title}
      data-song-id={song.id}
    >
      <div className="library-song-row">
        <Link className="library-song-main" href={`/charts/${main.id}/edit`}>
          <span className="sr-only">Open main arrangement. </span>
          {identity}
        </Link>
        {several ? (
          <button
            type="button"
            className="song-alternatives"
            aria-expanded={expanded}
            aria-controls={panelId}
            aria-label={`${pluralize(charts.length, 'arrangement')} of ${song.title}`}
            title={pluralize(charts.length, 'arrangement')}
            onClick={() => onToggle(song.id)}
          >
            <Layers size={16} aria-hidden="true" />
            <span>{charts.length}</span>
            <ChevronDown size={14} aria-hidden="true" />
          </button>
        ) : (
          <Link
            href={songHubHref(song.id, main.id)}
            className="icon-button song-hub-shortcut"
            aria-label={`Arrangements for ${song.title}`}
            title="Song page and arrangements"
          >
            <Layers size={16} aria-hidden="true" />
          </Link>
        )}
      </div>
      {several && (
        <div
          id={panelId}
          className="song-inline-arrangements"
          data-open={expanded ? 'true' : 'false'}
          aria-hidden={!expanded}
        >
          <div className="song-inline-inner">
            {expanded && (
              <InlineArrangements
                song={song}
                main={main}
                alternatives={alternatives}
                names={names}
              />
            )}
          </div>
        </div>
      )}
    </article>
  );
});

function InlineArrangements({
  song,
  main,
  alternatives,
  names,
}: {
  song: Song;
  main: Chart;
  alternatives: Chart[];
  names: Map<string, string>;
}) {
  const { mutate } = useWorkspaceActions();
  const { showToast } = useToast();
  const tabBaseId = useId();
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const charts = [main, ...alternatives];
  const [selectedId, setSelectedId] = useState(alternatives[0].id);
  const selectedIndex = Math.max(
    0,
    charts.findIndex((chart) => chart.id === selectedId),
  );
  const activeChart = charts[selectedIndex];
  const activeLabel = names.get(activeChart.id) ?? activeChart.content.name;
  const activeIsMain = activeChart.id === main.id;

  return (
    <div className="song-inline-preview">
      <div className="song-preview-tools">
        <div
          className="song-arrangement-tabs"
          role="tablist"
          aria-label={`${song.title} arrangements`}
        >
          {charts.map((chart, index) => {
            const isSelected = index === selectedIndex;
            return (
              <button
                key={chart.id}
                ref={(node) => {
                  tabRefs.current[index] = node;
                }}
                id={`${tabBaseId}-tab-${chart.id}`}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-controls={`${tabBaseId}-panel-${chart.id}`}
                tabIndex={isSelected ? 0 : -1}
                data-selected={isSelected ? '' : undefined}
                className={`song-arrangement-tab ${index === 0 ? 'song-main-tab' : ''}`}
                onClick={() => setSelectedId(chart.id)}
                onKeyDown={(event) => {
                  let next = -1;
                  if (event.key === 'ArrowRight') next = (index + 1) % charts.length;
                  else if (event.key === 'ArrowLeft')
                    next = (index - 1 + charts.length) % charts.length;
                  else if (event.key === 'Home') next = 0;
                  else if (event.key === 'End') next = charts.length - 1;
                  if (next >= 0) {
                    event.preventDefault();
                    setSelectedId(charts[next].id);
                    tabRefs.current[next]?.focus();
                  }
                }}
              >
                {index === 0 && <Crown size={12} aria-hidden="true" />}
                <span>{names.get(chart.id)}</span>
                {index === 0 && <span className="sr-only"> Main arrangement</span>}
              </button>
            );
          })}
        </div>
        <Link className="song-page-link" href={songHubHref(song.id)}>
          Song page <ArrowUpRight size={13} aria-hidden="true" />
        </Link>
      </div>
      <div
        id={`${tabBaseId}-panel-${activeChart.id}`}
        role="tabpanel"
        aria-labelledby={`${tabBaseId}-tab-${activeChart.id}`}
        className="song-arrangement-panel"
      >
        <Link href={`/charts/${activeChart.id}/edit`} className="arrangement-preview-link">
          <span className="sr-only">
            Open {song.title} {activeLabel} chart.{' '}
          </span>
          <ArrangementPreview hideSheetMusic={song.hideSheetMusic} chart={activeChart} />
        </Link>
        <div className="song-preview-foot">
          <span>{bpmLabel(activeChart.content)}</span>
          <div className="song-preview-foot-actions">
            {!activeIsMain && (
              <button
                type="button"
                className="song-make-main"
                aria-label={`Make main arrangement: ${activeLabel}`}
                onClick={() => {
                  mutate((current) => {
                    setMainChart(current, song.id, activeChart.id);
                  });
                  showToast(`${activeLabel} is now the main arrangement`);
                }}
              >
                <Crown size={12} aria-hidden="true" />
                <span>Make main</span>
              </button>
            )}
            <Link href={`/charts/${activeChart.id}/edit`} className="song-open-link">
              Open chart <ArrowUpRight size={13} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
