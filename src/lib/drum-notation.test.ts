import { describe, expect, it } from 'vitest';
import {
  beatLengths,
  describeBeat,
  divisions,
  fitsBeat,
  fitsGrid,
  gridTick,
  joinBeat,
  KIT,
  splitBeat,
  PART_DIVISIONS,
  PART_LENGTH,
  METRES,
  newDrumSheet,
  saveMusic,
  sectionMeter,
  type DrumBeat,
} from './drums';
import { paintHit } from './drum-brush';
import {
  beamRuns,
  measureBeats,
  chordLayout,
  secondaryBeams,
  graceChord,
  spellBeat,
  stemLength,
  restSpans,
} from './drum-notation';
import { computeBarLayout } from '@/components/drum-stave';
import { measureWidths, scoreLines, staveLead } from './score-lines';
import { DrumSheetSchema } from './drum-schema';
import { emptyLibrary, newSection } from './model-core';
import { createDemo } from './demo';
import { createBackup, mergeBackup, parseBackup } from './storage';

describe('drum notation', () => {
  // Walk the spelt events, checking each starts where the previous one ends.
  function spelledLength(beat: DrumBeat, length: number) {
    const { events, tuplets } = spellBeat(beat, length, false);
    let tick = 0;
    for (const event of events) {
      expect(event.at).toBeCloseTo(tick, 6);
      const ratio = event.group === undefined ? 1 : tuplets[event.group].ratio;
      tick += (192 / event.value) * (event.dotted ? 1.5 : 1) * ratio;
    }
    expect(events.flatMap((event) => event.hits)).toEqual(beat.hits);
    for (const group of tuplets)
      expect(
        events
          .slice(group.first, group.last + 1)
          .every((e) => e.group === events[group.first].group),
      ).toBe(true);
    return tick;
  }
  it('spells every possible single-beat rhythm exactly, including sparse tuplets', () => {
    for (const length of [48, 72]) {
      for (const division of divisions(length)) {
        for (let mask = 0; mask < 2 ** division; mask++) {
          const beat: DrumBeat = { division, hits: [] };
          for (let i = 0; i < division; i++)
            if (mask & (1 << i))
              beat.hits.push({ drum: 'snare', tick: gridTick(i, length, division) });
          expect(spelledLength(beat, length)).toBeCloseTo(length, 6);
        }
      }
    }
  });
  it('spells every rhythm of a beat split into eighths with different grids', () => {
    for (const length of [48, 72]) {
      const parts = length / PART_LENGTH;
      const combos: number[][] = [[]];
      for (let p = 0; p < parts; p++)
        combos.splice(
          0,
          combos.length,
          ...combos.flatMap((c) => PART_DIVISIONS.map((n) => [...c, n])),
        );
      for (const split of combos) {
        // Sample the masks of dense beats to keep the test quick.
        const steps = split.reduce((sum, n) => sum + n, 0);
        const stride = Math.max(1, Math.floor(2 ** steps / 256)) | 1;
        for (let mask = 0; mask < 2 ** steps; mask += stride) {
          const beat: DrumBeat = {
            division: length / 24,
            hits: [],
            split: split.map((division) => ({ division })),
          };
          let bit = 0;
          split.forEach((n, p) => {
            for (let i = 0; i < n; i++, bit++)
              if (mask & (1 << bit))
                beat.hits.push({
                  drum: 'snare',
                  tick: p * PART_LENGTH + gridTick(i, PART_LENGTH, n),
                });
          });
          expect(fitsBeat(beat, length)).toBe(true);
          expect(spelledLength(beat, length)).toBeCloseTo(length, 6);
        }
      }
    }
  }, 30_000);
  const snares = (...ticks: number[]) => ticks.map((tick) => ({ tick, drum: 'snare' as const }));
  it('writes a 16th triplet beside two 16ths under one beam, numbering only the triplet', () => {
    const beat: DrumBeat = {
      division: 2,
      split: [{ division: 3 }, { division: 2 }],
      hits: snares(0, 8, 16, 24, 36),
    };
    const { events, tuplets } = spellBeat(beat, 48, false);
    expect(events.map((e) => e.value)).toEqual([16, 16, 16, 16, 16]);
    expect(tuplets).toEqual([{ n: 3, first: 0, last: 2, ratio: 2 / 3 }]);
    const runs = beamRuns(events);
    expect(runs).toHaveLength(1);
    // The 16th beam breaks between the triplet and the plain 16ths.
    expect(secondaryBeams(runs[0], events)).toEqual([
      { level: 2, from: 0, to: 1 },
      { level: 2, from: 1, to: 2 },
      { level: 2, from: 3, to: 4 },
    ]);
  });
  it('writes 32nds with a third beam that breaks at the half beat', () => {
    const { events } = spellBeat({ division: 8, hits: snares(0, 6, 12, 18, 24, 30) }, 48, false);
    expect(events.map((e) => e.value)).toEqual([32, 32, 32, 32, 32, 32, 16]);
    const [run] = beamRuns(events).filter((r) => r[0].hits.length);
    const third = secondaryBeams(run, events).filter((b) => b.level === 3);
    expect(third.map((b) => [b.from, b.to])).toEqual([
      [0, 1],
      [1, 2],
      [2, 3],
      [4, 5],
    ]);
  });
  it('keeps a dotted 16th and 32nd but never lets a 32nd hide the half beat', () => {
    const { events } = spellBeat({ division: 8, hits: snares(0, 18, 30) }, 48, false);
    expect(events.map((e) => [e.value, e.dotted, e.hits.length > 0])).toEqual([
      [16, true, true],
      [32, false, true],
      [32, false, false],
      [32, false, true],
      [16, false, false],
    ]);
  });
  it('spaces quintuplets and septuplets evenly though their ticks round', () => {
    for (const n of [5, 7]) {
      const hits = Array.from({ length: n }, (_, i) => ({
        tick: gridTick(i, 48, n),
        drum: 'snare' as const,
      }));
      expect(fitsGrid(hits, 48, n)).toBe(true);
      expect(fitsGrid(hits, 48, 8)).toBe(false);
      const { events, tuplets } = spellBeat({ division: n, hits }, 48, false);
      expect(tuplets.map((t) => t.n)).toEqual([n]);
      expect(events.map((e) => e.at)).toEqual(Array.from({ length: n }, (_, i) => (i * 48) / n));
      expect(events.every((e) => e.value === 16)).toBe(true);
    }
  });
  it('gives the dense part of a mixed beat more room than its share of time', () => {
    const beat: DrumBeat = { division: 8, hits: snares(0, 6, 12, 18, 24) };
    const [{ place }] = measureBeats({ beats: [beat], lengths: [48] });
    expect(place(0)).toBe(0);
    expect(place(48)).toBe(1);
    expect(place(24)).toBeGreaterThan(0.5);
    // Beats on an original grid keep equal steps.
    expect(
      measureBeats({ beats: [{ division: 4, hits: snares(0, 12) }], lengths: [48] })[0].place(12),
    ).toBe(0.25);
  });
  it('keeps an eighth followed by two close 32nds in proportion to ordinary eighths', () => {
    const groove: DrumBeat = {
      division: 2,
      hits: [
        { tick: 0, drum: 'hat' },
        { tick: 0, drum: 'kick' },
        { tick: 24, drum: 'hat' },
      ],
    };
    const fill: DrumBeat = {
      division: 2,
      split: [{ division: 1 }, { division: 4 }],
      hits: [
        { tick: 0, drum: 'hat' },
        { tick: 0, drum: 'snare' },
        { tick: 24, drum: 'hat' },
        ...snares(36, 42),
      ],
    };
    for (const editing of [false, true]) {
      const [plain, mixed] = measureBeats({ beats: [groove, fill], lengths: [48, 48] }, editing);
      expect(mixed.width).toBeLessThanOrEqual(1.5 * plain.width);
      expect(mixed.place(24)).toBeLessThan(0.5);
    }
  });
  it('leaves room beyond a beam only for an accent that is drawn there', () => {
    const sheet = newDrumSheet('4/4');
    const numberY = (...marked: ('hat' | 'snare')[]) => {
      sheet.bars[0][0] = {
        division: 3,
        hits: (['hat', 'snare'] as const).map((drum) => ({
          tick: 0,
          drum,
          ...(marked.includes(drum) ? { mark: 'accent' as const } : {}),
        })),
      };
      sheet.bars[0][0].hits.push({ tick: 16, drum: 'hat' }, { tick: 32, drum: 'hat' });
      return computeBarLayout(sheet.bars[0], '4/4').parts[0].layouts[0].geometry[0].numberY;
    };
    expect(numberY('snare')).toBe(numberY());
    expect(numberY('hat', 'snare')).toBeLessThan(numberY());
  });
  it('keeps a snare accent below the hat chord without stretching the preceding kick run', () => {
    const run: DrumBeat = {
      division: 8,
      hits: Array.from({ length: 8 }, (_, i) => ({ tick: i * 6, drum: 'kick' })),
    };
    const chord: DrumBeat = { division: 2, hits: [{ tick: 0, drum: 'hat' }, ...snares(0)] };
    const measure = { beats: [run, chord], lengths: [48, 48] };
    const plain = measureWidths(measure);
    chord.hits[1].mark = 'accent';
    expect(measureWidths(measure)).toEqual(plain);
    const [accent] = measureBeats(measure)[1].steps[0].accents;
    expect(accent.y).toBeGreaterThan(KIT.snare.y * 10);

    // With a kick too, the same position would give the two drums equal claim.
    chord.hits.push({ tick: 0, drum: 'kick' });
    const [trapped] = measureBeats(measure)[1].steps[0].accents;
    expect(trapped.y).toBe(KIT.snare.y * 10);
  });
  it('splits a beat into eighths that keep their hits, and joins it on a grid that fits', () => {
    const sixteenths: DrumBeat = { division: 4, hits: snares(0, 12, 36) };
    const split = splitBeat(sixteenths, 48)!;
    expect(split.split).toEqual([{ division: 2 }, { division: 2 }]);
    expect(fitsBeat(split, 48)).toBe(true);
    expect(joinBeat(split, 48)).toEqual({ division: 4, hits: sixteenths.hits });
    const sextuplets = splitBeat({ division: 6, hits: snares(0, 8, 32) }, 48)!;
    expect(sextuplets.split).toEqual([{ division: 3 }, { division: 3 }]);
    expect(splitBeat({ division: 3, hits: [] }, 72)?.split).toHaveLength(3);
    // Quintuplets span the beat, so their hits cannot land on an eighth's grid.
    expect(splitBeat({ division: 5, hits: snares(0, 10) }, 48)).toBeUndefined();
    // A triplet half beside 16ths has no single grid; a 32nd half joins as 1/32.
    const mixed: DrumBeat = {
      division: 2,
      split: [{ division: 3 }, { division: 2 }],
      hits: snares(8, 36),
    };
    expect(joinBeat(mixed, 48)).toBeUndefined();
    const fast: DrumBeat = {
      division: 2,
      split: [{ division: 4 }, { division: 1 }],
      hits: snares(6, 24),
    };
    expect(joinBeat(fast, 48)).toEqual({ division: 8, hits: fast.hits });
  });
  it('validates split beats and the new grids in saved music', () => {
    const sheet = newDrumSheet('4/4');
    sheet.bars[0][0] = {
      division: 2,
      split: [{ division: 3 }, { division: 4 }],
      hits: snares(8, 30),
    };
    sheet.bars[0][1] = { division: 7, hits: snares(0, 14, 41) };
    expect(DrumSheetSchema.parse(sheet)).toEqual(sheet);
    const offGrid = structuredClone(sheet);
    offGrid.bars[0][0].hits = snares(12);
    expect(DrumSheetSchema.safeParse(offGrid).success).toBe(false);
    const thirds = structuredClone(sheet);
    thirds.bars[0][0].split = [{ division: 3 }, { division: 4 }, { division: 1 }];
    expect(DrumSheetSchema.safeParse(thirds).success).toBe(false);
    const wholeGrid = structuredClone(sheet);
    wholeGrid.bars[0][0].split = [{ division: 5 }, { division: 4 }];
    expect(DrumSheetSchema.safeParse(wholeGrid).success).toBe(false);
    expect(describeBeat(sheet.bars[0][0], 48)).toBe(
      'first eighth 2 of 3 Snare; second eighth 2 of 4 Snare',
    );
  });
  it('writes a chosen compound quadruplet with a 4, not as 32nds', () => {
    const quad = (ticks: number[]) =>
      spellBeat(
        { division: 4, hits: ticks.map((tick) => ({ tick, drum: 'snare' as const })) },
        72,
        false,
      );
    for (const ticks of [
      [0, 18, 36, 54],
      [0, 18],
    ]) {
      const { events, tuplets } = quad(ticks);
      expect(tuplets.map((t) => t.n)).toEqual([4]);
      expect(events.filter((e) => e.hits.length).map((e) => e.value)).toEqual(ticks.map(() => 8));
    }
  });

  it('writes a compound duplet as two beamed eighths with a 2', () => {
    const { events, tuplets } = spellBeat(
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
    expect(tuplets.map((t) => t.n)).toEqual([2]);
    expect(events.map((e) => e.value)).toEqual([8, 8]);
    expect(beamRuns(events)).toHaveLength(1);
  });
  it('separates hands and feet, toggles individual heads and replaces hat variants', () => {
    const beat: DrumBeat = { division: 4, hits: [] };
    for (const tick of [0, 12, 24, 36]) paintHit(beat, { tick, drum: 'hat' }, {});
    paintHit(beat, { tick: 0, drum: 'kick' }, {});
    paintHit(beat, { tick: 0, drum: 'snare' }, {});
    paintHit(beat, { tick: 0, drum: 'snare' }, {});
    paintHit(beat, { tick: 36, drum: 'open' }, {});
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
  paintHit(beat, { tick: 0, drum: 'snare' }, {});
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

describe('inline score scaling', () => {
  const score = (bars: number, division = 2) => {
    const sheet = newDrumSheet('4/4');
    sheet.bars = Array.from({ length: bars }, () =>
      newDrumSheet('4/4').bars[0].map(() => ({
        division,
        hits: Array.from({ length: division }, (_, i) => ({
          drum: 'hat' as const,
          tick: (i * 48) / division,
        })),
      })),
    );
    return sheet;
  };
  const counts = (sheet: ReturnType<typeof score>, width: number, scale: number) =>
    scoreLines(sheet, width, false, 1, scale).map((line) => line.ranges.length);
  /** Rendered pixels per stave unit for every line. */
  const sizes = (sheet: ReturnType<typeof score>, width: number, scale: number) =>
    scoreLines(sheet, width, false, 1, scale).map((l) => (width * (l.share ?? 1)) / l.width);

  it('fits more bars on each line as a score shrinks, on a desktop and a phone', () => {
    expect(counts(score(8), 700, 1)).toEqual([4, 4]);
    expect(counts(score(8), 700, 0.6)).toEqual([6, 2]);
    expect(counts(score(8), 700, 0.5)).toEqual([8]);
    expect(counts(score(4, 4), 700, 1)).toEqual([3, 1]);
    expect(counts(score(4, 4), 700, 0.6)).toEqual([4]);
    expect(counts(score(4), 320, 1)).toEqual([2, 2]);
    expect(counts(score(4), 320, 0.5)).toEqual([4]);
    expect(counts(score(4, 4), 320, 1)).toEqual([1, 1, 1, 1]);
    expect(counts(score(4, 4), 320, 0.6)).toEqual([2, 2]);
  });

  it('keeps every bar once, fills the column and never grows the staff on the way down', () => {
    for (const width of [320, 700])
      for (const division of [2, 4])
        for (const bars of [1, 2, 5, 8]) {
          const sheet = score(bars, division);
          let previous = Infinity;
          let fewest = Infinity;
          for (const scale of [1, 0.95, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4]) {
            const lines = scoreLines(sheet, width, false, 1, scale);
            expect(lines.flatMap((l) => l.ranges.map((r) => r.bar))).toEqual(
              sheet.bars.map((_, i) => i),
            );
            expect(lines.length).toBeLessThanOrEqual(fewest);
            for (const line of lines.slice(0, -1)) expect(line.share ?? 1).toBe(1);
            for (const line of lines) expect(line.share ?? 1).toBeLessThanOrEqual(1);
            const [size, ...rest] = sizes(sheet, width, scale);
            for (const other of rest) expect(other).toBeCloseTo(size, 6);
            expect(size).toBeLessThanOrEqual(previous + 1e-9);
            previous = size;
            fewest = lines.length;
          }
        }
  });

  it('shrinks a short score in proportion instead of stretching it across the column', () => {
    for (const bars of [1, 2]) {
      const sheet = score(bars);
      const [full] = scoreLines(sheet, 700, false);
      for (const scale of [0.5, 0.6]) {
        const [line, ...rest] = scoreLines(sheet, 700, false, 1, scale);
        expect(rest).toEqual([]);
        expect(line.width).toBeCloseTo(full.width);
        expect(line.share).toBeCloseTo(scale);
        expect(sizes(sheet, 700, scale)[0]).toBeCloseTo(sizes(sheet, 700, 1)[0] * scale);
      }
    }
    // A short last line keeps the same size and stops short too.
    expect(scoreLines(score(7), 700, false, 1, 0.6).at(-1)!.share).toBeCloseTo(0.6);
  });

  it('wraps an enlarged score sooner without squeezing it', () => {
    expect(counts(score(4), 320, 1.2)).toEqual([1, 1, 1, 1]);
    for (const width of [320, 700])
      for (const division of [2, 4])
        for (const line of scoreLines(score(8, division), width, false, 1, 1.2)) {
          expect(line.share).toBeUndefined();
          expect(line.width).toBeLessThanOrEqual(width / (0.55 * 1.2) + 1e-9);
        }
  });

  it('keeps a two-bar repeat whole and ignores the score size in the large reader', () => {
    const sheet = score(8);
    sheet.signs = [{ bar: 6, kind: 'two' }];
    for (const scale of [1, 0.75, 0.6, 0.5]) {
      const lines = scoreLines(sheet, 700, false, 1, scale);
      const pair = lines.find((l) => l.ranges.some((r) => r.bar === 6))!;
      expect(pair.ranges.map((r) => r.bar)).toContain(7);
    }
    expect(scoreLines(sheet, 700, true, 1, 0.5)).toEqual(scoreLines(sheet, 700, true));
  });
});
