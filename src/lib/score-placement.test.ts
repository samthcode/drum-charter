import { describe, expect, it } from 'vitest';
import { mergeWithNext, duplicateSection, moveSection, splitSection } from './arrange';
import { createBackup, parseBackup } from './storage';
import { copySectionMetadata, cutAtLine, pasteSectionMetadata, removeSectionHeading } from './cut';
import {
  linkedMusicCopy,
  musicCopy,
  newDrumSheet,
  placeMusic,
  reconcileSheets,
  syncLinkedScore,
  type DrumSheet,
} from './drums';
import {
  emptyLibrary,
  LibrarySchema,
  newChart,
  newSection,
  newSong,
  type Chart,
  type Section,
} from './model';
import {
  chartPlaysText,
  defaultPlace,
  firstPlace,
  fitsBar,
  inPlayOrder,
  placeNote,
  playsText,
  scoreLength,
  scoresByBar,
} from './score-placement';
import { carryDraft, moveScores } from './score-moves';
import { reusePairs, reuseSheets } from './score-reuse';

function score(name: string, bars = 1, meter: '4/4' | '3/4' = '4/4'): DrumSheet {
  const sheet = { ...newDrumSheet(meter), id: name, name };
  return { ...sheet, bars: Array.from({ length: bars }, () => structuredClone(sheet.bars[0])) };
}
const at = (sheet: DrumSheet, bar: number, loop = false): DrumSheet => ({
  ...sheet,
  playsFrom: { bar, ...(loop && { loop }) },
});
const common = (bars: number) => Array<string>(bars).fill('4/4');
/** The first letter of the score each bar plays, and which of its bars. */
const heard = (sheets: DrumSheet[], meters: string[]) =>
  scoresByBar(sheets, meters)
    .map((bar) => (bar ? `${bar.sheet.name![0]}${bar.index + 1}` : '-'))
    .join(' ');

function chartOf(...sections: Partial<Section>[]): Chart {
  const chart = newChart(newSong('Test').id);
  chart.content.bpm = 120;
  chart.content.sections = sections.map((over, i) => ({
    ...newSection(`Section ${i + 1}`, 'verse'),
    ...over,
  }));
  return chart;
}
const whole = (chart: Chart) =>
  chart.content.sections
    .map((s) => heard(s.sheets ?? [], common(s.bars ?? 0)))
    .filter(Boolean)
    .join(' ');

