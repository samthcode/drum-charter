'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useRef, useState } from 'react';
import { ArrowLeft, Check, Copy, Crown, Download, Pencil, Plus, Trash2 } from 'lucide-react';
import {
  chartDisplayNames,
  chartsForSong,
  mainChart,
  newChartForSong,
  primaryChart,
} from '@/lib/chart-names';
import { duplicateChart, setMainChart } from '@/lib/model';
import { sortCollection } from '@/lib/collection-sort';
import { downloadProjectBackup } from '@/lib/backup';
import { artistLabel, bpmLabel } from '@/lib/format';
import { ActionMenu } from './action-menu';
import { CollectionSortControl, useCollectionSort } from './collection-sort';
import { ArrangementPreview } from './arrangement-preview';
import { MainChartControl } from './main-chart-control';
import { DeleteItemDialog } from './delete-item';
import { NotFoundPage } from './not-found';
import { ShellMenuButton } from './shell';
import { SongArt } from './song-art';
import { useToast } from './toast';
import { Button, EmptyState, ErrorMessage, Field, Modal } from './ui';
import { useWorkspace } from './workspace';

type NameOperation = { kind: 'new' } | { kind: 'rename' | 'copy'; chartId: string };

export function SongHub({ id }: { id: string }) {
  const { library, mutate } = useWorkspace();
  const { showToast } = useToast();
  const params = useSearchParams();
  const charts = chartsForSong(library.charts, id);
  const song = library.songs.find((item) => item.id === id);
  const main = song && mainChart(library.charts, song);
  const [currentId, setCurrentId] = useState(() => {
    const requested = params.get('current');
    return requested
      ? (charts.find((chart) => chart.id === requested)?.id ?? null)
      : (primaryChart(library.charts, id)?.id ?? null);
  });
  const current = charts.find((chart) => chart.id === currentId);
  const labels = chartDisplayNames(library.charts);
  const [order, setOrder] = useCollectionSort('arrangements', 'original');
  const sortedCharts = sortCollection(charts, order, (chart) => ({
    name: labels.get(chart.id)!,
    updatedAt: chart.updatedAt,
  }));
  const [operation, setOperation] = useState<NameOperation | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const newButton = useRef<HTMLButtonElement>(null);

  if (!song)
    return (
      <NotFoundPage
        title="Song not found on this device"
        action={
          <Link className="button button-secondary" href="/settings">
            Import project
          </Link>
        }
      >
        Import a project or library backup to open this song here.
      </NotFoundPage>
    );

  return (
    <div className="sheet-page song-hub">
      <header className="sheet-head">
        <div className="sheet-identity">
          <ShellMenuButton className="sheet-menu" />
          <SongArt song={song} big />
          <div className="sheet-heading">
            <h1 className="sheet-title" title={song.title}>
              {song.title}
            </h1>
            <p className="sheet-meta">{artistLabel(song.artist)}</p>
          </div>
        </div>
        {current && (
          <Link
            href={`/charts/${current.id}/edit`}
            className="icon-button sheet-icon"
            aria-label={`Back to ${labels.get(current.id)}`}
            title="Back to current chart"
          >
            <ArrowLeft size={18} aria-hidden="true" />
          </Link>
        )}
      </header>
      <div className="song-hub-scroll">
        <div className="song-hub-body">
          <div className="song-hub-title">
            <h2>
              Arrangements <span>{charts.length}</span>
            </h2>
            <div className="song-hub-actions">
              {charts.length > 1 && (
                <CollectionSortControl
                  noun="arrangements"
                  value={order}
                  onChange={setOrder}
                  originalLabel="Creation order"
                />
              )}
              {charts.length > 0 && (
                <Button
                  ref={newButton}
                  kind="primary"
                  className="song-hub-new"
                  onClick={() => setOperation({ kind: 'new' })}
                  aria-label="New arrangement"
                >
                  <Plus size={16} aria-hidden="true" /> New
                </Button>
              )}
            </div>
          </div>
          {charts.length > 1 && (
            <div className="song-hub-main">
              <span className="song-hub-main-label">Main chart</span>
              <MainChartControl song={song} />
            </div>
          )}
          {charts.length ? (
            <div className="arrangement-list">
              {sortedCharts.map((chart) => {
                const name = labels.get(chart.id)!;
                return (
                  <article
                    key={chart.id}
                    className="song-arrangement"
                    aria-label={`${name} arrangement`}
                  >
                    <header className="arrangement-head">
                      <Link href={`/charts/${chart.id}/edit`} className="arrangement-identity">
                        <div className="arrangement-title">
                          <h3>{name}</h3>
                          {chart.id === main?.id && (
                            <span className="arrangement-main">
                              <Crown size={12} aria-hidden="true" />
                              <span className="sr-only">Main chart</span>
                            </span>
                          )}
                          {chart.id === current?.id && (
                            <span className="arrangement-current">
                              <Check size={11} aria-hidden="true" /> Current
                            </span>
                          )}
                        </div>
                        <p className="arrangement-meta">
                          {bpmLabel(chart.content.bpm)}
                          {chart.content.meter ? ` · ${chart.content.meter}` : ''}
                        </p>
                      </Link>
                      <ActionMenu
                        label={`Manage ${name}`}
                        triggerClassName="icon-button arrangement-menu-trigger"
                        groups={[
                          {
                            items: [
                              ...(charts.length > 1 && chart.id !== main?.id
                                ? [
                                    {
                                      label: 'Make main arrangement',
                                      icon: <Crown size={16} aria-hidden="true" />,
                                      onClick: () => {
                                        mutate((current) => {
                                          setMainChart(current, song.id, chart.id);
                                        });
                                        showToast(`${name} is now the main arrangement`);
                                      },
                                    },
                                  ]
                                : []),
                              {
                                label: 'Rename',
                                icon: <Pencil size={16} aria-hidden="true" />,
                                onClick: () => setOperation({ kind: 'rename', chartId: chart.id }),
                              },
                              {
                                label: 'Make a copy',
                                icon: <Copy size={16} aria-hidden="true" />,
                                onClick: () => setOperation({ kind: 'copy', chartId: chart.id }),
                              },
                              {
                                label: 'Download project',
                                icon: <Download size={16} aria-hidden="true" />,
                                onClick: () => {
                                  downloadProjectBackup(library, `${song.title}-${name}`, {
                                    chartId: chart.id,
                                  });
                                  showToast('Project backup downloaded');
                                },
                              },
                              {
                                label: 'Delete arrangement',
                                icon: <Trash2 size={16} aria-hidden="true" />,
                                destructive: true,
                                onClick: () => setDeleting(chart.id),
                              },
                            ],
                          },
                        ]}
                      />
                    </header>
                    <Link href={`/charts/${chart.id}/edit`} className="arrangement-preview-link">
                      <span className="sr-only">Open {name} chart. </span>
                      <ArrangementPreview chart={chart} />
                    </Link>
                  </article>
                );
              })}
            </div>
          ) : (
            <EmptyState
              title="Make an arrangement for this song"
              action={
                <Button
                  ref={newButton}
                  kind="primary"
                  onClick={() => setOperation({ kind: 'new' })}
                >
                  <Plus size={16} aria-hidden="true" /> New arrangement
                </Button>
              }
            >
              Start with a blank chart. Your song stays in the library.
            </EmptyState>
          )}
        </div>
      </div>
      {operation && (
        <ArrangementNameDialog
          key={operation.kind === 'new' ? 'new' : `${operation.kind}:${operation.chartId}`}
          songId={id}
          operation={operation}
          onClose={() => setOperation(null)}
          onSaved={(name) => {
            setOperation(null);
            showToast(`${name} saved`);
          }}
        />
      )}
      {deleting && (
        <DeleteItemDialog
          target={{ kind: 'chart', id: deleting }}
          chartNoun="arrangement"
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            if (deleting === currentId) setCurrentId(null);
            setDeleting(null);
            showToast('Arrangement deleted');
            requestAnimationFrame(() => newButton.current?.focus());
          }}
        />
      )}
    </div>
  );
}

