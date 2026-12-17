'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useAppRouter as useRouter } from '@/lib/navigation';
import {
  AudioLines,
  ChevronLeft,
  ChevronRight,
  Crown,
  Download,
  Headphones,
  Layers,
  Metronome,
  Pencil,
  Printer,
  Trash2,
  Type,
} from 'lucide-react';
import { chartDisplayNames, chartsForSong, mainChart, songHubHref } from '@/lib/chart-names';
import { bpmLabel } from '@/lib/format';
import { setMainChart, validMeter, type Chart } from '@/lib/model-core';
import { useToast } from './toast';
import { Field, PillSheet, type PillSheetHandle } from './ui';
import { PillHeroButton } from './pill-dock';
import {
  partitionChartActions,
  type ActionGroup,
  type ActionPlacement,
} from '@/lib/chart-action-pages';
import { useWorkspace } from './workspace';
import { LyricSizeSlider } from './lyric-size-slider';
import { ListenSheet } from './listen-on';
import { usePreferences } from './preferences';
import { LISTEN_PROVIDER_NAMES } from '@/lib/listen';

export type ChartActionItem = {
  label: string;
  icon?: ReactNode;
  /** Trailing value on a row; a tile shows it as its caption. */
  value?: ReactNode;
  destructive?: boolean;
  /** Shorter visible tile text; `label` stays the accessible name. */
  tileLabel?: string;
  /** Opt into page 1 (see `partitionChartActions`); otherwise the item stays on page 2. */
  placement?: ActionPlacement;
  onClick: () => void;
};

export type ChartActionGroup = ActionGroup<ChartActionItem>;

/** One More-menu row; rows without an icon keep their label aligned with the rest. */
function ChartActionRow({ item, className = '' }: { item: ChartActionItem; className?: string }) {
  return (
    <button
      type="button"
      className={`pill-sheet-item ${item.destructive ? 'destructive' : ''} ${className}`}
      onClick={item.onClick}
    >
      {item.icon ?? <span className="pill-sheet-item-icon-gap" aria-hidden="true" />}
      <span>{item.label}</span>
      {item.value !== undefined && <span className="pill-sheet-item-value">{item.value}</span>}
    </button>
  );
}

/**
 * Two-sheet upward-morphing More menu for Chart/Lyrics sheets:
 * Sheet 1 holds quick tiles + common actions ending in "More options ›";
 * Sheet 2 holds the remaining grouped actions with "Delete chart" last,
 * morphing height on the B2 open spring.
 */