describe('which score a bar plays', () => {
  const groove = score('Groove', 2);
  const fill = score('Fill');

  it('skips a muted placement without muting other copies or interrupting a loop', () => {
    const quiet = { ...fill, playsFrom: { bar: 2, muted: true } };
    const other = { ...at(fill, 4), id: 'other' };
    expect(heard([quiet], common(4))).toBe('- - - -');
    expect(heard([at(groove, 1, true), quiet, other], common(5))).toBe('G1 G2 G1 F1 G1');
    expect(playsText(quiet)).toBe('Bar 2');
    expect(placeNote(quiet, [quiet], common(4))?.text).toMatch(/Muted/);
    expect(musicCopy(quiet).playsFrom).toBeUndefined();
    expect(placeMusic(quiet, other).playsFrom).toEqual(quiet.playsFrom);
  });

  it('matches repeated linked placements by position regardless of mute', () => {
    const copy = (bar: number, muted = false) => ({
      ...linkedMusicCopy(fill),
      playsFrom: { bar, muted },
    });
    const a = copy(1),
      b = copy(4),
      first = copy(1, true),
      last = copy(4, true);
    const rows = chartOf({ bars: 8, sheets: [a, b] }, { bars: 8, sheets: [last, first] }).content
      .sections;
    const pair = reusePairs(rows, rows[0].id, [a, b]);
    expect(pair(rows[1], a)).toBe(first);
    expect(pair(rows[1], b)).toBe(last);
  });

  it('keeps an end fill tracking estimates when muted at an interim count', () => {
    const typed = carryDraft([at(fill, 8)], { bars: 8, automatic: false, scores: {} }, 12, false)!;
    const muted = { ...fill, playsFrom: { bar: 8, muted: true } };
    const next = carryDraft([muted], typed.carried, 12, false);
    const auto = carryDraft([muted], next?.carried ?? typed.carried, 16, true)!;
    expect(auto.sheets[0].playsFrom).toEqual({ bar: 16, muted: true });
  });

  it('keeps an opening groove when a muted loop moves over a heading', () => {
    const upper = [{ ...fill, playsFrom: { bar: 7, loop: true, muted: true } }];
    const moved = moveScores(
      upper,
      [at(groove, 1, true)],
      { upper: 8, lower: 4 },
      { upper: 6, lower: 6 },
    );
    expect(heard(moved.lower, common(6))).toBe('G1 G2 G1 G2 G1 G2');
  });

  it('loops to the end of the section, or plays once', () => {
    expect(heard([at(groove, 1, true)], common(5))).toBe('G1 G2 G1 G2 G1');
    expect(heard([at(groove, 3)], common(6))).toBe('- - G1 G2 - -');
    expect(heard([groove], common(2))).toBe('- -');
  });

  it('gives a bar to the score that starts latest, then back to the loop beneath in step', () => {
    expect(heard([at(fill, 4), at(groove, 1, true)], common(8))).toBe('G1 G2 G1 F1 G1 G2 G1 G2');
    expect(heard([at(groove, 1, true), at(score('Half'), 5, true)], common(6))).toBe(
      'G1 G2 G1 G2 H1 H1',
    );
  });

  it('lets a fill go before a loop from the same bar, whatever order they are listed in', () => {
    for (const sheets of [
      [at(fill, 1), at(groove, 1, true)],
      [at(groove, 1, true), at(fill, 1)],
    ])
      expect(heard(sheets, common(3))).toBe('F1 G2 G1');
  });

  it('counts a score with repeats as long as it takes to play', () => {
    const repeated = { ...groove, passages: [{ start: 0, end: 0, plays: 3 }] };
    expect(scoreLength(repeated)).toBe(4);
    expect(heard([at(repeated, 1)], common(5))).toBe('G1 G2 G3 G4 -');
  });

  it('restarts a loop when its metre returns, and lets another score have the bars between', () => {
    const meters = ['4/4', '4/4', '4/4', '2/4', '4/4'];
    expect(heard([at(groove, 1, true)], meters)).toBe('G1 G2 G1 G2 G1');
    const waltz = ['4/4', '3/4', '3/4', '4/4', '4/4'];
    const three = score('Three', 1, '3/4');
    expect(heard([at(groove, 1, true), at(three, 2, true)], waltz)).toBe('G1 T1 T1 G1 G2');
    expect(heard([at(three, 1, true)], waltz)).toBe('- T1 T1 - -');
  });

  it('fits a bar whole, cut to a shorter bar of the same beat, or not at all', () => {
    expect(fitsBar('4/4', '4/4')).toBe('whole');
    expect(fitsBar('4/4', '2/2')).toBe('whole');
    expect(fitsBar('4/4', '2/4')).toBe('cut');
    expect(fitsBar('12/8', '6/8')).toBe('cut');
    expect(fitsBar('3/4', '4/4')).toBeNull();
    expect(fitsBar('3/4', '6/8')).toBeNull();
    expect(fitsBar('4/4', '7/8')).toBeNull();
  });
});

