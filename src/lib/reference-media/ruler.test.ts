import { expect, it } from 'vitest';
import { newSection } from '../model';
import { buildSectionTimeline, songClicks } from '../play-follow';
import { beatTime } from './anchor';
import { beatRuler } from './ruler';

const intro = { ...newSection('Intro', 'intro'), bars: 2 };
const chorus = {
  ...newSection('Chorus', 'chorus'),
  bars: 3,
  bpm: 90,
  changes: [{ id: 'c', bar: 2, bpm: null, meter: '3/4', note: '' }],
};
const timeline = buildSectionTimeline([intro, chorus], { bpm: 120, meter: '4/4' })!;

it('snaps either way, including across sections, and never lands past the last beat', () => {
  const ruler = beatRuler(timeline)!;
  expect(ruler.at(-1).beat).toEqual({ section: intro.id, bar: 1, beat: 1 });
  expect(ruler.at(7.49).beat).toEqual({ section: intro.id, bar: 2, beat: 4 });
  expect(ruler.at(7.51).beat).toEqual({ section: chorus.id, bar: 1, beat: 1 });
  expect(ruler.at(100).beat).toEqual({ section: chorus.id, bar: 3, beat: 3 });
  const clicks = songClicks(timeline, timeline.startTempo!, 0, timeline.total);
  expect(ruler.length).toBe(clicks.length);
  clicks.forEach(({ time }, i) => {
    const beat = ruler.at(i).beat;
    expect(ruler.indexOf(beat)).toBe(i);
    expect(beatTime(timeline, beat)).toBeCloseTo(time);
  });
});

it('stops counting at a partial bar and omits the ruler without a tempo', () => {
  const segment = timeline.segments[0];
  const pieces = [{ ...segment.pieces[0], bars: 1.25 }];
  const ruler = beatRuler({ ...timeline, segments: [{ ...segment, pieces }] })!;
  expect(ruler.length).toBe(5);
  expect(beatRuler(null)).toBeNull();
});
