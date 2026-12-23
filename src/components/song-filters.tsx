'use client';

import { useId, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Search, X } from 'lucide-react';
import { SONG_SORT_KEYS, type SongSort, type SongSortKey } from '@/lib/collection-sort';
import { pluralize } from '@/lib/format';
import { fold } from '@/lib/search';
import {
  chosenFilters,
  filterOptions,
  filterSongs,
  toggleFilter,
  type SongFacts,
  type SongFilter,
  type SongFilterOption,
  type SongFilters,
} from '@/lib/song-list';
import { PillHeroButton } from './pill-dock';
import { PillSheet, type PillSheetHandle } from './ui';
import styles from './songs.module.css';

const SORT_NAMES: Record<SongSortKey, { label: string; asc: string; desc: string }> = {
  name: { label: 'Name', asc: 'A–Z', desc: 'Z–A' },
  artist: { label: 'Artist', asc: 'A–Z', desc: 'Z–A' },
  tempo: { label: 'Tempo', asc: 'Slowest first', desc: 'Fastest first' },
  edited: { label: 'Edited', asc: 'Oldest first', desc: 'Newest first' },
};

const readSort = (order: SongSort) => order.split('-') as [SongSortKey, 'asc' | 'desc'];

export function songSortLabel(order: SongSort) {
  const [key, direction] = readSort(order);
  return `${SORT_NAMES[key].label}, ${SORT_NAMES[key][direction]}`;
}

/** Artists shown before the rest wait behind the find field. */
const ARTISTS_SHOWN = 8;