describe('saying where scores play', () => {
  const groove = score('Groove', 2);
  const fill = score('Fill');

  it('orders scores as they play, with the silent ones after', () => {
    const list = [at(fill, 8), score('Spare'), at(groove, 1, true), score('Other')];
    expect(inPlayOrder(list).map((s) => s.name)).toEqual(['Groove', 'Fill', 'Spare', 'Other']);
    const untouched = [fill, groove];
    expect(inPlayOrder(untouched)).toBe(untouched);
  });

  it('names the bars, except for one loop through the whole section', () => {
    expect(playsText(at(fill, 8))).toBe('Bar 8');
    expect(playsText(at(groove, 7))).toBe('Bars 7–8');
    expect(playsText(at(groove, 5, true))).toBe('From bar 5');
    expect(playsText(groove)).toBeUndefined();
    const all = at(groove, 1, true);
    expect(chartPlaysText(all, [all, fill])).toBeUndefined();
    expect(chartPlaysText(all, [all, at(fill, 8)])).toBe('From bar 1');
  });

  it('starts a loop at the top and a fill at the end, unless something is there', () => {
    const all = at(groove, 1, true);
    expect(firstPlace(groove, [fill], 8, true)).toEqual({ bar: 1, loop: true });
    expect(firstPlace(fill, [], 8, false)).toEqual({ bar: 1 });
    expect(firstPlace(fill, [all], 8, false)).toEqual({ bar: 8 });
    expect(firstPlace(groove, [all], 8, false)).toEqual({ bar: 7 });
    expect(firstPlace(score('Half'), [all], 8, true)).toEqual({ bar: 5, loop: true });
    expect(firstPlace(score('Long', 12), [all], 8, false)).toEqual({ bar: 1 });
    expect(firstPlace(fill, [all], null, false)).toEqual({ bar: 1 });
  });

  it('defaults placement when a new score matches or evenly divides the section', () => {
    const four = score('Four', 4);
    const three = score('Three', 3);
    const repeated = { ...groove, passages: [{ start: 0, end: 0, plays: 3 }] }; // 4 played bars
    const waltz = score('Waltz', 2, '3/4');

    // Exact length match plays once from bar 1 (including 1-bar in 1-bar and repeats).
    expect(defaultPlace(fill, [], common(1))).toEqual({ bar: 1 });
    expect(defaultPlace(four, [], common(4))).toEqual({ bar: 1 });
    expect(defaultPlace(repeated, [], common(4))).toEqual({ bar: 1 });

    // Section is a multiple of the score length -> loops from bar 1.
    expect(defaultPlace(fill, [], common(8))).toEqual({ bar: 1, loop: true });
    expect(defaultPlace(groove, [], common(8))).toEqual({ bar: 1, loop: true });
    expect(defaultPlace(repeated, [], common(8))).toEqual({ bar: 1, loop: true });

    // Non-multiple, longer score, or unknown length -> left silent.
    expect(defaultPlace(three, [], common(8))).toBeUndefined();
    expect(defaultPlace(repeated, [], common(6))).toBeUndefined();
    expect(defaultPlace(four, [], common(2))).toBeUndefined();
    expect(defaultPlace(groove, [], null)).toBeUndefined();
    expect(defaultPlace(groove, [], undefined)).toBeUndefined();

    // Never clobbers an already-placed score, though existing silent scores don't block it.
    expect(defaultPlace(fill, [at(groove, 1, true)], common(8))).toBeUndefined();
    expect(defaultPlace(fill, [at(score('Other'), 8)], common(8))).toBeUndefined();
    expect(defaultPlace(groove, [three], common(8))).toEqual({ bar: 1, loop: true });

    // Incompatible bar 1 metre stays silent; compatible cut bars still place.
    expect(defaultPlace(waltz, [], common(8))).toBeUndefined();
    expect(defaultPlace(waltz, [], ['4/4', '3/4', '3/4', '4/4'])).toBeUndefined();
    expect(defaultPlace(fill, [], ['4/4', '4/4', '4/4', '2/4'])).toEqual({ bar: 1, loop: true });
  });

  it('says why a placed score is not heard, and keeps where it was put', () => {
    const note = (sheet: DrumSheet, others: DrumSheet[], meters: string[] | null) =>
      placeNote(sheet, [sheet, ...others], meters);
    const late = at(fill, 12);
    expect(note(late, [], common(8))).toMatchObject({ trouble: true });
    expect(late.playsFrom).toEqual({ bar: 12 });
    expect(note(late, [], null)?.trouble).toBeUndefined();
    const all = at(groove, 1, true);
    expect(note(all, [], common(8))).toBeNull();
    expect(note(all, [at(score('Half'), 1, true)], common(8))?.text).toContain('Half');
    expect(note(at(score('Three', 1, '3/4'), 1, true), [], common(4))).toMatchObject({
      text: 'Not heard: bars 1–4 are in 4/4.',
      trouble: true,
    });
    expect(note(all, [], [...common(3), '6/8', '4/4'])?.text).toBe('Silent in bar 4, in 6/8.');
    expect(note(all, [], [...common(3), '2/4'])?.text).toBe('Cut short in bar 4, in 2/4.');
    expect(note(at(groove, 8), [], common(8))?.text).toContain('ends at bar 8');
  });
});

