'use client';

import { AppLink as Link } from './app-link';
import { settingsHref } from '@/lib/settings-catalogue';
import { useAppRouter as useRouter, useAppSearchParams as useSearchParams } from '@/lib/navigation';
import { Suspense, useId, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  ChevronLeft,
  Copy,
  Crown,
  Download,
  Menu,
  Pencil,
  Plus,
  Printer,
  Trash2,
} from 'lucide-react';
import {
  chartDisplayNames,
  chartsForSong,
  mainChart,
  newChartForSong,
  primaryChart,
} from '@/lib/chart-names';
import { duplicateChart, setMainChart } from '@/lib/model-core';
import { sortCollection } from '@/lib/collection-sort';
import { BACKUP_TOO_LARGE, downloadProjectBackup } from '@/lib/backup';
import { artistLabel, bpmLabel } from '@/lib/format';
import { ActionMenu } from './action-menu';
import { ChoiceDrawer } from './choice-drawer';
import { useCollectionSort } from './collection-sort';
import { lazyView } from '@/lib/lazy-view';
import { ArrangementPreview } from './arrangement-preview';
import { NotFoundPage } from './not-found';
import { useShellMenu } from './shell';
import { ListenCover } from './listen-on';
import { useToast } from './toast';
import { EmptyState, ErrorMessage, Field, PillSheet, type PillSheetHandle } from './ui';
import {
  PillAnchorLink,
  PillCell,
  PillDock,
  PillHeroButton,
  PillIconCell,
  PillSortStrip,
  sortLongLabel,
  sortShortLabel,
} from './pill-dock';
import { useWorkspace } from './workspace';
import { usePreferences } from './preferences';

type NameOperation = { kind: 'new' } | { kind: 'rename' | 'copy'; chartId: string };

const DeleteItemDialog = lazyView(() => import('./delete-item').then((m) => m.DeleteItemDialog));

