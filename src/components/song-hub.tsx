'use client';

import { AppLink as Link } from './app-link';
import { settingsHref } from '@/lib/settings-catalogue';
import {
  openedFrom,
  useAppRouter as useRouter,
  useAppSearchParams as useSearchParams,
} from '@/lib/navigation';
import { Suspense, useRef, useState } from 'react';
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
import { chartDisplayNames, chartsForSong, mainChart, primaryChart } from '@/lib/chart-names';
import { setMainChart } from '@/lib/model-core';
import { sortCollection } from '@/lib/collection-sort';
import { downloadProjectBackup } from '@/lib/backup';
import { dayLabel } from '@/lib/dates';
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
import { useBackupCheck } from './use-backup-check';
import { EmptyState } from './ui';
import { NewArrangementSheet, RenameArrangementSheet } from './arrangement-sheet';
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

type Operation = { kind: 'new'; copyOf?: string } | { kind: 'rename'; chartId: string };

const DeleteItemDialog = lazyView(() => import('./delete-item').then((m) => m.DeleteItemDialog));

export function SongHub({ id }: { id: string }) {
  const { library, mutate } = useWorkspace();
  const { showToast } = useToast();
  const { reportBackup } = useBackupCheck();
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
  /** Songs or the setlist this was opened from, to go back to where the drummer was in it. */
  const [list] = useState(() => {
    const from = openedFrom();
    return from && /^\/(songs|setlists\/[^/]+)(\?|$)/.test(from) ? from : null;
  });
  const labels = chartDisplayNames(library.charts);
  const [order, setOrder] = useCollectionSort('arrangements', 'original');
  const sortedCharts = sortCollection(charts, order, (chart) => ({
    name: labels.get(chart.id)!,
    updatedAt: chart.updatedAt,
  }));
  const [operation, setOperation] = useState<Operation | null>(null);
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
                              <span className="sr-only">Main arrangement</span>
                            </span>
                          )}
                          {chart.id === current?.id && (
                            <span className="arrangement-current">
                              <Check size={11} aria-hidden="true" /> Current
                            </span>
                          )}
                        </div>
                        <p className="arrangement-meta">
                          {bpmLabel(chart.content, 'No tempo')}
                          {chart.content.meter ? ` · ${chart.content.meter}` : ''}
                          {` · Edited ${dayLabel(chart.updatedAt)}`}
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
                                onClick: () => setOperation({ kind: 'new', copyOf: chart.id }),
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
                                  void reportBackup(
                                    downloadProjectBackup(library, `${song.title}-${name}`, {
                                      chartIds: [chart.id],
                                    }),
                                    'Project backup downloaded',
                                  );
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
            href={list ?? (current ? `/charts/${current.id}/edit` : '/songs')}
            label={
              list?.startsWith('/setlists')
                ? 'Back to setlist'
                : current && !list
                  ? `Back to ${labels.get(current.id)}`
                  : 'Back to Songs'
            }
            onClick={(event) => {
              if (!list || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              router.back();
            }}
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
                srHint={`— Change the main arrangement of ${song.title}`}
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
          title="Main arrangement"
          groupLabel="Main arrangement choice"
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
      {operation?.kind === 'new' && (
        <NewArrangementSheet
          songId={id}
          copyOf={operation.copyOf}
          onClose={() => setOperation(null)}
        />
      )}
      {operation?.kind === 'rename' && (
        <RenameArrangementSheet
          chartId={operation.chartId}
          onClose={() => setOperation(null)}
          onSaved={(name) => showToast(`${name} saved`)}
        />
      )}
      {deleting && (
        <Suspense fallback={null}>
          <DeleteItemDialog
            target={{ kind: 'chart', id: deleting }}
            onClose={() => setDeleting(null)}
            onDeleted={(undo) => {
              if (deleting === currentId) setCurrentId(null);
              setDeleting(null);
              showToast('Moved to Recently deleted', { action: { label: 'Undo', onClick: undo } });
              requestAnimationFrame(() => newButton.current?.focus());
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