describe('a place belongs to the section', () => {
  const groove = score('Groove', 2);
  const fill = score('Fill');

  it('is left behind by copies and kept by new music, whatever a linked score does', () => {
    const placed = at(linkedMusicCopy(groove, 'placed'), 5, true);
    expect(musicCopy(placed).playsFrom).toBeUndefined();
    expect(placeMusic(placed, score('Louder')).playsFrom).toEqual({ bar: 5, loop: true });
    const library = emptyLibrary();
    library.sheetMusic = [groove];
    const chart = chartOf(
      { bars: 8, sheets: [placed] },
      { bars: 8, sheets: [at(linkedMusicCopy(groove, 'other'), 1, true)] },
    );
    library.charts.push(chart);
    syncLinkedScore(library, groove.id, { ...groove, name: 'Louder' });
    const sheets = chart.content.sections.map((s) => s.sheets![0]);
    expect(sheets.map((s) => [s.name, s.playsFrom?.bar])).toEqual([
      ['Louder', 5],
      ['Louder', 1],
    ]);
    expect(library.sheetMusic![0].playsFrom).toBeUndefined();
  });

  it('keeps a change made in another tab unless this form made its own', () => {
    const before = at(groove, 1, true);
    const elsewhere = at(groove, 3);
    expect(reconcileSheets([before], [before], [elsewhere])[0].playsFrom).toEqual({ bar: 3 });
    const mine = at(groove, 5, true);
    expect(reconcileSheets([before], [mine], [elsewhere])[0].playsFrom).toEqual(mine.playsFrom);
    expect(reconcileSheets([before], [groove], [elsewhere])[0].playsFrom).toBeUndefined();
  });

  it('goes with a score to another section, ending with it if it ended with this one', () => {
    const link = (sheet: DrumSheet) => ({ ...sheet, sourceId: 'source' });
    const given = (sheet: DrumSheet, bars: number) => {
      const { sections } = chartOf({ bars: 8, sheets: [link(sheet)] }, { bars }).content;
      const [open, other] = sections;
      reuseSheets(sections, open.id, open.sheets!, { [sheet.id]: { [other.id]: true } });
      return other.sheets![0].playsFrom;
    };
    expect(given(at(groove, 1, true), 16)).toEqual({ bar: 1, loop: true });
    expect(given(at(fill, 8), 16)).toEqual({ bar: 16 });
    expect(given(at(fill, 8), 4)).toEqual({ bar: 4 });
    expect(given(at(fill, 4), 16)).toEqual({ bar: 4 });
    expect(given(fill, 16)).toBeUndefined();
  });

  it('is copied, duplicated and moved with its section', () => {
    const chart = chartOf({ bars: 8, sheets: [at(fill, 8)] }, { bars: 4 });
    const [first, second] = chart.content.sections;
    pasteSectionMetadata(second, copySectionMetadata(first, 'Verse'));
    expect(second.sheets![0].playsFrom).toEqual({ bar: 8 });
    const copy = duplicateSection(chart, first.id);
    expect(chart.content.sections.find((s) => s.id === copy)!.sheets![0].playsFrom).toEqual({
      bar: 8,
    });
    moveSection(chart, first.id, 'down');
    expect(first.sheets![0].playsFrom).toEqual({ bar: 8 });
  });

  it('survives a backup, and older charts open without one', () => {
    const library = emptyLibrary();
    const song = newSong('Test');
    const chart = chartOf({
      bars: 8,
      sheets: [at(fill, 8), groove, { ...score('Muted'), playsFrom: { bar: 2, muted: true } }],
    });
    chart.songId = song.id;
    library.songs.push(song);
    library.charts.push(chart);
    const back = parseBackup(JSON.stringify(createBackup(library)));
    expect(back.library.charts[0].content.sections[0].sheets!.map((s) => s.playsFrom)).toEqual([
      { bar: 8 },
      undefined,
      { bar: 2, muted: true },
    ]);
    chart.content.sections[0].sheets![0].playsFrom = { bar: 0 };
    expect(LibrarySchema.safeParse(library).success).toBe(false);
  });
});

