import { describe, expect, it } from 'vitest';
import {
  addSection,
  changedTempos,
  duplicateSection,
  mergeTarget,
  mergeWithNext,
  moveSection,
  removeSection,
  sectionRuns,
  splitSection,
  unplacedTempo,
} from './arrange';
import { sectionBars } from './bar-count';
import { adjustSectionBoundary } from './reference-media/tap-split';
import {
  emptyLibrary,
  newChart,
  newSection,
  restoreChartSnapshot,
  uid,
  type Chart,
  type Section,
} from './model-core';
import { ChartSchema } from './model';
import { barText } from './sheet';
import { tempoBeats, type Tempo, type TempoUnit } from './tempo-unit';
import { dice } from './test-dice';

const METERS = ['4/4', '3/4', '6/8', '2/4', '7/8', '12/8', '2/2', '5/16'];
const UNITS: TempoUnit[] = ['dotted-quarter', 'quarter', 'eighth', 'half'];
const COUNTS = ['4 x 2', '8+8', '(4+4) x2', '8 twice', '8+8 x2', '4x2 + 8', '14 + 2 stop', '?'];

/** Sections in the song's words, edited copies, breaks and cues, with timing old and new. */
function randomChart(seed: number): Chart {
  const { chance, pick, upTo } = dice(seed);
  const lines = Array.from({ length: 24 }, (_, i) => ({
    id: `line${i}`,
    text: `Line ${i}`,
    stanza: Math.floor(i / 4),
    time: seed % 2 ? i * 3 : null,
  }));
  const chart = newChart('song', {
    raw: lines.map((line) => line.text).join('\n'),
    lines,
    markers: [],
    provider: 'manual',
    attribution: '',
    url: '',
    permitted: true,
    warnings: [],
  });
  const { content } = chart;
  content.bpm = chance(0.1) ? null : 60 + upTo(120);
  content.meter = pick(METERS);
  if (chance(0.4)) content.tempoUnit = pick(UNITS);
  content.pinnedLines = lines.map((_, i) => i).filter(() => chance(0.2));
  content.lyricCues = [{ line: upTo(23), placement: 'before', text: 'Watch' }];
  let sung = 0;
  content.sections = Array.from({ length: 3 + upTo(5) }, (_, i): Section => {
    const section = newSection(`Part ${i}`, pick(['verse', 'chorus', 'bridge', 'unknown']));
    section.notes = chance(0.5) ? `Note ${i}` : '';
    if (chance(0.15)) return { ...section, cue: true, notes: `Cue ${i}` };
    if (chance(0.4)) section.bpm = 60 + upTo(120);
    if (section.bpm && chance(0.6)) section.bpmScope = pick(['section', 'following']);
    if (chance(0.3)) section.meter = pick(METERS);
    if (section.meter && chance(0.5)) section.meterScope = 'section';
    if ((section.bpm || section.meter) && chance(0.4)) section.tempoUnit = pick(UNITS);
    if (chance(0.75)) section.bars = 1 + upTo(15);
    if (chance(0.2)) section.expression = pick(COUNTS);
    section.barsAuto = chance(0.4);
    for (let n = chance(0.4) ? 1 + upTo(2) : 0; n > 0; n--)
      section.changes.push({
        id: uid(),
        bar: 2 + upTo(9),
        bpm: chance(0.5) ? 60 + upTo(120) : null,
        meter: chance(0.5) ? pick(METERS) : '',
        note: chance(0.3) ? 'Half-time' : '',
        ...(chance(0.3) && { tempoUnit: pick(UNITS) }),
      });
    if (section.changes.length && chance(0.4)) section.changeScope = 'section';
    if (chance(0.7) && sung < 24) {
      const start = sung + (chance(0.2) ? 1 : 0);
      const end = Math.min(24, start + 1 + upTo(4));
      sung = end;
      section.lines = structuredClone(lines.slice(start, end));
      section.cueIds = section.lines
        .filter((line) => content.pinnedLines!.includes(Number(line.id.slice(4))))
        .map((line) => line.id);
      if (chance(0.3) && section.lines.length) section.lines[0].text = `Own words ${i}`;
      else if (chance(0.8)) section.lyricRange = { start, end };
    }
    return section;
  });
  return chart;
}

