import { describe, expect, it } from 'vitest';
import { newSection, type LyricSource, type Section } from './model';
import { parseLyrics, attachLyricTiming } from './sectioning';
import {
  ASSUMED_SECTION_BARS,
  FOLLOW_MAX_SPEED,
  buildLyricTimeline,
  buildSectionTimeline,
  countInBeat,
  followScrollTarget,
  formatElapsed,
  meterAt,
  positionAt,
  scrubPoint,
  timeAtY,
  segmentStart,
  songClicks,
  stepFollow,
} from './play-follow';

function section(name: string, bars: number | null, extra: Partial<Section> = {}): Section {
  return { ...newSection(name, 'verse'), bars, ...extra };
}

describe('elapsed time to bars to section', () => {
  const sections = [section('Intro', 4), section('Verse 1', 8), section('Chorus', 8)];

  it('needs a BPM and at least one structural section', () => {
    expect(buildSectionTimeline(sections, { bpm: null })).toBeNull();
    expect(buildSectionTimeline(sections, { bpm: 0 })).toBeNull();
    expect(buildSectionTimeline([], { bpm: 120 })).toBeNull();
    expect(buildSectionTimeline([section('Cue', null, { cue: true })], { bpm: 120 })).toBeNull();
  });

  it('lasts 16 seconds for an 8-bar section at 120 BPM in 4/4', () => {
    const timeline = buildSectionTimeline(sections, { bpm: 120, meter: '4/4' })!;
    expect(timeline.segments.map((s) => [s.start, s.duration])).toEqual([
      [0, 8],
      [8, 16],
      [24, 16],
    ]);
    expect(timeline.total).toBe(40);
  });

  it('names the time signature at a bar only in a song that changes it', () => {
    const plain = buildSectionTimeline(sections, { bpm: 120, meter: '4/4' })!;
    expect(meterAt(plain, 1, 3)).toBeNull();
    const changing = [
      section('Verse', 8, {
        changes: [{ id: 'c', bar: 5, bpm: null, meter: '7/8', note: '' }],
      }),
      section('Chorus', 4),
    ];
    const timeline = buildSectionTimeline(changing, { bpm: 120, meter: '4/4' })!;
    expect([meterAt(timeline, 0, 4), meterAt(timeline, 0, 5), meterAt(timeline, 1, 1)]).toEqual([
      '4/4',
      '7/8',
      '7/8',
    ]);
  });

  it('maps elapsed seconds to the section and bar that contain them', () => {
    const timeline = buildSectionTimeline(sections, { bpm: 120, meter: '4/4' })!;
    expect(positionAt(timeline, 0)).toMatchObject({ index: 0, bar: 1, ended: false });
    expect(positionAt(timeline, 7.9)).toMatchObject({ index: 0, bar: 4 });
    expect(positionAt(timeline, 8)).toMatchObject({ index: 1, bar: 1, progress: 0 });
    expect(positionAt(timeline, 16)).toMatchObject({ index: 1, bar: 5, progress: 0.5 });
    expect(positionAt(timeline, 25)).toMatchObject({ index: 2, bar: 1 });
  });

  it('scrubs back to the same time across unequal rows, untimed gaps and both ends', () => {
    const line = buildSectionTimeline(sections, { bpm: 120 })!;
    const boxes = [
      { top: -20, bottom: 30 },
      { top: 60, bottom: 290 },
      { top: 290, bottom: 330 },
    ];
    const read = (y: number) =>
      timeAtY(line, y, (segment) => boxes[line.segments.indexOf(segment)]);
    for (const seconds of [0, 3.6, 8, 16, 23.5, 24, 30, 40]) {
      const { index, progress } = positionAt(line, seconds);
      const { top, bottom } = boxes[index];
      expect(read(top + progress * (bottom - top))).toBeCloseTo(seconds);
    }
    expect(read(-90)).toBe(0);
    expect(read(42)).toBe(8);
    expect(read(800)).toBe(line.total);
    expect(timeAtY(line, 90, () => null)).toBeNull();
  });

  it('ramps scrolling symmetrically inside the reading band and caps it beyond the edges', () => {
    for (const height of [100, 700]) {
      const top = 140;
      const speed = (y: number) => scrubPoint(top + y, 0, top + height / 2, top, height).speed;
      expect(speed(height / 2)).toBe(0);
      expect(speed(10)).toBeLessThan(0);
      expect(speed(10)).toBe(-speed(height - 10));
      expect(speed(height - 10)).toBeLessThan(speed(height));
      expect(speed(height + 100)).toBe(speed(height));
    }
  });

  it('keeps the handle inside the reading area without jumping on a grab near its edges', () => {
    const point = (pointer: number, previous = 250) => scrubPoint(pointer, 5, previous, 100, 300);
    expect(point(0).y).toBeGreaterThan(100);
    expect(point(600).y).toBeLessThan(400);
    expect(point(600).speed).toBeGreaterThan(point(point(600).y).speed);
    expect(point(111, 104).y).toBe(106);
    expect(point(385, 385).y).toBe(380);
  });

  it('stops at the end instead of running past the last section', () => {
    const timeline = buildSectionTimeline(sections, { bpm: 120 })!;
    expect(positionAt(timeline, 40)).toMatchObject({ index: 2, bar: 8, progress: 1, ended: true });
    expect(positionAt(timeline, 999)).toMatchObject({ index: 2, ended: true });
    expect(positionAt(timeline, -3)).toMatchObject({ index: 0, bar: 1, progress: 0 });
  });

  it('plays a written count for its full length, not the number stored before it', () => {
    const timeline = buildSectionTimeline(
      [
        section('Verse', 8, { expression: '8+8+4' }),
        section('Vamp', 8, { expression: 'vamp', barsAuto: false }),
      ],
      { bpm: 120 },
    )!;
    expect(timeline.segments[0]).toMatchObject({ bars: 20, duration: 40, estimated: false });
    expect(timeline.segments[1]).toMatchObject({ estimated: true, assumed: true });
  });

  it('uses beats per bar from the meter', () => {
    const timeline = buildSectionTimeline([section('Waltz', 8)], { bpm: 120, meter: '3/4' })!;
    expect(timeline.total).toBeCloseTo(12, 6);
  });

  it('skips cue rows and candidates', () => {
    const timeline = buildSectionTimeline(
      [section('Intro', 4), section('Stop', null, { cue: true }), section('Verse', 8)],
      { bpm: 120 },
    )!;
    expect(timeline.segments.map((s) => s.label)).toEqual(['Intro', 'Verse']);
  });

  it('restarts from the start of a chosen section', () => {
    const timeline = buildSectionTimeline(sections, { bpm: 120 })!;
    expect(segmentStart(timeline, 2)).toBe(24);
    expect(segmentStart(timeline, 99)).toBe(24);
  });
});

