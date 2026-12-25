import { describe, expect, it } from 'vitest';
import { canMerge, mergeWithNext, moveSection, splitMusic, splitSection } from './arrange';
import { applyAutoTimingToChart } from './bar-detection';
import { cutAtLine, moveBoundary, removeSectionHeading } from './cut';
import { newDrumSheet, type DrumSheet } from './drums';
import { LibrarySchema, emptyLibrary, newChart, newSection, newSong, uid } from './model';
import type { Chart, Section } from './model';
import { scoresByBar } from './score-placement';
import { carryDraft, scorePlaces, silencedNote, splitNote, type Carried } from './score-moves';
import { reuseSheets } from './score-reuse';
import { barMeters } from './section-tempo';
import { setSongBpm } from './song-tempo';

/** A score whose bars differ, so that which of them plays can be told. */
function score(name: string, bars = 1): DrumSheet {
  const sheet = { ...newDrumSheet('4/4'), name };
  sheet.bars = Array.from({ length: bars }, (_, i) =>
    sheet.bars[0].map((_, beat) => ({
      division: 4,
      hits: beat < (i % 4) + 1 ? [{ tick: i < 4 ? 0 : 24, drum: 'snare' as const }] : [],
    })),
  );
  return sheet;
}
const at = (sheet: DrumSheet, bar: number, loop = false): DrumSheet => ({
  ...sheet,
  playsFrom: { bar, ...(loop && { loop }) },
});
function chartOf(...sections: Partial<Section>[]): Chart {
  const chart = newChart(newSong('Test').id);
  chart.content.bpm = 120;
  chart.content.sections = sections.map((over, i) => ({
    ...newSection(`Section ${i + 1}`, 'verse'),
    ...over,
  }));
  return chart;
}
/** Sections of two bars a line, with automatic counts. */
function sung(...sections: { lines: number; sheets?: DrumSheet[]; bars?: number }[]): Chart {
  const chart = chartOf();
  const total = sections.reduce((sum, { lines }) => sum + lines, 0);
  chart.source.lines = Array.from({ length: total }, (_, i) => ({
    id: `line-${i}`,
    text: `Line ${i}`,
    stanza: 0,
    time: i * 4,
  }));
  chart.source.timing = { raw: '', duration: total * 4, emptyTimes: [] };
  let start = 0;
  chart.content.sections = sections.map(({ lines, sheets, bars }, i) => {
    const range = { start, end: (start += lines) };
    return {
      ...newSection(`Section ${i + 1}`, 'verse', chart.source.lines.slice(range.start, range.end)),
      lyricRange: range,
      boundaryLocked: true,
      bars: bars ?? null,
      barsAuto: bars === undefined,
      ...(sheets && { sheets }),
    };
  });
  applyAutoTimingToChart(chart, { spotGaps: false });
  return chart;
}
/** `Name@bar` for each score of a section, `~` before the bar of a loop. */
const places = ({ sheets = [] }: Section) =>
  sheets.map(
    (s) => `${s.name}@${s.playsFrom ? (s.playsFrom.loop ? '~' : '') + s.playsFrom.bar : '-'}`,
  );
const counts = (chart: Chart) => chart.content.sections.map((s) => s.bars);
const all = (chart: Chart) => chart.content.sections.map(places);
/** The snare strokes in each bar a chart plays, which name the bar of the score. */
const strokes = (chart: Chart) =>
  chart.content.sections.flatMap((section) =>
    scoresByBar(
      section.sheets ?? [],
      barMeters(chart.content.sections, section.id, chart.content)!,
    ).map((bar) => {
      const hits = bar?.sheet.bars[bar.index].flatMap((beat) => beat.hits) ?? [];
      return hits.length + (hits[0]?.tick ? 4 : 0);
    }),
  );

