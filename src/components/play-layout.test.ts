import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { playOrder } from '@/lib/drum-form';
import { emptyBar, newDrumSheet, type DrumBeat, type DrumSheet } from '@/lib/drums';
import { perform } from '@/lib/playback/performance';
import { computeSystem, DrumSystem, systemPieces } from './drum-stave';
import { laySlide, layLines, slideTrack, type PlayLayout, type PlayRoom } from './play-layout';
import { stageLines } from './score-stage';

const eighths = (b: number): DrumBeat => ({
  division: 2,
  hits: [
    { drum: 'hat', tick: 0 },
    { drum: b % 2 ? 'snare' : 'kick', tick: 0 },
    { drum: 'hat', tick: 24 },
  ],
});
const sixteenths = (): DrumBeat => ({
  division: 4,
  hits: [0, 12, 24, 36].map((tick) => ({ drum: 'snare', tick })),
});
/** One letter a bar: `s` sixteenths, anything else eighths. */
function score(bars: string, extra: Partial<DrumSheet> = {}): DrumSheet {
  return {
    ...newDrumSheet('4/4'),
    bars: [...bars].map((b) => [0, 1, 2, 3].map(b === 's' ? sixteenths : eighths)),
    ...extra,
  };
}
const road = score('eeeseesseese', {
  passages: [
    {
      start: 0,
      end: 3,
      plays: 2,
      endings: [
        { bar: 2, passes: [1] },
        { bar: 3, passes: [2] },
      ],
    },
  ],
  jumps: [
    { bar: 4, kind: 'segno' },
    { bar: 6, kind: 'to-coda' },
    { bar: 9, kind: 'dal-segno', until: 'coda' },
    { bar: 10, kind: 'coda' },
  ],
});
const SCORES = { road, dense: score('s'.repeat(24)), easy: score('e'.repeat(24)) };
const ROOMS: Record<string, PlayRoom> = {
  phone: { width: 336, height: 740 },
  'phone on its side': { width: 643, height: 335 },
  tablet: { width: 776, height: 980 },
  desktop: { width: 1256, height: 760 },
};

/** Where each played bar is drawn, on from the start of the layout, over several rounds. */
function drawnBars(layout: PlayLayout, index: number) {
  const round = Math.floor(index / layout.order.length);
  const items = layout.items.filter((item) =>
    item.spots.some((s) => s.index === index % layout.order.length),
  );
  return {
    start: items[0].start + round * layout.total,
    end: items.at(-1)!.start + items.at(-1)!.size + round * layout.total,
  };
}

