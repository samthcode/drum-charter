import { describe, expect, it } from 'vitest';
import type { Section } from '../model';
import { buildSectionTimeline, songClicks } from '../play-follow';
import { writeBars } from './demos';
import { newDrumSheet, type DrumSheet } from '../drums';
import { chartScoreTrack, chartStrokes, strokesBetween } from './grooves';

const from = (sheet: DrumSheet, bar: number, loop = false): DrumSheet => ({
  ...sheet,
  playsFrom: { bar, ...(loop && { loop }) },
});
/** Two bars with a stroke on every beat: kick and snare, then an accent on the last. */
const beat = writeBars('4/4', [
  { kick: 'x.x.', snare: '.x.x' },
  { kick: 'x.x.', snare: '.x.X' },
]);
/** One bar of a single drum, to tell apart from the beat. */
const fill = writeBars('4/4', [{ floor: 'xxxx' }]);
const section = (id: string, over: Partial<Section>): Section =>
  ({
    id,
    name: id,
    bars: 4,
    lines: [],
    cueIds: [],
    changes: [],
    sheets: [from(beat, 1, true)],
    ...over,
  }) as Section;
const change = (bar: number, meter: string) => ({ id: `${bar}`, bar, bpm: null, meter, note: '' });
const play = (sections: Section[], start = 0, end = 1000) => {
  const timeline = buildSectionTimeline(sections, { bpm: 120, meter: '4/4' })!;
  return {
    timeline,
    strokes: strokesBetween(chartStrokes(timeline, sections, 2 / 3), start, end),
  };
};
const clicksOf = (timeline: ReturnType<typeof play>['timeline']) =>
  songClicks(timeline, { bpm: 120, meter: '4/4' }, 0, timeline.total).map((c) => c.time);
/** The bars in which a drum is heard, counted from 1, in 4/4 at 120. */
const barsWith = (strokes: ReturnType<typeof play>['strokes'], voice: string) => [
  ...new Set(
    strokes.filter((s) => s.stroke.voice === voice).map((s) => Math.floor(s.time / 2 + 1e-6) + 1),
  ),
];