describe('tempo and meter changes', () => {
  it('carries a section tempo forward to later sections', () => {
    const timeline = buildSectionTimeline(
      [section('Intro', 4), section('Half time', 4, { bpm: 60 }), section('Outro', 4)],
      { bpm: 120 },
    )!;
    expect(timeline.segments.map((s) => s.duration)).toEqual([8, 16, 16]);
  });

  it('carries a section meter forward', () => {
    const timeline = buildSectionTimeline(
      [section('A', 4), section('B', 4, { meter: '3/4' }), section('C', 4)],
      { bpm: 120, meter: '4/4' },
    )!;
    expect(timeline.segments.map((s) => s.duration)).toEqual([8, 6, 6]);
  });

  it('splits a section at a tempo change inside it', () => {
    const timeline = buildSectionTimeline(
      [
        section('Build', 8, {
          changes: [{ id: 'c', bar: 5, bpm: 60, meter: '', note: '' }],
        }),
        section('After', 4),
      ],
      { bpm: 120 },
    )!;
    // Bars 1–4 at 120 BPM (2s each), bars 5–8 at 60 BPM (4s each).
    expect(timeline.segments[0].duration).toBe(24);
    expect(positionAt(timeline, 7.9)).toMatchObject({ index: 0, bar: 4 });
    expect(positionAt(timeline, 8)).toMatchObject({ index: 0, bar: 5 });
    expect(positionAt(timeline, 20)).toMatchObject({ index: 0, bar: 8 });
    // The change carries into the next section.
    expect(timeline.segments[1].duration).toBe(16);
  });

  it('applies a change at bar 1 to the whole section and ignores changes past the bar count', () => {
    const timeline = buildSectionTimeline(
      [
        section('A', 4, {
          changes: [
            { id: 'a', bar: 1, bpm: 60, meter: '', note: '' },
            { id: 'b', bar: 9, bpm: 240, meter: '', note: '' },
          ],
        }),
      ],
      { bpm: 120 },
    )!;
    expect(timeline.total).toBe(16);
    expect(timeline.startTempo).toEqual({ bpm: 60, meter: '4/4' });
  });

  it('counts in at the tempo and meter of the first bar played', () => {
    const timeline = buildSectionTimeline(
      [
        section('Cue', null, { cue: true, bpm: 90 }),
        section('A', 4, {
          meter: '6/8',
          changes: [{ id: 'c', bar: 3, bpm: 140, meter: '', note: '' }],
        }),
      ],
      { bpm: 120 },
    )!;
    expect(timeline.startTempo).toEqual({ bpm: 90, meter: '6/8' });
  });
});