export function ChartActionsSheet({
  open,
  onClose,
  chart,
  songTitle,
  onDownload,
  onDelete,
  onMeterChange,
  onLyricSizeChange,
  onPreviewOpen,
  groups,
}: {
  open: boolean;
  onClose: () => void;
  chart: Chart;
  songTitle: string;
  onDownload: () => void;
  onDelete: () => void;
  onMeterChange: (value: string) => void;
  onLyricSizeChange: (value: number) => void;
  onPreviewOpen: () => void;
  groups: ChartActionGroup[];
}) {
  const router = useRouter();
  const { library, mutate } = useWorkspace();
  const { showToast } = useToast();
  const { prefs } = usePreferences();
  const [listenOpen, setListenOpen] = useState(false);
  const charts = chartsForSong(library.charts, chart.songId);
  const song = library.songs.find((item) => item.id === chart.songId);
  const main = song ? mainChart(library.charts, song) : undefined;
  const chartName = chartDisplayNames(library.charts).get(chart.id) ?? chart.content.name;
  const [page, setPage] = useState<'main' | 'more'>('main');
  const pageRef = useRef<HTMLDivElement>(null);
  const pageFocusPendingRef = useRef(false);
  const [detail, setDetail] = useState<'meter' | 'lyrics' | 'song' | null>(null);
  const [draft, setDraft] = useState('');
  const [titleDraft, setTitleDraft] = useState('');
  const [artistDraft, setArtistDraft] = useState('');
  const meterFormId = useId();
  const lyricsFormId = useId();
  const songFormId = useId();
  const tileIdBase = useId();
  const detailSheetRef = useRef<PillSheetHandle>(null);
  const valid = validMeter(draft);

  // The tapped row unmounts with its page, so move focus into the page that replaced it.
  function goToPage(next: 'main' | 'more') {
    pageFocusPendingRef.current = true;
    setPage(next);
  }
  useEffect(() => {
    if (!pageFocusPendingRef.current) return;
    pageFocusPendingRef.current = false;
    const target = pageRef.current?.querySelector<HTMLElement>(
      page === 'more' ? '.pill-sheet-item' : '.chart-actions-more-row',
    );
    target?.focus({ preventScroll: true });
  }, [page]);

  function closeMenu() {
    setPage('main');
    onClose();
  }

  function openDetail(value: 'meter' | 'lyrics' | 'song') {
    closeMenu();
    if (value === 'song') {
      setTitleDraft(song?.title ?? songTitle);
      setArtistDraft(song?.artist ?? '');
    } else {
      setDraft(value === 'lyrics' ? String(chart.content.lyricSize ?? 18) : chart.content.meter);
    }
    setDetail(value);
  }

  function wrapClose(fn: () => void) {
    return () => {
      closeMenu();
      fn();
    };
  }

  // Page 1: the Tempo tile, one more tile and the short common list; page 2: the rest.
  const pages = partitionChartActions(
    groups.map((group) => ({
      label: group.label,
      items: group.items.map((item) => ({ ...item, onClick: wrapClose(item.onClick) })),
    })),
    1,
  );
  const remainingGroups = pages.groups;
  const quickTiles: ChartActionItem[] = [
    {
      label: 'Tempo & preview',
      tileLabel: 'Tempo',
      value: bpmLabel(chart.content.bpm, 'Not set'),
      icon: <AudioLines size={15} aria-hidden="true" />,
      onClick: wrapClose(onPreviewOpen),
    },
    ...pages.tiles,
  ];
  const primaryItems: ChartActionItem[] = [
    // A tile request that did not get a tile becomes a plain row; its caption is tile-only.
    ...pages.primary
      .filter((item) => item.placement === 'tile')
      .map((item) => ({ ...item, value: undefined })),
    {
      label: 'Lyric text size',
      icon: <Type size={15} aria-hidden="true" />,
      value: `${chart.content.lyricSize ?? 18}px`,
      onClick: () => openDetail('lyrics'),
    },
    ...pages.primary.filter((item) => item.placement !== 'tile'),
    ...(song
      ? [
          {
            label: 'Listen on…',
            icon: <Headphones size={15} aria-hidden="true" />,
            value: LISTEN_PROVIDER_NAMES[prefs.listenProvider],
            onClick: wrapClose(() => setListenOpen(true)),
          },
        ]
      : []),
    {
      label: 'Browse arrangements',
      icon: <Layers size={15} aria-hidden="true" />,
      value: charts.length,
      onClick: wrapClose(() => router.push(songHubHref(chart.songId, chart.id))),
    },
  ];

  // Sheet 2: remaining actions grouped, with Delete chart last.
  const secondaryGroups: ChartActionGroup[] = [
    {
      label: 'Song',
      items: [
        {
          label: 'Time signature',
          icon: <Metronome size={15} aria-hidden="true" />,
          value: chart.content.meter || 'Not set',
          onClick: () => openDetail('meter'),
        },
        {
          label: 'Song title & artist',
          icon: <Pencil size={15} aria-hidden="true" />,
          onClick: () => openDetail('song'),
        },
      ],
    },
    ...remainingGroups,
    ...(charts.length > 1 && chart.id !== main?.id
      ? [
          {
            label: 'Arrangements',
            items: [
              {
                label: 'Make main arrangement',
                icon: <Crown size={15} aria-hidden="true" />,
                onClick: wrapClose(() => {
                  mutate((current) => {
                    setMainChart(current, chart.songId, chart.id);
                  });
                  showToast(`${chartName} is now the main arrangement`);
                }),
              },
            ],
          },
        ]
      : []),
    {
      label: 'Project',
      items: [
        {
          label: 'Print / Export',
          icon: <Printer size={15} aria-hidden="true" />,
          onClick: wrapClose(() => router.push(`/charts/${chart.id}/export`)),
        },
        {
          label: 'Download project',
          icon: <Download size={15} aria-hidden="true" />,
          onClick: wrapClose(onDownload),
        },
        {
          label: 'Delete chart',
          icon: <Trash2 size={15} aria-hidden="true" />,
          destructive: true,
          onClick: wrapClose(onDelete),
        },
      ],
    },
  ];

  return (
    <>
      {open && (
        <PillSheet
          // Each page is its own sheet, so moving between them is the shared sheet morph.
          key={page}
          title={songTitle}
          subtitle={
            page === 'more' ? 'More options' : charts.length > 1 ? chartName : 'Chart options'
          }
          ariaLabel="More chart actions"
          onClose={closeMenu}
          initialFocus=".chart-actions-tile, .pill-sheet-item"
          actions={
            page === 'more' ? (
              <button
                type="button"
                className="pill-sheet-back-btn"
                onClick={() => goToPage('main')}
              >
                <ChevronLeft size={16} aria-hidden="true" />
                <span>Back</span>
              </button>
            ) : undefined
          }
        >
          {page === 'main' ? (
            <div ref={pageRef} className="chart-actions-sheet-main">
              {quickTiles.length > 0 && (
                <div className="chart-actions-tiles" role="group" aria-label="Quick actions">
                  {quickTiles.map((tile, index) => (
                    <button
                      key={tile.label}
                      type="button"
                      className="chart-actions-tile"
                      aria-label={tile.label}
                      aria-describedby={`${tileIdBase}-${index}`}
                      onClick={tile.onClick}
                    >
                      <span className="chart-actions-tile-icon">{tile.icon}</span>
                      <span className="chart-actions-tile-copy">
                        <strong>{tile.tileLabel ?? tile.label}</strong>
                        <small id={`${tileIdBase}-${index}`}>{tile.value}</small>
                      </span>
                    </button>
                  ))}
                </div>
              )}
              <div className="pill-sheet-list chart-actions-primary">
                {primaryItems.map((item) => (
                  <ChartActionRow key={item.label} item={item} />
                ))}
                <button
                  type="button"
                  className="pill-sheet-item chart-actions-more-row"
                  onClick={() => goToPage('more')}
                >
                  <span>More options</span>
                  <ChevronRight
                    size={16}
                    className="chart-actions-more-chevron"
                    aria-hidden="true"
                  />
                </button>
              </div>
            </div>
          ) : (
            <div ref={pageRef} className="pill-sheet-list">
              {secondaryGroups.map((group) => (
                <div key={group.label} role="group" aria-label={group.label}>
                  <p className="pill-sheet-group-label">{group.label}</p>
                  {group.items.map((item) => (
                    <ChartActionRow key={item.label} item={item} />
                  ))}
                </div>
              ))}
            </div>
          )}
        </PillSheet>
      )}
      {listenOpen && song && (
        <ListenSheet
          song={song}
          bpm={chart.content.bpm}
          meter={chart.content.meter}
          onClose={() => setListenOpen(false)}
        />
      )}
      {detail === 'lyrics' && (
        <PillSheet
          sheetRef={detailSheetRef}
          title="Lyric text size"
          onClose={() => setDetail(null)}
          closeLabel="Cancel"
          initialFocus="input"
          actions={
            <>
              <span className="pill-sheet-context">{draft}px</span>
              <PillHeroButton type="submit" form={lyricsFormId}>
                Save
              </PillHeroButton>
            </>
          }
        >
          <form
            id={lyricsFormId}
            onSubmit={(event) => {
              event.preventDefault();
              onLyricSizeChange(Number(draft));
              detailSheetRef.current?.close({ bump: true });
            }}
          >
            <LyricSizeSlider value={Number(draft)} onChange={(value) => setDraft(String(value))} />
            <p className="lyric-size-sample" style={{ fontSize: `${draft}px` }}>
              {chart.source.lines[0]?.text || 'Lyric text size'}
            </p>
          </form>
        </PillSheet>
      )}
      {detail === 'meter' && (
        <PillSheet
          sheetRef={detailSheetRef}
          title="Time signature"
          onClose={() => setDetail(null)}
          closeLabel="Cancel"
          initialFocus="input"
          actions={
            <>
              <span className="pill-sheet-context">{draft || 'Unset'}</span>
              <PillHeroButton type="submit" form={meterFormId} disabled={!valid}>
                Save
              </PillHeroButton>
            </>
          }
        >
          <form
            id={meterFormId}
            onSubmit={(event) => {
              event.preventDefault();
              if (!valid) return;
              onMeterChange(draft);
              detailSheetRef.current?.close({ bump: true });
            }}
          >
            <Field label="Time signature" hint="For example, 4/4 or 6/8. Leave empty to clear.">
              <input
                value={draft}
                maxLength={12}
                placeholder="4/4"
                aria-invalid={!valid}
                onChange={(event) => setDraft(event.target.value)}
              />
            </Field>
          </form>
        </PillSheet>
      )}
      {detail === 'song' && (
        <PillSheet
          sheetRef={detailSheetRef}
          title="Song details"
          onClose={() => setDetail(null)}
          closeLabel="Cancel"
          initialFocus="input"
          actions={
            <PillHeroButton type="submit" form={songFormId} disabled={!titleDraft.trim()}>
              Save
            </PillHeroButton>
          }
        >
          <form
            id={songFormId}
            onSubmit={(event) => {
              event.preventDefault();
              const nextTitle = titleDraft.trim();
              if (!nextTitle) return;
              mutate((lib) => {
                const stored = lib.songs.find((item) => item.id === chart.songId);
                if (!stored) return;
                stored.title = nextTitle;
                stored.artist = artistDraft.trim();
              });
              detailSheetRef.current?.close({ bump: true });
              showToast('Song updated');
            }}
          >
            <Field label="Song title">
              <input
                required
                maxLength={300}
                value={titleDraft}
                onChange={(event) => setTitleDraft(event.target.value)}
              />
            </Field>
            <Field label="Artist">
              <input
                maxLength={300}
                placeholder="Artist name"
                value={artistDraft}
                onChange={(event) => setArtistDraft(event.target.value)}
              />
            </Field>
          </form>
        </PillSheet>
      )}
    </>
  );
}
