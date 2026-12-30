import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  appendRepeatBar,
  copyBars,
  copyBeats as copyBeatRun,
  copySteps as copyStepRun,
  describeClipboard,
  insertBars,
  parseClipboard,
  pasteClipboard,
  scoreSteps,
  type DrumClipboard,
  type PasteOptions,
} from './drum-clipboard';
import { DrumSheetSchema } from './drum-schema';
import {
  barMeter,
  beatCells,
  beatLengths,
  divisions,
  emptyBar,
  gridTick,
  gridTicks,
  METRES,
  setMeters,
  signAt,
  syncMusic,
  type Drum,
  type DrumBeat,
  type DrumMeter,
  type DrumSheet,
} from './drums';

const beat = (division: number, ticks: number[] = [], drum: Drum = 'snare'): DrumBeat => ({
  division,
  hits: ticks.map((tick) => ({ tick, drum })),
});
/** One bar per metre. Each starts with its own drum, so a moved bar is easy to spot. */
const VOICES: Drum[] = ['kick', 'snare', 'hat', 'ride', 'floor', 'mid', 'high', 'crash'];
function score(...meters: DrumMeter[]): DrumSheet {
  const bars = meters.map((meter, i) => {
    const bar = emptyBar(meter);
    bar[0].hits.push({ tick: 0, drum: VOICES[i] });
    return bar;
  });
  const sheet: DrumSheet = { revision: 1, id: 'score', meter: meters[0], bars };
  setMeters(sheet, meters);
  return sheet;
}
const four = (n: number) => score(...Array<DrumMeter>(n).fill('4/4'));
/** Beats of one bar, and steps of one beat or of one eighth of it, by their place there. */
const copyBeats = (sheet: DrumSheet, bar: number, from: number, to: number) => {
  const before = sheet.bars.slice(0, bar).flat().length;
  return copyBeatRun(sheet, before + from, before + to);
};
const copySteps = (
  sheet: DrumSheet,
  bar: number,
  beat: number,
  part: number,
  from: number,
  to: number,
) => {
  const start = beatCells(sheet.bars[bar][beat], beatLengths(barMeter(sheet, bar))[beat])[part]
    .start;
  const before = scoreSteps(sheet).findIndex(
    (s) => s.bar === bar && s.beat === beat && s.tick === start,
  );
  return copyStepRun(sheet, before + from, before + to);
};
const voices = (sheet: DrumSheet) => sheet.bars.map((bar) => bar[0].hits[0]?.drum);
const point = (bar: number, beat = 0, tick = 0) => ({ bar, beat, tick });

/** Every hit as its distance in ticks from the start of a bar. */
function timeline(sheet: DrumSheet, from = 0) {
  let start = 0;
  return sheet.bars.slice(from).flatMap((bar, i) => {
    const lengths = beatLengths(barMeter(sheet, from + i));
    return bar.flatMap((b, j) => {
      const at = start;
      start += lengths[j];
      return b.hits.map((h) => at + h.tick);
    });
  });
}

function paste(sheet: DrumSheet, clip: DrumClipboard, options: Partial<PasteOptions> = {}) {
  const before = structuredClone(sheet);
  const result = pasteClipboard(sheet, clip, {
    mode: 'new-bar',
    barIndex: 0,
    beatIndex: 0,
    ...options,
  });
  // Undo keeps the sheet that was pasted into.
  expect(sheet).toEqual(before);
  if ('error' in result) throw new Error(result.error);
  expect(DrumSheetSchema.parse(result.sheet)).toEqual(result.sheet);
  return result;
}

describe('adding a bar', () => {
  it('starts on the grids of the bar before, without its notes or splits', () => {
    const sheet = four(2);
    sheet.bars[0] = [
      beat(3, [16]),
      beat(4),
      { ...beat(4, [12]), split: [{ division: 4 }, { division: 2 }] },
      beat(2),
    ];
    const { sheet: next, bar } = insertBars(sheet, 0, false);
    expect(bar).toBe(1);
    expect(next.bars[1]).toEqual([beat(3), beat(4), beat(4), beat(2)]);
    expect(next.bars[2]).toBe(sheet.bars[1]);
    expect(DrumSheetSchema.safeParse(next).success).toBe(true);
  });

  it('copies both bars of a two-bar repeat after the pair, which stays linked', () => {
    const sheet = appendRepeatBar(four(3), 0, 1)!;
    const { sheet: next, bar } = insertBars(sheet, 2, true, 3);
    expect(bar).toBe(4);
    expect(voices(next)).toEqual(['kick', 'snare', 'kick', 'snare', 'kick', 'snare', 'hat']);
    expect(next.signs).toEqual([{ bar: 2, kind: 'two' }]);
    expect(DrumSheetSchema.safeParse(next).success).toBe(true);
  });
});