describe('more tempo and meter carry-forward', () => {
  it('times bars either side of a meter change inside a section', () => {
    const timeline = buildSectionTimeline(
      [section('Mixed', 4, { changes: [{ id: 'm', bar: 3, bpm: null, meter: '3/4', note: '' }] })],
      { bpm: 120, meter: '4/4' },
    )!;
    // Two 4/4 bars (2s each), then two 3/4 bars (1.5s each).
    expect(timeline.total).toBe(7);
    expect(positionAt(timeline, 4.5)).toMatchObject({ bar: 3 });
    expect(positionAt(timeline, 5.9)).toMatchObject({ bar: 4 });
  });

  it('carries the changes of a section with no bar count, and of cue rows', () => {
    const timeline = buildSectionTimeline(
      [
        section('Free', null, { changes: [{ id: 'a', bar: 2, bpm: 60, meter: '', note: '' }] }),
        section('Next', 4),
        section('Stop', null, { cue: true, bpm: 240 }),
        section('Last', 4),
      ],
      { bpm: 120 },
    )!;
    expect(timeline.segments.map((s) => s.duration)).toEqual([30, 16, 4]);
  });
});

describe('missing bar counts', () => {
  it('treats uncertain automatic bar counts as estimates', () => {
    const timeline = buildSectionTimeline(
      [section('Guess', 8, { barsAuto: true, barsConfident: false })],
      { bpm: 120 },
    )!;
    expect(timeline.segments[0]).toMatchObject({ bars: 8, estimated: true });
  });

  it('assumes a section length and marks it as an estimate without timestamps', () => {
    const timeline = buildSectionTimeline([section('Intro', 4), section('Verse', null)], {
      bpm: 120,
    })!;
    const verse = timeline.segments[1];
    expect(verse).toMatchObject({ bars: ASSUMED_SECTION_BARS, estimated: true, assumed: true });
    expect(verse.duration).toBe(ASSUMED_SECTION_BARS * 2);
    expect(positionAt(timeline, 10)).toMatchObject({ index: 1, bar: 2 });
  });

  it('uses lyric timestamps for a section with no bar count when they exist', () => {
    const plain = parseLyrics('One line\nTwo line\nThree line\nFour line', 'lrclib');
    const source = attachLyricTiming(
      plain,
      '[00:10.00]One line\n[00:15.00]Two line\n[00:20.00]Three line\n[00:30.00]Four line',
      40,
    );
    const first = { ...newSection('Verse', 'verse', source.lines.slice(0, 2)), bars: null };
    first.lyricRange = { start: 0, end: 2 };
    const second = { ...newSection('Chorus', 'chorus', source.lines.slice(2)), bars: 8 };
    second.lyricRange = { start: 2, end: 4 };
    const timeline = buildSectionTimeline([first, second], { bpm: 120, source, duration: 40 })!;
    // Its lyrics run 10–20s; as the first section it also covers the 10s before them.
    expect(timeline.segments[0]).toMatchObject({ bars: null, estimated: true, duration: 20 });
    expect(timeline.segments[0].lines).toEqual({ start: 0, end: 2 });
    expect(positionAt(timeline, 15)).toMatchObject({ index: 0, bar: null });
    expect(positionAt(timeline, 20)).toMatchObject({ index: 1, bar: 1 });
  });
});

