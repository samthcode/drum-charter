import { describe, expect, it } from 'vitest';
import { computeBarLayout, computeBarsLayout, computeSystem } from '@/components/drum-stave';
import { beatStarts, drawnAt, drawnBeats } from '@/components/score-stage';
import { copyBars, insertBars, pasteClipboard } from './drum-clipboard';
import { DrumSheetSchema } from './drum-schema';
import {
  barMeter,
  canRest,
  describeScore,
  emptyBar,
  newDrumSheet,
  openingBars,
  restAt,
  scoreRange,
  setMeters,
  type DrumSheet,
} from './drums';
import { inkOf, sharedInk } from './engraved-ink';
import { changeMetre } from './metre-change';
import { perform } from './playback/performance';
import { engraveSheet, printLines, systemShapes } from './print/notation';
import { drumTab } from './print/text';
import { scoreLines } from './score-lines';
import { scoreLength } from './score-placement';
import { copyEnding } from './score-repeats';
import {
  addOrConvertRest,
  editorBarUnits,
  insertMultiBarRest,
  makeMultiBarRest,
  resizeMultiBarRest,
  writeOutMultiBarRest,
} from './score-rests';
import { decodeShare, encodeShare } from './share/codec';

function grooveSheet(): DrumSheet {
  const sheet = newDrumSheet('4/4');
  sheet.bars[0][0].hits.push({ tick: 0, drum: 'kick' }, { tick: 0, drum: 'hat' });
  sheet.bars[0][1].hits.push({ tick: 0, drum: 'snare' }, { tick: 0, drum: 'hat' });
  return sheet;
}

it('groups a two-bar repeat only when the tab engraves both bars together', () => {
  const sheet = grooveSheet();
  sheet.bars.push(emptyBar('4/4'), structuredClone(sheet.bars[0]), emptyBar('4/4'));
  sheet.signs = [{ bar: 2, kind: 'two' }];
  expect(editorBarUnits(sheet)).toHaveLength(4);
  expect(editorBarUnits(sheet, true)).toEqual([
    { start: 0, end: 0 },
    { start: 1, end: 1 },
    { start: 2, end: 3 },
  ]);
});