describe('repeat bar button', () => {
  it('adds a linked bar straight after the current one', () => {
    const sheet = four(3);
    const next = appendRepeatBar(sheet, 1)!;
    expect(voices(next)).toEqual(['kick', 'snare', 'snare', 'hat']);
    expect(next.signs).toEqual([{ bar: 2, kind: 'one' }]);
    expect(DrumSheetSchema.parse(next)).toEqual(next);
    expect(sheet).toEqual(four(3));
  });

  it('chains after a one-bar repeat and after the second half of a two-bar repeat', () => {
    const chained = appendRepeatBar(appendRepeatBar(four(1), 0)!, 1)!;
    expect(chained.signs).toEqual([
      { bar: 1, kind: 'one' },
      { bar: 2, kind: 'one' },
    ]);
    const pair = four(4);
    pair.signs = [{ bar: 2, kind: 'two' }];
    syncMusic(pair);
    expect(appendRepeatBar(pair, 2)).toBeUndefined();
    const after = appendRepeatBar(pair, 3)!;
    expect(after.signs).toEqual([
      { bar: 2, kind: 'two' },
      { bar: 4, kind: 'one' },
    ]);
    expect(DrumSheetSchema.safeParse(after).success).toBe(true);
  });

  it('keeps the bar after it linked when that bar already repeated this one', () => {
    const sheet = appendRepeatBar(four(2), 0)!;
    const next = appendRepeatBar(sheet, 0)!;
    expect(voices(next)).toEqual(['kick', 'kick', 'kick', 'snare']);
    expect(next.signs).toEqual([
      { bar: 1, kind: 'one' },
      { bar: 2, kind: 'one' },
    ]);
  });

  it('repeats empty bars, extends passages from their last bar, and allows hairpins inside the source bar', () => {
    const empty = four(2);
    empty.bars[0] = emptyBar('4/4');
    const repeatedEmpty = appendRepeatBar(empty, 0)!;
    expect(repeatedEmpty.signs).toEqual([{ bar: 1, kind: 'one' }]);
    expect(DrumSheetSchema.safeParse(repeatedEmpty).success).toBe(true);
    expect(appendRepeatBar(empty, 1)).toBeDefined();
    expect(appendRepeatBar(empty, 2)).toBeUndefined();

    const passage = four(3);
    passage.passages = [{ start: 0, end: 1, plays: 2 }];
    expect(appendRepeatBar(passage, 0)!.passages).toEqual([{ start: 0, end: 2, plays: 2 }]);
    const extendedEnd = appendRepeatBar(passage, 1)!;
    expect(extendedEnd.passages).toEqual([{ start: 0, end: 2, plays: 2 }]);
    expect(extendedEnd.signs).toEqual([{ bar: 2, kind: 'one' }]);
    expect(DrumSheetSchema.safeParse(extendedEnd).success).toBe(true);

    const hairpin = four(4);
    hairpin.expressions = [{ kind: 'crescendo', at: point(0), end: point(2) }];
    expect([0, 1, 2, 3].map((i) => !!appendRepeatBar(hairpin, i))).toEqual([
      false,
      false,
      true,
      true,
    ]);
    const singleBarHairpin = four(1);
    singleBarHairpin.expressions = [{ kind: 'crescendo', at: point(0, 0), end: point(0, 3) }];
    const afterHairpin = appendRepeatBar(singleBarHairpin, 0)!;
    expect(afterHairpin.signs).toEqual([{ bar: 1, kind: 'one' }]);
    expect(afterHairpin.expressions).toEqual(singleBarHairpin.expressions);
    expect(DrumSheetSchema.safeParse(afterHairpin).success).toBe(true);

    const swell = four(2);
    swell.bars[0][0] = beat(1, [0], 'ride');
    swell.bars[1][0] = beat(1, [0], 'ride');
    swell.expressions = [{ kind: 'swell', drum: 'ride', at: point(0), end: point(1) }];
    expect(appendRepeatBar(swell, 0)).toBeUndefined();
    expect(appendRepeatBar(swell, 1)).toBeDefined();

    const dynamic = four(1);
    dynamic.expressions = [{ kind: 'dynamic', value: 'mf', at: point(0) }];
    expect(appendRepeatBar(dynamic, 0)!.expressions).toEqual(dynamic.expressions);
  });

  it('keeps each bar in its own metre', () => {
    const next = appendRepeatBar(score('4/4', '7/8', '3/4'), 1)!;
    expect(next.meters).toEqual(['4/4', '7/8', '7/8', '3/4']);
    expect(DrumSheetSchema.safeParse(next).success).toBe(true);
  });
});

