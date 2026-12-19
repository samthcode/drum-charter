import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { newChart, newSection, type Chart } from '@/lib/model-core';
import { TimingInspector } from './timing-inspector';

vi.mock('./preferences', () => ({
  usePreferences: () => ({ prefs: { sectionNumbering: 'auto' } }),
}));

function inspect(chart: Chart) {
  return renderToStaticMarkup(
    createElement(TimingInspector, { chart, duration: 16.4, onClose: vi.fn() }),
  );
}

it('distinguishes an estimate from the manual count without changing the chart', () => {
  const chart = newChart('song');
  chart.content.bpm = 120;
  chart.source.lines = [0, 3.5].map((time, i) => ({
    id: String(i),
    text: 'Line',
    time,
    stanza: 0,
  }));
  const verse = newSection('Verse', 'verse', chart.source.lines);
  verse.bars = 6;
  chart.content.sections = [verse];
  const before = structuredClone(chart);
  const html = inspect(chart);
  expect(html).toContain('8.20 → 8');
  expect(html).toContain('6 · manual');
  expect(chart).toEqual(before);
});

it('leaves timing and detection confidence out of an untimed manual chart', () => {
  const chart = newChart('song');
  chart.content.sections = [newSection('Intro', 'intro')];
  const html = inspect(chart);
  expect(html).toContain('No lyrics');
  expect(html).toContain('Unavailable');
  expect(html).not.toMatch(/confidence|Infinity|NaN|s\/bar/i);
});

it('shows line spacing without inventing a section for lyrics alone', () => {
  const source = newChart('song').source;
  source.lines = [1, 4.25].map((time, i) => ({ id: String(i), text: 'Line', time, stanza: 0 }));
  const html = inspect(newChart('song', source));
  expect(html).toContain('2 of 2 lyric lines timed');
  expect(html).toContain('3.25');
  expect(html).toContain('No chart sections');
  expect(html).not.toContain('Saved bars');
});
