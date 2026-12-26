import { describe, expect, it } from 'vitest';
import { newSection } from '../model';
import { buildLyricTimeline, buildSectionTimeline, songClicks } from '../play-follow';
import { attachLyricTiming, parseLyrics } from '../sectioning';
import {
  beatAt,
  beatName,
  beatTime,
  keepBeats,
  knownBeat,
  nudged,
  offsetOf,
  syncAt,
  type Played,
} from './anchor';

const intro = { ...newSection('Intro', 'intro'), bars: 4 };
const verse = { ...newSection('Verse', 'verse'), bars: 8 };
const chorus = { ...newSection('Chorus', 'chorus'), bars: 8 };
const build = (sections = [intro, verse, chorus], bpm = 120, meter = '4/4') =>
  buildSectionTimeline(sections, { bpm, meter })!;
// Intro 0–8, Verse 8–24, Chorus 24–40.
const timeline = build();
const drop = { section: chorus.id, bar: 1, beat: 1 };

describe('a beat of the chart', () => {
  it('is found where the click falls, through changes of metre and tempo', () => {
    const changing = build([
      { ...intro, meter: '7/8' },
      { ...verse, bpm: 90, changes: [{ id: 'c', bar: 3, meter: '3/4', note: '' }] },
      chorus,
    ] as (typeof intro)[]);
    const clicks = songClicks(changing, changing.startTempo!, 0, changing.total);
    expect(clicks.length).toBeGreaterThan(60);
    for (const { time, accent } of clicks) {
      const beat = beatAt(changing, time)!;
      expect(beatTime(changing, beat)).toBeCloseTo(time, 6);
      expect(beat.beat === 1).toBe(accent);
    }
  });

  it('is nowhere between beats, outside the song, or in a chart without its section', () => {
    expect(beatAt(timeline, 24.2)).toBeNull();
    expect(beatAt(timeline, -4)).toBeNull();
    expect(beatAt(timeline, 40)).toBeNull();
    expect(beatTime(timeline, { ...drop, section: 'gone' })).toBeNull();
    expect(beatTime(null, drop)).toBeNull();
    const lyrics = buildLyricTimeline(
      attachLyricTiming(parseLyrics('One\nTwo', 'lrclib'), '[00:04.00]One\n[00:08.00]Two', 20),
      20,
    );
    expect(beatTime(lyrics, drop)).toBeNull();
  });

  it('is named as briefly as it can be', () => {
    expect(beatName(timeline, drop)).toBe('Chorus bar 1');
    expect(beatName(timeline, { ...drop, bar: 3, beat: 2 })).toBe('Chorus bar 3 beat 2');
    expect(beatName(timeline, { section: intro.id, bar: 1, beat: 1 })).toBe('bar 1');
    expect(beatName(timeline, null)).toBe('bar 1');
    const waltz = build(undefined, 120, '3/4');
    expect(beatName(waltz, { ...drop, beat: 4 })).toBe('Chorus bar 2');
  });
});

describe('lining a recording up by a beat', () => {
  it('counts back to a bar 1 that is before the recording starts', () => {
    const sync = syncAt(timeline, drop, 20.5);
    expect(offsetOf(sync, { timeline })).toBeCloseTo(-3.5);
    // Where the chart hasn't the section, it is as it was when set.
    expect(offsetOf(sync, { timeline: build([intro, verse]) })).toBeCloseTo(-3.5);
    expect(offsetOf(nudged(sync, 0.25), { timeline })).toBeCloseTo(-3.25);
  });

  it('holds that beat while the tempo and the bars before it change', () => {
    const sync = syncAt(timeline, drop, 30);
    for (const changed of [
      build([{ ...intro, bars: 2 }, verse, chorus]),
      build(undefined, 97),
      build(undefined, 120, '3/4'),
    ])
      expect(offsetOf(sync, { timeline: changed }) + beatTime(changed, drop)!).toBeCloseTo(30);
  });

  it('holds the first beat too, once something comes before it', () => {
    const late = build([verse, chorus]);
    const first = syncAt(late, { section: verse.id, bar: 1, beat: 1 }, 10);
    expect(offsetOf(first, { timeline: late })).toBeCloseTo(10);
    expect(offsetOf(first, { timeline })).toBeCloseTo(2);
    // Without a beat it is bar 1 that is known, whatever that comes to be.
    expect(syncAt(late, null, 10)).toEqual({ offset: 10 });
  });

  it('counts on past the end of a section that has been cut', () => {
    const sync = syncAt(timeline, { ...drop, bar: 7 }, 40);
    const cut = build([intro, verse, { ...chorus, bars: 4 }]);
    expect(offsetOf(sync, { timeline: cut })).toBeCloseTo(offsetOf(sync, { timeline }));
  });
});

describe('an edit to a chart with a recording lined up', () => {
  const sync = syncAt(timeline, drop, 30);
  const edit = (from: Played, after: Played['timeline'], onRecording = false): Played => {
    const chart = { heardBeats: from.beats };
    keepBeats(chart, [sync], from, after, onRecording);
    return { timeline: after, beats: chart.heardBeats };
  };
  // The verse takes the chorus's first bar.
  const moved = (bpm?: number) =>
    build([intro, { ...verse, bars: 9 }, { ...chorus, bars: 7 }], bpm);

  it('moves a boundary on the recording without moving the recording, and still holds a beat', () => {
    const edited = edit({ timeline }, moved(), true);
    expect(knownBeat(sync, edited)).toEqual({ section: verse.id, bar: 9, beat: 1 });
    expect(offsetOf(sync, edited)).toBeCloseTo(6);
    // Undone after a nudge, it is the chart that goes back.
    const undone = edit(edited, timeline, true);
    expect(knownBeat(sync, undone)).toEqual(drop);
    expect(offsetOf(nudged(sync, 0.1), undone)).toBeCloseTo(6.1);
  });

  it('leaves another arrangement as it was, at its own tempo', () => {
    const copy = { timeline: build(undefined, 100) };
    const before = offsetOf(sync, copy);
    const edited = edit(edit({ timeline }, moved(), true), moved(90));
    expect(offsetOf(sync, edited) + beatTime(moved(90), { ...drop, bar: 1 })!).toBeCloseTo(
      30 + 240 / 90,
    );
    expect(offsetOf(sync, copy)).toBe(before);
  });

  it('finds the beat again in the section another was merged into', () => {
    const merged = edit({ timeline }, build([intro, { ...verse, bars: 16 }]), true);
    expect(knownBeat(sync, merged)).toEqual({ section: verse.id, bar: 9, beat: 1 });
  });

  it('stays where it was heard when its section goes, and finds it when that is back', () => {
    const slower = { timeline: build(undefined, 100) };
    const before = offsetOf(sync, slower);
    const gone = edit(slower, build([intro, verse], 100));
    expect(knownBeat(sync, gone)).toBeNull();
    expect(offsetOf(sync, gone)).toBeCloseTo(before);
    expect(offsetOf(sync, { ...gone, timeline })).toBeCloseTo(6);
  });
});

it('retains a millisecond adjustment across a bar boundary and later nudges', () => {
  const sync = syncAt(timeline, drop, 23.999);
  expect(offsetOf(sync, { timeline })).toBeCloseTo(-0.001, 6);
  expect(nudged(sync, 0.01).anchor?.time).toBe(24.009);
});
