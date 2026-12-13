import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DrumBar, DrumScore } from '@/components/drum-stave';
import {
  beatLengths,
  divisions,
  fitsGrid,
  METRES,
  newDrumSheet,
  saveMusic,
  sectionMeter,
  toggleHit,
  type DrumBeat,
} from './drums';
import {
  beamRuns,
  chordLayout,
  graceChord,
  measureWidths,
  spellBeat,
  stemLength,
  restSpans,
  scoreLines,
  staveLead,
} from './drum-notation';
import { DrumSheetSchema } from './drum-schema';
import { emptyLibrary, newSection } from './model-core';
import { createDemo } from './demo';
import { createBackup, mergeBackup, parseBackup } from './storage';

describe('drum notation', () => {
  it('spells every possible single-beat rhythm exactly, including sparse tuplets', () => {
    for (const length of [48, 72]) {
      for (const division of divisions(length)) {
        for (let mask = 0; mask < 2 ** division; mask++) {
          const beat: DrumBeat = { division, hits: [] };
          for (let i = 0; i < division; i++)
            if (mask & (1 << i)) beat.hits.push({ drum: 'snare', tick: (i * length) / division });
          const { events, tuplet } = spellBeat(beat, length, false);
          const scale = tuplet === 2 ? 1.5 : tuplet ? 2 / 3 : 1;
          let tick = 0;
          for (const event of events) {
            expect(event.tick).toBe(tick);
            tick += (192 / event.value) * (event.dotted ? 1.5 : 1) * scale;
          }
          expect(tick).toBe(length);
          expect(events.flatMap((event) => event.hits)).toEqual(beat.hits);
        }
      }
    }
  });
  it('writes a compound duplet as two beamed eighths with a 2', () => {
    const { events, tuplet } = spellBeat(
      {
        division: 6,
        hits: [
          { tick: 0, drum: 'snare' },
          { tick: 36, drum: 'floor' },
        ],
      },
      72,
      false,
    );
    expect(tuplet).toBe(2);
    expect(events.map((e) => e.value)).toEqual([8, 8]);
    expect(beamRuns(events)).toHaveLength(1);
  });
  it('separates hands and feet, toggles individual heads and replaces hat variants', () => {
    const beat: DrumBeat = { division: 4, hits: [] };
    for (const tick of [0, 12, 24, 36]) toggleHit(beat, { tick, drum: 'hat' });
    toggleHit(beat, { tick: 0, drum: 'kick' });
    toggleHit(beat, { tick: 0, drum: 'snare' });
    toggleHit(beat, { tick: 0, drum: 'snare' });
    toggleHit(beat, { tick: 36, drum: 'open' });
    expect(beat.hits.map((h) => h.drum)).toEqual(['hat', 'kick', 'hat', 'hat', 'open']);
    expect(spellBeat(beat, 48, true).events.map((e) => e.value)).toEqual([4]);
    const hands = spellBeat(beat, 48, false);
    expect(hands.events.map((e) => e.value)).toEqual([16, 16, 16, 16]);
    expect(beamRuns(hands.events)).toHaveLength(1);
    expect(fitsGrid(beat.hits, 48, 3)).toBe(false);
    expect(fitsGrid(beat.hits, 48, 2)).toBe(false);
  });
  it('groups compound and odd metres and never reflows a saved fill', () => {
    for (const meter of METRES) {
      const sheet = newDrumSheet(meter);
      const [n, d] = meter.split('/').map(Number);
      expect(beatLengths(meter).reduce((a, b) => a + b)).toBe((n * 192) / d);
      expect(DrumSheetSchema.parse(sheet)).toEqual(sheet);
    }
    const [one, two] = [newSection(), newSection()];
    one.changes = [{ id: 'change', bar: 3, bpm: null, meter: '6/8', note: '' }];
    expect(sectionMeter('4/4', [one, two], one.id)).toBe('4/4');
    expect(sectionMeter('4/4', [one, two], two.id)).toBe('6/8');
    one.cue = true;
    expect(sectionMeter('4/4', [one, two], two.id)).toBe('6/8');
    one.bars = 2;
    expect(sectionMeter('4/4', [one, two], two.id)).toBe('4/4');
    expect(beatLengths('7/8')).toEqual([48, 48, 72]);
  });
  it('rejects malformed or colliding hits, oversized bars and off-grid positions', () => {
    const sheet = newDrumSheet('4/4');
    const beat = sheet.bars[0][0];
    for (const tick of [-1, 1, 12, 48, 129]) {
      beat.hits = [{ tick, drum: 'kick' }];
      expect(DrumSheetSchema.safeParse(sheet).success).toBe(false);
    }
    beat.hits = [
      { tick: 0, drum: 'hat' },
      { tick: 0, drum: 'open' },
    ];
    expect(DrumSheetSchema.safeParse(sheet).success).toBe(false);
    beat.hits = [];
    sheet.bars[0].pop();
    expect(DrumSheetSchema.safeParse(sheet).success).toBe(false);
  });
});