describe('pasting bars', () => {
  it('goes into new bars after the current one, and pasting again carries on', () => {
    const sheet = four(3);
    const clip = copyBars(sheet, 1, 2);
    const first = paste(sheet, clip);
    expect(voices(first.sheet)).toEqual(['kick', 'snare', 'hat', 'snare', 'hat']);
    expect(first.bar).toBe(2);
    const second = paste(first.sheet, clip, { barIndex: first.bar });
    expect(voices(second.sheet)).toEqual(['kick', 'snare', 'hat', 'snare', 'hat', 'snare', 'hat']);
  });

  it('replaces a selected range of any size, in either mode', () => {
    const sheet = four(5);
    for (const mode of ['new-bar', 'overwrite'] as const) {
      const shorter = paste(sheet, copyBars(sheet, 4, 4), { mode, selectedBars: [1, 3] });
      expect(voices(shorter.sheet)).toEqual(['kick', 'floor', 'floor']);
      expect(shorter.bar).toBe(1);
      const longer = paste(sheet, copyBars(sheet, 0, 3), { mode, selectedBars: [1, 2] });
      expect(voices(longer.sheet)).toEqual([
        'kick',
        'kick',
        'snare',
        'hat',
        'ride',
        'ride',
        'floor',
      ]);
    }
  });

  it('never overwrites the current bar without a selected range', () => {
    const sheet = four(3);
    const clip = copyBars(sheet, 0, 1);
    const result = paste(sheet, clip, {
      mode: 'overwrite',
      barIndex: 1,
      beatIndex: 2,
      stepTick: 24,
    });
    expect(voices(result.sheet)).toEqual(['kick', 'snare', 'kick', 'snare', 'hat']);
    expect(result).toMatchObject({ bar: 3, beat: 0, tick: 0 });
  });

  it('still inserts whole bars (keeping their metadata) even when beats or steps are selected', () => {
    const sheet = four(2);
    sheet.bars[0] = [0, 1, 2, 3].map(() => beat(4, [0, 12, 36]));
    sheet.expressions = [{ kind: 'dynamic', value: 'ff', at: point(0) }];
    const clip = copyBars(sheet, 0, 0);
    const fromBeats = paste(sheet, clip, { barIndex: 1, selectedBeats: [2, 3] });
    expect(fromBeats.sheet.bars).toHaveLength(3);
    expect(fromBeats.sheet.bars[2]).toEqual(sheet.bars[0]);
    expect(fromBeats.sheet.expressions).toContainEqual({
      kind: 'dynamic',
      value: 'ff',
      at: point(2),
    });
    expect(fromBeats).toMatchObject({ bar: 2, beat: 0, tick: 0 });
    const fromSteps = paste(sheet, clip, { barIndex: 1, stepTick: 24, selectedSteps: true });
    expect(fromSteps.sheet.bars).toHaveLength(3);
    expect(fromSteps.sheet.bars[2]).toEqual(sheet.bars[0]);
    expect(fromSteps).toMatchObject({ bar: 2, beat: 0, tick: 0 });
  });

  it('reports when inserting whole bars drops an incompatible passage or repeat sign', () => {
    const passageHost = four(3);
    passageHost.passages = [{ start: 0, end: 2, plays: 2 }];
    const copiedPassage = four(2);
    copiedPassage.passages = [{ start: 0, end: 1, plays: 3 }];
    const intoPassage = paste(passageHost, copyBars(copiedPassage, 0, 1), { barIndex: 0 });
    expect(intoPassage.notice).toBe('A repeat or phrase mark no longer fitted.');

    const crescendoHost = four(2);
    crescendoHost.expressions = [{ kind: 'crescendo', at: point(0), end: point(1) }];
    const linkedSource = appendRepeatBar(four(1), 0)!;
    const intoCrescendo = paste(crescendoHost, copyBars(linkedSource, 0, 1), { barIndex: 0 });
    expect(intoCrescendo.notice).toBe('A repeat or phrase mark no longer fitted.');

    // Inserting between an existing repeat (1-bar or 2-bar) and its source drops that link.
    const interrupted = appendRepeatBar(four(1), 0)!;
    expect(paste(interrupted, copyBars(four(1), 0, 0), { barIndex: 0 }).notice).toBe(
      'A repeat or phrase mark no longer fitted.',
    );
    const pair = four(4);
    pair.signs = [{ bar: 2, kind: 'two' }];
    syncMusic(pair);
    expect(paste(pair, copyBars(four(1), 0, 0), { barIndex: 1 }).notice).toBe(
      'A repeat or phrase mark no longer fitted.',
    );
    // Partially overwriting a 2-bar repeat (either its second half or first half) reports the loss,
    // while replacing the entire 2-bar repeat does not.
    const fiveBars = four(5);
    fiveBars.signs = [{ bar: 2, kind: 'two' }];
    syncMusic(fiveBars);
    expect(paste(fiveBars, copyBars(four(2), 0, 1), { selectedBars: [3, 4] }).notice).toBe(
      'A repeat or phrase mark no longer fitted.',
    );
    expect(paste(fiveBars, copyBars(four(1), 0, 0), { selectedBars: [2, 2] }).notice).toBe(
      'A repeat or phrase mark no longer fitted.',
    );
    expect(
      paste(fiveBars, copyBars(four(2), 0, 1), { selectedBars: [2, 3] }).notice,
    ).toBeUndefined();
    // Written signs stay intact and never trigger a loss notice.
    const written = four(2);
    written.signs = [{ bar: 1, kind: 'written' }];
    expect(paste(written, copyBars(four(1), 0, 0), { barIndex: 0 }).notice).toBeUndefined();
  });

  it('brings its metres, repeats, passages and phrase marks along', () => {
    const sheet = score('4/4', '3/4', '3/4', '3/4', '4/4');
    sheet.signs = [{ bar: 2, kind: 'one' }];
    sheet.passages = [{ start: 1, end: 3, plays: 3 }];
    sheet.expressions = [
      { kind: 'dynamic', value: 'p', at: point(1) },
      { kind: 'crescendo', at: point(3), end: point(3, 2) },
    ];
    syncMusic(sheet);
    const { sheet: next } = paste(sheet, copyBars(sheet, 1, 3), { barIndex: 4 });
    expect(next.meters).toEqual(['4/4', '3/4', '3/4', '3/4', '4/4', '3/4', '3/4', '3/4']);
    expect(next.signs).toEqual([
      { bar: 2, kind: 'one' },
      { bar: 6, kind: 'one' },
    ]);
    expect(next.passages).toEqual([
      { start: 1, end: 3, plays: 3 },
      { start: 5, end: 7, plays: 3 },
    ]);
    expect(next.expressions).toEqual([
      ...sheet.expressions!,
      { kind: 'dynamic', value: 'p', at: point(5) },
      { kind: 'crescendo', at: point(7), end: point(7, 2) },
    ]);
  });

  it('writes out a repeat copied without its source', () => {
    const sheet = appendRepeatBar(four(1), 0)!;
    const clip = copyBars(sheet, 1, 1);
    expect(clip.signs).toBeUndefined();
    expect(clip.bars[0]).toEqual(sheet.bars[0]);
  });

  it('shifts what follows, and keeps the passage it lands in', () => {
    const sheet = four(4);
    sheet.passages = [{ start: 0, end: 1, plays: 2 }];
    sheet.expressions = [{ kind: 'dynamic', value: 'f', at: point(3) }];
    const { sheet: next } = paste(sheet, copyBars(sheet, 2, 3));
    expect(next.passages).toEqual([{ start: 0, end: 3, plays: 2 }]);
    expect(next.expressions).toEqual([
      { kind: 'dynamic', value: 'f', at: point(5) },
      { kind: 'dynamic', value: 'f', at: point(2) },
    ]);
  });

  it('says when beats pasted over bars cost the score a D.C. or a repeated passage', () => {
    const jump = four(4);
    jump.jumps = [{ kind: 'da-capo', bar: 3 }];
    const onBeats = copyBeats(jump, 0, 0, 1);
    expect(paste(jump, onBeats, { selectedBars: [2, 3] }).notice).toMatch(/no longer fitted/);
    expect(paste(jump, onBeats, { selectedBars: [0, 1] }).notice).toBeUndefined();
    const passage = four(4);
    passage.passages = [{ start: 2, end: 3, plays: 2 }];
    const over = paste(passage, copyBeats(passage, 0, 0, 1), { selectedBars: [1, 3] });
    expect(over.sheet.passages).toBeUndefined();
    expect(over.notice).toMatch(/no longer fitted/);
  });

  it('says when a hairpin loses one of its ends', () => {
    const sheet = four(4);
    sheet.expressions = [{ kind: 'crescendo', at: point(0), end: point(2) }];
    const clip = copyBars(sheet, 3, 3);
    const result = paste(sheet, clip, { selectedBars: [2, 2] });
    expect(result.sheet.expressions).toBeUndefined();
    expect(result.notice).toMatch(/phrase mark/);
    expect(paste(sheet, clip, { barIndex: 3 }).notice).toBeUndefined();
  });

  it('says when a copied passage would overlap one already there', () => {
    const sheet = four(6);
    sheet.passages = [
      { start: 0, end: 1, plays: 2 },
      { start: 3, end: 5, plays: 2 },
    ];
    const result = paste(sheet, copyBars(sheet, 0, 1), { selectedBars: [2, 3] });
    expect(result.sheet.passages).toEqual(sheet.passages);
    expect(result.notice).toBe('A repeat or phrase mark no longer fitted.');
  });
});

