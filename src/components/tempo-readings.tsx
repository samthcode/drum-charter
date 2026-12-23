'use client';

import { useMemo } from 'react';
import { applyAutoTimingToChart } from '@/lib/bar-detection';
import { sectionBars } from '@/lib/bar-count';
import type { Chart } from '@/lib/model-core';
import { applyTempoReading, tempoReadings, type TempoReading } from '@/lib/song-tempo';
import { unitName, unitSymbol, writtenUnit } from '@/lib/tempo-unit';
import styles from './tempo-controls.module.css';

/** What a chart's counts add up to after a tempo edit, tried on a copy. Null with no counts. */
export function barsAfter(chart: Chart, duration: number | null, edit: (chart: Chart) => void) {
  const trial = structuredClone(chart);
  edit(trial);
  applyAutoTimingToChart(trial, { duration, spotGaps: false });
  const counts = trial.content.sections.filter((s) => !s.candidate && !s.cue).map(sectionBars);
  const total = counts.reduce<number>((sum, bars) => sum + (bars ?? 0), 0);
  if (!total) return null;
  return counts.includes(null) ? `${total}+ bars` : total === 1 ? '1 bar' : `${total} bars`;
}

/** The other beats this chart's tempo could count, each with what it would do to the bars. */
export function TempoReadings({
  chart,
  duration,
  onReading,
}: {
  chart: Chart;
  duration: number | null;
  onReading: (reading: TempoReading) => void;
}) {
  const { meter, tempoUnit } = chart.content;
  const unit = tempoUnit ?? writtenUnit(meter);
  const readings = useMemo(
    () =>
      tempoReadings(chart.content).map((reading) => ({
        ...reading,
        effect: reading.sameSpeed
          ? 'same speed'
          : barsAfter(chart, duration, (trial) => applyTempoReading(trial.content, reading)),
      })),
    [chart, duration],
  );
  if (!unit || !readings.length) return null;
  return (
    <div className={styles.readings} role="group" aria-label="What the tempo counts">
      <span>
        {meter} counted in {unitName(unit)}s
      </span>
      <div>
        {readings.map((reading) => (
          <button
            key={`${reading.unit}-${reading.bpm}`}
            type="button"
            aria-label={[`Use ${unitName(reading.unit)} = ${reading.bpm}`, reading.effect]
              .filter(Boolean)
              .join(', ')}
            onClick={() => onReading(reading)}
          >
            {unitSymbol(reading.unit)} = {reading.bpm}
            {reading.effect && <small>{reading.effect}</small>}
          </button>
        ))}
      </div>
    </div>
  );
}