it('keeps music independent of placements and private to the right backup scope', () => {
  const { song, chart } = createDemo();
  const library = emptyLibrary();
  library.charts = [chart];
  library.songs = [song];
  const sheet = newDrumSheet('4/4');
  sheet.name = 'Pocket';
  sheet.hidden = true;
  sheet.bars[0][0].hits = [{ tick: 0, drum: 'kick' }];
  chart.content.sections[0].sheets = [sheet];
  saveMusic(library, sheet);
  const other = newDrumSheet('3/4');
  other.name = 'Elsewhere';
  saveMusic(library, other);
  const project = createBackup(library, chart.id);
  expect(JSON.stringify(project)).not.toContain('Elsewhere');
  const imported = mergeBackup(emptyLibrary(), parseBackup(JSON.stringify(project)));
  expect(imported.sheetMusic?.map((s) => s.name)).toEqual(['Pocket']);
  expect(imported.sheetMusic?.[0].hidden).toBeUndefined();
  const full = parseBackup(JSON.stringify(createBackup(library)));
  expect(mergeBackup(imported, full).sheetMusic?.map((s) => s.name)).toEqual([
    'Elsewhere',
    'Pocket',
  ]);
  sheet.bars[0][0].hits = [];
  expect(library.sheetMusic?.[1].bars[0][0].hits[0].drum).toBe('kick');
});

it('round-trips identical scores separately and handles an edited score with the same ID', () => {
  const lib = emptyLibrary();
  const score = newDrumSheet('4/4');
  saveMusic(lib, score);
  saveMusic(lib, score);
  const backup = parseBackup(JSON.stringify(createBackup(lib)));
  const restored = mergeBackup(emptyLibrary(), backup);
  expect(restored.sheetMusic).toEqual(lib.sheetMusic);
  expect(mergeBackup(restored, backup).sheetMusic).toEqual(lib.sheetMusic);
  restored.sheetMusic![0].name = 'Edited';
  const merged = mergeBackup(restored, backup);
  expect(new Set(merged.sheetMusic!.map((s) => s.id)).size).toBe(3);
  expect(mergeBackup(merged, backup).sheetMusic).toEqual(merged.sheetMusic);
});

it('beams a syncopated 16th, eighth, 16th figure and carries short internal rests', () => {
  const figure = (division: number, ticks: number[]) =>
    spellBeat({ division, hits: ticks.map((tick) => ({ drum: 'snare', tick })) }, 48, false).events;
  const syncopation = figure(4, [0, 12, 36]);
  expect(syncopation.map((e) => e.value)).toEqual([16, 8, 16]);
  expect(beamRuns(syncopation)).toHaveLength(1);
  const offbeat = figure(4, [12, 24, 36]);
  expect(offbeat.map((e) => e.hits.length)).toEqual([0, 1, 1, 1]);
  expect(beamRuns(offbeat).map((r) => r.length)).toEqual([1, 3]);
  const six = figure(6, [0, 8, 32]);
  const groups = beamRuns(six);
  expect(groups[0].map((e) => e.tick)).toEqual([0, 8, 32]);
  expect(groups[1][0].hits).toEqual([]);
});

