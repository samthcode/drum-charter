import { describe, expect, it } from 'vitest';
import { mergeWithNext, splitMusic, splitSection } from './arrange';
import { sectionBars } from './bar-count';
import { playOrder } from './drum-form';
import { newDrumSheet, validPolyrhythm, type Drum, type DrumSheet, type PlaysFrom } from './drums';
import {
  emptyLibrary,
  LibrarySchema,
  newChart,
  newSection,
  newSong,
  uid,
  type Chart,
} from './model';
import { carryDraft, samePlace, type Carried } from './score-moves';
import { scoresByBar } from './score-placement';
import { barMeters } from './section-tempo';
import { dice } from './test-dice';

const METERS = ['4/4', '4/4', '2/4', '3/4', '6/8'];
const VOICES: Drum[] = ['snare', 'kick', 'hat', 'ride', 'crash'];

/** Three sections of scores, in which no two bars of music are the same. */
function randomChart(seed: number, { mixed = false, past = false } = {}): Chart {
  const { chance, pick, upTo } = dice(seed);
  let made = 0;
  const score = (): DrumSheet => {
    const voice = made++;
    const meter = mixed ? pick(['4/4', '4/4', '2/4', '3/4'] as const) : '4/4';
    const sheet = { ...newDrumSheet(meter), name: `Score ${voice}` };
    const beats = sheet.bars[0].length;
    sheet.bars = Array.from({ length: pick([1, 1, 2, 4, 8]) }, (_, bar) =>
      Array.from({ length: beats }, (_, beat) => ({
        division: 4,
        hits: [
          { tick: 0, drum: VOICES[voice % VOICES.length] },
          ...(beat === bar % beats
            ? [{ tick: 12 * (1 + (Math.floor(bar / beats) % 3)), drum: 'floor' as Drum }]
            : []),
          ...(beat === Math.floor(voice / VOICES.length)
            ? [{ tick: 24, drum: 'high' as Drum }]
            : []),
        ].filter((hit, i, all) => all.findIndex((h) => h.drum === hit.drum) === i),
      })),
    );
    const last = sheet.bars.length - 1;
    if (last && chance(0.3)) sheet.passages = [{ start: 0, end: upTo(last), plays: 2 }];
    if (last && chance(0.2)) {
      const bar = upTo(last - 1);
      const across = { bar, beat: beats - 1, beats: 2, steps: 3 };
      const rhythm = { ...across, hits: [{ tick: 0, drum: 'cowbell' as Drum }] };
      // One may not cross the end of a repeat.
      if (validPolyrhythm(sheet, rhythm)) sheet.polyrhythms = [rhythm];
    }
    if (chance(0.3))
      sheet.expressions = [
        { kind: 'dynamic', at: { bar: upTo(last), beat: 0, tick: 0 }, value: pick(['p', 'f']) },
      ];
    return sheet;
  };
  const chart = newChart(newSong('Test').id);
  chart.content.bpm = 120;
  chart.content.meter = '4/4';
  chart.content.sections = Array.from({ length: 3 }, (_, i) => {
    const bars = pick([2, 4, 7, 8, 9]);
    const section = { ...newSection(`Part ${i}`, 'verse'), bars, barsAuto: false };
    section.sheets = Array.from({ length: upTo(3) }, () => {
      const sheet = score();
      if (chance(0.15)) return sheet;
      const bar = 1 + upTo(bars - 1 + (past ? 4 : 0));
      return { ...sheet, playsFrom: { bar, ...(chance(0.5) && { loop: true }) } };
    });
    if (mixed && chance(0.5))
      section.changes = [
        { id: uid(), bar: 2 + upTo(bars - 2), bpm: null, meter: pick(METERS), note: '' },
      ];
    return section;
  });
  return chart;
}

/** The written bar heard in each bar of a section. */
function heard(chart: Chart, id: string) {
  const { sections } = chart.content;
  const { sheets = [] } = sections.find((s) => s.id === id)!;
  return scoresByBar(sheets, barMeters(sections, id, chart.content)!).map(
    (bar) =>
      bar && `${JSON.stringify(bar.sheet.bars[playOrder(bar.sheet)[bar.index].bar])} ${bar.fit}`,
  );
}
function expectValid(chart: Chart, seed: number) {
  const library = emptyLibrary();
  library.charts.push(chart);
  library.songs.push({ ...newSong('Test'), id: chart.songId });
  expect(LibrarySchema.safeParse(library).error, `seed ${seed}`).toBeUndefined();
}
const KINDS = [{}, { mixed: true }, { past: true }, { mixed: true, past: true }];
const cases = Array.from({ length: 800 }, (_, i) => ({ seed: i + 1, kind: KINDS[i % 4] }));

