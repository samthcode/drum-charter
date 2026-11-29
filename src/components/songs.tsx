'use client';

import Link from 'next/link';
import { useId, useMemo, useRef, useState } from 'react';
import { Tab, TabGroup, TabList, TabPanel, TabPanels } from '@headlessui/react';
import { ArrowUpRight, ChevronDown, Crown, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  chartDisplayNames,
  mainChart,
  primaryChart,
  songHubHref,
  songMatches,
} from '@/lib/chart-names';
import { sortCollection } from '@/lib/collection-sort';
import type { Chart, Song } from '@/lib/model';
import { ArrangementPreview } from './arrangement-preview';
import { MainChartControl } from './main-chart-control';
import { SongSearch } from './song-search';
import { requestNewChart } from './new-chart';
import { CollectionSortControl, useCollectionSort } from './collection-sort';
import { DeleteItemDialog } from './delete-item';
import { Button, EmptyState, IconButton } from './ui';
import { useVisualViewport } from './use-visual-viewport';
import { useWorkspace } from './workspace';

export function SongsView() {
  const { library } = useWorkspace();
  const [query, setQuery] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [order, setOrder] = useCollectionSort('songs', 'name-asc');
  const editButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const page = useRef<HTMLDivElement>(null);
  useVisualViewport(page);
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
  return (
    <div ref={page} className="setlists-page songs-page" data-select-scope>
      <div className="setlists-heading">
        <div>
          <h1 ref={heading} tabIndex={-1}>
            Songs
          </h1>
          <p className="muted">
            {workingSongs.length} {workingSongs.length === 1 ? 'song' : 'songs'} ·{' '}
            {library.charts.length} {library.charts.length === 1 ? 'arrangement' : 'arrangements'}
          </p>
        </div>
        <div className="button-row">
          {workingSongs.length > 1 && (
            <CollectionSortControl noun="songs" value={order} onChange={setOrder} />
          )}
          {(workingSongs.length > 0 || editing) &&
            (editing ? (
              <Button ref={editButton} onClick={() => setEditing(false)}>
                Done
              </Button>
            ) : (
              <IconButton
                ref={editButton}
                label="Edit songs"
                onClick={() => {
                  setExpandedId(null);
                  setEditing(true);
                }}
              >
                <Pencil size={17} aria-hidden="true" />
              </IconButton>
            ))}
        </div>
      </div>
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
      <SongSearch
        librarySearch={{
          query,
          onQueryChange: setQuery,
          firstChartId: songs[0] ? mainChart(bySong.get(songs[0].id)!, songs[0])?.id : undefined,
        }}
      />
      <span className="sr-only" role="status">
        {trimmed ? `${songs.length} matching songs` : ''}
      </span>
      {deleting && (
        <DeleteItemDialog
          target={{ kind: 'song', id: deleting }}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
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
      <ArrowUpRight size={16} aria-hidden="true" />
      <span className="library-song-copy">
        <strong>{song.title}</strong>
        <span>{song.artist || 'Artist not set'}</span>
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
        {!editing && alternatives.length > 0 && (
          <button
            type="button"
            className="song-alternatives"
            aria-expanded={expanded}
            aria-controls={panelId}
            aria-label={`${alternatives.length} ${alternatives.length === 1 ? 'alternative' : 'alternatives'} for ${song.title}`}
            onClick={onToggle}
          >
            <span>
              {alternatives.length} {alternatives.length === 1 ? 'alternative' : 'alternatives'}
            </span>
            <ChevronDown size={14} aria-hidden="true" />
          </button>
        )}
      </div>
      {!editing && alternatives.length > 0 && (
        <div id={panelId} hidden={!expanded} className="song-inline-arrangements">
          {expanded && main && (
            <InlineArrangements song={song} main={main} alternatives={alternatives} names={names} />
          )}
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
  const charts = [main, ...alternatives];
  const [selectedId, setSelectedId] = useState(alternatives[0].id);
  const selectedIndex = Math.max(
    0,
    charts.findIndex((chart) => chart.id === selectedId),
  );
  return (
    <div className="song-inline-preview">
      <div className="song-preview-tools">
        <MainChartControl song={song} />
        <Link className="song-page-link" href={songHubHref(song.id)}>
          Song page <ArrowUpRight size={13} aria-hidden="true" />
        </Link>
      </div>
      <TabGroup selectedIndex={selectedIndex} onChange={(index) => setSelectedId(charts[index].id)}>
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
        <TabPanels>
          {charts.map((chart) => (
            <TabPanel key={chart.id}>
              <Link href={`/charts/${chart.id}/edit`} className="arrangement-preview-link">
                <span className="sr-only">
                  Open {song.title} {names.get(chart.id)} chart.{' '}
                </span>
                <ArrangementPreview chart={chart} />
                <span className="song-preview-foot">
                  <span>{chart.content.bpm ? `${chart.content.bpm} BPM` : 'BPM not set'}</span>
                  <span>
                    Open chart <ArrowUpRight size={13} aria-hidden="true" />
                  </span>
                </span>
              </Link>
            </TabPanel>
          ))}
        </TabPanels>
      </TabGroup>
    </div>
  );
}
