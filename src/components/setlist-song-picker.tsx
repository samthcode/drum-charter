'use client';

import { useRef, useState } from 'react';
import { Crown, Plus, Search } from 'lucide-react';
import { chartDisplayNames, chartsForSong, mainChart } from '@/lib/chart-names';
import { artistLabel, pluralize } from '@/lib/format';
import { songMatches } from '@/lib/search';
import { requestNewChart } from './new-chart';
import { useWorkspace } from './workspace';
import { Button, EmptyState, PillSheet, type PillSheetHandle } from './ui';
import { PillHeroButton } from './pill-dock';
import { SongArt } from './song-art';
import checkbox from './checkbox.module.css';

const naturalOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function SetlistSongPicker({
  remaining,
  existingChartIds,
  onAdd,
  onClose,
}: {
  remaining: number;
  existingChartIds?: Set<string>;
  onAdd: (chartIds: string[]) => void;
  onClose: () => void;
}) {
  const { library } = useWorkspace();
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const labels = chartDisplayNames(library.charts);
  const songs = new Map(library.songs.map((song) => [song.id, song]));
  const charts = library.charts
    .flatMap((chart) => {
      const song = songs.get(chart.songId);
      if (!song) return [];
      const songCharts = chartsForSong(library.charts, song.id);
      const isMain = songCharts.length > 1 && mainChart(songCharts, song)?.id === chart.id;
      return [{ chart, song, label: labels.get(chart.id)!, isMain }];
    })
    .sort(
      (a, b) =>
        naturalOrder.compare(a.song.title, b.song.title) ||
        Number(b.isMain) - Number(a.isMain) ||
        naturalOrder.compare(a.label, b.label),
    );
  const q = query.trim().toLowerCase();
  const matches = charts.filter(
    ({ song, label }) => !q || songMatches(song, q) || label.toLowerCase().includes(q),
  );
  const statusText =
    remaining === 0
      ? 'This setlist has reached the 300-song limit.'
      : selected.length === remaining
        ? `${selected.length} selected · Setlist limit reached`
        : `${selected.length} selected`;

  const sheetRef = useRef<PillSheetHandle>(null);

  return (
    <PillSheet
      sheetRef={sheetRef}
      title="Add songs"
      subtitle="Choose arrangements in the order you want to play them."
      size="tall"
      scroll="inner"
      className="song-picker"
      closeLabel="Cancel"
      initialFocus=".pill-sheet-dismiss"
      onClose={onClose}
      actions={
        <>
          <span className="pill-sheet-context" role="status">
            {statusText}
          </span>
          <PillHeroButton
            disabled={selected.length === 0}
            onClick={() =>
              sheetRef.current?.close({ bump: true, onAfterClose: () => onAdd(selected) })
            }
          >
            <Plus size={15} aria-hidden="true" />
            {selected.length > 0 ? `Add ${pluralize(selected.length, 'song')}` : 'Add songs'}
          </PillHeroButton>
        </>
      }
    >
      <label className="search-pill song-picker-search">
        <Search size={18} aria-hidden="true" />
        <input
          type="search"
          aria-label="Find a song or arrangement"
          placeholder="Song, artist or arrangement…"
          value={query}
          maxLength={300}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <div className="song-picker-list">
        {charts.length === 0 ? (
          <EmptyState
            title="Create a song first"
            action={
              <Button
                kind="primary"
                onClick={() => {
                  onClose();
                  requestNewChart();
                }}
              >
                <Plus size={16} aria-hidden="true" />
                New chart
              </Button>
            }
          >
            Songs and lyrics live in your library.
          </EmptyState>
        ) : matches.length === 0 ? (
          <EmptyState title="No matching songs">
            Try another song, artist or arrangement.
          </EmptyState>
        ) : (
          <ul className="surface-list" aria-label="Songs and arrangements">
            {matches.map(({ chart, song, label, isMain }) => {
              const checked = selected.includes(chart.id);
              const inSet = existingChartIds?.has(chart.id) ?? false;
              return (
                <li key={chart.id}>
                  <label className="search-hit song-picker-row" data-selected={checked}>
                    <SongArt song={song} />
                    <span className="surface-copy">
                      <strong>{song.title}</strong>
                      <small>
                        {artistLabel(song.artist)} ·{' '}
                        {isMain && <Crown size={11} className="inline-crown" aria-hidden="true" />}{' '}
                        {label}
                        {inSet ? ' · In set' : ''}
                      </small>
                    </span>
                    {checked && (
                      <span className="song-picker-position" aria-hidden="true">
                        {selected.indexOf(chart.id) + 1}
                      </span>
                    )}
                    <input
                      type="checkbox"
                      className={checkbox.checkbox}
                      aria-label={`${song.title} · ${label}`}
                      checked={checked}
                      disabled={!checked && selected.length >= remaining}
                      onChange={() =>
                        setSelected((current) =>
                          checked
                            ? current.filter((id) => id !== chart.id)
                            : [...current, chart.id],
                        )
                      }
                    />
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </PillSheet>
  );
}