const speed = ({ bpm, meter, unit }: Tempo) => bpm / tempoBeats(meter, unit);
/** What each of a section's bars plays. */
function bars(runs: ReturnType<typeof sectionRuns>, id: string, count: number | null) {
  return Array.from({ length: count ?? 12 }, (_, bar) => {
    const run = runs.get(id)!.findLast(({ offset }) => offset <= bar)!;
    return `${run.meter} ${speed(run).toFixed(6)}`;
  });
}
const textOf = (section: Section) => section.lines.map((line) => line.text);
/** Everything about a section that an edit beside it must leave alone. */
const kept = (chart: Chart, section: Section) => ({
  bars: barText(section),
  auto: section.barsAuto,
  notes: section.notes,
  inside: section.changes.map(({ bar, note }) => [bar, note]),
  words: textOf(section),
  pins: section.cueIds,
  plays: bars(sectionRuns(chart), section.id, sectionBars(section)),
});

const SEEDS = Array.from({ length: 400 }, (_, i) => i + 1);

/**
 * Run an edit on every random chart. Sections it does not name come out as they went in, unless
 * the app says otherwise: `changedTempos` finds what the toast then tells the drummer.
 */
function eachChart(
  edit: (chart: Chart, id: string) => { touched: string[]; moved?: string[] } | null,
  check?: (before: Chart, after: Chart, id: string, seed: number) => void,
) {
  let ran = 0;
  for (const seed of SEEDS) {
    const before = randomChart(seed);
    const chart = structuredClone(before);
    const rows = chart.content.sections;
    const { id } = rows[seed % rows.length];
    const result = edit(chart, id);
    if (!result) {
      expect(chart.content.sections, `seed ${seed}`).toEqual(before.content.sections);
      continue;
    }
    ran++;
    ChartSchema.parse(chart);
    const { lyricCues, bpm, meter } = chart.content;
    expect({ lyricCues, bpm, meter }).toEqual({
      lyricCues: before.content.lyricCues,
      bpm: before.content.bpm,
      meter: before.content.meter,
    });
    const said = new Set(changedTempos(chart, sectionRuns(before)).map((section) => section.id));
    for (const section of before.content.sections) {
      if (result.touched.includes(section.id)) continue;
      const now = chart.content.sections.find((item) => item.id === section.id)!;
      const [was, is] = [kept(before, section), kept(chart, now)];
      if (result.moved)
        is.plays.length = was.plays.length = Math.min(is.plays.length, was.plays.length);
      // Two sung sections that change places leave their words, and counts read from them, behind.
      const own = result.moved?.includes(section.id)
        ? { bars: '', auto: null, words: [], pins: [] }
        : {};
      if (said.has(section.id)) {
        // Only a section that had no tempo at all can take one it cannot give back.
        expect(
          was.plays.some((bar) => bar.endsWith(' 0.000000')),
          `seed ${seed}`,
        ).toBe(true);
        Object.assign(own, { plays: [] });
      }
      expect({ ...is, ...own }, `seed ${seed}`).toEqual({ ...was, ...own });
    }
    check?.(before, chart, id, seed);
    // Undo puts back the chart as it was, which the edit cannot have reached into.
    const library = { ...emptyLibrary(), charts: [chart] };
    restoreChartSnapshot(library, structuredClone(before));
    expect({ ...library.charts[0], updatedAt: '' }, `seed ${seed}`).toEqual({
      ...before,
      updatedAt: '',
    });
  }
  expect(ran).toBeGreaterThan(SEEDS.length / 5);
}
const find = (chart: Chart, id: string) => chart.content.sections.find((s) => s.id === id)!;