it('groups rests per voice without spanning a bar or a line break', () => {
  const beats = newDrumSheet('4/4').bars[0];
  beats[0].hits.push({ drum: 'snare', tick: 0 });
  beats[2].hits.push({ drum: 'kick', tick: 0 });
  expect(restSpans(beats, true, 0, 4, '4/4')).toEqual([2, 0, 1, 1]);
  expect(restSpans(beats, false, 0, 4, '4/4')).toEqual([1, 1, 2, 0]);
  expect(restSpans(beats, true, 1, 4, '4/4')).toEqual([1, 1, 1, 1]);
});
it('packs whole bars, emits one time signature and only wraps busy lines between beats', () => {
  const sheet = newDrumSheet('4/4');
  sheet.bars = Array.from({ length: 4 }, () => newDrumSheet('4/4').bars[0]);
  for (const beat of sheet.bars.flat()) {
    beat.division = 4;
    for (const tick of [0, 12, 24, 36]) beat.hits.push({ drum: 'hat', tick });
  }
  expect(scoreLines(sheet, 670, true)).toHaveLength(4);
  const packed = scoreLines(sheet, 920, true);
  expect(packed.map((line) => line.ranges.length)).toEqual([2, 2]);
  expect(packed.map((line) => line.showMeter)).toEqual([true, false]);
  const whole = scoreLines(sheet, 320, true);
  expect(whole.map((line) => line.ranges.length)).toEqual([1, 1, 1, 1]);
  const busy = newDrumSheet('12/8');
  for (const beat of busy.bars[0]) {
    beat.division = 6;
    beat.hits.push({ tick: 12, drum: 'snare' });
  }
  const lines = scoreLines(busy, 300, true);
  expect(lines.flatMap((line) => line.ranges)).toEqual([
    { bar: 0, from: 0, to: 2 },
    { bar: 0, from: 2, to: 4 },
  ]);
});

it('places chord dots to the right of displaced heads and leaves space for a ghost snare', () => {
  const mid = { tick: 0, drum: 'mid' } as const;
  const heads = chordLayout([{ tick: 0, drum: 'high' }, mid], false);
  expect(new Set(heads.map((h) => h.dotY)).size).toBe(2);
  expect(heads.every((head) => head.dotX > Math.max(...heads.map((h) => h.right)))).toBe(true);
  const [snare, tom] = chordLayout([mid, { tick: 0, drum: 'snare', mark: 'ghost' }], false);
  expect(snare.right).toBeLessThan(tom.offset - (tom.right - tom.offset));
});

it('separates the outer parentheses of consecutive ghosted tom chords', () => {
  const beats = newDrumSheet('6/8').bars[0];
  const first = beats[0];
  first.division = 6;
  for (const tick of [0, 12]) {
    for (const drum of ['high', 'mid'] as const) first.hits.push({ tick, drum, mark: 'ghost' });
  }
  const step = measureWidths({ beats, lengths: beatLengths('6/8') })[0] / first.division;
  const chord = chordLayout(first.hits.slice(0, 2), false);
  const width = Math.max(...chord.map((h) => h.right)) - Math.min(...chord.map((h) => h.left));
  expect(step).toBeGreaterThan(width);
});

it('keeps grace notes clear of signatures, continuation clefs and preceding barlines', () => {
  const beat: DrumBeat = { division: 2, hits: [{ tick: 0, drum: 'snare' }] };
  for (const prefix of ['4/4', '12/8', 'clef', 'barline'] as const) {
    const plain = staveLead(beat, prefix);
    const flam = { ...beat.hits[0], mark: 'flam' } as const;
    expect(staveLead({ ...beat, hits: [flam] }, prefix)).toBeGreaterThan(plain);
    expect(staveLead({ ...beat, hits: [{ ...flam, tick: 24 }] }, prefix)).toBe(plain);
  }
});

it('keeps the whole-bar rest of an empty compound measure on one system', () => {
  const sheet = newDrumSheet('12/8');
  sheet.bars.push(newDrumSheet('12/8').bars[0]);
  sheet.bars[1][0].hits.push({ tick: 0, drum: 'kick' });
  const ranges = scoreLines(sheet, 290, true).flatMap((line) => line.ranges);
  expect(ranges.filter((range) => range.bar === 0)).toEqual([{ bar: 0, from: 0, to: 4 }]);
});

it('wraps a dense 6/4 measure as many times as needed and keeps each beat exactly once', () => {
  const score = newDrumSheet('6/4');
  for (const beat of score.bars[0]) {
    beat.division = 6;
    for (let tick = 0; tick < 48; tick += 8) beat.hits.push({ tick, drum: 'snare', mark: 'ghost' });
  }
  const systems = scoreLines(score, 290, true);
  expect(systems.length).toBeGreaterThan(2);
  expect(systems.flatMap((s) => s.ranges.map(({ from, to }) => [from, to]))).toEqual([
    [0, 1],
    [1, 2],
    [2, 3],
    [3, 4],
    [4, 5],
    [5, 6],
  ]);
});

