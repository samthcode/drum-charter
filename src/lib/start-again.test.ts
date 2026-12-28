import { describe, expect, it } from 'vitest';
import { applyRedetectedSections, clearAllCuts } from './cut';
import { newChart, newSection, sourceAnalysisKey, type Chart } from './model-core';
import { newDrumSheet } from './drums';
import { analyzeStructure, parseLyrics } from './sectioning';
import { canStartAgain, startAgainOptions, type StartAgainChoice } from './start-again';

const LYRICS = '[Verse]\nTide goes out\nRopes go slack\n\n[Chorus]\nCall me over\nHold the shore';

function chartWith(prepare?: (chart: Chart) => void) {
  const chart = newChart('song', parseLyrics(LYRICS));
  chart.content.sections = analyzeStructure(chart.source).filter((s) => !s.candidate);
  for (const section of chart.content.sections) section.barsAuto = true;
  chart.content.pinnedLines = [0, 2];
  prepare?.(chart);
  return chart;
}
const option = (chart: Chart, choice: StartAgainChoice) =>
  startAgainOptions(chart).find((item) => item.choice === choice);

describe('startAgainOptions', () => {
  it('counts only what the chart has', () => {
    const chart = chartWith();
    expect(option(chart, 'clear')).toMatchObject({
      keeps: ['4 lyric lines'],
      clears: ['2 sections', '2 pins'],
    });
  });

  it('names everything put in by hand that finding or clearing sections takes', () => {
    const chart = chartWith(({ content }) => {
      content.bpm = 118;
      content.notes = 'Brushes';
      const [verse, chorus] = content.sections;
      Object.assign(verse, { bars: 16, barsAuto: false, notes: 'Open hats', bpm: 120 });
      verse.sheets = [newDrumSheet('4/4')];
      delete chorus.lyricRange;
      chorus.lines = [{ id: 'own', text: 'Sing it twice', time: null, stanza: 0 }];
      content.sections.push({ ...newSection('Stop', 'unknown'), cue: true });
      content.lyricCues = [{ line: 0, placement: 'end', text: 'Rim click' }];
    });
    for (const choice of ['find', 'clear'] as const)
      expect(option(chart, choice)).toMatchObject({
        keeps: ['4 lyric lines', '118 BPM', 'chart notes'],
        clears: [
          '2 sections',
          '1 bar count you set',
          '1 section note',
          '1 section timing',
          '1 section’s own lyrics',
          '2 pins',
          '2 cues',
          '1 score (kept in Sheet Music)',
        ],
      });
  });

  it('keeps what it says it keeps', () => {
    const before = chartWith(({ content }) => {
      content.bpm = 118;
      content.notes = 'Brushes';
    });
    const cleared = structuredClone(before);
    clearAllCuts(cleared);
    const found = structuredClone(before);
    applyRedetectedSections(
      found,
      analyzeStructure(found.source).filter((s) => !s.candidate),
      sourceAnalysisKey(found.source),
    );
    for (const after of [cleared, found]) {
      expect(after.source).toEqual(before.source);
      expect(after.content).toMatchObject({ bpm: 118, notes: 'Brushes' });
    }
    expect(cleared.content.sections).toEqual([]);
  });

  it('has nothing to find without lyrics', () => {
    const chart = newChart('song');
    chart.content.sections = [newSection('Intro', 'intro')];
    expect(startAgainOptions(chart).map((item) => item.choice)).toEqual(['update', 'clear']);
  });
});

describe('canStartAgain', () => {
  it('needs sections that are more than the raw lyrics', () => {
    expect(canStartAgain(chartWith())).toBe(true);
    expect(canStartAgain(newChart('song'))).toBe(false);
    const raw = newChart('song', parseLyrics(LYRICS));
    raw.content.sections = [newSection('Section A', 'unknown', structuredClone(raw.source.lines))];
    expect(canStartAgain(raw)).toBe(false);
  });
});