describe('pasting beats', () => {
  it('fills a new bar from its first beat and rests for what is left', () => {
    const sheet = four(2);
    sheet.bars[0][2] = beat(4, [0, 12]);
    sheet.bars[0][3] = beat(3, [0, 16, 32]);
    const clip = copyBeats(sheet, 0, 2, 3);
    const result = paste(sheet, clip, { beatIndex: 3 });
    expect(result).toMatchObject({ bar: 1, beat: 0 });
    expect(result.sheet.bars).toHaveLength(3);
    expect(result.sheet.bars[1]).toEqual([...sheet.bars[0].slice(2), ...emptyBar('4/4').slice(2)]);
  });

  it('adds as many new bars as the beats need', () => {
    const sheet = score('4/4', '2/4');
    sheet.bars[0] = [1, 2, 4, 8].map((n) => beat(n, [0]));
    const result = paste(sheet, copyBeats(sheet, 0, 0, 3), { barIndex: 1 });
    expect(result.sheet.meters).toEqual(['4/4', '2/4', '2/4', '2/4']);
    expect(result.sheet.bars.slice(2).flat()).toEqual(sheet.bars[0]);
    expect(result.bar).toBe(3);
  });

  it('overwrites from a selected beat, or replaces selected bars', () => {
    const sheet = four(3);
    const clip = copyBeats(sheet, 0, 0, 0);
    const beats = paste(sheet, clip, { barIndex: 1, beatIndex: 2, selectedBeats: [1, 2] });
    expect(beats.sheet.bars).toHaveLength(3);
    expect(beats.sheet.bars[1][1]).toEqual(sheet.bars[0][0]);
    expect(beats).toMatchObject({ bar: 1, beat: 1 });
    const bars = paste(sheet, clip, { mode: 'overwrite', selectedBars: [1, 2] });
    expect(voices(bars.sheet)).toEqual(['kick', 'kick']);
  });

  it('crosses the barline and adds a bar in the last metre when it runs past the end', () => {
    const sheet = score('4/4', '3/4');
    sheet.bars[0] = [1, 2, 4, 8].map((n) => beat(n, [0]));
    const { sheet: next } = paste(sheet, copyBeats(sheet, 0, 0, 3), {
      mode: 'overwrite',
      barIndex: 1,
      beatIndex: 2,
    });
    expect(next.meters).toEqual(['4/4', '3/4', '3/4']);
    expect(next.bars[1].slice(0, 2)).toEqual(sheet.bars[1].slice(0, 2));
    expect([next.bars[1][2], ...next.bars[2]]).toEqual(sheet.bars[0]);
  });

  it('keeps a compound beat exact across two simple beats', () => {
    const sheet = score('6/8', '4/4');
    // 16ths landing beside 32nds need a grid for each eighth.
    sheet.bars[0][0] = beat(6, [0, 12, 24, 36, 48, 60]);
    sheet.bars[1][1] = beat(8, [0, 6, 24, 30], 'hat');
    const { sheet: next } = paste(sheet, copyBeats(sheet, 0, 0, 0), {
      mode: 'overwrite',
      barIndex: 1,
    });
    expect(next.bars[1][0]).toEqual(beat(4, [0, 12, 24, 36]));
    expect(next.bars[1][1].split).toEqual([{ division: 2 }, { division: 4 }]);
    expect(next.bars[1][1].hits).toEqual([
      { tick: 0, drum: 'snare' },
      { tick: 12, drum: 'snare' },
      { tick: 24, drum: 'hat' },
      { tick: 30, drum: 'hat' },
    ]);
  });

  it('lays a simple beat over two eighths of a compound beat', () => {
    const sheet = score('4/4', '6/8');
    sheet.bars[0][0] = beat(4, [0, 12, 36]);
    sheet.bars[1][0] = beat(3, [0, 24, 48], 'hat');
    const { sheet: next } = paste(sheet, copyBeats(sheet, 0, 0, 0), {
      mode: 'overwrite',
      barIndex: 1,
    });
    expect(next.bars[1][0].split).toEqual([{ division: 2 }, { division: 2 }, { division: 1 }]);
    expect(next.bars[1][0].hits.map((h) => [h.tick, h.drum])).toEqual([
      [0, 'snare'],
      [12, 'snare'],
      [36, 'snare'],
      [48, 'hat'],
    ]);
  });

  it('refuses to break a tuplet over a beat boundary, but lets one sit inside a longer beat', () => {
    const sheet = score('4/4', '6/8');
    sheet.bars[0] = [beat(1, [0]), beat(3, [0, 16, 32]), beat(5, [0, 10]), beat(3, [0])];
    const into = (from: number, to: number) =>
      pasteClipboard(sheet, copyBeats(sheet, 0, from, to), {
        mode: 'overwrite',
        barIndex: 1,
        beatIndex: 0,
      });
    // The triplet would start on the third eighth of a compound beat.
    expect(into(0, 1)).toEqual({
      error: 'Can’t split this tuplet across beats.',
    });
    expect(into(2, 2)).toHaveProperty('error');
    const inside = into(1, 1);
    if ('error' in inside) throw new Error(inside.error);
    expect(inside.sheet.bars[1][0].hits.map((h) => h.tick)).toEqual([0, 16, 32]);
    // An unfilled triplet has nothing to distort.
    expect(into(3, 3)).not.toHaveProperty('error');

    const duplet = score('6/8', '4/4');
    duplet.bars[0][0] = beat(2, [0, 36]);
    expect(
      pasteClipboard(duplet, copyBeats(duplet, 0, 0, 0), {
        mode: 'overwrite',
        barIndex: 1,
        beatIndex: 0,
      }),
    ).toHaveProperty('error');
  });

  it('writes out a linked bar before changing it and lets later links follow', () => {
    let sheet = four(2);
    for (const bar of [0, 1]) sheet = appendRepeatBar(sheet, bar)!;
    expect(voices(sheet)).toEqual(['kick', 'kick', 'kick', 'snare']);
    const clip = copyBeats(sheet, 3, 0, 0);
    const { sheet: next } = paste(sheet, clip, { mode: 'overwrite', barIndex: 1 });
    expect(voices(next)).toEqual(['kick', 'snare', 'snare', 'snare']);
    expect(signAt(next, 1)?.kind).toBe('written');
    expect(signAt(next, 2)?.kind).toBe('one');
  });

  it('never moves a hit, whatever the metres and starting beat', () => {
    const rhythms: Record<number, DrumBeat[]> = {
      48: [beat(4, [0, 36]), beat(6, [8, 24, 40]), beat(8, [6, 42]), beat(1, [0])],
      72: [beat(6, [12, 48]), beat(12, [6, 66]), beat(3, [0, 48])],
    };
    for (const from of METRES)
      for (const to of METRES) {
        const sheet = score(from, to, to);
        sheet.bars[0] = beatLengths(from).map((n, i) => rhythms[n][i % rhythms[n].length]);
        const beats = copyBeats(sheet, 0, 0, sheet.bars[0].length - 1);
        const lengths = beatLengths(to);
        for (let beatIndex = 0; beatIndex < lengths.length; beatIndex++) {
          // Clear the rest, so only pasted hits are left to compare.
          const blank = { ...sheet, bars: [sheet.bars[0], emptyBar(to), emptyBar(to)] };
          const next = paste(blank, beats, {
            barIndex: 1,
            selectedBeats: [beatIndex, beatIndex],
          }).sheet;
          const start = lengths.slice(0, beatIndex).reduce((a, b) => a + b, 0);
          expect(timeline(next, 1).map((t) => t - start)).toEqual(
            timeline({ ...sheet, bars: [sheet.bars[0]] }),
          );
        }
      }
  }, 30_000);
});