describe('multi-bar rests model and operations', () => {
  it('inserts, resizes, writes out, and shrinks back to a single editable bar', () => {
    const start = grooveSheet();
    const added = addOrConvertRest(start, 0, 4);
    expect('error' in added).toBe(false);
    if ('error' in added) return;
    expect(added.sheet.bars).toHaveLength(5);
    expect(added.sheet.rests).toEqual([{ bar: 1, bars: 4 }]);
    expect(DrumSheetSchema.safeParse(added.sheet).success).toBe(true);

    // Resize up to 15 bars
    const grown = resizeMultiBarRest(added.sheet, 1, 15);
    expect('error' in grown).toBe(false);
    if ('error' in grown) return;
    expect(grown.sheet.bars).toHaveLength(16);
    expect(grown.sheet.rests).toEqual([{ bar: 1, bars: 15 }]);
    expect(scoreLength(grown.sheet)).toBe(16);
    expect(editorBarUnits(grown.sheet)).toEqual([
      { start: 0, end: 0 },
      { start: 1, end: 15, rest: { bar: 1, bars: 15 } },
    ]);

    // Write out expands into 15 individual empty bars
    const written = writeOutMultiBarRest(grown.sheet, 1);
    expect('error' in written).toBe(false);
    if ('error' in written) return;
    expect(written.sheet.bars).toHaveLength(16);
    expect(written.sheet.rests).toBeUndefined();
    expect(editorBarUnits(written.sheet)).toHaveLength(16);

    // Collapsing a range of empty bars back into a multi-bar rest
    const collapsed = makeMultiBarRest(written.sheet, [1, 15]);
    expect('error' in collapsed).toBe(false);
    if ('error' in collapsed) return;
    expect(collapsed.sheet.rests).toEqual([{ bar: 1, bars: 15 }]);

    // Shrinking to 1 removes the rest grouping and leaves one editable blank bar
    const single = resizeMultiBarRest(collapsed.sheet, 1, 1);
    expect('error' in single).toBe(false);
    if ('error' in single) return;
    expect(single.sheet.bars).toHaveLength(2);
    expect(single.sheet.rests).toBeUndefined();
  });

  it('converts a blank bar in place when using addOrConvertRest', () => {
    const blank = newDrumSheet('4/4');
    const converted = addOrConvertRest(blank, 0, 8);
    expect('error' in converted).toBe(false);
    if ('error' in converted) return;
    expect(converted.sheet.bars).toHaveLength(8);
    expect(converted.sheet.rests).toEqual([{ bar: 0, bars: 8 }]);
  });

  it('refuses invalid multi-bar rests across notes, metre changes, repeats, and inner marks', () => {
    const sheet = grooveSheet();
    sheet.bars.push(emptyBar('4/4'), emptyBar('4/4'));
    expect('error' in makeMultiBarRest(sheet, [0, 2])).toBe(true);

    // Mixed metre inside range
    const mixed = newDrumSheet('4/4');
    mixed.bars.push(emptyBar('7/8'));
    setMeters(mixed, ['4/4', '7/8']);
    expect(canRest(mixed, 0, 2)).toBe(false);
    expect('error' in makeMultiBarRest(mixed, [0, 1])).toBe(true);

    // Repeat boundary inside range
    const repeated = newDrumSheet('4/4');
    repeated.bars.push(emptyBar('4/4'), emptyBar('4/4'));
    repeated.passages = [{ start: 1, end: 2, plays: 2 }];
    expect(canRest(repeated, 0, 2)).toBe(false);
    expect(canRest(repeated, 1, 2)).toBe(true);

    // Inner jump breaks rest, while boundary jumps are valid
    const jumped = newDrumSheet('4/4');
    jumped.bars.push(emptyBar('4/4'), emptyBar('4/4'));
    jumped.jumps = [{ bar: 1, kind: 'segno' }];
    expect(canRest(jumped, 0, 3)).toBe(false);
    jumped.jumps = [
      { bar: 0, kind: 'segno' },
      { bar: 2, kind: 'fine' },
    ];
    expect(canRest(jumped, 0, 3)).toBe(true);
  });

  it('carries closing repeat barlines and jumps when resizing a rest', () => {
    const sheet = newDrumSheet('4/4');
    sheet.bars.push(emptyBar('4/4'), emptyBar('4/4'), emptyBar('4/4'));
    sheet.rests = [{ bar: 0, bars: 4 }];
    sheet.passages = [{ start: 0, end: 3, plays: 2 }];
    sheet.jumps = [
      { bar: 0, kind: 'segno' },
      { bar: 3, kind: 'fine' },
    ];
    const grown = resizeMultiBarRest(sheet, 0, 8);
    expect('error' in grown).toBe(false);
    if ('error' in grown) return;
    expect(grown.sheet.passages).toEqual([{ start: 0, end: 7, plays: 2 }]);
    expect(grown.sheet.jumps).toEqual([
      { bar: 0, kind: 'segno' },
      { bar: 7, kind: 'fine' },
    ]);

    const shrunk = resizeMultiBarRest(grown.sheet, 0, 2);
    expect('error' in shrunk).toBe(false);
    if ('error' in shrunk) return;
    expect(shrunk.sheet.passages).toEqual([{ start: 0, end: 1, plays: 2 }]);
    expect(shrunk.sheet.jumps).toEqual([
      { bar: 0, kind: 'segno' },
      { bar: 1, kind: 'fine' },
    ]);
  });

  it('copies, duplicates, pastes, changes metre, and clips excerpts cleanly', () => {
    const base = grooveSheet();
    const withRest = insertMultiBarRest(base, 0, 8);
    expect('error' in withRest).toBe(false);
    if ('error' in withRest) return;

    // Duplicate rest bar
    const duped = insertBars(withRest.sheet, 1, true);
    expect(duped.sheet.bars).toHaveLength(17);
    expect(duped.sheet.rests).toEqual([
      { bar: 1, bars: 8 },
      { bar: 9, bars: 8 },
    ]);

    // Copy/paste round-trip
    const clip = copyBars(withRest.sheet, 1, 1);
    expect(clip.rests).toEqual([{ bar: 0, bars: 8 }]);
    const pasted = pasteClipboard(base, clip, { mode: 'new-bar', barIndex: 0, beatIndex: 0 });
    expect('error' in pasted).toBe(false);
    if ('error' in pasted) return;
    expect(pasted.sheet.rests).toEqual([{ bar: 1, bars: 8 }]);

    // Changing metre on the rest updates all 8 bars together and preserves the rest
    const changed = changeMetre(withRest.sheet, 1, '7/8', 'bar', 'fit');
    expect(changed).toBeDefined();
    expect(changed!.sheet.rests).toEqual([{ bar: 1, bars: 8 }]);
    expect(barMeter(changed!.sheet, 1)).toBe('7/8');
    expect(barMeter(changed!.sheet, 8)).toBe('7/8');
    expect(barMeter(changed!.sheet, 0)).toBe('4/4');

    // Excerpt / scoreRange clips a multi-bar rest cleanly when split
    const firstHalf = scoreRange(withRest.sheet, 0, 5);
    expect(firstHalf.rests).toEqual([{ bar: 1, bars: 4 }]);
    const secondHalf = scoreRange(withRest.sheet, 5, 9);
    expect(secondHalf.rests).toEqual([{ bar: 0, bars: 4 }]);
    const singleTail = scoreRange(withRest.sheet, 8, 9);
    expect(singleTail.rests).toEqual([]);
  });

  it('preserves multi-bar rests through playback, share links, and text export', async () => {
    const base = grooveSheet();
    const withRest = insertMultiBarRest(base, 0, 15);
    expect('error' in withRest).toBe(false);
    if ('error' in withRest) return;
    const sheet = withRest.sheet;
    sheet.bars.push(emptyBar('4/4'));
    sheet.bars[16][0].hits.push({ tick: 0, drum: 'crash' });

    // Playback timing covers all 17 bars (1 groove + 15 rest + 1 crash)
    const perf = perform(sheet, { tempo: 120 });
    expect(perf.bars).toHaveLength(17);
    expect(perf.duration).toBeCloseTo(17 * 2, 4);

    // Share link round-trip
    const encoded = await encodeShare({ kind: 'score', sheet }, { lyrics: false, artwork: false });
    const decoded = await decodeShare(encoded);
    expect(decoded.kind).toBe('score');
    if (decoded.kind !== 'score') return;
    expect(decoded.sheet.rests).toEqual([{ bar: 1, bars: 15 }]);
    expect(decoded.sheet.bars).toHaveLength(17);

    // Text export summarises the multi-bar rest instead of 15 empty tab bars
    const tab = drumTab(sheet);
    expect(tab).toContain('Bars 2–16 · 15 bars rest');
    expect(describeScore(sheet)).toContain('15-bar rest');
  });

  it('expands overlapping rests, reports lost % signs, preserves openings, and handles endings cleanly', () => {
    // Expanding a partial overlap with an existing rest keeps whole units
    const partial = newDrumSheet('4/4');
    partial.bars.push(emptyBar('4/4'), emptyBar('4/4'), emptyBar('4/4'), emptyBar('4/4'));
    partial.rests = [{ bar: 1, bars: 4 }];
    const merged = makeMultiBarRest(partial, [0, 1]);
    expect('error' in merged).toBe(false);
    if ('error' in merged) return;
    expect(merged.sheet.rests).toEqual([{ bar: 0, bars: 5 }]);

    // Inserting a rest before a % sign reports that the % sign had to be written out
    const withSign = grooveSheet();
    withSign.bars.push(structuredClone(withSign.bars[0]));
    withSign.signs = [{ bar: 1, kind: 'one' }];
    const inserted = insertMultiBarRest(withSign, 0, 4);
    expect('error' in inserted).toBe(false);
    if ('error' in inserted) return;
    expect(inserted.sheet.signs).toBeUndefined();
    expect(inserted.notice).toContain('%');

    // Pasting plain blank bars over a multi-bar rest removes the rest
    const blankClip = copyBars(newDrumSheet('4/4'), 0, 0);
    const overwritten = pasteClipboard(partial, blankClip, {
      mode: 'overwrite',
      barIndex: 1,
      beatIndex: 0,
      selectedBars: [1, 4],
    });
    expect('error' in overwritten).toBe(false);
    if ('error' in overwritten) return;
    expect(overwritten.sheet.rests).toBeUndefined();

    // A hairpin ending right on the rest's opening barline does not block the rest
    const withHairpin = grooveSheet();
    withHairpin.bars.push(emptyBar('4/4'), emptyBar('4/4'));
    withHairpin.expressions = [
      {
        kind: 'crescendo',
        at: { bar: 0, beat: 0, tick: 0 },
        end: { bar: 1, beat: 0, tick: 0 },
      },
    ];
    expect('error' in makeMultiBarRest(withHairpin, [1, 2])).toBe(false);
    expect('error' in addOrConvertRest(withHairpin, 1, 4)).toBe(false);

    // Library opening preview keeps a leading multi-bar rest intact
    const leading = newDrumSheet('4/4');
    for (let i = 0; i < 14; i++) leading.bars.push(emptyBar('4/4'));
    leading.rests = [{ bar: 0, bars: 15 }];
    const preview = openingBars(leading, 1);
    expect(preview.rests).toEqual([{ bar: 0, bars: 15 }]);
    expect(preview.bars).toHaveLength(15);

    // Different ending on a groove + trailing rest keeps the rest intact as ending 1
    const groovePlusRest = grooveSheet();
    const withTrail = insertMultiBarRest(groovePlusRest, 0, 4);
    expect('error' in withTrail).toBe(false);
    if ('error' in withTrail) return;
    const repeated = { ...withTrail.sheet, passages: [{ start: 0, end: 4, plays: 2 }] };
    const endingPlan = copyEnding(repeated, repeated.passages[0]);
    expect('error' in endingPlan).toBe(false);
    if ('error' in endingPlan) return;
    expect(endingPlan.sheet.rests).toEqual([
      { bar: 1, bars: 4 },
      { bar: 5, bars: 4 },
    ]);
    expect(endingPlan.sheet.passages?.[0].endings).toEqual([
      { bar: 1, passes: [1] },
      { bar: 5, passes: [2] },
    ]);

    // Different ending on a repeat holding only a rest returns a rest-specific reason
    const restOnly = { ...leading, passages: [{ start: 0, end: 14, plays: 2 }] };
    const refused = copyEnding(restOnly, restOnly.passages[0]);
    expect('error' in refused).toBe(true);
    if ('error' in refused) expect(refused.error).toContain('rest');
  });
});

