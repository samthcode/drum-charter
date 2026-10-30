import { describe, expect, it } from 'vitest';
import { ChartSchema, duplicateChart, newChart, newSection, newSong } from './model';
import { buildRenderDocument } from './render';
import { parseLyrics } from './sectioning';

describe('chart meter defaults', () => {
  it('starts new charts in 4/4, including charts created with lyrics', () => {
    const song = newSong();
    for (const chart of [newChart(song.id), newChart(song.id, parseLyrics('A lyric'))]) {
      expect(chart.content.meter).toBe('4/4');
      chart.content.sections.push(newSection());
      expect(chart.content.sections.every((section) => section.meter === '')).toBe(true);
      expect(buildRenderDocument(song, chart.content).metadata).toContain('4/4');
      expect(buildRenderDocument(song, chart.content).sections[0].musical).toContain('4/4');
    }
  });

  it('preserves unknown and custom meters when loading or duplicating charts', () => {
    const chart = newChart(newSong().id);
    for (const meter of ['', '6/8']) {
      chart.content.meter = meter;
      expect(ChartSchema.parse(chart).content.meter).toBe(meter);
      expect(duplicateChart(chart).content.meter).toBe(meter);
    }
  });
});