describe('splitting inside a longer part', () => {
  const part = () => score('Part', 8);
  const [groove, fill] = [score('Groove'), score('Fill')];

  it('gives the second half its own copy of the bars it still has to play', () => {
    for (const loop of [false, true]) {
      const chart = chartOf({ bars: 8, sheets: [at({ ...part(), scale: 60 }, 1, loop)] });
      const [{ id }] = chart.content.sections;
      const music = splitMusic(chart, id, 4)!;
      splitSection(chart, id, 4);
      expect(strokes(chart)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
      const [copy] = chart.content.sections[1].sheets!;
      expect(copy).toMatchObject({ playsFrom: { bar: 1 }, scale: 60 });
      expect(copy).not.toHaveProperty('sourceId');
      expect(splitNote(music, 'Verse 2')).toBe('Verse 2 has its own copy of bars 5–8 of “Part”');
      mergeWithNext(chart, id);
      expect(all(chart)).toEqual([[`Part@${loop ? '~' : ''}1`]]);
    }
  });

  it('keeps a copy the drummer has since changed when the halves are joined', () => {
    const chart = chartOf({ bars: 8, sheets: [at(part(), 1)] });
    const [{ id }] = chart.content.sections;
    splitSection(chart, id, 4);
    chart.content.sections[1].sheets![0].bars[0][3].hits = [{ tick: 0, drum: 'crash' }];
    mergeWithNext(chart, id);
    expect(all(chart)).toEqual([['Part@1', 'Part@5']]);
  });

  it('goes on with the loop, linked, once the round it was in is over', () => {
    const chart = chartOf({
      bars: 8,
      sheets: [{ ...at(score('Four', 4), 1, true), sourceId: 'x' }],
    });
    const before = strokes(chart);
    splitSection(chart, chart.content.sections[0].id, 2);
    expect(strokes(chart)).toEqual(before);
    const [copy, loop] = chart.content.sections[1].sheets!;
    expect([copy.sourceId, loop.sourceId]).toEqual([undefined, 'x']);
    expect(places(chart.content.sections[1])).toEqual(['Four@1', 'Four@~3']);
  });

  it('plays the copy as loud as the part had got to', () => {
    const loud = part();
    loud.expressions = [{ kind: 'dynamic', at: { bar: 1, beat: 0, tick: 0 }, value: 'ff' }];
    const chart = chartOf({ bars: 8, sheets: [at(loud, 1)] });
    splitSection(chart, chart.content.sections[0].id, 4);
    expect(chart.content.sections[1].sheets![0].expressions).toEqual([
      { kind: 'dynamic', at: { bar: 0, beat: 0, tick: 0 }, value: 'ff' },
    ]);
  });

  it('says so where the music cannot be cut', () => {
    const joined = part();
    joined.polyrhythms = [
      { bar: 3, beat: 3, beats: 2, steps: 3, hits: [{ tick: 0, drum: 'cowbell' }] },
    ];
    for (const [loop, note, second] of [
      [true, '“Part” can’t be cut there, so it starts again in Verse 2', [1, 2, 3, 4]],
      [false, '“Part” can’t be cut there, so it stops at the split', [0, 0, 0, 0]],
    ] as const) {
      const chart = chartOf({ bars: 8, sheets: [at(joined, 1, loop)] });
      const [{ id }] = chart.content.sections;
      expect(splitNote(splitMusic(chart, id, 4)!, 'Verse 2')).toBe(note);
      splitSection(chart, id, 4);
      expect(strokes(chart).slice(4)).toEqual(second);
    }
  });

  it('says nothing of a split that every score fits', () => {
    const chart = chartOf({ bars: 8, sheets: [at(groove, 1, true), at(fill, 4)] });
    expect(splitNote(splitMusic(chart, chart.content.sections[0].id, 4)!, 'Verse 2')).toBe('');
  });
});

describe('joining scores', () => {
  const [groove, fill] = [score('Groove'), score('Fill')];

  it('leaves scores that were past the end unheard', () => {
    const chart = chartOf({ bars: 8, sheets: [at(fill, 12)] }, { bars: 8 });
    mergeWithNext(chart, chart.content.sections[0].id);
    expect(all(chart)).toEqual([['Fill@-']]);
  });

  it('does not take an unheard loop for the one that plays on', () => {
    const chart = chartOf(
      { bars: 8, sheets: [at(groove, 13, true)] },
      { bars: 8, sheets: [at({ ...groove, id: uid() }, 1, true)] },
    );
    const before = strokes(chart);
    mergeWithNext(chart, chart.content.sections[0].id);
    expect(strokes(chart)).toEqual(before);
  });

  it('says how many scores it has nowhere to place', () => {
    const chart = chartOf({ bars: null }, { bars: 8, sheets: [at(groove, 1, true), at(fill, 8)] });
    const before = scorePlaces(chart.content.sections);
    mergeWithNext(chart, chart.content.sections[0].id);
    expect(silencedNote(before, chart.content.sections)).toBe(
      '2 scores no longer play, with no bar count to place them',
    );
  });

  it('never writes a bar that a backup could not hold', () => {
    const change = { id: uid(), bar: 9999, bpm: 90, meter: '', note: '' };
    const chart = chartOf(
      { bars: 8 },
      { bars: null, sheets: [at(fill, 9999)], changes: [change] },
      { bars: 9999 },
    );
    const [first, , last] = chart.content.sections;
    mergeWithNext(chart, first.id);
    expect(first.sheets![0].playsFrom).toEqual({ bar: 9999 });
    const library = { ...emptyLibrary(), charts: [chart] };
    library.songs.push({ ...newSong('Test'), id: chart.songId });
    expect(LibrarySchema.safeParse(library).success).toBe(true);
    expect(canMerge({ ...newSection('Short', 'verse'), bars: 8 }, last)).toBe(false);
  });
});

describe('scores and automatic counts', () => {
  const [groove, fill, other] = [score('Groove'), score('Fill'), score('Other')];

  it('keeps a fill at the end when the tempo changes the count, and says what will not play', () => {
    const chart = sung({ lines: 4, sheets: [at(groove, 1, true), at(other, 6), at(fill, 8)] });
    const [section] = chart.content.sections;
    const set = (bpm: number) => {
      const before = scorePlaces(chart.content.sections);
      setSongBpm(chart.content, bpm);
      applyAutoTimingToChart(chart, { spotGaps: false });
      return silencedNote(before, chart.content.sections);
    };
    expect(counts(chart)).toEqual([8]);
    expect(set(60)).toBe('1 score now starts past the end of its section, so it won’t play');
    expect([section.bars, places(section)]).toEqual([4, ['Groove@~1', 'Other@6', 'Fill@4']]);
    expect(set(120)).toBe('');
    expect([section.bars, places(section)]).toEqual([8, ['Groove@~1', 'Other@6', 'Fill@8']]);
  });

  it('leaves a part that fills its section at the start of a longer one', () => {
    const chart = sung({ lines: 4, sheets: [at(score('Part', 8), 1)] });
    setSongBpm(chart.content, 240);
    applyAutoTimingToChart(chart, { spotGaps: false });
    expect([counts(chart), all(chart)]).toEqual([[16], [['Part@1']]]);
  });

  it('keeps each section’s fill at its end when two change places and swap words', () => {
    const chart = sung({ lines: 2, sheets: [at(fill, 4)] }, { lines: 4, sheets: [at(other, 8)] });
    moveSection(chart, chart.content.sections[0].id, 'down');
    expect([counts(chart), all(chart)]).toEqual([
      [4, 8],
      [['Other@4'], ['Fill@8']],
    ]);
  });

  it('says when a score given to another section starts past its end', () => {
    const chart = chartOf({ bars: 16, sheets: [at(other, 12)] }, { bars: 8 });
    const { sections } = chart.content;
    const [open, short] = sections;
    open.sheets![0].sourceId = 'x';
    const before = scorePlaces(sections);
    const { added } = reuseSheets(sections, open.id, open.sheets!, {
      [other.id]: { [short.id]: true },
    });
    expect(places(short)).toEqual(['Other@12']);
    expect(silencedNote(before, sections, { except: open.id, given: added })).toBe(
      '1 score now starts past the end of its section, so it won’t play',
    );
  });
});

describe('scores in an open form', () => {
  /** What a form shows as its count changes: `auto` as its timing does, `typed` by hand. */
  function form(bars: number | null, ...sheets: DrumSheet[]) {
    let carried: Carried = { bars, automatic: false, scores: {} };
    const show = (count: number | null, automatic: boolean) => {
      const next = carryDraft(sheets, carried, count, automatic);
      if (next) ({ sheets, carried } = next);
      // The form asks again as it draws the result.
      expect(carryDraft(sheets, carried, count, automatic)).toBeNull();
      return places({ sheets } as Section);
    };
    show(bars, false);
    return {
      auto: (count: number) => show(count, true),
      typed: (count: number | null) => show(count, false),
      put: (index: number, bar: number) => {
        sheets = sheets.map((s, i) => (i === index ? at(s, bar) : s));
        show(carried.bars, carried.automatic);
      },
      add: (sheet: DrumSheet) => {
        sheets = [...sheets, sheet];
        show(carried.bars, carried.automatic);
      },
      sheets: () => sheets,
    };
  }
  const [groove, fill, long, other] = [
    score('Groove'),
    score('Fill'),
    score('Long', 4),
    score('Other'),
  ];

  it('follow an automatic count, and go back with it even from a limit', () => {
    const start = [at(groove, 1, true), at(other, 12), at(long, 17), at(fill, 20)];
    const { auto, sheets } = form(20, ...start);
    expect(auto(17)).toEqual(['Groove@~1', 'Other@12', 'Long@14', 'Fill@17']);
    expect(auto(27)).toEqual(['Groove@~1', 'Other@12', 'Long@24', 'Fill@27']);
    // Too short for the long one, which then fits nowhere but the start.
    expect(auto(2)).toEqual(['Groove@~1', 'Other@12', 'Long@1', 'Fill@2']);
    auto(20);
    expect(JSON.stringify(sheets())).toBe(JSON.stringify(start));
  });

  it('stay put for a typed count, unless it is the one they came from', () => {
    const { auto, typed } = form(20, at(fill, 20));
    expect(typed(16)).toEqual(['Fill@20']);
    expect(typed(20)).toEqual(['Fill@20']);
    expect(auto(17)).toEqual(['Fill@17']);
    expect(typed(null)).toEqual(['Fill@17']);
    expect(typed(2)).toEqual(['Fill@17']);
    expect(typed(20)).toEqual(['Fill@20']);
  });

  it('are left where the drummer has since put them', () => {
    const { auto, put } = form(20, at(fill, 20), at(other, 4));
    auto(17);
    put(0, 9);
    put(1, 17);
    expect(auto(20)).toEqual(['Fill@9', 'Other@20']);
  });

  it('begin at the count the form opened with, whatever has been typed since', () => {
    for (const count of [8, 12, 15, 1]) {
      const { auto, typed } = form(16, at(other, 1), at(groove, 8), at(fill, 16));
      const start = ['Other@1', 'Groove@8', 'Fill@16'];
      expect(typed(count)).toEqual(start);
      expect(auto(20), `after ${count}`).toEqual(['Other@1', 'Groove@8', 'Fill@20']);
      expect(typed(16)).toEqual(start);
    }
    // The same number typed and then worked out.
    const { auto, typed } = form(16, at(fill, 16));
    expect(typed(20)).toEqual(['Fill@16']);
    expect(auto(20)).toEqual(['Fill@20']);
    // Nothing is known to be at the end of a section with no count.
    const unknown = form(null, at(fill, 17));
    unknown.typed(17);
    expect(unknown.auto(20)).toEqual(['Fill@17']);
  });

  it('begin again at a typed count only when placed while it shows', () => {
    const { auto, typed, put, add } = form(16, at(fill, 16), at(other, 4));
    typed(8);
    put(1, 8);
    add(at(groove, 8));
    expect(auto(20)).toEqual(['Fill@20', 'Other@20', 'Groove@20']);
    expect(typed(8)).toEqual(['Fill@20', 'Other@8', 'Groove@8']);
    // Moved away and back to where it was counts as placing it.
    put(0, 7);
    put(0, 8);
    expect(auto(12)).toEqual(['Fill@12', 'Other@12', 'Groove@12']);
    // With no count showing there is no end to place it at.
    typed(null);
    put(0, 5);
    typed(5);
    expect(auto(12)[0]).toBe('Fill@5');
  });
});

describe('scores and headings in Cut', () => {
  const [groove, fill, other] = [score('Groove'), score('Fill'), score('Other')];
  const verse = () => [at(groove, 1, true), at(other, 5), at(fill, 8)];
  const chorus = () => [at(score('Chorus'), 1, true), at(score('Last'), 8)];

  it('moves the next section’s scores on when the first heading goes, whatever it held', () => {
    for (const sheets of [undefined, verse()]) {
      const chart = sung({ lines: 4, sheets }, { lines: 4, sheets: chorus() });
      const before = strokes(chart);
      removeSectionHeading(chart, chart.content.sections[0].id);
      expect(counts(chart)).toEqual([16]);
      expect(strokes(chart)).toEqual(before);
      expect(all(chart)[0].slice(-2)).toEqual(['Chorus@~9', 'Last@16']);
    }
  });

  it('puts them back as they were when a cut is undone by hand', () => {
    for (const line of [2, 4, 6]) {
      const chart = sung({ lines: 8, sheets: [at(groove, 1, true), at(other, 5), at(fill, 16)] });
      const before = all(chart);
      const id = cutAtLine(chart, line)!;
      expect(places(chart.content.sections[1])).toContain(`Fill@${chart.content.sections[1].bars}`);
      removeSectionHeading(chart, id);
      expect(all(chart), `cut at ${line}`).toEqual(before);
    }
  });

  it('silences a removed heading’s scores where a typed count leaves no bars, and says so', () => {
    for (const index of [0, 1]) {
      const chart = sung(
        { lines: 4, sheets: verse(), bars: index ? 8 : undefined },
        { lines: 4, sheets: chorus(), bars: index ? undefined : 8 },
      );
      const { sections } = chart.content;
      const [kept, gone] = [sections[1 - index], sections[index]];
      const own = places(kept);
      const count = gone.sheets!.length;
      const before = scorePlaces(sections);
      removeSectionHeading(chart, gone.id);
      expect(places(kept).filter((place) => !place.endsWith('-'))).toEqual(own);
      expect(silencedNote(before, chart.content.sections)).toBe(
        `${count} scores no longer play, with no bars to place them`,
      );
    }
  });

  it('carries scores with the lines a heading moves over, and back again', () => {
    const chart = sung({ lines: 4, sheets: verse() }, { lines: 4, sheets: chorus() });
    const [upper, lower] = chart.content.sections;
    const before = all(chart);
    moveBoundary(chart, lower.id, 'up');
    moveBoundary(chart, lower.id, 'up');
    expect(counts(chart)).toEqual([4, 12]);
    expect(places(upper)).toEqual(['Groove@~1']);
    // Its groove still opens the section. Everything else is on the bar it was.
    expect(places(lower).toSorted()).toEqual(['Chorus@~1', 'Fill@4', 'Last@12', 'Other@1']);
    moveBoundary(chart, lower.id, 'down');
    moveBoundary(chart, lower.id, 'down');
    expect(counts(chart)).toEqual([8, 8]);
    expect(all(chart).map((list) => list.toSorted())).toEqual(before.map((l) => l.toSorted()));
  });
});
