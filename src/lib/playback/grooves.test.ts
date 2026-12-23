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
const play = (sections: Section[], from = 0, to = 1000) => {
  const timeline = buildSectionTimeline(sections, { bpm: 120, meter: '4/4' })!;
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
});
