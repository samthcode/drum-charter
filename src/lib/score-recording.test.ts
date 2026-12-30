import { describe, expect, it } from 'vitest';
import { newDrumSheet, type DrumSheet } from './drums';
import type { Section } from './model';
import { buildSectionTimeline } from './play-follow';
import { chartScoreTrack } from './playback/grooves';
import { passesAt, songSpans } from './score-recording';
import { buildTape } from './score-tape';

/** At 120 BPM every bar of 4/4 lasts two seconds. */
function track(sheet: DrumSheet, section: Partial<Section> = {}) {
  const one = {
    id: 'verse',
    name: 'Verse',
    bars: 4,
    lines: [],
    cueIds: [],
    changes: [],
    sheets: [{ ...sheet, playsFrom: { bar: 1, loop: true } }],
    ...section,
  } as Section;
  const timeline = buildSectionTimeline([one], { bpm: 120, meter: '4/4' })!;
  return chartScoreTrack(timeline, [one], 2 / 3).passes;
}
const blank = (bars: number) => {
  const sheet = newDrumSheet('4/4');
  return { ...sheet, bars: Array.from({ length: bars }, () => structuredClone(sheet.bars[0])) };
};
const tapeOf = (sheet: DrumSheet) => buildTape(sheet, { step: 32, card: 280 });

describe('passesAt', () => {
  it('finds the time through a looping score that is heard at a moment', () => {
    const passes = track(blank(2));
    const heard = (time: number) => passesAt(passes, time).map((p) => [p.bar, p.start]);
    expect(heard(0.5)).toEqual([
      [0, 0],
      [1, 2],
    ]);
    expect(heard(5)).toEqual([
      [0, 4],
      [1, 6],
    ]);
    // As it comes round again, the one that starts.
    expect(heard(4)).toEqual(heard(5));
    // Before the first and after the last, the nearest.
    expect(heard(-3)).toEqual(heard(0.5));
    expect(heard(60)).toEqual(heard(5));
    expect(passesAt([], 1)).toEqual([]);
  });
});

describe('songSpans', () => {
  it('covers the whole score, in the order it is heard, with no gap at a barline', () => {
    const sheet = blank(3);
    const tape = tapeOf(sheet);
    const spans = songSpans(sheet, tape, passesAt(track(sheet, { bars: 3 }), 0));
    expect(spans[0].from).toBe(0);
    expect(spans.at(-1)!.to).toBeCloseTo(6, 6);
    expect(spans.at(-1)!.right).toBeCloseTo(tape.bars.at(-1)!.right, 6);
    for (const [i, span] of spans.entries()) {
      expect(span.right).toBeGreaterThan(span.left);
      expect(span.to).toBeGreaterThan(span.from);
      if (!i) continue;
      expect(span.left).toBeCloseTo(spans[i - 1].right, 6);
      expect(span.from).toBeCloseTo(spans[i - 1].to, 6);
    }
    // What is heard on a beat comes over its count.
    for (const c of tape.columns) {
      const time = c.bar * 2 + c.beat * 0.5 + c.tick / 96;
      const span = spans.find((s) => time >= s.from - 1e-6 && time < s.to - 1e-6)!;
      expect(span.left).toBeCloseTo(c.x, 6);
    }
  });

  it('stops where the song cuts a bar short', () => {
    const sheet = blank(2);
    const tape = tapeOf(sheet);
    const changes = [{ id: 'c', bar: 1, bpm: null, meter: '2/4', note: '' }];
    const spans = songSpans(sheet, tape, passesAt(track(sheet, { bars: 1, changes }), 0));
    const third = tape.columns.find((c) => !c.bar && c.beat === 2)!;
    expect(spans.at(-1)!.to).toBeCloseTo(1, 6);
    expect(spans.at(-1)!.right).toBeCloseTo(third.x, 6);
  });

  it('puts a swung note where it is played', () => {
    const sheet = blank(1);
    sheet.expressions = [{ kind: 'feel', at: { bar: 0, beat: 0, tick: 0 }, value: 'swing-8' }];
    sheet.bars[0][0] = {
      division: 2,
      hits: [0, 24].map((tick) => ({ tick, drum: 'hat' as const })),
    };
    const tape = tapeOf(sheet);
    const spans = songSpans(sheet, tape, passesAt(track(sheet, { bars: 1 }), 0));
    const offbeat = tape.columns.find((c) => !c.beat && c.tick === 24)!;
    // Two thirds of the way through a beat of half a second.
    expect(spans.find((s) => Math.abs(s.left - offbeat.x) < 1e-6)!.from).toBeCloseTo(1 / 3, 6);
    expect(spans.at(-1)!.to).toBeCloseTo(2, 6);
  });

  it('stops part of the way through a rest that the song cuts short', () => {
    const sheet: DrumSheet = { ...blank(5), rests: [{ bar: 0, bars: 4 }] };
    const tape = tapeOf(sheet);
    // Bars 6 and 7 of the section are the first two of the rest again.
    const spans = songSpans(sheet, tape, passesAt(track(sheet, { bars: 7 }), 12));
    const { left, right } = tape.bars[0];
    expect(spans).toEqual([{ left, right: left + (right - left) / 2, from: 10, to: 14 }]);
  });

  it('leaves out a bar that the song does not play', () => {
    const sheet = blank(3);
    const tape = tapeOf(sheet);
    const spans = songSpans(sheet, tape, passesAt(track(sheet, { bars: 2 }), 0));
    expect(spans.at(-1)!.to).toBeCloseTo(4, 6);
    expect(spans.at(-1)!.right).toBeLessThanOrEqual(tape.bars[1].right + 1e-6);
  });
});