describe('arranging any chart leaves every other section as it was', () => {
  it('move', () =>
    eachChart(
      (chart, id) => {
        const order = chart.content.sections.map((section) => section.id);
        if (!moveSection(chart, id, order[0] === id ? 'down' : 'up', 72)) return null;
        const now = chart.content.sections.map((section) => section.id);
        return { touched: [], moved: order.filter((item, i) => now[i] !== item) };
      },
      (before, after, _, seed) => {
        const words = (chart: Chart) => chart.content.sections.flatMap(textOf);
        expect(words(after), `seed ${seed}`).toEqual(words(before));
      },
    ));

  it('delete', () =>
    eachChart((chart, id) => (removeSection(chart, id) ? { touched: [id] } : null)));

  it('duplicate, and the copy plays as the original does', () => {
    let copy: string | null = null;
    eachChart(
      (chart, id) => {
        copy = duplicateSection(chart, id);
        return copy ? { touched: [] } : null;
      },
      (before, after, id, seed) => {
        const { plays, notes, bars, inside } = kept(before, find(before, id));
        expect(kept(after, find(after, copy!)), `seed ${seed}`).toMatchObject({
          plays: plays.some((bar) => bar.endsWith(' 0.000000')) ? expect.anything() : plays,
          notes,
          bars,
          inside,
          words: [],
        });
      },
    );
  });

  it('add', () =>
    eachChart((chart, id) => (addSection(chart, id, 'below') ? { touched: [] } : null)));

  it('merge, and the joined section plays both, bar for bar, in both sets of words', () => {
    let second = '';
    let nowhere: Tempo | null = null;
    eachChart(
      (chart, id) => {
        second = mergeTarget(chart.content.sections, id)?.id ?? '';
        nowhere = unplacedTempo(chart, id);
        return mergeWithNext(chart, id) ? { touched: [id, second] } : null;
      },
      (before, after, id, seed) => {
        const [a, b, joined] = [find(before, id), find(before, second), find(after, id)];
        const [x, y] = [sectionBars(a), sectionBars(b)];
        expect(sectionBars(joined), `seed ${seed}`).toBe(x === null || y === null ? null : x + y);
        expect(textOf(joined), `seed ${seed}`).toEqual([...textOf(a), ...textOf(b)]);
        expect(joined.cueIds, `seed ${seed}`).toEqual([...a.cueIds, ...b.cueIds]);
        for (const { notes } of [a, b]) expect(joined.notes).toContain(notes);
        if (before.content.bpm === null || (x === null && nowhere)) return;
        const runs = sectionRuns(before);
        const both = [...bars(runs, id, x), ...bars(runs, second, y)];
        const now = bars(sectionRuns(after), id, x === null ? 12 : x + (y ?? 12));
        expect(now, `seed ${seed}`).toEqual(x === null ? both.slice(0, 12) : both);
      },
    );
  });

  it('split, and the halves play what the whole did', () => {
    let half = '';
    eachChart(
      (chart, id) => {
        const bars = sectionBars(find(chart, id)) ?? 0;
        half = splitSection(chart, id, Math.ceil(bars / 2), 72) ?? '';
        return half ? { touched: [id] } : null;
      },
      (before, after, id, seed) => {
        const whole = find(before, id);
        const parts = [id, half].map((part) => find(after, part));
        expect(parts.flatMap(textOf), `seed ${seed}`).toEqual(textOf(whole));
        if (before.content.bpm === null) return;
        const runs = sectionRuns(after);
        expect(
          parts.flatMap((part) => bars(runs, part.id, sectionBars(part))),
          `seed ${seed}`,
        ).toEqual(bars(sectionRuns(before), id, sectionBars(whole)));
      },
    );
  });

  it('adjustSectionBoundary preserves every bar’s tempo, metre and notes, including +n then -n', () => {
    let second = '';
    let moved = 0;
    eachChart(
      (chart, id) => {
        const right = mergeTarget(chart.content.sections, id);
        if (!right) return null;
        second = right.id;
        const leftCount = sectionBars(find(chart, id));
        const rightCount = sectionBars(right);
        if (leftCount === null || rightCount === null) return null;
        moved = leftCount > 1 ? -1 : rightCount > 1 ? 1 : 0;
        if (!moved) return null;
        return adjustSectionBoundary(chart, id, moved).ok ? { touched: [id, second] } : null;
      },
      (before, after, id, seed) => {
        const [aBefore, bBefore] = [find(before, id), find(before, second)];
        const [aAfter, bAfter] = [find(after, id), find(after, second)];
        const [x, y] = [sectionBars(aBefore)!, sectionBars(bBefore)!];
        expect(sectionBars(aAfter)! + sectionBars(bAfter)!, `seed ${seed}`).toBe(x + y);
        const beforeText = [aBefore, bBefore]
          .flatMap((s) => [s.notes, ...s.changes.map((c) => c.note)])
          .map((n) => n.trim())
          .filter(Boolean);
        const afterAllText = [aAfter, bAfter]
          .flatMap((s) => [s.notes, ...s.changes.map((c) => c.note)])
          .join('\n');
        for (const note of beforeText) expect(afterAllText, `seed ${seed}`).toContain(note);
        if (before.content.bpm === null) return;
        const runsBefore = sectionRuns(before);
        const expected = [...bars(runsBefore, id, x), ...bars(runsBefore, second, y)];
        const runsAfter = sectionRuns(after);
        const actual = [
          ...bars(runsAfter, id, sectionBars(aAfter)),
          ...bars(runsAfter, second, sectionBars(bAfter)),
        ];
        expect(actual, `seed ${seed}`).toEqual(expected);

        // Moving back by `-moved` must also preserve every bar's tempo and metre.
        const roundTrip = structuredClone(after);
        expect(adjustSectionBoundary(roundTrip, id, -moved).ok, `seed ${seed}`).toBe(true);
        const runsBack = sectionRuns(roundTrip);
        expect(
          [...bars(runsBack, id, x), ...bars(runsBack, second, y)],
          `seed ${seed} round-trip`,
        ).toEqual(expected);
      },
    );
  });
});