describe('laying a score out to play', () => {
  for (const [name, sheet] of Object.entries(SCORES))
    for (const [screen, room] of Object.entries(ROOMS)) {
      const order = playOrder(sheet);
      it.each([0, 100, 400])(
        `shows the bar after next in lines: ${name}, ${screen}, %i%%`,
        (size) => {
          const layout = layLines(sheet, order, room, { size, loops: true });
          expect(layout.ahead).toBe(true);
          if (layout.still) return expect(layout.total).toBeLessThanOrEqual(room.height + 6);
          order.forEach((_, i) => {
            const from = layout.items.filter((item) => item.spots.some((s) => s.index === i));
            const { end } = drawnBars(layout, i + 1);
            for (const { start } of from)
              expect(end - (start - layout.anchor)).toBeLessThanOrEqual(room.height + 6);
          });
        },
      );
      it.each([0, 100, 400])(
        `keeps a bar ahead of a sliding line: ${name}, ${screen}, %i%%`,
        (size) => {
          const layout = laySlide(sheet, order, room, { size, loops: true, stepped: false });
          const music = perform(sheet, { tempo: 120 });
          const { exact } = slideTrack(layout, music, 0.25);
          const place = (i: number) =>
            exact(music.bars[i % order.length].time) + Math.floor(i / order.length) * layout.total;
          if (layout.ahead)
            order.forEach((_, i) =>
              expect(place(i + 1) - place(i)).toBeLessThanOrEqual(room.width - layout.anchor),
            );
          // The player says so when a phone held upright has no room for that many notes.
          else expect([name, screen]).toEqual(['dense', 'phone']);
        },
      );
    }

  it('lays bars out in the order they are played', () => {
    const order = playOrder(road);
    expect(order.map((o) => o.bar + 1)).toEqual([
      1, 2, 3, 1, 2, 4, 5, 6, 7, 8, 9, 10, 5, 6, 7, 11, 12,
    ]);
    for (const layout of [
      layLines(road, order, ROOMS.phone, { size: 200, loops: false }),
      laySlide(road, order, ROOMS.phone, { size: 0, loops: false, stepped: false }),
    ]) {
      const drawn = layout.items.flatMap((item) => item.spots);
      expect([...new Set(drawn.map((s) => s.index))]).toEqual(order.map((_, i) => i));
      expect(drawn.every((s) => order[s.index].bar === s.bar)).toBe(true);
    }
  });

  it('keeps a score that fits as it is written', () => {
    const sheet = score('eee', { passages: [{ start: 0, end: 2, plays: 4 }] });
    const layout = layLines(sheet, playOrder(sheet), ROOMS.tablet, { size: 0, loops: true });
    expect(layout.still).toBe(true);
    expect(layout.items.flatMap((i) => i.spots.map((s) => s.bar))).toEqual([0, 1, 2]);
  });

  it('writes a repeated bar out where the bar before it is another one', () => {
    const sheet = score('ese', {
      signs: [{ bar: 1, kind: 'one' }],
      passages: [{ start: 1, end: 2, plays: 2 }],
    });
    const layout = laySlide(sheet, playOrder(sheet), ROOMS.desktop, {
      size: 0,
      loops: false,
      stepped: false,
    });
    const drawnAs = layout.items.map(
      ({ drawing }) => drawing.layout.parts[drawing.piece!].sign?.kind,
    );
    expect(drawnAs).toEqual([undefined, 'one', undefined, undefined, undefined]);
  });

  it('draws each multi-bar rest once in lines and sliding, and advances smoothly across it', () => {
    const sheet: DrumSheet = {
      ...newDrumSheet('4/4'),
      bars: [
        [0, 1, 2, 3].map(eighths),
        emptyBar('4/4'),
        emptyBar('4/4'),
        emptyBar('4/4'),
        emptyBar('4/4'),
        [0, 1, 2, 3].map(eighths),
      ],
      rests: [{ bar: 1, bars: 4 }],
    };
    const order = playOrder(sheet);
    for (const room of [ROOMS.phone, ROOMS.desktop]) {
      const lines = layLines(sheet, order, room, { size: 0, loops: false });
      const lineSpots = lines.items.flatMap((i) => i.spots);
      // Every played bar 0..5 appears in exactly one spot.
      const covered = lineSpots.flatMap((s) => {
        const last = s.lastIndex ?? s.index;
        return Array.from({ length: last - s.index + 1 }, (_, k) => s.index + k);
      });
      expect(covered).toEqual([0, 1, 2, 3, 4, 5]);
      const restSpot = lineSpots.find((s) => s.bar === 1)!;
      expect(restSpot.endBar).toBe(4);
      expect(restSpot.lastIndex).toBe(4);
      const restParts = lines.items.flatMap((i) =>
        i.drawing.layout.parts.filter((p) => p.restBars),
      );
      expect(restParts.map((p) => p.restBars)).toEqual([4]);

      const slide = laySlide(sheet, order, room, { size: 0, loops: false, stepped: false });
      const slideSpots = slide.items.flatMap((i) => i.spots);
      const slideCovered = slideSpots.flatMap((s) => {
        const last = s.lastIndex ?? s.index;
        return Array.from({ length: last - s.index + 1 }, (_, k) => s.index + k);
      });
      expect(slideCovered).toEqual([0, 1, 2, 3, 4, 5]);
      const music = perform(sheet, { tempo: 120 });
      const track = slideTrack(slide, music, 0.25);
      const restPositions = [1, 2, 3, 4, 5].map((i) => track.exact(music.bars[i].time));
      restPositions.slice(1).forEach((x, i) => expect(x).toBeGreaterThan(restPositions[i]));
    }

    // Starting mid-rest clips cleanly to the remaining bars without duplicating.
    const tail = order.slice(3);
    const partialLines = layLines(
      sheet,
      tail,
      { width: 336, height: 140 },
      {
        size: 200,
        loops: false,
      },
    );
    const partialParts = partialLines.items.flatMap((i) => i.drawing.layout.parts);
    expect(partialParts.map((p) => p.restBars ?? 1)).toEqual([2, 1]);
    const partialSlide = laySlide(sheet, tail, ROOMS.desktop, {
      size: 0,
      loops: false,
      stepped: false,
    });
    expect(
      partialSlide.items.map((i) => i.drawing.layout.parts[i.drawing.piece!].restBars ?? 1),
    ).toEqual([2, 1]);

    // Scores ending in a multi-bar rest (and rest-only scores) lay out and play without crashing (R2-1).
    const trailing: DrumSheet = {
      ...newDrumSheet('4/4'),
      bars: [
        [0, 1, 2, 3].map(eighths),
        emptyBar('4/4'),
        emptyBar('4/4'),
        emptyBar('4/4'),
        emptyBar('4/4'),
      ],
      rests: [{ bar: 1, bars: 4 }],
    };
    const restOnly: DrumSheet = {
      ...newDrumSheet('4/4'),
      bars: [emptyBar('4/4'), emptyBar('4/4'), emptyBar('4/4'), emptyBar('4/4')],
      rests: [{ bar: 0, bars: 4 }],
    };
    for (const s of [trailing, restOnly]) {
      const lines = stageLines(s, 400);
      expect(lines.length).toBeGreaterThan(0);
      expect(lines[0].from).toBe(0);
      expect(lines.at(-1)!.to).toBe(s.bars.length * 192);
      const ord = playOrder(s);
      const fullLines = layLines(s, ord, ROOMS.desktop, { size: 0, loops: false });
      expect(fullLines.items.length).toBeGreaterThan(0);
      const fullSlide = laySlide(s, ord, ROOMS.desktop, { size: 0, loops: false, stepped: false });
      expect(fullSlide.items.length).toBeGreaterThan(0);
    }
  });
});