describe('pasting from inside a beat', () => {
  /** A 4/4 bar of sixteenths on the snare, then empty bars. */
  const sixteenths = (bars = 2) => {
    const sheet = four(bars);
    sheet.bars = sheet.bars.map(() => emptyBar('4/4'));
    sheet.bars[0] = [0, 1, 2, 3].map(() => beat(4, [0, 12, 24, 36]));
    return sheet;
  };
  const over = (sheet: DrumSheet, clip: DrumClipboard, options: Partial<PasteOptions>) =>
    paste(sheet, clip, { mode: 'overwrite', ...options });

  it('starts on any step and leaves everything around the pasted music alone', () => {
    const sheet = sixteenths();
    sheet.bars[1] = [0, 1, 2, 3].map(() => beat(4, [0, 12, 24, 36], 'hat'));
    const clip = copyBeats(sheet, 0, 0, 0);
    for (const stepTick of [0, 12, 24, 36]) {
      const result = over(sheet, clip, { barIndex: 1, beatIndex: 1, stepTick });
      expect(result).toMatchObject({ bar: 1, beat: 1, tick: stepTick });
      const hits = result.sheet.bars[1].flatMap((b, i) =>
        b.hits.map((h) => [i * 48 + h.tick, h.drum]),
      );
      expect(hits).toEqual(
        Array.from({ length: 16 }, (_, i) => {
          const pasted = i * 12 >= 48 + stepTick && i * 12 < 96 + stepTick;
          return [i * 12, pasted ? 'snare' : 'hat'];
        }),
      );
      expect(result.sheet.bars[1].every((b) => b.division === 4 && !b.split)).toBe(true);
    }
  });

  it('keeps eighths whole from the off-beat, crossing into the next beat', () => {
    const sheet = four(1);
    sheet.bars[0][0] = beat(2, [0, 24]);
    const { sheet: next } = over(sheet, copyBeats(sheet, 0, 0, 0), { stepTick: 24 });
    expect(next.bars[0].slice(0, 3)).toEqual([beat(2, [0, 24]), beat(2, [0]), beat(2)]);
  });

  it('crosses the barline and adds a bar in the last metre', () => {
    const sheet = score('4/4', '3/4');
    sheet.bars[0] = [0, 1, 2, 3].map(() => beat(4, [0, 36]));
    const { sheet: next } = over(sheet, copyBeats(sheet, 0, 0, 1), {
      barIndex: 1,
      beatIndex: 2,
      stepTick: 36,
    });
    expect(next.meters).toEqual(['4/4', '3/4', '3/4']);
    expect(timeline(next, 1)).toEqual([0, 132, 168, 180, 216]);
  });

  it('gives each eighth its own grid when the two halves differ', () => {
    const sheet = four(2);
    sheet.bars[0][0] = beat(4, [0, 12, 24, 36]);
    sheet.bars[1][0] = beat(6, [0, 8, 16], 'hat');
    const { sheet: next } = over(sheet, copyBeats(sheet, 0, 0, 0), { barIndex: 1, stepTick: 24 });
    expect(next.bars[1][0].split).toEqual([{ division: 3 }, { division: 2 }]);
    expect(next.bars[1][0].hits.map((h) => h.tick)).toEqual([0, 8, 16, 24, 36]);
    // The empty half of the next beat follows the sixteenths, so that beat stays whole.
    expect(next.bars[1][1]).toEqual(beat(4, [0, 12]));
  });

  it('leaves a beat on its own grid when the pasted steps already fit it', () => {
    const sheet = sixteenths();
    sheet.bars[1][0] = beat(8, [0]);
    sheet.bars[1][1] = { ...beat(2), split: [{ division: 2 }, { division: 2 }] };
    const clip = copySteps(sheet, 0, 0, 0, 1, 1);
    expect(over(sheet, clip, { barIndex: 1, stepTick: 12 }).sheet.bars[1][0]).toEqual(
      beat(8, [0, 12]),
    );
    const split = over(sheet, clip, { barIndex: 1, beatIndex: 1, stepTick: 36 }).sheet.bars[1][1];
    expect(split).toEqual({ ...sheet.bars[1][1], hits: beat(4, [36]).hits });
  });

  it('continues a tuplet across the beat only from a step of its own grid', () => {
    const sheet = four(2);
    sheet.bars[0][0] = beat(3, [0, 16, 32]);
    sheet.bars[1][0] = beat(3, [0, 16, 32], 'hat');
    const clip = copyBeats(sheet, 0, 0, 0);
    const { sheet: next } = over(sheet, clip, { barIndex: 1, stepTick: 16 });
    expect(next.bars[1][0].division).toBe(3);
    expect(next.bars[1][0].hits.map((h) => [h.tick, h.drum])).toEqual([
      [0, 'hat'],
      [16, 'snare'],
      [32, 'snare'],
    ]);
    expect(next.bars[1][1]).toEqual(beat(3, [0]));

    sheet.bars[1][0] = beat(2, [0]);
    expect(
      pasteClipboard(sheet, clip, {
        mode: 'overwrite',
        barIndex: 1,
        beatIndex: 0,
        stepTick: 24,
      }),
    ).toEqual({
      error: 'Can’t split this tuplet across beats.',
    });
  });

  it('keeps quintuplets and septuplets on their steps, and never deletes the next one', () => {
    for (const n of [5, 7]) {
      const sheet = four(2);
      const ticks = Array.from({ length: n }, (_, i) => gridTick(i, 48, n));
      sheet.bars[0][0] = beat(n, ticks);
      sheet.bars[1] = [0, 1, 2, 3].map(() => beat(n, ticks, 'hat'));
      for (let from = 0; from < n; from++)
        for (let to = from; to < n; to++)
          for (let at = 0; at < n; at++) {
            const clip = copySteps(sheet, 0, 0, 0, from, to);
            const { bars } = over(sheet, clip, { barIndex: 1, stepTick: ticks[at] }).sheet;
            const drums = bars[1].flatMap((b) => b.hits.map((h) => h.drum));
            expect(drums).toEqual(
              Array.from({ length: 4 * n }, (_, i) =>
                i >= at && i <= at + to - from ? 'snare' : 'hat',
              ),
            );
            expect(bars[1].every((b) => b.division === n)).toBe(true);
          }
    }
  });

  it('refuses to mix rhythms that no grid holds without changing one', () => {
    const sheet = sixteenths();
    sheet.bars[1][0] = beat(3, [0, 16, 32], 'hat');
    sheet.bars[1][1] = beat(5, [0, 10, 19], 'hat');
    const straight = copySteps(sheet, 0, 0, 0, 0, 1);
    const error = { error: 'These rhythms don’t fit in one beat.' };
    const at = (beatIndex: number, stepTick: number) =>
      pasteClipboard(sheet, straight, { mode: 'overwrite', barIndex: 1, beatIndex, stepTick });
    expect(at(0, 16)).toEqual(error);
    expect(at(1, 38)).toEqual(error);
    // One lone hit has no rhythm to lose.
    const single = copySteps(sheet, 0, 0, 0, 1, 1);
    const { sheet: next } = over(sheet, single, { barIndex: 1, stepTick: 16 });
    expect(next.bars[1][0].division).toBe(3);
    expect(next.bars[1][0].hits.map((h) => h.drum)).toEqual(['hat', 'snare', 'hat']);
  });

  it('writes out a linked bar, and keeps phrase marks outside the pasted steps', () => {
    const linked = appendRepeatBar(sixteenths(1), 0)!;
    const clip = copySteps(linked, 0, 0, 0, 1, 1);
    const next = over(linked, clip, { barIndex: 1, stepTick: 24 }).sheet;
    expect(signAt(next, 1)?.kind).toBe('written');
    expect(next.bars[0]).toEqual(linked.bars[0]);

    const marked = sixteenths();
    marked.bars[1][0] = beat(4, [0]);
    marked.expressions = [{ kind: 'dynamic', value: 'p', at: point(1, 0, 36) }];
    const eighth = copySteps(
      { ...marked, bars: [[beat(2, [0]), ...emptyBar('4/4').slice(1)]] },
      0,
      0,
      0,
      0,
      0,
    );
    const kept = over(marked, eighth, { barIndex: 1 });
    expect(kept.sheet.expressions).toEqual(marked.expressions);
    expect(kept.notice).toBeUndefined();
    // A selection wins over New bar.
    expect(paste(marked, eighth, { barIndex: 1, selectedSteps: true }).sheet.bars).toHaveLength(2);
    expect(paste(marked, eighth, { barIndex: 1 }).sheet.bars).toHaveLength(3);
  });

  it('puts every hit exactly where it belongs from every step, or refuses', () => {
    let pasted = 0;
    let refused = 0;
    for (const from of [48, 72])
      for (const into of [48, 72])
        for (const a of divisions(from))
          for (const b of divisions(into)) {
            const source = score(from === 72 ? '6/8' : '4/4');
            const target = score(into === 72 ? '6/8' : '4/4');
            source.bars = [source.bars[0].map(() => beat(a, gridTicks(beat(a), from)))];
            target.bars = [target.bars[0].map(() => beat(b, gridTicks(beat(b), into), 'hat'))];
            for (let step = 0; step < b; step++) {
              const stepTick = gridTick(step, into, b);
              const before = structuredClone(target);
              const result = pasteClipboard(target, copyBeats(source, 0, 0, 0), {
                mode: 'overwrite',
                barIndex: 0,
                beatIndex: 0,
                stepTick,
              });
              expect(target).toEqual(before);
              if ('error' in result) {
                refused++;
                continue;
              }
              pasted++;
              expect(DrumSheetSchema.safeParse(result.sheet).success).toBe(true);
              const start = (step * into) / b;
              const exact = (drum: Drum) =>
                result.sheet.bars[0].flatMap((item, i) =>
                  beatCells(item, into).flatMap((cell) =>
                    Array.from({ length: cell.division }, (_, j) => j)
                      .filter((j) =>
                        item.hits.some(
                          (h) =>
                            h.drum === drum &&
                            h.tick === cell.start + gridTick(j, cell.length, cell.division),
                        ),
                      )
                      .map((j) => i * into + cell.start + (j * cell.length) / cell.division),
                  ),
                );
              const round = (n: number) => Math.round(n * 1000) / 1000;
              expect(exact('snare').map(round)).toEqual(
                Array.from({ length: a }, (_, i) => round(start + (i * from) / a)),
              );
              const total = into * target.bars[0].length;
              expect(exact('hat').map(round)).toEqual(
                Array.from({ length: (total * b) / into }, (_, i) => round((i * into) / b)).filter(
                  (t) => t < round(start) || t >= round(start + from),
                ),
              );
            }
          }
    expect(pasted).toBeGreaterThan(100);
    expect(refused).toBeGreaterThan(100);
  });
});

