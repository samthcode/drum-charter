'use client';

import { useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Crown, Download, Layers, Play, Trash2 } from 'lucide-react';
import { chartDisplayNames, chartsForSong, mainChart, songHubHref } from '@/lib/chart-names';
import { bpmLabel } from '@/lib/format';
import { setMainChart, validMeter, type Chart } from '@/lib/model';
import { ActionMenu, type ActionMenuGroup } from './action-menu';
import { useToast } from './toast';
import { Button, Field, Modal } from './ui';
import { useWorkspace } from './workspace';
import { LyricSizeSlider } from './lyric-size';

type ActionGroup = {
  label: string;
  items: { label: string; icon?: ReactNode; onClick: () => void }[];
};

export function ChartActions({
  chart,
  onDownload,
  onDelete,
  onMeterChange,
  onLyricSizeChange,
  onPreviewOpen,
  groups,
}: {
  chart: Chart;
  onDownload: () => void;
  onDelete: () => void;
  onMeterChange: (value: string) => void;
  onLyricSizeChange: (value: number) => void;
  onPreviewOpen: () => void;
  groups: ActionGroup[];
}) {
  const router = useRouter();
  const { library, mutate } = useWorkspace();
  const { showToast } = useToast();
  const triggerEl = useRef<HTMLButtonElement | null>(null);
  const charts = chartsForSong(library.charts, chart.songId);
  const song = library.songs.find((item) => item.id === chart.songId);
  const main = song ? mainChart(library.charts, song) : undefined;
  const chartName = chartDisplayNames(library.charts).get(chart.id) ?? chart.content.name;
  const [detail, setDetail] = useState<'meter' | 'lyrics' | null>(null);
  const [draft, setDraft] = useState('');
  const valid = validMeter(draft);

  function closeDetail() {
    setDetail(null);
    triggerEl.current?.focus();
  }
  function openDetail(value: 'meter' | 'lyrics') {
    setDraft(value === 'lyrics' ? String(chart.content.lyricSize ?? 18) : chart.content.meter);
    setDetail(value);
  }

  const menuGroups: ActionMenuGroup[] = [
    {
      label: 'Song',
      items: [
        {
          label: 'Tempo & preview',
          icon: <Play size={15} aria-hidden="true" />,
          value: bpmLabel(chart.content.bpm, 'Not set'),
          onClick: onPreviewOpen,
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
      ],
    },
    ...groups.map((group) => ({
      label: group.label,
      items: group.items.map((item) => ({
        label: item.label,
        icon: item.icon,
        onClick: item.onClick,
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
          restoreFocus: false,
          onClick: () => router.push(songHubHref(chart.songId, chart.id)),
        },
      ],
    },
    {
      label: 'Project',
      items: [
        {
          label: 'Download project',
          icon: <Download size={16} aria-hidden="true" />,
          onClick: onDownload,
        },
        {
          label: 'Delete chart',
          icon: <Trash2 size={16} aria-hidden="true" />,
          destructive: true,
          onClick: onDelete,
        },
      ],
    },
  ];

  return (
    <div className="chart-actions">
      <ActionMenu
        label="More chart actions"
        groups={menuGroups}
        triggerClassName="icon-button sheet-icon"
        panelClassName="chart-actions-panel"
        minWidth={240}
        iconSize={18}
        triggerRef={(node) => {
          triggerEl.current = node;
        }}
      />
      {detail === 'lyrics' && (
        <Modal title="Lyric text size" onClose={closeDetail} initialFocus="input">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              onLyricSizeChange(Number(draft));
              closeDetail();
            }}
          >
            <LyricSizeSlider value={Number(draft)} onChange={(value) => setDraft(String(value))} />
            <p className="lyric-size-sample" style={{ fontSize: `${draft}px` }}>
              {chart.source.lines[0]?.text || 'Lyric text size'}
            </p>
            <div className="button-row end">
              <Button onClick={closeDetail}>Cancel</Button>
              <Button type="submit" kind="primary">
                Save
              </Button>
            </div>
          </form>
        </Modal>
      )}
      {detail === 'meter' && (
        <Modal title="Time signature" onClose={closeDetail} initialFocus="input">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!valid) return;
              onMeterChange(draft);
              closeDetail();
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
            <div className="button-row end">
              <Button onClick={closeDetail}>Cancel</Button>
              <Button type="submit" kind="primary" disabled={!valid}>
                Save
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