export function SongFilterSheet({
  songs,
  filters,
  onFilters,
  order,
  onOrder,
  onClose,
}: {
  songs: readonly SongFacts[];
  filters: SongFilters;
  onFilters: (filters: SongFilters) => void;
  order: SongSort;
  onOrder: (order: SongSort) => void;
  onClose: () => void;
}) {
  const sheetRef = useRef<PillSheetHandle>(null);
  const baseId = useId();
  const [artist, setArtist] = useState('');
  const shown = filterSongs(songs, filters).length;
  const [sortKey, direction] = readSort(order);
  const options = useMemo(() => {
    const of = (key: SongFilter) => filterOptions(songs, filters, key);
    return {
      show: [
        ...of('check').map((option) => ({ ...option, key: 'check' as const })),
        ...of('several').map((option) => ({ ...option, key: 'several' as const })),
      ],
      tempo: of('tempo'),
      metre: of('metre'),
      artist: of('artist'),
    };
  }, [songs, filters]);

  // The busiest artists first; choosing one or changing another filter must not reshuffle them.
  const busiest = useMemo(
    () =>
      new Set(
        filterOptions(songs, {}, 'artist')
          .sort((a, b) => b.count - a.count)
          .slice(0, ARTISTS_SHOWN)
          .map((option) => option.value),
      ),
    [songs],
  );
  const manyArtists = options.artist.length > ARTISTS_SHOWN;
  const wanted = fold(artist);
  const artists = options.artist.filter((option) =>
    wanted
      ? fold(option.label).includes(wanted)
      : busiest.has(option.value) || filters.artist?.includes(option.value),
  );

  const chips = (key: SongFilter, list: readonly SongFilterOption[]) =>
    list.map((option) => {
      const chosen = filters[key]?.includes(option.value) ?? false;
      return (
        <button
          key={`${key}-${option.value}`}
          type="button"
          className={styles.chip}
          aria-pressed={chosen}
          aria-label={`${option.label}, ${pluralize(option.count, 'song')}`}
          disabled={!option.count && !chosen}
          onClick={() => onFilters(toggleFilter(filters, key, option.value))}
        >
          {option.label}
          <small>{option.count}</small>
        </button>
      );
    });

  return (
    <PillSheet
      sheetRef={sheetRef}
      title="Sort and filter"
      onClose={onClose}
      initialFocus="[aria-pressed='true']"
      morphKey={artists.length}
      pageKey="filters"
      actions={
        <>
          <span className="pill-sheet-context" role="status">
            {shown === songs.length
              ? pluralize(shown, 'song')
              : `${shown} of ${pluralize(songs.length, 'song')}`}
          </span>
          {chosenFilters(songs, filters).length > 0 && (
            <button type="button" className={styles.clear} onClick={() => onFilters({})}>
              Clear filters
            </button>
          )}
          <PillHeroButton onClick={() => sheetRef.current?.close({ bump: true })}>
            Done
          </PillHeroButton>
        </>
      }
    >
      <div className={styles.groups}>
        <section role="group" aria-labelledby={`${baseId}-sort`}>
          <h3 id={`${baseId}-sort`}>Sort by</h3>
          <div className={styles.chips}>
            {SONG_SORT_KEYS.map((key) => {
              const chosen = key === sortKey;
              // A first tap reads A–Z, slowest or newest first; another tap turns it round.
              const next = chosen
                ? direction === 'asc'
                  ? 'desc'
                  : 'asc'
                : key === 'edited'
                  ? 'desc'
                  : 'asc';
              const Arrow = direction === 'asc' ? ArrowUp : ArrowDown;
              return (
                <button
                  key={key}
                  type="button"
                  className={styles.chip}
                  aria-pressed={chosen}
                  aria-label={chosen ? songSortLabel(order) : SORT_NAMES[key].label}
                  onClick={() => onOrder(`${key}-${next}`)}
                >
                  {SORT_NAMES[key].label}
                  {chosen && (
                    <>
                      <small>{SORT_NAMES[key][direction]}</small>
                      <Arrow size={13} aria-hidden="true" />
                    </>
                  )}
                </button>
              );
            })}
          </div>
        </section>
        {options.show.length > 0 && (
          <section role="group" aria-labelledby={`${baseId}-show`}>
            <h3 id={`${baseId}-show`}>Only show</h3>
            <div className={styles.chips}>
              {options.show.map(({ key, ...option }) => chips(key, [option]))}
            </div>
          </section>
        )}
        {(['tempo', 'metre'] as const).map(
          (key) =>
            options[key].length > 1 && (
              <section key={key} role="group" aria-labelledby={`${baseId}-${key}`}>
                <h3 id={`${baseId}-${key}`}>{key === 'tempo' ? 'Tempo' : 'Time signature'}</h3>
                <div className={styles.chips}>{chips(key, options[key])}</div>
              </section>
            ),
        )}
        {options.artist.length > 1 && (
          <section role="group" aria-labelledby={`${baseId}-artist`}>
            <h3 id={`${baseId}-artist`}>Artist</h3>
            {manyArtists && (
              <label className={styles.find}>
                <Search size={15} aria-hidden="true" />
                <input
                  type="search"
                  value={artist}
                  maxLength={100}
                  aria-label="Find an artist"
                  placeholder={`Find any of ${options.artist.length} artists…`}
                  onChange={(event) => setArtist(event.target.value)}
                />
              </label>
            )}
            {artists.length > 0 ? (
              <div className={styles.chips}>{chips('artist', artists)}</div>
            ) : (
              <p className="muted small">No artist matches.</p>
            )}
          </section>
        )}
      </div>
    </PillSheet>
  );
}

/** The filters in force, each a tap away from being taken off. */
export function SongFilterChips({
  songs,
  filters,
  onFilters,
}: {
  songs: readonly SongFacts[];
  filters: SongFilters;
  onFilters: (filters: SongFilters) => void;
}) {
  const chosen = chosenFilters(songs, filters);
  if (!chosen.length) return null;
  return (
    <div className={styles.active} role="group" aria-label="Filters">
      {chosen.map(({ key, value, label }) => (
        <button
          key={`${key}-${value}`}
          type="button"
          className={styles.activeChip}
          aria-label={`Remove filter: ${label}`}
          onClick={() => onFilters(toggleFilter(filters, key, value))}
        >
          {label}
          <X size={13} aria-hidden="true" />
        </button>
      ))}
      {chosen.length > 1 && (
        <button type="button" className={styles.clear} onClick={() => onFilters({})}>
          Clear all
        </button>
      )}
    </div>
  );
}
