import { expect, it } from 'vitest';
import { closeHistory, openHistory, readHistory, writeHistory } from './chart-history';
import { newChart } from './model-core';

it('carries undo from one editor of a chart to the next, until something else edits it', () => {
  const chart = newChart('song');
  const before = structuredClone(chart);
  openHistory(chart.id, chart);
  writeHistory(chart.id, { past: [before], future: [] });
  // Cut mounts before Chart has gone.
  openHistory(chart.id, chart);
  closeHistory(chart.id, chart);
  expect(readHistory(chart.id).past).toEqual([before]);

  closeHistory(chart.id, chart);
  const viewed = { ...chart, view: 'lyrics' as const, updatedAt: 'later' };
  openHistory(chart.id, viewed);
  expect(readHistory(chart.id).past).toHaveLength(1);

  closeHistory(chart.id, viewed);
  openHistory(chart.id, { ...viewed, content: { ...viewed.content, name: 'Renamed' } });
  expect(readHistory(chart.id).past).toEqual([]);
});
