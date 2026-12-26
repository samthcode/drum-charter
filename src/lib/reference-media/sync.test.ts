import { describe, expect, it } from 'vitest';
import { newSection } from '../model';
import { buildSectionTimeline } from '../play-follow';
import {
  beatGrid,
  firstFrom,
  loopIsOver,
  mediaSections,
  nextRate,
  parseSyncTime,
  placeText,
  preciseTime,
  recordingClicks,
  sectionAt,
  startPoint,
  tidyOffset,
  toMedia,
} from './sync';

const section = (name: string, bars: number) => ({ ...newSection(name, 'verse'), bars });
const sections = [section('Intro', 4), section('Verse', 8), section('Chorus', 8)];
// Intro 0–8, Verse 8–24, Chorus 24–40.
const timeline = buildSectionTimeline(sections, { bpm: 120, meter: '4/4' })!;

describe('song time and media time', () => {
  it('puts each section where it falls in the recording', () => {
    const placed = mediaSections(timeline, 2.5, 60);
    expect(placed.map(({ start, end }) => [start, end])).toEqual([
      [2.5, 10.5],
      [10.5, 26.5],
      [26.5, 42.5],
    ]);
    expect(sectionAt(placed, 1)).toBeNull();
    expect(sectionAt(placed, 10.5)?.label).toBe(timeline.segments[1].label);
    expect(sectionAt(placed, 50)).toBeNull();
  });

  it('cuts sections to a recording that starts late or ends early', () => {
    const placed = mediaSections(timeline, -10, 20);
    expect(placed.map(({ start, end }) => [start, end])).toEqual([
      [0, 14],
      [14, 20],
    ]);
    expect(toMedia({ start: 0, end: 8 }, -10, 20)).toBeNull();
  });

  it('starts just before a bar 1 that is further in', () => {
    expect(startPoint(0)).toBe(0);
    expect(startPoint(1)).toBe(0);
    expect(startPoint(30)).toBe(28);
    expect(startPoint(-5)).toBe(0);
  });

  it('keeps offsets sane', () => {
    expect(tidyOffset(2.4000001)).toBe(2.4);
    expect(tidyOffset(Number.NaN)).toBe(0);
    expect(tidyOffset(1e9)).toBe(3600);
  });

  it('ends a loop as its end is crossed, and only then', () => {
    const loop = { start: 10, end: 20 };
    expect(loopIsOver(loop, 19.9, 20.01)).toBe(true);
    expect(loopIsOver(loop, 12, 13)).toBe(false);
    expect(loopIsOver(loop, 25, 26)).toBe(false);
  });
});

describe('the beat grid', () => {
  it('has every beat of the chart, with each bar’s first marked', () => {
    const grid = beatGrid(timeline, { bpm: 120, meter: '4/4' })!;
    expect(grid.times).toHaveLength(80);
    expect(grid.times[5]).toBeCloseTo(2.5);
    expect([...grid.accents.slice(0, 5)]).toEqual([1, 0, 0, 0, 1]);
    expect(grid.times[firstFrom(grid.times, 24)]).toBeCloseTo(24);
    expect(firstFrom(grid.times, 1000)).toBe(80);
  });

  it('queues exactly one downbeat at each turn, even after many laps of a shortened section', () => {
    const tempo = { bpm: 120, meter: '4/4' };
    const loop = { start: 8, end: 11.5 };
    // At 11.5 the unlooped chart would give an unaccented beat.
    for (const turn of [11.5, 15, 358]) {
      const clicks = (from: number, to: number) => recordingClicks(timeline, tempo, from, to, loop);
      expect([...clicks(turn - 0.6, turn), ...clicks(turn, turn + 0.6)]).toEqual([
        { time: turn - 0.5, accent: false },
        { time: turn, accent: true },
        { time: turn + 0.5, accent: false },
      ]);
    }
  });

  it('is absent without a tempo or sections', () => {
    expect(beatGrid(null, { bpm: 120, meter: '4/4' })).toBeNull();
    expect(beatGrid(timeline, { bpm: 0, meter: '4/4' })).toBeNull();
  });
});

it('says where it is', () => {
  expect(preciseTime(2.4)).toBe('0:02.4');
  expect(preciseTime(59.97)).toBe('1:00.0');
  expect(preciseTime(-1.25)).toBe('−0:01.3');
  expect(preciseTime(59.996, 2)).toBe('1:00.00');
  expect(preciseTime(-1.05, 2)).toBe('−0:01.05');
  expect(placeText('0:10', timeline, 10)).toBe(`0:10, ${timeline.segments[1].label}`);
  expect(placeText('0:01', timeline, -1)).toBe('0:01');
});

it('steps down through the speeds and wraps, from any of YouTube’s', () => {
  expect([1, 0.75, 0.5, 1.5, 1.25].map(nextRate)).toEqual([0.75, 0.5, 1.5, 1.25, 1]);
  expect([0.25, 2].map(nextRate)).toEqual([1.5, 1.5]);
});

it('reads a typed timestamp or decimal seconds to the millisecond', () => {
  expect(parseSyncTime(' 1:02.003 ')).toBe(62.003);
  expect(parseSyncTime('62,003')).toBe(62.003);
  expect(parseSyncTime('0:5.5')).toBe(5.5);
  expect(parseSyncTime('0')).toBe(0);
  for (const time of [0, 0.001, 59.999, 60, 123.123, 3600])
    expect(parseSyncTime(preciseTime(time, 3))).toBe(time);
  for (const value of ['', '-3', '1:60', '1:2:3', '60.', '0.0001', '1e2', 'NaN'])
    expect(parseSyncTime(value)).toBeNull();
});
