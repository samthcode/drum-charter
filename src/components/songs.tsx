'use client';

import Link from 'next/link';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Tab, TabGroup, TabList, TabPanel, TabPanels } from '@headlessui/react';
import {
  ArrowUpDown,
  ArrowUpRight,
  Check,
  ChevronDown,
  Crown,
  Layers,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  chartDisplayNames,
  mainChart,
  primaryChart,
  songHubHref,
  songMatches,
} from '@/lib/chart-names';
import { sortCollection } from '@/lib/collection-sort';
import { artistLabel, bpmLabel, pluralize } from '@/lib/format';
import { setMainChart, type Chart, type Song } from '@/lib/model';
import { ArrangementPreview } from './arrangement-preview';
import { SongArt } from './song-art';
import { PillSearchBar, usePillSearch } from './song-search';
import { FIND_SONG, requestNewChart } from './new-chart';
import { useCollectionSort } from './collection-sort';
import { DeleteItemDialog } from './delete-item';
import { useToast } from './toast';
import { Button, EmptyState, IconButton } from './ui';
import { PillDock, PillHeroButton, PillIconCell, PillSortStrip, sortLongLabel } from './pill-dock';
import { PillMenuButton } from './shell';
import { useWorkspace } from './workspace';

export function SongsView() {
  const { library } = useWorkspace();
  const { showToast } = useToast();
  const [query, setQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [panel, setPanel] = useState<'idle' | 'sort'>('idle');
  const [order, setOrder] = useCollectionSort('songs', 'name-asc');
  const editButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const names = useMemo(() => chartDisplayNames(library.charts), [library.charts]);
  const bySong = useMemo(() => {
    const groups = new Map<string, Chart[]>();
    for (let index = library.charts.length - 1; index >= 0; index--) {
      const chart = library.charts[index];
      const group = groups.get(chart.songId);
      if (group) group.push(chart);
      else groups.set(chart.songId, [chart]);
    }
    return groups;
  }, [library.charts]);
  const trimmed = query.trim().toLowerCase();
  const workingSongs = library.songs.filter((song) => bySong.has(song.id));
  const songs = sortCollection(
    workingSongs.filter(
      (song) =>
        !trimmed ||
        songMatches(song, trimmed) ||
        bySong.get(song.id)?.some((chart) => names.get(chart.id)?.toLowerCase().includes(trimmed)),
    ),
    order,
    (song) => ({
      name: song.title,
      updatedAt: primaryChart(bySong.get(song.id)!, song.id)?.updatedAt ?? '',
    }),
  );

  const search = usePillSearch({
    active: !editing && panel === 'idle',
    librarySearch: {
      query,
      onQueryChange: setQuery,
      firstChartId: songs[0] ? mainChart(bySong.get(songs[0].id)!, songs[0])?.id : undefined,
    },
  });

  useEffect(() => {
    const open = () => {
      flushSync(() => {
        setEditing(false);
        setPanel('idle');
      });
      searchInputRef.current?.focus({ preventScroll: true });
    };
    window.addEventListener(FIND_SONG, open);
    return () => window.removeEventListener(FIND_SONG, open);
  }, []);

  return (
    <div className="setlists-page songs-page" data-select-scope>
      <header className="setlists-heading">
        <div>
          <h1 ref={heading} tabIndex={-1}>
            Songs
          </h1>
          <p className="muted">
            {pluralize(workingSongs.length, 'song')} ·{' '}
            {pluralize(library.charts.length, 'arrangement')}
          </p>
        </div>
      </header>
      <div className="songs-scroll">
        <div className="songs-body">
          {songs.map((song) => (
            <SongRow
              key={song.id}
              song={song}
              charts={bySong.get(song.id) ?? []}
              names={names}
              expanded={expandedId === song.id}
              onToggle={() => setExpandedId(expandedId === song.id ? null : song.id)}
              editing={editing}
              onDelete={() => setDeleting(song.id)}
            />
          ))}
          {!songs.length && (
            <EmptyState
              title={trimmed ? 'No saved songs found' : 'Your songs start here'}
              action={
                !trimmed && (
                  <Button kind="primary" onClick={requestNewChart}>
                    <Plus size={16} aria-hidden="true" /> New chart
                  </Button>
                )
              }
            >
              {trimmed
                ? 'Choose a search result below, or start a blank chart.'
                : 'Search below to find a song, or use New chart to start from scratch.'}
            </EmptyState>
          )}
        </div>
      </div>
      <PillDock
        above={search.results}
        anchor={<PillMenuButton />}
        activePanel={panel}
        onClosePanel={() => setPanel('idle')}
        backLabel="Close sort"
        modeBar={
          editing ? (
            <>
              <span className="pill-mode-hint">Tap trash to remove songs</span>
              <PillHeroButton ref={editButton} onClick={() => setEditing(false)}>
                <Check size={15} aria-hidden="true" />
                Done
              </PillHeroButton>
            </>
          ) : undefined
        }
        idle={
          <>
            <PillSearchBar
              search={search}
              inputRef={searchInputRef}
              divided={workingSongs.length > 0}
              onEscape={() => {
                setQuery('');
                searchInputRef.current?.blur();
              }}
            />
            {workingSongs.length > 1 && (
              <PillIconCell
                label={`Sort songs: ${sortLongLabel(order)}`}
                divided={workingSongs.length > 0}
                tight
                onClick={() => setPanel('sort')}
              >
                <ArrowUpDown size={16} aria-hidden="true" />
              </PillIconCell>
            )}
            {workingSongs.length > 0 && (
              <PillIconCell
                ref={editButton}
                label="Edit songs"
                divided={false}
                onClick={() => {
                  setExpandedId(null);
                  setEditing(true);
                }}
              >
                <Pencil size={17} aria-hidden="true" />
              </PillIconCell>
            )}
          </>
        }
        panels={[
          {
            id: 'sort',
            content: (
              <PillSortStrip
                noun="songs"
                value={order}
                onChange={setOrder}
                onDone={() => setPanel('idle')}
              />
            ),
          },
        ]}
      />
      <span className="sr-only" role="status">
        {trimmed ? pluralize(songs.length, 'matching song') : ''}
      </span>
      {deleting && (
        <DeleteItemDialog
          target={{ kind: 'song', id: deleting }}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            showToast('Song removed');
            requestAnimationFrame(() => (editButton.current ?? heading.current)?.focus());
          }}
        />
      )}
    </div>
  );
}