describe('bar counts mixed with lyric timestamps', () => {
  it('keeps a timed section on its timestamps after a section counted in bars', () => {
    const plain = parseLyrics('One line\nTwo line', 'lrclib');
    const source = attachLyricTiming(plain, '[00:10.00]One line\n[00:20.00]Two line', 30);
    const intro = section('Intro', 4);
    const verse = { ...newSection('Verse', 'verse', source.lines), bars: null };
    verse.lyricRange = { start: 0, end: 2 };
    const timeline = buildSectionTimeline([intro, verse], { bpm: 120, source, duration: 30 })!;
    // The 4-bar intro lasts 8s; the verse's lyrics run 10–30s, so it ends at 30s, not 28s.
    expect(timeline.segments[1]).toMatchObject({ start: 8, duration: 22 });
    expect(timeline.total).toBe(30);
  });

  it('ignores undecided candidates, including their tempo', () => {
    const timeline = buildSectionTimeline(
      [section('Intro', 4), section('Maybe', 4, { candidate: true, bpm: 60 }), section('Verse', 4)],
      { bpm: 120 },
    )!;
    expect(timeline.segments.map((s) => s.duration)).toEqual([8, 8]);
  });
});

describe('lyrics-only timeline', () => {
  const timedSource = (): LyricSource => {
    const plain = parseLyrics('Hello\nThere\nFriend', 'lrclib');
    return attachLyricTiming(plain, '[00:04.00]Hello\n[00:08.00]There\n[00:12.00]Friend', 20);
  };

  it('follows timed lines, with the intro before the first line counted towards it', () => {
    const timeline = buildLyricTimeline(timedSource(), 20)!;
    expect(timeline.segments.map((s) => [s.start, s.duration])).toEqual([
      [0, 8],
      [8, 4],
      [12, 8],
    ]);
    // The page marks the line; the shelf says where it is.
    expect(timeline.segments.map((s) => s.label)).toEqual(['Line 1', 'Line 2', 'Line 3']);
    expect(positionAt(timeline, 9)).toMatchObject({ index: 1, bar: null });
  });

  it('ends a typical line length after the last line without a duration', () => {
    const source = timedSource();
    source.timing = undefined;
    const timeline = buildLyricTimeline(source)!;
    expect(timeline.total).toBe(16);
  });

  it('is unavailable without timestamps', () => {
    expect(buildLyricTimeline(parseLyrics('Hello\nThere', 'manual'))).toBeNull();
  });
});