describe('cutting and joining sections', () => {
  const groove = score('Groove', 2);
  const fill = score('Fill');
  const sheets = () => [
    at(groove, 1, true),
    at(fill, 4),
    at(score('Half'), 7, true),
    at(score('End'), 8),
  ];

  it('splits so that every bar still plays what it did', () => {
    for (const bars of [2, 4, 6]) {
      const chart = chartOf({ bars: 8, sheets: sheets() });
      const before = whole(chart);
      splitSection(chart, chart.content.sections[0].id, bars);
      expect(whole(chart), `after ${bars}`).toBe(before);
      const ids = chart.content.sections.flatMap((s) => s.sheets!.map((x) => x.id));
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('joins what it split back into the same scores', () => {
    for (const bars of [2, 4, 6]) {
      const chart = chartOf({ bars: 8, sheets: sheets() });
      const [section] = chart.content.sections;
      const before = whole(chart);
      splitSection(chart, section.id, bars);
      mergeWithNext(chart, section.id);
      expect(whole(chart), `after ${bars}`).toBe(before);
      expect(section.sheets).toHaveLength(4);
    }
  });

  it('leaves silent scores where they were', () => {
    const chart = chartOf({ bars: 8, sheets: [groove] });
    splitSection(chart, chart.content.sections[0].id, 4);
    expect(chart.content.sections.map((s) => s.sheets?.length)).toEqual([1, undefined]);
  });

  it('moves the second section’s starts on by the first’s length, or silences them if unknown', () => {
    const join = (bars: number | null) => {
      const chart = chartOf(
        { bars, sheets: [at(groove, 1, true)] },
        { bars: 4, sheets: [at(fill, 4)] },
      );
      mergeWithNext(chart, chart.content.sections[0].id);
      return chart.content.sections[0].sheets!.map((s) => s.playsFrom?.bar);
    };
    expect(join(8)).toEqual([1, 12]);
    expect(join(null)).toEqual([1, undefined]);
  });

  it('silences them when a heading goes in Cut and the count above stays as it was typed', () => {
    const chart = chartOf(
      { bars: 8, sheets: [at(groove, 1, true)] },
      { bars: 4, sheets: [at(fill, 4)] },
    );
    removeSectionHeading(chart, chart.content.sections[1].id);
    expect(chart.content.sections[0].sheets!.map((s) => s.playsFrom?.bar)).toEqual([1, undefined]);
  });

  it('gives a new section in Cut the scores of the bars it takes', () => {
    const chart = chartOf();
    chart.source.lines = Array.from({ length: 4 }, (_, i) => ({
      id: `line-${i}`,
      text: `Line ${i}`,
      stanza: 0,
      time: i * 4,
    }));
    chart.source.timing = { duration: 16 } as Chart['source']['timing'];
    chart.content.sections = [
      {
        ...newSection('Verse', 'verse', structuredClone(chart.source.lines)),
        lyricRange: { start: 0, end: 4 },
        bars: 8,
        barsAuto: true,
        sheets: [at(groove, 1, true), at(fill, 8)],
      },
    ];
    cutAtLine(chart, 2);
    const [first, second] = chart.content.sections;
    expect(first.bars).toBeLessThan(8);
    expect(first.sheets!.map((s) => s.name)).toEqual(['Groove']);
    expect(second.sheets!.map((s) => [s.name, s.playsFrom!.bar])).toEqual([
      ['Fill', 8 - first.bars!],
    ]);
  });
});

it('resumes the underlying score after a bounded loop, including through a section split', () => {
  const loop = { ...score('Pocket', 2), playsFrom: { bar: 2, loop: true, span: 4 } };
  const chart = chartOf({ bars: 8, sheets: [at(score('Base'), 1, true), loop] });
  expect(whole(chart)).toBe('B1 P1 P2 P1 P2 B1 B1 B1');
  expect(playsText(loop)).toBe('Bars 2–5');
  const [section] = chart.content.sections;
  splitSection(chart, section.id, 3);
  expect(whole(chart)).toBe('B1 P1 P2 P1 P2 B1 B1 B1');
  mergeWithNext(chart, section.id);
  expect(whole(chart)).toBe('B1 P1 P2 P1 P2 B1 B1 B1');
});
