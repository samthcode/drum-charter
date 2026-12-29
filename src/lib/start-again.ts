import { extractPinnedLines, hasOwnWords } from './cut';
import { bpmLabel, pluralize } from './format';
import { contentSheetIds, type Chart } from './model-core';
import { barText, sheetLines } from './sheet';
import { isUntouchedLyricStart } from './slicing-state';

/** From the lightest touch to the heaviest. */
export type StartAgainChoice = 'update' | 'find' | 'clear';

export type StartAgainOption = {
  choice: StartAgainChoice;
  label: string;
  hint: string;
  keeps: string[];
  changes?: string[];
  clears?: string[];
};

/** There is something to start again from: sections that are more than the raw lyrics. */
export function canStartAgain(chart: Chart): boolean {
  return sheetLines(chart.content.sections).length > 0 && !isUntouchedLyricStart(chart);
}

/** Every way to start this chart's sections again, with what each one costs. */
export function startAgainOptions(chart: Chart): StartAgainOption[] {
  const { content, source } = chart;
  const rows = sheetLines(content.sections);
  const sections = rows.filter((row) => !row.cue);
  const count = (test: (section: (typeof sections)[number]) => unknown) =>
    sections.filter(test).length;
  const some = (n: number, singular: string, plural?: string) =>
    n ? [pluralize(n, singular, plural)] : [];

  const keeps = [
    ...some(source.lines.length, 'lyric line'),
    ...(content.bpm ? [bpmLabel(content)] : []),
    ...(content.notes.trim() ? ['chart notes'] : []),
  ];
  const clears = [
    ...some(sections.length, 'section'),
    ...some(
      count((s) => !s.barsAuto && barText(s)),
      'bar count you set',
      'bar counts you set',
    ),
    ...some(
      count((s) => s.notes.trim()),
      'section note',
    ),
    ...some(
      count(
        (s) =>
          s.bpm ||
          s.meter ||
          s.tempoUnit ||
          s.changes.length ||
          s.pickupBeats ||
          s.vocalDelayBeats ||
          s.fermata,
      ),
      'section timing',
    ),
    ...some(
      count((s) => hasOwnWords(s, source)),
      'section’s own lyrics',
      'sections’ own lyrics',
    ),
    ...some(extractPinnedLines(chart).length, 'pin'),
    ...some(rows.length - sections.length + (content.lyricCues?.length ?? 0), 'cue'),
    ...some(new Set(contentSheetIds(content)).size, 'score').map(
      (scores) => `${scores} (kept in Sheet Music)`,
    ),
  ];

  return [
    {
      choice: 'update',
      label: 'Update estimates',
      hint: 'Works out labels and bar counts again',
      keeps: ['Sections, notes, pins and bar counts you set'],
      changes: ['Automatic labels and estimated bar counts'],
    },
    ...(source.lines.length
      ? [
          {
            choice: 'find' as const,
            label: 'Find sections again',
            hint: 'Splits your lyrics into new sections and pins each first line',
            keeps,
            clears,
          },
        ]
      : []),
    {
      choice: 'clear',
      label: 'Clear all sections',
      hint: source.lines.length ? 'Leaves the lyrics for you to cut' : 'Leaves an empty chart',
      keeps,
      clears,
    },
  ];
}
