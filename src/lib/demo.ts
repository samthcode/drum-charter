import { migrateChartPinnedLines } from './cut';
import { newChart, newSong, now, type Chart, type Song } from './model-core';
import { analyzeStructure, parseLyrics } from './sectioning';

// Original lyrics written for this demo. Not a third-party song or claimed real recording.
export const DEMO_LYRICS = `The streetlights count the miles behind\nA little rhythm on my mind\nThe city fades into the blue\nI keep a steady beat for you\n\nEvery turn is bringing me closer\nEvery mile is taking me home\n\nWe're going northbound into the morning\nHands on the wheel and a heart still calling\nLet the road roll on beneath our feet\nWe find our way inside the beat\n\nThe old bridge hums a different tune\nThe dashboard holds a paper moon\nI watch the rain redraw the view\nAnd leave a little room for you\n\nEvery turn is bringing me closer\nEvery mile is taking me home\n\nWe're going northbound into the morning\nHands on the wheel and a heart still calling\nLet the road roll on beneath our feet\nWe find our way inside the beat\n\nAnd if the lights go down tonight\nWe'll keep a little time alive\n\nWe're going northbound into the morning\nHands on the wheel and a heart still calling\nLet the road roll on beneath our feet\nWe find our way inside the beat\nWe find our way inside the beat`;
export function createDemo(): { song: Song; chart: Chart } {
  const song = {
    ...newSong('Northbound', 'DrumCharter demo'),
    provider: 'demo' as const,
    album: 'Original demonstration · not a commercial recording',
  };
  const source = parseLyrics(DEMO_LYRICS, 'demo');
  const chart = newChart(song.id, source);
  chart.content.name = 'Rehearsal roadmap';
  chart.content.bpm = 112;
  chart.content.meter = '4/4';
  chart.content.notes =
    'Original demo. Counts and arrangement below are illustrative—make this chart your own.';
  chart.content.sections = analyzeStructure(source).map((s) => ({
    ...s,
    locked: !s.candidate,
    bars: s.candidate ? null : s.role === 'pre-chorus' ? 4 : 8,
    notes:
      s.role === 'chorus'
        ? 'Open hats. Build into the last two bars.'
        : s.role === 'verse'
          ? 'Tight hats, light kick. Leave space.'
          : '',
  }));
  migrateChartPinnedLines(chart);
  chart.reviewed = true;
  chart.updatedAt = now();
  return { song, chart };
}