describe('copying steps', () => {
  it('takes only the chosen steps, on simple, compound and split beats', () => {
    const sheet = score('4/4', '6/8');
    sheet.bars[0][0] = beat(4, [0, 12, 24, 36]);
    sheet.bars[0][1] = { ...beat(4, [0, 24, 32, 40]), split: [{ division: 1 }, { division: 3 }] };
    sheet.bars[0][2] = beat(3, [0, 16, 32]);
    sheet.bars[1][0] = beat(6, [0, 12, 48, 60]);
    const cases: [ReturnType<typeof copySteps>, number[]][] = [
      [copySteps(sheet, 0, 0, 0, 1, 1), [12]],
      [copySteps(sheet, 0, 0, 0, 1, 3), [12, 24, 36]],
      [copySteps(sheet, 0, 1, 1, 1, 2), [32, 40]],
      [copySteps(sheet, 0, 2, 0, 1, 2), [16, 32]],
      [copySteps(sheet, 1, 0, 0, 4, 5), [48, 60]],
    ];
    for (const [clip, ticks] of cases) {
      expect(clip.beats[0].hits.map((h) => h.tick)).toEqual(ticks);
      expect(parseClipboard(JSON.parse(JSON.stringify(clip)))).toEqual(clip);
      // The first copied step lands where the paste starts.
      const blank = score('4/4');
      blank.bars = [emptyBar('4/4')];
      const { sheet: next } = paste(blank, clip, { mode: 'overwrite', beatIndex: 1, stepTick: 0 });
      expect(timeline(next).map((t) => t - 48)).toEqual(ticks.map((t) => t - ticks[0]));
    }
  });

  it('refuses stored steps that do not add up', () => {
    const sheet = four(1);
    sheet.bars[0][0] = beat(4, [0, 12, 24, 36]);
    const clip = copySteps(sheet, 0, 0, 0, 1, 2);
    for (const broken of [
      { ...clip, from: 2 },
      { ...clip, from: -1 },
      { ...clip, from: 1.5 },
      { ...clip, to: 0 },
      { ...clip, to: 4 },
      { ...clip, to: '2' },
      { ...clip, lengths: [24] },
      { ...clip, lengths: [72] },
      { ...clip, lengths: undefined },
      { ...clip, beats: undefined },
      { ...clip, beats: [] },
      { ...clip, beats: [beat(4, [13])] },
    ])
      expect(parseClipboard(broken)).toBeNull();
  });
});