describe('scores under a chart', () => {
  it('goes round until the section ends, and falls on the click', () => {
    const { timeline, strokes } = play([section('a', { bars: 3 }), section('b', { sheets: [] })]);
    expect(strokes).toHaveLength(12);
    const clicks = clicksOf(timeline);
    strokes.forEach((s, i) => expect(s.time).toBeCloseTo(clicks[i], 9));
  });

  it('follows a change of tempo inside a section', () => {
    const { timeline, strokes } = play([
      section('a', {
        bpm: 60,
        changes: [{ id: 'c', bar: 3, bpm: 90, meter: '', note: '' }],
      } as Partial<Section>),
      section('b', {}),
    ]);
    expect(strokes.map((s) => s.time.toFixed(6))).toEqual(
      clicksOf(timeline).map((time) => time.toFixed(6)),
    );
  });

  it('gives each stroke once however the song is cut into windows', () => {
    const sections = [section('a', {}), section('b', {})];
    const whole = play(sections).strokes;
    const parts = Array.from({ length: 200 }, (_, i) => play(sections, i * 0.1, (i + 1) * 0.1));
    expect(parts.flatMap((p) => p.strokes)).toEqual(whole);
  });

  it('plays only placed scores, shown or hidden', () => {
    expect(play([section('a', { sheets: [beat] })]).strokes).toEqual([]);
    expect(play([section('a', { sheets: [from(fill, 9)] })]).strokes).toEqual([]);
    const hidden = { ...from(fill, 2), hidden: true };
    expect(barsWith(play([section('a', { sheets: [hidden] })]).strokes, 'floor')).toEqual([2]);
  });

  it('muting a fill leaves the underlying drums and the click alone', () => {
    const muted = { ...fill, playsFrom: { bar: 3, muted: true } };
    const plain = play([section('a', {})]);
    const { strokes, timeline } = play([section('a', { sheets: [from(beat, 1, true), muted] })]);
    expect(strokes).toEqual(plain.strokes);
    expect(clicksOf(timeline)).toEqual(clicksOf(plain.timeline));
    expect(play([section('a', { sheets: [muted] })]).strokes).toEqual([]);
  });

  it('lets a fill take over its own bar, and the groove carry on after it', () => {
    const { strokes, timeline } = play([
      section('a', { sheets: [from(beat, 1, true), from(fill, 3)] }),
    ]);
    expect(barsWith(strokes, 'floor')).toEqual([3]);
    expect(barsWith(strokes, 'kick')).toEqual([1, 2, 4]);
    expect(strokes.map((s) => s.time.toFixed(6))).toEqual(
      clicksOf(timeline).map((time) => time.toFixed(6)),
    );
    // The fourth bar is still the groove's second, with its accent.
    const loud = Math.max(...strokes.map((s) => s.stroke.velocity));
    const accents = strokes.filter((s) => s.stroke.velocity === loud).map((s) => s.time);
    expect(accents).toEqual([3.5, 7.5]);
  });

  it('cuts a bar short with the section and starts the loop again when the metre returns', () => {
    const { strokes, timeline } = play([
      section('a', { bars: 5, changes: [change(3, '2/4'), change(4, '4/4')] }),
    ]);
    expect(strokes.map((s) => s.time.toFixed(6))).toEqual(
      clicksOf(timeline).map((time) => time.toFixed(6)),
    );
    expect(strokes).toHaveLength(18);
    // Bar 4 is the groove's first bar again, so the accents fall at the end of bars 2 and 5.
    const loud = Math.max(...strokes.map((s) => s.stroke.velocity));
    expect(strokes.flatMap((s, i) => (s.stroke.velocity === loud ? [i] : []))).toEqual([7, 17]);
    const short = play([section('a', { bars: 4, changes: [change(4, '3/4')] })]);
    expect(short.strokes).toHaveLength(15);
    expect(short.strokes.at(-1)!.time).toBeLessThan(short.timeline.total);
  });

  it('plays a score in the metre it was written in, wherever the section changes to it', () => {
    const waltz = writeBars('3/4', [{ kick: 'xxx' }]);
    const changes = [change(3, '3/4')];
    const { strokes, timeline } = play([section('a', { sheets: [from(waltz, 3, true)], changes })]);
    expect(strokes.map((s) => s.time.toFixed(6))).toEqual(
      clicksOf(timeline)
        .slice(8)
        .map((time) => time.toFixed(6)),
    );
    // In a longer or a compound bar it would not be what was written, so it says nothing.
    expect(play([section('a', { sheets: [from(waltz, 1, true)] })]).strokes).toEqual([]);
    expect(play([section('a', { meter: '6/8' })]).strokes).toEqual([]);
  });

  it('plays a 6/8 score at the same speed whether the chart counts dotted crotchets or quavers', () => {
    const jig = writeBars('6/8', [{ kick: 'x.....', snare: '...x..' }]);
    const sections = [section('a', { bars: 2, sheets: [from(jig, 1, true)] })];
    const times = (tempo: Parameters<typeof buildSectionTimeline>[1]) =>
      chartStrokes(buildSectionTimeline(sections, tempo)!, sections, 2 / 3).map((s) =>
        Number(s.time.toFixed(6)),
      );
    expect(times({ bpm: 60, meter: '6/8', unit: 'dotted-quarter' })).toEqual([0, 1, 2, 3]);
    expect(times({ bpm: 180, meter: '6/8' })).toEqual([0, 1, 2, 3]);
  });

  it('stops a held roll where its score stops', () => {
    const roll = {
      ...newDrumSheet('4/4'),
      expressions: [
        {
          kind: 'swell' as const,
          drum: 'crash' as const,
          at: { bar: 0, beat: 0, tick: 0 },
          end: { bar: 0, beat: 3, tick: 0 },
        },
      ],
    };
    roll.bars[0][0].hits = [{ tick: 0, drum: 'crash' }];
    const { strokes } = play([
      section('a', { bars: 1, meter: '2/4', sheets: [from(roll, 1)] }),
      section('b', { sheets: [] }),
    ]);
    const held = strokes.filter((s) => s.stroke.length);
    expect(held.length).toBeGreaterThan(0);
    for (const { time, stroke, rate } of held)
      expect(time + stroke.length! / rate).toBeLessThanOrEqual(1 + 1e-9);
  });
});