it('shares one stem between adjacent ghost heads and between simultaneous flams', () => {
  const notes = (['high', 'mid'] as const).map((drum) => ({ drum, tick: 0 }));
  const ghost = chordLayout(
    notes.map((h) => ({ ...h, mark: 'ghost' })),
    false,
  );
  const normal = chordLayout(notes, false);
  expect(ghost.every((h) => h.groupedGhost)).toBe(true);
  expect(ghost.map((h) => h.offset)).toEqual(normal.map((h) => h.offset));
  const flam = graceChord(notes.map((h) => ({ ...h, mark: 'flam' })));
  expect(flam.map((h) => h.y)).toEqual(normal.map((h) => h.y));
  expect(flam[0].x).toBeLessThan(0);
  expect(flam[1].x).toBeGreaterThan(0);
});

it('uses the same reading layout for identical hits on different input grids', () => {
  const sheet = newDrumSheet('4/4');
  for (const beat of sheet.bars[0]) beat.hits = [{ drum: 'snare', tick: 0 }];
  const expected = scoreLines(sheet, 300, true);
  for (const division of [1, 2, 3, 4, 6]) {
    for (const beat of sheet.bars[0]) beat.division = division;
    expect(scoreLines(sheet, 300, true)).toEqual(expected);
  }
});

it('reserves horizontal clearance for either ghost head in a mixed pair', () => {
  for (const [upper, lower] of [
    ['open', 'high'],
    ['snare', 'floor'],
    ['high', 'mid'],
    ['mid', 'snare'],
    ['kick', 'pedal'],
  ] as const) {
    for (const ghost of [upper, lower]) {
      const chord = chordLayout(
        [upper, lower].map((drum) => ({
          drum,
          tick: 0,
          mark: drum === ghost ? 'ghost' : undefined,
        })),
        upper === 'kick',
      );
      const [left, right] = chord.sort((a, b) => a.offset - b.offset);
      expect(left.right).toBeLessThan(right.left);
    }
  }
});

it('clears a marked hit with an ordinary tap while keeping the rest of the chord', () => {
  const beat: DrumBeat = {
    division: 2,
    hits: [
      { tick: 0, drum: 'snare', mark: 'accent' },
      { tick: 0, drum: 'kick' },
    ],
  };
  toggleHit(beat, { tick: 0, drum: 'snare' });
  expect(beat.hits).toEqual([{ tick: 0, drum: 'kick' }]);
});

it('reserves more space at the beat boundary for an isolated flag than a beamed note', () => {
  const bar = newDrumSheet('4/4').bars[0];
  for (const beat of bar) beat.division = 4;
  bar[0].hits.push({ tick: 36, drum: 'floor' });
  for (const beat of bar.slice(1))
    for (const tick of [0, 12, 24, 36]) beat.hits.push({ tick, drum: 'snare' });
  const widths = measureWidths({ beats: bar, lengths: beatLengths('4/4') });
  expect(widths[0]).toBeGreaterThan(widths[1]);
});

it('lifts isolated flags above displaced tom heads for eighths and sixteenths', () => {
  for (const tick of [24, 36]) {
    const beat: DrumBeat = {
      division: 4,
      hits: [
        { tick, drum: 'high' },
        { tick, drum: 'mid' },
      ],
    };
    const singles = spellBeat({ ...beat, hits: beat.hits.slice(0, 1) }, 48, false).events;
    const chord = spellBeat(beat, 48, false).events;
    expect(stemLength([chord.at(-1)!], false)).toBeGreaterThan(
      stemLength([singles.at(-1)!], false),
    );
  }
});

it('renders non-interactive DrumScore and DrumBar without interactive beat boxes', () => {
  const sheet = newDrumSheet('4/4');
  sheet.bars[0][0].hits.push({ tick: 0, drum: 'crash', mark: 'accent' }, { tick: 0, drum: 'kick' });
  const scoreHtml = renderToStaticMarkup(createElement(DrumScore, { sheet }));
  const barHtml = renderToStaticMarkup(
    createElement(DrumBar, { bar: sheet.bars[0], meter: sheet.meter }),
  );
  expect(scoreHtml).toContain('<svg');
  expect(barHtml).toContain('<svg');
  expect(scoreHtml).not.toContain('cursor:pointer');
  expect(barHtml).not.toContain('cursor:pointer');
});