describe('follow scroll', () => {
  const band = { bandTop: 100, bandHeight: 500, maxScroll: 5000 };

  it('keeps the estimated point a little above the middle of the visible band', () => {
    expect(followScrollTarget({ anchor: 1275, previousTop: 0, nextBottom: 9999, ...band })).toBe(
      1000,
    );
  });

  it('keeps the previous and next sections in view when they fit', () => {
    // Previous section starts above where the plain target would put the top of the band.
    const target = followScrollTarget({
      anchor: 1275,
      previousTop: 1050,
      nextBottom: 1400,
      ...band,
    });
    expect(target).toBeLessThanOrEqual(1050 - 100 - 16);
    expect(target + 100 + 500).toBeGreaterThanOrEqual(1400);
  });

  it('never scrolls above the top or past the end', () => {
    expect(followScrollTarget({ anchor: 50, previousTop: 0, nextBottom: 80, ...band })).toBe(0);
    expect(followScrollTarget({ anchor: 9000, previousTop: 8800, nextBottom: 9100, ...band })).toBe(
      5000,
    );
  });

  const run = (frames: number, target: (t: number) => number, pace: number, start = 0) => {
    const dt = 1 / 60;
    let motion = { pos: start, velocity: 0 };
    const steps: number[] = [];
    for (let i = 1; i <= frames; i++) {
      const next = stepFollow(motion, target(i * dt), pace, dt);
      steps.push(next.pos - motion.pos);
      motion = next;
    }
    return { motion, steps };
  };

  it('catches up slowly: never faster than the speed cap', () => {
    const { motion, steps } = run(600, () => 2000, 0);
    for (const step of steps) expect(step).toBeLessThanOrEqual(FOLLOW_MAX_SPEED / 60 + 1e-9);
    expect(motion.velocity).toBeCloseTo(FOLLOW_MAX_SPEED, 3);
    expect(run(60, () => 500, 0, 500).motion.pos).toBe(500);
  });

  it('moves with the song continuously, without lagging behind it', () => {
    // A target gliding at 20px a second: the scroll matches it and keeps every step even.
    const { motion, steps } = run(600, (t) => 100 + 20 * t, 20, 100);
    expect(motion.pos).toBeCloseTo(100 + 20 * 10, 0);
    const settled = steps.slice(240);
    expect(Math.max(...settled) - Math.min(...settled)).toBeLessThan(0.01);
  });

  it('eases into a new pace rather than jumping to it', () => {
    const { steps } = run(240, (t) => 40 * t, 40);
    expect(steps[0]).toBeLessThan(steps[30] / 2);
    for (let i = 1; i < 30; i++) expect(steps[i]).toBeGreaterThan(steps[i - 1]);
    // It makes up the start's small lag gently, then settles at the song's pace.
    for (const step of steps) expect(step).toBeLessThan((40 * 1.15) / 60);
    expect(steps[steps.length - 1]).toBeCloseTo(40 / 60, 2);
  });
});

describe('count-in beat', () => {
  // One 4/4 bar at 120 BPM: clicks at -2, -1.5, -1 and -0.5 seconds, downbeat at 0.
  it('reads beat 1 from the start, latency allowance included', () => {
    expect(countInBeat(-2.05, 4, 0.5)).toBe(1);
    expect(countInBeat(-2, 4, 0.5)).toBe(1);
    expect(countInBeat(-1.51, 4, 0.5)).toBe(1);
  });

  it('steps on each beat boundary up to the last beat', () => {
    expect(countInBeat(-1.5, 4, 0.5)).toBe(2);
    expect(countInBeat(-1, 4, 0.5)).toBe(3);
    expect(countInBeat(-0.5, 4, 0.5)).toBe(4);
    expect(countInBeat(-0.01, 4, 0.5)).toBe(4);
  });
});