function ArrangementNameDialog({
  songId,
  operation,
  onClose,
  onSaved,
}: {
  songId: string;
  operation: NameOperation;
  onClose: () => void;
  onSaved: (name: string) => void;
}) {
  const { library, mutate } = useWorkspace();
  const target =
    operation.kind === 'new'
      ? undefined
      : library.charts.find((chart) => chart.id === operation.chartId && chart.songId === songId);
  const [name, setName] = useState(() =>
    operation.kind === 'new'
      ? chartsForSong(library.charts, songId).length
        ? `Arrangement ${chartsForSong(library.charts, songId).length + 1}`
        : 'Main chart'
      : operation.kind === 'copy'
        ? `${target?.content.name || 'Arrangement'} copy`.slice(0, 300)
        : target?.content.name || '',
  );
  const [error, setError] = useState('');
  const title =
    operation.kind === 'new'
      ? 'New arrangement'
      : operation.kind === 'copy'
        ? 'Make a copy'
        : 'Rename arrangement';
  return (
    <Modal title={title} onClose={onClose} initialFocus="input">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const value = name.trim();
          if (!value) return;
          try {
            mutate((current) => {
              if (!current.songs.some((song) => song.id === songId))
                throw new Error('This song is no longer available.');
              const stored =
                operation.kind === 'new'
                  ? undefined
                  : current.charts.find(
                      (chart) => chart.id === operation.chartId && chart.songId === songId,
                    );
              if (operation.kind !== 'new' && !stored)
                throw new Error('This arrangement is no longer available.');
              if (operation.kind === 'rename') {
                stored!.content.name = value;
                stored!.automaticName = 'custom';
              } else {
                const chart =
                  operation.kind === 'copy'
                    ? duplicateChart(stored!, value)
                    : newChartForSong(
                        songId,
                        current.charts,
                        undefined,
                        current.looks?.defaultProfile ?? undefined,
                      );
                chart.content.name = value;
                chart.automaticName = 'custom';
                current.charts.unshift(chart);
              }
            });
            onSaved(value);
          } catch (reason) {
            setError(
              reason instanceof Error ? reason.message : 'This arrangement could not be saved.',
            );
          }
        }}
      >
        <Field
          label="Arrangement name"
          hint={
            operation.kind === 'copy'
              ? 'Copies the chart and its lyrics. Future edits stay independent.'
              : undefined
          }
        >
          <input
            value={name}
            maxLength={300}
            required
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => {
              setName(event.target.value);
              setError('');
            }}
          />
        </Field>
        <ErrorMessage>{error}</ErrorMessage>
        <div className="button-row end">
          <Button onClick={onClose}>Cancel</Button>
          <Button kind="primary" type="submit" disabled={!name.trim()}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}
