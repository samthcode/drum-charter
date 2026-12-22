import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  appendRepeatBar,
  canAppendRepeatBar,
  copyBars,
  copyBeats,
  describeClipboard,
  parseClipboard,
  pasteClipboard,
  type DrumClipboard,
  type PasteOptions,
} from './drum-clipboard';
import { DrumSheetSchema } from './drum-schema';
import {
  barMeter,
  beatLengths,
  emptyBar,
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
    expect(canAppendRepeatBar(pair, 2)).toBe(false);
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

  it('is unavailable whenever the link would not hold', () => {
    const empty = four(2);
    empty.bars[0] = emptyBar('4/4');
    expect(canAppendRepeatBar(empty, 0)).toBe(false);
    expect(canAppendRepeatBar(empty, 1)).toBe(true);
    expect(canAppendRepeatBar(empty, 2)).toBe(false);

    const passage = four(3);
    passage.passages = [{ start: 0, end: 1, plays: 2 }];
    expect(canAppendRepeatBar(passage, 1)).toBe(false);
    expect(appendRepeatBar(passage, 0)!.passages).toEqual([{ start: 0, end: 2, plays: 2 }]);

    const hairpin = four(4);
    hairpin.expressions = [{ kind: 'crescendo', at: point(0), end: point(2) }];
    expect([0, 1, 2, 3].map((i) => canAppendRepeatBar(hairpin, i))).toEqual([
      false,
      false,
      false,
      true,
    ]);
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

  it('overwrites bar for bar in the same metre and adds bars past the end', () => {
    const sheet = four(3);
    const result = paste(sheet, copyBars(sheet, 0, 1), { mode: 'overwrite', barIndex: 2 });
    expect(voices(result.sheet)).toEqual(['kick', 'snare', 'kick', 'snare']);
    expect(result).toMatchObject({ bar: 2, beat: 0 });
  });

  it('flows through the beats from mid-bar, or where the metres differ', () => {
    const sheet = four(3);
    sheet.bars[0] = [0, 1, 2, 3].map(() => beat(4, [0, 12, 36]));
    const midBar = paste(sheet, copyBars(sheet, 0, 0), {
      mode: 'overwrite',
      barIndex: 1,
      beatIndex: 2,
    }).sheet;
    expect(midBar.bars[1].slice(2)).toEqual(sheet.bars[0].slice(0, 2));
    expect(midBar.bars[2].slice(0, 2)).toEqual(sheet.bars[0].slice(2));
    expect(midBar.bars[1][0]).toEqual(sheet.bars[1][0]);

    const mixed = score('6/8', '4/4');
    mixed.bars[0] = [beat(3, [0, 24, 48]), beat(3, [0, 24, 48])];
    const into = paste(mixed, copyBars(mixed, 0, 0), { mode: 'overwrite', barIndex: 1 }).sheet;
    expect(into.meters).toEqual(['6/8', '4/4']);
    expect(timeline(into, 1)).toEqual([0, 24, 48, 72, 96, 120]);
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

  it('says when a hairpin loses one of its ends', () => {
    const sheet = four(4);
    sheet.expressions = [{ kind: 'crescendo', at: point(0), end: point(2) }];
    const clip = copyBars(sheet, 3, 3);
    const result = paste(sheet, clip, { mode: 'overwrite', barIndex: 2 });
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
    const result = paste(sheet, copyBars(sheet, 0, 1), { mode: 'overwrite', barIndex: 2 });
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
      error: 'Can’t split a tuplet across a beat boundary without changing its rhythm.',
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
        const clip = copyBars(sheet, 0, 0);
        const beats = copyBeats(sheet, 0, 0, sheet.bars[0].length - 1);
        const lengths = beatLengths(to);
        for (let beatIndex = 0; beatIndex < lengths.length; beatIndex++)
          for (const music of [clip, beats]) {
            // Clear the rest, so only pasted hits are left to compare.
            const blank = { ...sheet, bars: [sheet.bars[0], emptyBar(to), emptyBar(to)] };
            const next = paste(blank, music, { mode: 'overwrite', barIndex: 1, beatIndex }).sheet;
            const start = lengths.slice(0, beatIndex).reduce((a, b) => a + b, 0);
            expect(timeline(next, 1).map((t) => t - start)).toEqual(
              timeline({ ...sheet, bars: [sheet.bars[0]] }),
            );
          }
      }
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
