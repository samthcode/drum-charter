import { describe, expect, it } from 'vitest';
import type { Section } from '../model';
import { buildSectionTimeline, songClicks } from '../play-follow';
import { writeBars } from './demos';
import { grooveStrokes, sectionGrooves } from './grooves';

const beat = writeBars('4/4', [
  { kick: 'x.x.', snare: '.x.x' },
  { kick: 'x.x.', snare: '.x.X' },
]);
const section = (id: string, over: Partial<Section>): Section =>
  ({
    id,
    name: id,
    bars: 4,
    lines: [],
    cueIds: [],
    changes: [],
    sheets: [beat],
    ...over,
  }) as Section;
const play = (
  sections: Section[],
  from = 0,
  to = 1000,
  song: Parameters<typeof buildSectionTimeline>[1] = { bpm: 120, meter: '4/4' },
) => {
  const timeline = buildSectionTimeline(sections, song)!;
  return {
    timeline,
    strokes: grooveStrokes(timeline, sectionGrooves(sections, 2 / 3), from, to),
  };
};

describe('scores under a chart', () => {
  it('goes round until the section ends, and falls on the click', () => {
    const { timeline, strokes } = play([section('a', { bars: 3 }), section('b', { sheets: [] })]);
    expect(strokes).toHaveLength(12);
    const clicks = songClicks(timeline, { bpm: 120, meter: '4/4' }, 0, 6).map((c) => c.time);
    strokes.forEach((s, i) => expect(s.time).toBeCloseTo(clicks[i], 9));
  });

  it('follows a change of tempo inside a section', () => {
    const { timeline, strokes } = play([
      section('a', { bpm: 60 } as Partial<Section>),
      section('b', {}),
    ]);
    const clicks = songClicks(timeline, { bpm: 120, meter: '4/4' }, 0, timeline.total);
    expect(strokes.map((s) => s.time.toFixed(6))).toEqual(clicks.map((c) => c.time.toFixed(6)));
  });

  it('gives each stroke once however the song is cut into windows', () => {
    const sections = [section('a', {}), section('b', {})];
    const whole = play(sections).strokes;
    const parts = Array.from({ length: 200 }, (_, i) => play(sections, i * 0.1, (i + 1) * 0.1));
    expect(parts.flatMap((p) => p.strokes)).toEqual(whole);
  });

  it('keeps quiet for a hidden score or one in another metre', () => {
    expect(play([section('a', { sheets: [{ ...beat, hidden: true }] })]).strokes).toEqual([]);
    const waltz = writeBars('3/4', [{ kick: 'x..' }]);
    expect(play([section('a', { sheets: [waltz] })]).strokes).toEqual([]);
  });

  it('plays a 6/8 score at the same speed whether the chart counts dotted crotchets or quavers', () => {
    const jig = writeBars('6/8', [{ kick: 'x.....', snare: '...x..' }]);
    const sections = [section('a', { bars: 2, sheets: [jig] })];
    const times = (song: Parameters<typeof buildSectionTimeline>[1]) =>
      play(sections, 0, 1000, song).strokes.map((s) => Number(s.time.toFixed(6)));
    expect(times({ bpm: 60, meter: '6/8', unit: 'dotted-quarter' })).toEqual([0, 1, 2, 3]);
    expect(times({ bpm: 180, meter: '6/8' })).toEqual([0, 1, 2, 3]);
  });

  it('reads the metre of each bar: a section’s own, and a change inside it', () => {
    const waltz = writeBars('3/4', [{ kick: 'x..' }]);
    const own = section('a', { bars: 2, meter: '3/4', sheets: [waltz] } as Partial<Section>);
    expect(play([own]).strokes.map((s) => s.time)).toEqual([0, 1.5]);
    const changes = [{ bar: 3, meter: '3/4' }] as Section['changes'];
    const inside = section('a', { bars: 4, sheets: [waltz], changes });
    expect(play([inside]).strokes.map((s) => s.time)).toEqual([4, 5.5]);
  });
});