describe('chart score playhead track', () => {
  it('follows looping grooves, fills, count-in and boundaries without leaking across bars', () => {
    const sections = [
      section('a', { bars: 4, sheets: [from(beat, 1, true), from(fill, 3)] }),
      section('b', { bars: 2, sheets: [beat] }), // silent score
    ];
    const timeline = buildSectionTimeline(sections, { bpm: 120, meter: '4/4' })!;
    const track = chartScoreTrack(timeline, sections, 2 / 3);

    // Count-in parks dimmed on bar 1 beat 1 of section 1's opening score.
    const ready = track.at(-0.5, true);
    expect(ready?.sheetId).toBe(sections[0].sheets![0].id);
    expect(ready?.position).toMatchObject({ bar: 0, from: 0, share: 0, count: 1 });
    // Recording lead-in (t < 0, not count-in) stays hidden.
    expect(track.at(-0.5, false)).toBeNull();

    // At 120 BPM in 4/4, each bar is 2s, each beat is 0.5s.
    const b1 = track.at(0.25)!;
    expect(b1.sheetId).toBe(sections[0].sheets![0].id);
    expect(b1.position).toMatchObject({ bar: 0, from: 0, to: 48 });
    expect(b1.position.share).toBeCloseTo(0.5, 5);

    // Right before bar 1 ends: never jumps early into bar 2.
    const edge = track.at(2 - 1e-7)!;
    expect(edge.sheetId).toBe(sections[0].sheets![0].id);
    expect(edge.position.bar).toBe(0);
    expect(edge.position.from).toBe(144);
    expect(edge.position.to).toBe(192);

    // Bar 2 plays bar 1 of the 2-bar groove (ticks 192..384, beat 2 at tick 240).
    const b2 = track.at(2.5)!;
    expect(b2.sheetId).toBe(sections[0].sheets![0].id);
    expect(b2.position).toMatchObject({ bar: 1, from: 240 });

    // Bar 3 hands off to the fill.
    const b3 = track.at(4.5)!;
    expect(b3.sheetId).toBe(sections[0].sheets![1].id);
    expect(b3.position).toMatchObject({ bar: 0, from: 48 });

    // Bar 4 returns to the groove in step (bar 2 of the groove, index 1).
    const b4 = track.at(6.5)!;
    expect(b4.sheetId).toBe(sections[0].sheets![0].id);
    expect(b4.position).toMatchObject({ bar: 1, from: 240 });
    expect(b4.position.pass).not.toBe(b2.position.pass);

    // Section B only has a silent score -> no playhead.
    expect(track.at(8.5)).toBeNull();
    // Past the end of the timeline -> no playhead.
    expect(track.at(timeline.total)).toBeNull();
  });

  it('tracks a 4/4 score cut short in a 2/4 bar at musical speed and omits count-in if bar 1 is silent', () => {
    const sections = [
      section('a', {
        bars: 2,
        changes: [change(2, '2/4')],
        sheets: [from(fill, 2)],
      }),
    ];
    const timeline = buildSectionTimeline(sections, { bpm: 120, meter: '4/4' })!;
    const track = chartScoreTrack(timeline, sections, 2 / 3);
    expect(track.at(-0.5, true)).toBeNull();
    expect(track.at(1.0)).toBeNull();
    // Bar 2 starts at t = 2s and is 2/4 (1s long, 2 beats of 0.5s).
    const half = track.at(2.5)!;
    expect(half.sheetId).toBe(sections[0].sheets![0].id);
    expect(half.position).toMatchObject({ bar: 0, from: 48, to: 96 });
    expect(half.position.share).toBeCloseTo(0, 5);
    const nearEnd = track.at(2.999)!;
    expect(nearEnd.position.from).toBe(48);
    expect(nearEnd.position.to).toBe(96);
    expect(nearEnd.position.share).toBeGreaterThan(0.99);
    expect(track.at(3.0)).toBeNull();
  });
});
