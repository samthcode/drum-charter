import { describe, expect, it } from 'vitest';
import { newSection } from '../model';
import { buildLyricTimeline, buildSectionTimeline, songClicks } from '../play-follow';
import { attachLyricTiming, parseLyrics } from '../sectioning';
import { beatAt, beatName, beatTime, heldSync, offsetOf, syncAt, type Sync } from './anchor';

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
    expect(offsetOf(sync, timeline, 'a')).toBeCloseTo(-3.5);
    // Where the chart hasn't the section, it is as it was when set.
    expect(offsetOf(sync, build([intro, verse]), 'a')).toBeCloseTo(-3.5);
  });

  it('keeps no beat for bar 1 itself', () => {
    expect(syncAt(timeline, { section: intro.id, bar: 1, beat: 1 }, 2.4)).toEqual({ offset: 2.4 });
    expect(syncAt(timeline, null, 2.4)).toEqual({ offset: 2.4 });
  });

  it('holds that beat while the tempo and the bars before it change', () => {
    const sync = syncAt(timeline, drop, 30);
    for (const changed of [
      build([{ ...intro, bars: 2 }, verse, chorus]),
      build(undefined, 97),
      build(undefined, 120, '3/4'),
    ])
      expect(offsetOf(sync, changed, 'a') + beatTime(changed, drop)!).toBeCloseTo(30);
  });

  it('counts on past the end of a section that has been cut', () => {
    const late = { ...drop, bar: 7 };
    const sync = syncAt(timeline, late, 40);
    const cut = build([intro, verse, { ...chorus, bars: 4 }]);
    expect(offsetOf(sync, cut, 'a')).toBeCloseTo(offsetOf(sync, timeline, 'a'));
  });
});

describe('an edit made on the recording', () => {
  const sync = syncAt(timeline, drop, 30);

  it('moves a boundary without moving the recording, and still holds a beat', () => {
    const moved = build([intro, { ...verse, bars: 9 }, { ...chorus, bars: 7 }]);
    const held = heldSync(sync, timeline, moved, 'a');
    expect(held.anchor).toEqual({ section: verse.id, bar: 9, beat: 1, time: 30, chart: 'a' });
    expect(offsetOf(held, moved, 'a')).toBeCloseTo(offsetOf(sync, timeline, 'a'));
    // A copy of the arrangement has the same sections, and its boundary has not moved.
    expect(offsetOf(held, timeline, 'copy')).toBeCloseTo(offsetOf(sync, timeline, 'copy'));
  });

  it('finds the beat again in the section another was merged into', () => {
    const merged = build([intro, { ...verse, bars: 16 }]);
    expect(heldSync(sync, timeline, merged, 'a').anchor).toMatchObject({
      section: verse.id,
      bar: 9,
    });
  });

  it('leaves a recording lined up by bar 1, or by another arrangement, alone', () => {
    const plain: Sync = { offset: 3 };
    expect(heldSync(plain, timeline, timeline, 'a')).toBe(plain);
    const other = { ...sync, anchor: { ...sync.anchor!, section: 'gone' } };
    expect(heldSync(other, timeline, timeline, 'a')).toBe(other);
  });
});