describe('sliding', () => {
  const layout = laySlide(road, playOrder(road), ROOMS.phone, {
    size: 0,
    loops: true,
    stepped: false,
  });
  const music = perform(road, { tempo: 120 });
  const track = slideTrack(layout, music, 0.25);
  const times = Array.from({ length: 400 }, (_, i) => (i / 400) * music.duration);

  it('only ever moves on, and joins one time round to the next', () => {
    const eased = times.map(track.eased);
    eased.slice(1).forEach((x, i) => expect(x).toBeGreaterThan(eased[i]));
    expect(track.eased(music.duration)).toBeCloseTo(track.eased(0) + layout.total, 3);
  });
  it('keeps the playhead near its place', () => {
    for (const time of times)
      expect(Math.abs(track.exact(time) - track.eased(time))).toBeLessThan(24);
  });
});

describe('a line cut at its barlines', () => {
  it('draws everything in it once', () => {
    const sheet = score('esesee', {
      passages: [{ start: 1, end: 2, plays: 3 }],
      jumps: [{ bar: 3, kind: 'segno' }],
      expressions: [
        { kind: 'dynamic', at: { bar: 0, beat: 0, tick: 0 }, value: 'p' },
        {
          kind: 'crescendo',
          at: { bar: 0, beat: 2, tick: 0 },
          end: { bar: 3, beat: 0, tick: 0 },
        },
        { kind: 'dynamic', at: { bar: 3, beat: 0, tick: 0 }, value: 'f' },
      ],
      polyrhythms: [{ bar: 4, beat: 2, beats: 4, steps: 3, hits: [{ drum: 'mid', tick: 0 }] }],
    });
    const ranges = sheet.bars.map((b, bar) => ({ bar, from: 0, to: b.length }));
    const stave = { ranges, showMeter: true, width: 0 };
    const layout = computeSystem(sheet.bars, '4/4', stave, false, false, sheet);
    const shapes = (piece?: number) =>
      renderToStaticMarkup(
        createElement(DrumSystem, { sheet, bars: sheet.bars, meter: '4/4', stave, layout, piece }),
      )
        // The five lines of the staff are cut to each bar's width.
        .replace(/<g opacity="\.65">.*?<\/g>/, '')
        .match(/<(path|line|use|ellipse|circle|rect)[^>]*>/g)!
        .sort();
    expect(ranges.flatMap((_, i) => shapes(i)).sort()).toEqual(shapes());
    // The crescendo runs on over the next bars, so its own bar must stay drawn that long.
    const pieces = systemPieces(layout);
    expect(pieces[0].reach).toBeGreaterThan(pieces[2].right - 1);
  });
});