describe('scores through random splits and merges', () => {
  it('plays the same bars after a split, or says which score could not be cut', () => {
    let [exact, copied, uncut] = [0, 0, 0];
    for (const { seed, kind } of cases) {
      const chart = randomChart(seed, kind);
      const [{ id, bars }] = chart.content.sections;
      const before = heard(chart, id);
      const at = 1 + dice(seed + 9000).upTo(bars! - 2);
      const music = splitMusic(chart, id, at)!;
      const second = splitSection(chart, id, at)!;
      const after = [...heard(chart, id), ...heard(chart, second)];
      expect(after.slice(0, at), `seed ${seed}`).toEqual(before.slice(0, at));
      if (music.uncut.length) uncut++;
      else {
        expect(after, `seed ${seed}`).toEqual(before);
        if (music.copies.length) copied++;
        else exact++;
      }
      expectValid(chart, seed);
    }
    // Every kind of split came up, and few could not be kept.
    expect(Math.min(exact, copied)).toBeGreaterThan(50);
    expect(uncut).toBeGreaterThan(0);
    expect(uncut).toBeLessThan(cases.length / 20);
  });

  it('joins a split back into the scores it began with', () => {
    for (const { seed, kind } of cases) {
      const chart = randomChart(seed, kind);
      const [section] = chart.content.sections;
      const before = heard(chart, section.id);
      const was = section.sheets!.map((s) => s.id).sort();
      const at = 1 + dice(seed + 9000).upTo(section.bars! - 2);
      if (splitMusic(chart, section.id, at)!.uncut.length) continue;
      splitSection(chart, section.id, at);
      mergeWithNext(chart, section.id);
      expect(heard(chart, section.id), `seed ${seed}`).toEqual(before);
      expect(section.sheets?.map((s) => s.id).sort() ?? [], `seed ${seed}`).toEqual(was);
    }
  });

  it('plays every bar that was heard after a merge', () => {
    for (const { seed, kind } of cases) {
      const chart = randomChart(seed, kind);
      const [first, second, third] = chart.content.sections;
      const { chance } = dice(seed + 9000);
      const loop = first.sheets!.find((s) => s.playsFrom?.loop);
      if (loop && chance(0.4))
        second.sheets!.unshift({
          ...structuredClone(loop),
          id: uid(),
          playsFrom: { bar: 1, loop: true },
        });
      const before = [...heard(chart, first.id), ...heard(chart, second.id)];
      const beside = heard(chart, third.id);
      mergeWithNext(chart, first.id);
      const after = heard(chart, first.id);
      expect(sectionBars(first)).toBe(before.length);
      // What still sounds at the join fills a silence. It never takes a bar from anything else.
      const kept = after.map((bar, i) => (before[i] === null ? null : bar));
      const lost = before.flatMap((bar, i) => (bar === kept[i] ? [] : [i]));
      expect(lost, `seed ${seed}`).toEqual([]);
      expect(heard(chart, third.id), `seed ${seed}`).toEqual(beside);
      expectValid(chart, seed);
    }
  });
});

describe('scores in an open form, whatever is done to its count', () => {
  it('only takes along those last placed at the end, and puts every one back', () => {
    let [followed, stayed, returned] = [0, 0, 0];
    for (let seed = 1; seed <= 400; seed++) {
      const { chance, pick, upTo } = dice(seed);
      const place = (count: number, length: number): PlaysFrom => {
        const loop = chance(0.15);
        const bar = chance(0.5) ? Math.max(1, count - length + 1) : 1 + upTo(count + 1);
        return { bar, ...(loop && { loop }) };
      };
      const opened = 1 + upTo(23);
      const counts = [opened, ...Array.from({ length: 4 }, () => 1 + upTo(23))];
      let shown = opened;
      let sheets: DrumSheet[] = [1, 1, 2, 4].map((length, i) => {
        const sheet = { ...newDrumSheet('4/4'), id: `${i}` };
        sheet.bars = Array.from({ length }, () => structuredClone(sheet.bars[0]));
        return chance(0.1) ? sheet : { ...sheet, playsFrom: place(opened, length) };
      });
      /** Where each was last placed, and the count that showed. */
      const put = sheets.map(({ playsFrom }) => ({ playsFrom, count: opened }));
      let carried: Carried = { bars: opened, automatic: false, scores: {} };
      const show = (count: number, automatic: boolean) => {
        shown = count;
        const next = carryDraft(sheets, carried, count, automatic);
        if (next) ({ sheets, carried } = next);
      };
      const check = (automatic: boolean, before: readonly DrumSheet[], what: string) =>
        sheets.forEach(({ playsFrom, bars: { length } }, i) => {
          const { playsFrom: from, count } = put[i];
          const ended =
            !!from &&
            !from.loop &&
            from.bar + length - 1 === count &&
            !(from.bar === 1 && length > 1);
          const said = `seed ${seed}, ${what}, score ${i}`;
          if (!ended || shown === count) expect(playsFrom, said).toEqual(from);
          else if (automatic)
            expect(playsFrom, said).toEqual({ bar: Math.max(1, shown - length + 1) });
          else expect(playsFrom, said).toEqual(before[i].playsFrom);
          if (!ended) stayed++;
          else if (automatic && shown !== count) followed++;
        });

      show(opened, false);
      for (let step = 0; step < 12; step++) {
        const before = sheets;
        if (chance(0.3)) {
          const i = upTo(3);
          const playsFrom = place(shown, sheets[i].bars.length);
          // The form tells a placing by the place having changed.
          if (samePlace(playsFrom, sheets[i].playsFrom)) continue;
          sheets = sheets.map((s, n) => (n === i ? { ...s, playsFrom } : s));
          put[i] = { playsFrom, count: shown };
          show(shown, carried.automatic);
          check(carried.automatic, before, `step ${step} placed`);
        } else {
          const automatic = chance(0.5);
          show(pick(counts), automatic);
          check(automatic, before, `step ${step} ${automatic ? 'auto' : 'typed'} ${shown}`);
        }
      }
      // Each goes back to where it was placed, typed or worked out.
      for (const [i, { playsFrom, count }] of put.entries()) {
        show(count, chance(0.5));
        expect(sheets[i].playsFrom, `seed ${seed}, back to ${count}`).toEqual(playsFrom);
        returned++;
      }
    }
    expect(Math.min(followed, stayed, returned)).toBeGreaterThan(1000);
  });
});