describe('the click under the song', () => {
  const at = (clicks: { time: number; accent: boolean }[]) =>
    clicks.map((click) => [Number(click.time.toFixed(3)), click.accent]);
  const fallback = { bpm: 120, meter: '4/4' };

  it('clicks every beat at the tempo, marking beat one of each bar', () => {
    const timeline = buildSectionTimeline([section('Intro', 2), section('Verse', 2)], {
      bpm: 120,
      meter: '4/4',
    })!;
    const clicks = songClicks(timeline, fallback, 0, timeline.total);
    expect(clicks).toHaveLength(16);
    expect(at(clicks.slice(0, 5))).toEqual([
      [0, true],
      [0.5, false],
      [1, false],
      [1.5, false],
      [2, true],
    ]);
    // Stops before the end.
    expect(clicks[15].time).toBeCloseTo(7.5);
  });

  it('chains windows without dropping or repeating a beat', () => {
    const timeline = buildSectionTimeline([section('Verse', 4)], { bpm: 100, meter: '4/4' })!;
    const whole = songClicks(timeline, fallback, 0, timeline.total);
    const pieces = [0, 0.14, 0.6, 0.6, 3.3, 3.6, timeline.total];
    const chained = pieces
      .slice(1)
      .flatMap((to, i) => songClicks(timeline, fallback, pieces[i], to));
    expect(at(chained)).toEqual(at(whole));
  });

  it('follows tempo and meter changes, by section and mid-section', () => {
    const timeline = buildSectionTimeline(
      [
        section('Verse', 1),
        section('Bridge', 2, {
          bpm: 60,
          meter: '3/4',
          changes: [{ id: 'c', bar: 2, bpm: 120, meter: '', note: '' }],
        }),
      ],
      { bpm: 120, meter: '4/4' },
    )!;
    expect(at(songClicks(timeline, fallback, 0, timeline.total))).toEqual([
      [0, true],
      [0.5, false],
      [1, false],
      [1.5, false],
      // A 3/4 bar at 60, then a 3/4 bar at 120.
      [2, true],
      [3, false],
      [4, false],
      [5, true],
      [5.5, false],
      [6, false],
    ]);
  });

  it('keeps the beat through a section timed from its lyrics', () => {
    const plain = parseLyrics('One\nTwo', 'lrclib');
    const timeline = buildLyricTimeline(
      attachLyricTiming(plain, '[00:00.00]One\n[00:02.00]Two', 4),
      4,
    )!;
    expect(at(songClicks(timeline, { bpm: 60, meter: '4/4' }, 0, timeline.total))).toEqual([
      [0, true],
      [1, false],
      [2, true],
      [3, false],
    ]);
  });
});

describe('formatElapsed', () => {
  it('formats minutes and seconds', () => {
    expect(formatElapsed(0)).toBe('0:00');
    expect(formatElapsed(65.9)).toBe('1:05');
    expect(formatElapsed(-2)).toBe('0:00');
  });
});

it('plays and clicks a section-only change before restoring BPM in the new metre', () => {
  const timeline = buildSectionTimeline(
    [
      section('A', 8),
      section('B', 8, { bpm: 156, bpmScope: 'section', meter: '3/4' }),
      section('C', 8),
    ],
    { bpm: 100 },
  )!;
  const [, fast, restored] = timeline.segments;
  expect(fast.start).toBeCloseTo(19.2);
  expect(fast.duration).toBeCloseTo((8 * 180) / 156);
  expect(restored.tempo).toEqual({ bpm: 100, meter: '3/4' });
  const clicks = songClicks(timeline, timeline.startTempo!, fast.start, timeline.total);
  expect(clicks).toHaveLength(48);
  expect(clicks[1].time - clicks[0].time).toBeCloseTo(60 / 156);
  expect(clicks[25].time - clicks[24].time).toBeCloseTo(0.6);
});

it('moves a lyric-timed boundary to the downbeat and clicks mid-section changes', () => {
  const source = attachLyricTiming(
    parseLyrics('One\nTwo', 'lrclib'),
    '[00:00.00]One\n[00:07.00]Two',
    16,
  );
  const first = section('A', null, {
    lines: source.lines.slice(0, 1),
    lyricRange: { start: 0, end: 1 },
    changes: [{ id: 'a', bar: 3, bpm: 60, meter: '', note: '' }],
    bpmScope: 'section',
  });
  const second = section('B', null, {
    lines: source.lines.slice(1),
    lyricRange: { start: 1, end: 2 },
    pickupBeats: 2,
  });
  const timeline = buildSectionTimeline([first, second], { bpm: 120, source })!;
  expect(timeline.segments[1].start).toBe(8);
  expect(songClicks(timeline, timeline.startTempo!, 4, 9).map((c) => c.time)).toEqual([
    4, 5, 6, 7, 8, 8.5,
  ]);
});
