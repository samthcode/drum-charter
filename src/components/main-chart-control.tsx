'use client';

import { useState } from 'react';
import { Crown } from 'lucide-react';
import { chartDisplayNames, chartsForSong, mainChart } from '@/lib/chart-names';
import { setMainChart, type Song } from '@/lib/model';
import { ChoiceDrawer } from './choice-drawer';
import { useToast } from './toast';
import { useWorkspace } from './workspace';

/** A song shortcut preference; choosing one does not edit any working chart. */
export function MainChartControl({ song }: { song: Song }) {
  const { library, mutate } = useWorkspace();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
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
      {open && (
        <ChoiceDrawer
          title="Main chart"
          groupLabel="Main chart choice"
          hint={`${song.title} · Opens from Songs`}
          value={main.id}
          options={charts.map((chart) => ({
            value: chart.id,
            label: names.get(chart.id) ?? chart.content.name,
            leading: chart.id === main.id ? <Crown size={16} aria-hidden="true" /> : null,
          }))}
          onSelect={(chartId) => {
            mutate((current) => {
              setMainChart(current, song.id, chartId);
            });
            showToast(`${names.get(chartId)} is now the main arrangement`);
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