describe('stored clipboard', () => {
  const sheet = score('4/4', '6/8');
  sheet.bars[0][1] = { division: 2, hits: [], split: [{ division: 3 }, { division: 1 }] };

  it('reads back what was copied and refuses anything else', () => {
    for (const clip of [
      copyBars(sheet, 0, 1),
      copyBeats(sheet, 0, 0, 2),
      copyBeats(sheet, 1, 0, 1),
    ])
      expect(parseClipboard(JSON.parse(JSON.stringify(clip)))).toEqual(clip);
    const beats = copyBeats(sheet, 0, 0, 0);
    for (const broken of [
      null,
      'text',
      {},
      { kind: 'bars', bars: [], meters: [] },
      { ...copyBars(sheet, 0, 1), meters: ['4/4'] },
      { ...beats, lengths: [72, 48] },
      { ...beats, lengths: [50] },
      { ...beats, beats: [beat(1, [7])] },
    ])
      expect(parseClipboard(broken)).toBeNull();
    expect(describeClipboard(beats)).toBe('1 beat');
    expect(describeClipboard(copyBars(sheet, 0, 1))).toBe('2 bars');
  });

  describe('storage', () => {
    beforeEach(() => {
      vi.resetModules();
      vi.unstubAllGlobals();
    });
    const store = (setItem?: () => void) => {
      const values = new Map<string, string>();
      vi.stubGlobal('window', {
        sessionStorage: {
          getItem: (key: string) => values.get(key) ?? null,
          setItem: setItem ?? ((key: string, value: string) => values.set(key, value)),
        },
      });
    };

    it('survives a reload', async () => {
      store();
      const clip = copyBars(sheet, 0, 1);
      (await import('./drum-clipboard')).writeDrumClipboard(clip);
      vi.resetModules();
      expect((await import('./drum-clipboard')).readDrumClipboard()).toEqual(clip);
    });

    it('still works in memory when storage is refused', async () => {
      store(() => {
        throw new Error('QuotaExceededError');
      });
      const clipboard = await import('./drum-clipboard');
      expect(clipboard.readDrumClipboard()).toBeNull();
      const clip = copyBeats(sheet, 0, 0, 0);
      clipboard.writeDrumClipboard(clip);
      expect(clipboard.readDrumClipboard()).toEqual(clip);
    });
  });
});
