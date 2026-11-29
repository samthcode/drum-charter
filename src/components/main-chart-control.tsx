'use client';

import { useState } from 'react';
import { Check, Crown } from 'lucide-react';
import { chartDisplayNames, chartsForSong, mainChart } from '@/lib/chart-names';
import type { Song } from '@/lib/model';
import { Drawer } from './ui';
import { useWorkspace } from './workspace';

/** A song shortcut preference; choosing one does not edit any working chart. */
export function MainChartControl({ song }: { song: Song }) {
  const { library, mutate } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const charts = chartsForSong(library.charts, song.id);
  const main = mainChart(library.charts, song);
  const names = chartDisplayNames(library.charts);
  if (!main || charts.length < 2) return null;
  return (
    <>
      <button
        type="button"
        className="main-chart-control"
        aria-label={`${names.get(main.id)}. Change main chart for ${song.title}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <Crown size={14} aria-hidden="true" />
        <span>{names.get(main.id)}</span>
      </button>
      <span className="sr-only" role="status">
        {notice}
      </span>
      {open && (
        <Drawer
          title="Main chart"
          onClose={() => setOpen(false)}
          initialFocus="[aria-pressed='true']"
        >
          <p className="muted small main-chart-hint">{song.title} · Opens from Songs</p>
          <div className="main-chart-choices" role="group" aria-label="Main chart choice">
            {charts.map((chart) => (
              <button
                key={chart.id}
                type="button"
                className="main-chart-choice"
                aria-pressed={chart.id === main.id}
                onClick={() => {
                  mutate((current) => {
                    const stored = current.songs.find((item) => item.id === song.id);
                    if (
                      stored &&
                      current.charts.some((item) => item.id === chart.id && item.songId === song.id)
                    )
                      stored.mainChartId = chart.id;
                  });
                  setNotice(`${names.get(chart.id)} is now the main chart for ${song.title}.`);
                  setOpen(false);
                }}
              >
                <span className="main-chart-choice-mark">
                  {chart.id === main.id && <Crown size={16} aria-hidden="true" />}
                </span>
                <span>{names.get(chart.id)}</span>
                {chart.id === main.id && <Check size={16} aria-hidden="true" />}
              </button>
            ))}
          </div>
        </Drawer>
      )}
    </>
  );
}
