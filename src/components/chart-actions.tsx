'use client';

import { useId, useRef, useState, type ReactNode } from 'react';
import { useAppRouter as useRouter } from '@/lib/navigation';
import { Crown, Download, Layers, Pencil, Play, Trash2 } from 'lucide-react';
import { chartDisplayNames, chartsForSong, mainChart, songHubHref } from '@/lib/chart-names';
import { bpmLabel } from '@/lib/format';
import { setMainChart, validMeter, type Chart } from '@/lib/model-core';
import { useToast } from './toast';
import { Field, PillSheet, type PillSheetHandle } from './ui';
import { PillHeroButton } from './pill-dock';
import { useWorkspace } from './workspace';
import { LyricSizeSlider } from './lyric-size-slider';

export type ChartActionGroup = {
  label: string;
  items: { label: string; icon?: ReactNode; value?: ReactNode; onClick: () => void }[];
};

/**
 * Upward-morphing More sheet for Chart/Lyrics sheets, replacing the top-right
 * ActionMenu popover and its standalone Modal sub-dialogs.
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
  const charts = chartsForSong(library.charts, chart.songId);
  const song = library.songs.find((item) => item.id === chart.songId);
  const main = song ? mainChart(library.charts, song) : undefined;
  const chartName = chartDisplayNames(library.charts).get(chart.id) ?? chart.content.name;
  const [detail, setDetail] = useState<'meter' | 'lyrics' | 'song' | null>(null);
  const [draft, setDraft] = useState('');
  const [titleDraft, setTitleDraft] = useState('');
  const [artistDraft, setArtistDraft] = useState('');
  const meterFormId = useId();
  const lyricsFormId = useId();
  const songFormId = useId();
  const detailSheetRef = useRef<PillSheetHandle>(null);
  const valid = validMeter(draft);

  function openDetail(value: 'meter' | 'lyrics' | 'song') {
    onClose();
    if (value === 'song') {
      setTitleDraft(song?.title ?? songTitle);
      setArtistDraft(song?.artist ?? '');
    } else {
      setDraft(value === 'lyrics' ? String(chart.content.lyricSize ?? 18) : chart.content.meter);
    }
    setDetail(value);
  }

  const sheetGroups: {
    label: string;
    items: {
      label: string;
      icon?: ReactNode;
      value?: ReactNode;
      destructive?: boolean;
      onClick: () => void;
    }[];
  }[] = [
    {
      label: 'Song',
      items: [
        {
          label: 'Tempo & preview',
          icon: <Play size={15} aria-hidden="true" />,
          value: bpmLabel(chart.content.bpm, 'Not set'),
          onClick: () => {
            onClose();
            onPreviewOpen();
          },
        },
        {
          label: 'Lyric text size',
          value: `${chart.content.lyricSize ?? 18}px`,
          onClick: () => openDetail('lyrics'),
        },
        {
          label: 'Time signature',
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
    ...groups
      .filter((group) => group.items.length > 0)
      .map((group) => ({
        label: group.label,
        items: group.items.map((item) => ({
          label: item.label,
          icon: item.icon,
          value: item.value,
          onClick: () => {
            onClose();
            item.onClick();
          },
        })),
      })),
    {
      label: 'Arrangements',
      items: [
        ...(charts.length > 1 && chart.id !== main?.id
          ? [
              {
                label: 'Make main arrangement',
                icon: <Crown size={16} aria-hidden="true" />,
                onClick: () => {
                  onClose();
                  mutate((current) => {
                    setMainChart(current, chart.songId, chart.id);
                  });
                  showToast(`${chartName} is now the main arrangement`);
                },
              },
            ]
          : []),
        {
          label: 'Browse arrangements',
          icon: <Layers size={16} aria-hidden="true" />,
          value: charts.length,
          onClick: () => {
            onClose();
            router.push(songHubHref(chart.songId, chart.id));
          },
        },
      ],
    },
    {
      label: 'Project',
      items: [
        {
          label: 'Download project',
          icon: <Download size={16} aria-hidden="true" />,
          onClick: () => {
            onClose();
            onDownload();
          },
        },
        {
          label: 'Delete chart',
          icon: <Trash2 size={16} aria-hidden="true" />,
          destructive: true,
          onClick: () => {
            onClose();
            onDelete();
          },
        },
      ],
    },
  ];

  return (
    <>
      {open && (
        <PillSheet
          title={songTitle}
          subtitle={charts.length > 1 ? chartName : 'Chart options'}
          ariaLabel="More chart actions"
          onClose={onClose}
          initialFocus=".pill-sheet-item"
        >
          <div className="pill-sheet-list">
            {sheetGroups.map((group) => (
              <div key={group.label} role="group" aria-label={group.label}>
                <p className="pill-sheet-group-label">{group.label}</p>
                {group.items.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    className={`pill-sheet-item ${item.destructive ? 'destructive' : ''}`}
                    onClick={item.onClick}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                    {item.value !== undefined && (
                      <span className="pill-sheet-item-value">{item.value}</span>
                    )}
                  </button>
                ))}
              </div>
            ))}
          </div>
        </PillSheet>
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
