'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId } from 'react';
import { ArrowLeft } from 'lucide-react';
import type { Chart } from '@/lib/model';
import { chartDisplayNames, chartsForSong } from '@/lib/chart-names';
import { useWorkspace } from './workspace';
import { Select } from './select';
import styles from './chart-navigation.module.css';

export function ChartNavigation({
  chart,
  view = 'edit',
}: {
  chart: Chart;
  view?: 'edit' | 'export';
}) {
  const { library } = useWorkspace();
  const charts = library.charts.filter((item) => item.songId === chart.songId);
  return (
    <nav className={`no-print ${styles.navigation}`} aria-label="Song charts">
      <ChartBackLink chart={chart} />
      {charts.length > 1 && (
        <div className={styles.picker}>
          <ChartPicker chart={chart} view={view} />
        </div>
      )}
    </nav>
  );
}

export function ChartBackLink({ chart, iconOnly = false }: { chart: Chart; iconOnly?: boolean }) {
  const { library } = useWorkspace();
  const hasVariants = library.charts.filter((item) => item.songId === chart.songId).length > 1;
  const label = hasVariants ? 'Back to song' : 'Back to library';
  return (
    <Link
      className={`back-link ${iconOnly ? styles.backIcon : ''}`}
      href={hasVariants ? `/songs/${chart.songId}` : '/'}
      aria-label={label}
      title={label}
    >
      <ArrowLeft size={16} aria-hidden="true" />
      {!iconOnly && label}
    </Link>
  );
}

export function ChartPicker({ chart, view = 'edit' }: { chart: Chart; view?: 'edit' | 'export' }) {
  const { library } = useWorkspace();
  const router = useRouter();
  const id = useId();
  const charts = chartsForSong(library.charts, chart.songId);
  const labels = chartDisplayNames(library.charts);
  return (
    <>
      <label className="sr-only" htmlFor={id}>
        Chart
      </label>
      <Select
        id={id}
        value={chart.id}
        className={styles.trigger}
        options={charts.map((item) => ({ value: item.id, label: labels.get(item.id)! }))}
        onValueChange={(value) => {
          if (value !== chart.id && charts.some((item) => item.id === value))
            router.push(`/charts/${value}/${view}`);
        }}
      />
    </>
  );
}