describe('multi-bar rest engraving and collision invariants', () => {
  it('keeps multi-bar rest numerals clear of endings, jumps, tempo, feel, and text across layouts', () => {
    const sheet = grooveSheet();
    const grown = insertMultiBarRest(sheet, 0, 15);
    expect('error' in grown).toBe(false);
    if ('error' in grown) return;
    const s = grown.sheet;
    s.bars.push(emptyBar('7/8'));
    s.bars[16][0].hits.push({ tick: 0, drum: 'crash', mark: 'accent' });
    setMeters(s, [...Array(16).fill('4/4'), '7/8']);
    s.passages = [
      {
        start: 0,
        end: 16,
        plays: 3,
        endings: [
          { bar: 1, passes: [1, 2] },
          { bar: 16, passes: [3] },
        ],
      },
    ];
    s.jumps = [
      { bar: 1, kind: 'segno' },
      { bar: 15, kind: 'fine' },
    ];
    s.expressions = [
      { kind: 'feel', at: { bar: 1, beat: 0, tick: 0 }, value: 'swing-8' },
      { kind: 'tempo', at: { bar: 1, beat: 0, tick: 0 }, bpm: 124, unit: 'quarter' },
      { kind: 'text', at: { bar: 1, beat: 0, tick: 0 }, text: 'Tacet' },
    ];
    expect(DrumSheetSchema.safeParse(s).success).toBe(true);

    const staves = [
      ...printLines(s, 560, 'auto'),
      ...scoreLines(s, 320, false),
      ...scoreLines(s, 720, false),
    ];
    for (const stave of staves) {
      const meter = barMeter(s, stave.ranges[0].bar);
      const layout = computeSystem(s.bars, meter, stave, false, false, s);
      const drawn = systemShapes(s, stave, layout).flatMap(inkOf);
      let at = drawn.length - layout.marks.reduce((sum, mark) => sum + mark.parts.length, 0);
      const music = drawn.slice(0, at);
      const marks = layout.marks.map((mark) => ({
        mark,
        ink: drawn.slice(at, (at += mark.parts.length)),
      }));
      const clashes = marks.flatMap(({ mark, ink }, i) =>
        ink.flatMap((a) =>
          [...music, ...marks.slice(i + 1).flatMap((m) => m.ink)]
            .filter((b) => sharedInk(a, b) > 0)
            .map((b) => `${mark.kind} on ${b.name || b.kind}`),
        ),
      );
      expect(clashes).toEqual([]);
      expect(layout.above).toBeGreaterThanOrEqual(28);
    }

    // Print engraving produces range bar number when barNumbers === 'every'
    const printed = engraveSheet(s, {
      width: 500,
      space: 6,
      perLine: 'auto',
      simile: true,
      barNumbers: 'every',
      face: 'edwin-r',
      italic: 'edwin-i',
      ink: '#000',
      sub: '#666',
    });
    const labels = printed.flatMap((sys) =>
      sys.items.flatMap((item) => (item.kind === 'text' ? [item.text] : [])),
    );
    expect(labels).toContain('2–16');
    expect(labels).toContain('17');

    // Playhead drawnBeats covers all ticks across the H-bar monotonically
    const wide = computeBarsLayout(s, 0, 16);
    expect(wide.parts).toHaveLength(3);
    expect(wide.parts[1].restBars).toBe(15);
    const beats = drawnBeats(wide, beatStarts(s));
    const starts = beatStarts(s);
    const xStart = drawnAt(beats, starts(1, 0));
    const xMid = drawnAt(beats, starts(8, 0));
    const xEnd = drawnAt(beats, starts(15, 3));
    expect(xMid).toBeGreaterThan(xStart);
    expect(xEnd).toBeGreaterThan(xMid);

    // Single-bar editor layout for the rest bar
    const solo = computeBarLayout(s.bars[1], '4/4', s, 1);
    expect(solo.parts).toHaveLength(1);
    expect(solo.parts[0].restBars).toBe(15);
    expect(restAt(s, 10)?.bar).toBe(1);
  });
});