export function SongHub({ id }: { id: string }) {
  const { library, mutate } = useWorkspace();
  const { showToast } = useToast();
  const menu = useShellMenu();
  const router = useRouter();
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
  const [panel, setPanel] = useState<'idle' | 'sort'>('idle');
  const [mainOpen, setMainOpen] = useState(false);
  const newButton = useRef<HTMLButtonElement>(null);

  if (!song)
    return (
      <NotFoundPage
        title="Song not found on this device"
        action={
          <Link className="button button-secondary" href={settingsHref('backup', 'restore')}>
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
          <ListenCover song={song} />
          <div className="sheet-heading">
            <h1 className="sheet-title" title={song.title}>
              {song.title}
            </h1>
            <p className="sheet-meta">{artistLabel(song.artist)}</p>
          </div>
        </div>
      </header>
      <div className="song-hub-scroll">
        <div className="song-hub-body">
          <div className="song-hub-title">
            <h2>
              Arrangements <span>{charts.length}</span>
            </h2>
          </div>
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
                                label: 'Print / Export',
                                icon: <Printer size={16} aria-hidden="true" />,
                                onClick: () =>
                                  router.push(
                                    `/charts/${chart.id}/export?hub=${encodeURIComponent(current?.id ?? '')}`,
                                  ),
                              },
                              {
                                label: 'Download project',
                                icon: <Download size={16} aria-hidden="true" />,
                                onClick: () => {
                                  const downloaded = downloadProjectBackup(
                                    library,
                                    `${song.title}-${name}`,
                                    {
                                      chartId: chart.id,
                                    },
                                  );
                                  if (downloaded) showToast('Project backup downloaded');
                                  else
                                    showToast(BACKUP_TOO_LARGE, { tone: 'notice', duration: 7000 });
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
                      <ArrangementPreview hideSheetMusic={song.hideSheetMusic} chart={chart} />
                    </Link>
                  </article>
                );
              })}
            </div>
          ) : (
            <EmptyState title="Make an arrangement for this song">
              Start with a blank chart from the bottom bar. Your song stays in the library.
            </EmptyState>
          )}
        </div>
      </div>
      <PillDock
        anchor={
          <PillAnchorLink
            href={current ? `/charts/${current.id}/edit` : '/songs'}
            label={current ? `Back to ${labels.get(current.id)}` : 'Back to Songs'}
          >
            <ChevronLeft size={20} aria-hidden="true" />
          </PillAnchorLink>
        }
        activePanel={panel}
        onClosePanel={() => setPanel('idle')}
        backLabel="Close sort"
        idle={
          <>
            <PillIconCell
              label="Open menu"
              divided
              tight
              aria-haspopup="dialog"
              aria-expanded={menu.open}
              onClick={(event) => menu.openMenu(event.currentTarget)}
            >
              <Menu size={17} aria-hidden="true" />
            </PillIconCell>
            {charts.length > 1 ? (
              <PillCell
                kicker="Sort"
                value={sortShortLabel(order, 'Order')}
                icon={<ArrowLeftRight size={13} aria-hidden="true" />}
                flex
                divided
                srHint={`— Sort arrangements: ${sortLongLabel(order, 'Creation order')}`}
                onClick={() => setPanel('sort')}
              />
            ) : (
              <span className="pill-spacer" aria-hidden="true" />
            )}
            {charts.length > 1 && main && (
              <PillCell
                kicker="Main"
                value={labels.get(main.id)}
                icon={<Crown size={12} aria-hidden="true" />}
                flex
                divided
                srHint={`— Change main chart for ${song.title}`}
                aria-haspopup="dialog"
                aria-expanded={mainOpen}
                onClick={() => setMainOpen(true)}
              />
            )}
            <PillHeroButton
              ref={newButton}
              aria-label="New arrangement"
              onClick={() => setOperation({ kind: 'new' })}
            >
              <Plus size={15} aria-hidden="true" />
              New
            </PillHeroButton>
          </>
        }
        panels={[
          {
            id: 'sort',
            content: (
              <PillSortStrip
                noun="arrangements"
                value={order}
                onChange={setOrder}
                originalLabel="Creation order"
                onDone={() => setPanel('idle')}
              />
            ),
          },
        ]}
      />
      {mainOpen && main && (
        <ChoiceDrawer
          title="Main chart"
          groupLabel="Main chart choice"
          hint={`${song.title} · Opens from Songs`}
          value={main.id}
          options={charts.map((chart) => ({
            value: chart.id,
            label: labels.get(chart.id) ?? chart.content.name,
            leading: chart.id === main.id ? <Crown size={16} aria-hidden="true" /> : null,
          }))}
          onSelect={(chartId) => {
            mutate((current) => {
              setMainChart(current, song.id, chartId);
            });
            showToast(`${labels.get(chartId)} is now the main arrangement`);
          }}
          onClose={() => setMainOpen(false)}
        />
      )}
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
        <Suspense fallback={null}>
          <DeleteItemDialog
            target={{ kind: 'chart', id: deleting }}
            chartNoun="arrangement"
            onClose={() => setDeleting(null)}
            onDeleted={() => {
              if (deleting === currentId) setCurrentId(null);
              setDeleting(null);
              showToast('Moved to Recently deleted');
              requestAnimationFrame(() => newButton.current?.focus());
            }}
          />
        </Suspense>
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
  const { prefs } = usePreferences();
  const formId = useId();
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
  const sheetRef = useRef<PillSheetHandle>(null);
  const title =
    operation.kind === 'new'
      ? 'New arrangement'
      : operation.kind === 'copy'
        ? 'Make a copy'
        : 'Rename arrangement';
  return (
    <PillSheet
      sheetRef={sheetRef}
      title={title}
      onClose={onClose}
      closeLabel="Cancel"
      initialFocus="input"
      actions={
        <>
          <span className="pill-sheet-context">{title}</span>
          <PillHeroButton type="submit" form={formId} disabled={!name.trim()}>
            Save
          </PillHeroButton>
        </>
      }
    >
      <form
        id={formId}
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
                if (operation.kind === 'new' && prefs.autoFetchPreview)
                  chart.initialTimingPending = true;
                chart.content.name = value;
                chart.automaticName = 'custom';
                current.charts.unshift(chart);
              }
            });
            sheetRef.current?.close({ bump: true, onAfterClose: () => onSaved(value) });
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
      </form>
    </PillSheet>
  );
}