function SongRow({
  song,
  charts,
  names,
  expanded,
  onToggle,
  editing,
  onDelete,
}: {
  song: Song;
  charts: Chart[];
  names: Map<string, string>;
  expanded: boolean;
  onToggle: () => void;
  editing: boolean;
  onDelete: () => void;
}) {
  const panelId = useId();
  const main = mainChart(charts, song);
  const alternatives = charts.filter((chart) => chart.id !== main?.id);
  const identity = (
    <>
      <SongArt song={song} />
      <span className="library-song-copy">
        <strong>{song.title}</strong>
        <span>{artistLabel(song.artist)}</span>
        <small>
          {main ? (
            alternatives.length ? (
              <>
                <Crown size={11} aria-hidden="true" />
                <span className="sr-only">Main chart: </span>
                {names.get(main.id)}
              </>
            ) : (
              'Open chart'
            )
          ) : (
            'No arrangements'
          )}
        </small>
      </span>
    </>
  );
  return (
    <article className="library-song" aria-label={song.title} data-editing={editing || undefined}>
      <div className="library-song-row">
        {editing ? (
          <div className="library-song-main">{identity}</div>
        ) : (
          <Link
            className="library-song-main"
            href={main ? `/charts/${main.id}/edit` : songHubHref(song.id)}
          >
            <span className="sr-only">{main ? 'Open main chart. ' : 'Browse arrangements. '}</span>
            {identity}
          </Link>
        )}
        {editing && (
          <IconButton label={`Delete ${song.title}`} onClick={onDelete}>
            <Trash2 size={16} aria-hidden="true" />
          </IconButton>
        )}
        {!editing && alternatives.length === 0 && (
          <Link
            href={songHubHref(song.id, main?.id)}
            className="icon-button song-hub-shortcut"
            aria-label={`Arrangements for ${song.title}`}
            title="Song page & arrangements"
          >
            <Layers size={16} aria-hidden="true" />
          </Link>
        )}
        {!editing && alternatives.length > 0 && (
          <button
            type="button"
            className="song-alternatives"
            aria-expanded={expanded}
            aria-controls={panelId}
            aria-label={`${pluralize(alternatives.length, 'alternative')} for ${song.title}`}
            onClick={onToggle}
          >
            <span>{pluralize(alternatives.length, 'alternative')}</span>
            <ChevronDown size={14} aria-hidden="true" />
          </button>
        )}
      </div>
      {!editing && alternatives.length > 0 && (
        <div
          id={panelId}
          className="song-inline-arrangements"
          data-open={expanded ? 'true' : 'false'}
          aria-hidden={!expanded}
        >
          <div className="song-inline-inner">
            {expanded && main && (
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
}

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
  const { mutate } = useWorkspace();
  const { showToast } = useToast();
  const charts = [main, ...alternatives];
  const [selectedId, setSelectedId] = useState(alternatives[0].id);
  const selectedIndex = Math.max(
    0,
    charts.findIndex((chart) => chart.id === selectedId),
  );
  return (
    <div className="song-inline-preview">
      <TabGroup
        key={main.id}
        selectedIndex={selectedIndex}
        onChange={(index) => setSelectedId(charts[index].id)}
      >
        <div className="song-preview-tools">
          <TabList className="song-arrangement-tabs" aria-label={`${song.title} arrangements`}>
            {charts.map((chart, index) => (
              <Tab
                key={chart.id}
                className={`song-arrangement-tab ${index === 0 ? 'song-main-tab' : ''}`}
              >
                {index === 0 && <Crown size={12} aria-hidden="true" />}
                <span>{names.get(chart.id)}</span>
                {index === 0 && <span className="sr-only"> Main chart</span>}
              </Tab>
            ))}
          </TabList>
          <Link className="song-page-link" href={songHubHref(song.id)}>
            Song page <ArrowUpRight size={13} aria-hidden="true" />
          </Link>
        </div>
        <TabPanels>
          {charts.map((chart) => {
            const label = names.get(chart.id) ?? chart.content.name;
            const isMain = chart.id === main.id;
            return (
              <TabPanel key={chart.id} className="song-arrangement-panel">
                <Link href={`/charts/${chart.id}/edit`} className="arrangement-preview-link">
                  <span className="sr-only">
                    Open {song.title} {label} chart.{' '}
                  </span>
                  <ArrangementPreview chart={chart} />
                </Link>
                <div className="song-preview-foot">
                  <span>{bpmLabel(chart.content.bpm)}</span>
                  <div className="song-preview-foot-actions">
                    {!isMain && (
                      <button
                        type="button"
                        className="song-make-main"
                        aria-label={`Make main arrangement: ${label}`}
                        onClick={() => {
                          mutate((current) => {
                            setMainChart(current, song.id, chart.id);
                          });
                          showToast(`${label} is now the main arrangement`);
                        }}
                      >
                        <Crown size={12} aria-hidden="true" />
                        <span>Make main</span>
                      </button>
                    )}
                    <Link href={`/charts/${chart.id}/edit`} className="song-open-link">
                      Open chart <ArrowUpRight size={13} aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              </TabPanel>
            );
          })}
        </TabPanels>
      </TabGroup>
    </div>
  );
}
