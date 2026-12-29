import { describe, expect, it } from 'vitest';
import { duplicateSection, mergeTarget, mergeWithNext, splitSection } from './arrange';
import { sectionBars } from './bar-count';
import { canAutoUpdateBars } from './bar-detection';
import { newDrumSheet } from './drums';
import { ChartSchema, newChart, newSection, newSong, type Section } from './model';
import { buildSectionTimeline, fermataContext, positionAt, songClicks } from './play-follow';
import { chartStrokes } from './playback/grooves';
import { checkSetlist } from './pre-gig';
import { unprintable } from './print/fonts';
import { layoutChart } from './print/layout';
import { beatTime } from './reference-media/anchor';
import { buildRenderDocument } from './render';
import {
  barsInSeconds,
  pieceBarAtTime,
  pieceBpmAtTime,
  pieceDuration,
  pieceTimeAtBar,
  sectionTimings,
  secondsInBars,
  tempoPieces,
} from './section-tempo';
import { decodeShare, encodeShare } from './share/codec';
import { sectionDoubt, timelineTempoChanges, timingLabel } from './sheet';
import { startAgainOptions } from './start-again';

function makeSection(name: string, bars: number | null, extra: Partial<Section> = {}): Section {
  return { ...newSection(name, 'verse'), bars, ...extra };
}

describe('linear-BPM gradual ramps', () => {
  it('round-trips pieceTimeAtBar and pieceBarAtTime accurately for speed-ups and slow-downs', () => {
    const up = {
      bars: 4,
      secondsPerBar: 240 / 96,
      endSecondsPerBar: 240 / 128,
      bpm: 96,
      endBpm: 128,
      beats: 4,
      meter: '4/4',
    };
    const total = pieceDuration(up);
    // Analytical integral: 4 * 240 * ln(128/96) / (128 - 96) = 30 * ln(4/3)
    expect(total).toBeCloseTo(30 * Math.log(4 / 3), 6);
    for (const b of [0, 0.5, 1, 2.25, 3.75, 4]) {
      const t = pieceTimeAtBar(up, b);
      expect(pieceBarAtTime(up, t)).toBeCloseTo(b, 6);
    }
    expect(pieceBpmAtTime(up, 0)).toBeCloseTo(96, 5);
    expect(pieceBpmAtTime(up, total)).toBeCloseTo(128, 5);

    const down = {
      ...up,
      secondsPerBar: 240 / 140,
      endSecondsPerBar: 240 / 80,
      bpm: 140,
      endBpm: 80,
    };
    const downTotal = pieceDuration(down);
    expect(downTotal).toBeCloseTo((4 * 240 * Math.log(80 / 140)) / (80 - 140), 6);
    expect(pieceBarAtTime(down, pieceTimeAtBar(down, 2.5))).toBeCloseTo(2.5, 6);
  });

  it('uses arrival-bar semantics: Bar 5 -> Bar 8 ramps across bars 5-7 and holds bar 8 steady at 128', () => {
    const bridge = makeSection('Bridge', 8, {
      changes: [{ id: 'r1', bar: 5, toBar: 8, bpm: 128, meter: '', note: '' }],
    });
    const chorus = makeSection('Chorus', 4);
    const timings = sectionTimings([bridge, chorus], 96, '4/4');
    const runs = timings.get(bridge.id)!.runs;
    const pieces = tempoPieces(runs, 8);

    expect(pieces).toHaveLength(3);
    expect(pieces[0]).toMatchObject({ bars: 4, bpm: 96, endBpm: 96 });
    expect(pieces[1]).toMatchObject({ bars: 3, bpm: 96, endBpm: 128 });
    expect(pieces[2]).toMatchObject({ bars: 1, bpm: 128, endBpm: 128 });

    // Ending BPM carries into the next section by default.
    expect(timings.get(chorus.id)!.runs[0].bpm).toBe(128);

    // secondsInBars and barsInSeconds are exact inverses.
    const sec = secondsInBars(runs, 6.5);
    expect(barsInSeconds(runs, sec)).toBeCloseTo(6.5, 6);
  });

  it('supports End-of-section ramps and whole-section ramps starting at bar 1', () => {
    const build = makeSection('Build', 8, {
      changes: [{ id: 'r1', bar: 1, toBar: 'end', bpm: 128, meter: '', note: '' }],
    });
    const drop = makeSection('Drop', 4);
    const timings = sectionTimings([build, drop], 96, '4/4');
    const pieces = tempoPieces(timings.get(build.id)!.runs, 8);

    expect(pieces).toHaveLength(1);
    expect(pieces[0]).toMatchObject({ bars: 8, bpm: 96, endBpm: 128 });
    expect(timings.get(drop.id)!.runs[0].bpm).toBe(128);
  });

  it('supports multiple changes and ramps within one section and respects changeScope', () => {
    const bridge = makeSection('Bridge', 8, {
      changeScope: 'section',
      changes: [
        { id: 'r1', bar: 1, toBar: 5, bpm: 80, meter: '', note: '' },
        { id: 'r2', bar: 5, toBar: 'end', bpm: 132, meter: '', note: '' },
      ],
    });
    const after = makeSection('After', 4);
    const timings = sectionTimings([bridge, after], 100, '4/4');
    const pieces = tempoPieces(timings.get(bridge.id)!.runs, 8);

    expect(pieces).toHaveLength(2);
    expect(pieces[0]).toMatchObject({ bars: 4, bpm: 100, endBpm: 80 });
    expect(pieces[1]).toMatchObject({ bars: 4, bpm: 80, endBpm: 132 });
    // changeScope: 'section' reverts back to 100 BPM for the following section.
    expect(timings.get(after.id)!.runs[0].bpm).toBe(100);
  });

  it('emits accelerating clicks without drops or duplicates across window boundaries and aligns grooves & anchor beats', () => {
    const sheet = newDrumSheet('4/4');
    sheet.playsFrom = { bar: 1, loop: true };
    sheet.bars[0][0].hits = [{ tick: 0, drum: 'kick' }];

    const bridge = makeSection('Bridge', 4, {
      changes: [{ id: 'r1', bar: 1, toBar: 'end', bpm: 160, meter: '', note: '' }],
      sheets: [sheet],
    });
    const timeline = buildSectionTimeline([bridge], { bpm: 80, meter: '4/4' })!;
    const all = songClicks(timeline, { bpm: 80, meter: '4/4' }, 0, timeline.total);
    expect(all).toHaveLength(16);

    // Every inter-beat interval strictly decreases during a speed-up.
    for (let i = 1; i < all.length - 1; i++) {
      expect(all[i + 1].time - all[i].time).toBeLessThan(all[i].time - all[i - 1].time);
    }

    // Slicing into arbitrary 0.25s lookahead windows produces the exact same click list.
    const windowed = [];
    for (let t = 0; t < timeline.total; t += 0.25) {
      windowed.push(...songClicks(timeline, { bpm: 80, meter: '4/4' }, t, t + 0.25));
    }
    expect(windowed.map((c) => c.time)).toEqual(all.map((c) => c.time));

    // Anchor beatTime matches the exact click timestamp for bar 3 beat 2 (beat index 9).
    const b3b2 = beatTime(timeline, { section: bridge.id, bar: 3, beat: 2 });
    expect(b3b2).toBeCloseTo(all[9].time, 6);

    // Placed drum score bar-1 kick aligns with bar downbeats (indices 0, 4, 8, 12).
    const strokes = chartStrokes(timeline, [bridge], 0);
    expect(strokes.map((s) => s.time)).toEqual(
      [0, 4, 8, 12].map((idx) => expect.closeTo(all[idx].time, 5)),
    );

    // Live BPM readout rises mid-ramp.
    const mid = positionAt(timeline, timeline.total / 2);
    expect(mid.bpm).not.toBeNull();
    expect(mid.bpm!).toBeGreaterThan(80);
    expect(mid.bpm!).toBeLessThan(160);
  });

  it('produces directional ramp labels on the timeline without duplicate arrival-bar labels', () => {
    const bridge = makeSection('Bridge', 8, {
      changes: [{ id: 'r1', bar: 5, toBar: 8, bpm: 128, meter: '', note: '' }],
    });
    const labels = timelineTempoChanges([bridge], 96, '4/4').get(bridge.id)!;
    expect(labels).toHaveLength(1);
    expect(labels[0]).toMatchObject({
      bar: 5,
      toBar: 8,
      direction: 'up',
      tempo: { bpm: 96, meter: '4/4' },
      endTempo: { bpm: 128, meter: '4/4' },
    });
  });
});

describe('user-chosen fermata sections', () => {
  it('has no bar count, is never auto-estimated, and is exempt from missing-bars doubt', () => {
    const hold = makeSection('Vocal Hold', null, { fermata: true, fermataUntil: 26 });
    expect(sectionBars(hold)).toBeNull();
    expect(canAutoUpdateBars(hold)).toBe(false);
    expect(sectionDoubt(hold)).toBeNull();
  });

  it('bridges previous known end to pinned next timestamp and absorbs earlier bar edits', () => {
    const verse = makeSection('Verse', 8); // 16s at 120 BPM
    const hold = makeSection('Hold', null, { fermata: true, fermataUntil: 24 }); // 8s hold
    const chorus = makeSection('Chorus', 4); // starts at 24s, lasts 8s

    const t1 = buildSectionTimeline([verse, hold, chorus], { bpm: 120, meter: '4/4' })!;
    expect(t1.segments.map((s) => [s.start, s.duration])).toEqual([
      [0, 16],
      [16, 8],
      [24, 8],
    ]);
    expect(t1.segments[1].fermata).toBe(true);
    expect(t1.segments[1].bars).toBeNull();

    // Growing Verse from 8 to 10 bars (+4s) shrinks Hold to 4s so Chorus still starts at 24s.
    const verseLonger = { ...verse, bars: 10 };
    const t2 = buildSectionTimeline([verseLonger, hold, chorus], { bpm: 120, meter: '4/4' })!;
    expect(t2.segments.map((s) => [s.start, s.duration])).toEqual([
      [0, 20],
      [20, 4],
      [24, 8],
    ]);

    // Growing Verse past 24s flags overlap without producing negative duration.
    const verseTooLong = { ...verse, bars: 14 }; // 28s > 24s
    const t3 = buildSectionTimeline([verseTooLong, hold, chorus], { bpm: 120, meter: '4/4' })!;
    expect(t3.segments[1]).toMatchObject({ duration: 0, fermataOverlap: true });
    expect(t3.segments[2].start).toBe(28);
  });

  it('silences click during hold and optionally fires 1-bar count-in at next section tempo when it fits', () => {
    const intro = makeSection('Intro', 4); // 8s at 120 BPM
    const holdQuiet = makeSection('Hold', null, { fermata: true, fermataUntil: 16 });
    const drop = makeSection('Drop', 4, { bpm: 160 }); // 1 bar = 1.5s at 160 BPM

    const tlQuiet = buildSectionTimeline([intro, holdQuiet, drop], { bpm: 120, meter: '4/4' })!;
    const clicksQuiet = songClicks(tlQuiet, { bpm: 120, meter: '4/4' }, 8, 16);
    expect(clicksQuiet).toEqual([]);

    const holdCue = { ...holdQuiet, fermataCountIn: true };
    const tlCue = buildSectionTimeline([intro, holdCue, drop], { bpm: 120, meter: '4/4' })!;
    const clicksCue = songClicks(tlCue, { bpm: 120, meter: '4/4' }, 8, 16);
    // 1 bar at 160 BPM = 1.5s -> 4 beats at 14.5, 14.875, 15.25, 15.625
    expect(clicksCue).toHaveLength(4);
    expect(clicksCue[0]).toEqual({ time: 14.5, accent: true });
    expect(clicksCue[3].time).toBeCloseTo(15.625, 6);
    expect(positionAt(tlCue, 14.6)).toMatchObject({ index: 1, fermataCueBeat: 1 });
    expect(positionAt(tlCue, 15.3)).toMatchObject({ index: 1, fermataCueBeat: 3 });

    // Hold shorter than 1 bar (1.0s < 1.5s) skips the count-in cleanly.
    const holdShort = { ...holdCue, fermataUntil: 9 };
    const tlShort = buildSectionTimeline([intro, holdShort, drop], { bpm: 120, meter: '4/4' })!;
    expect(songClicks(tlShort, { bpm: 120, meter: '4/4' }, 8, 9)).toEqual([]);
  });

  it('supports untimed fermatas and first-section fermatas cleanly', () => {
    const introHold = makeSection('Rubato Intro', null, { fermata: true, fermataUntil: 12.5 });
    const verse = makeSection('Verse', 4);
    const tl = buildSectionTimeline([introHold, verse], { bpm: 120, meter: '4/4' })!;
    expect(tl.segments[0]).toMatchObject({ start: 0, duration: 12.5, fermata: true });
    expect(tl.segments[1]).toMatchObject({ start: 12.5, duration: 8 });
    expect(
      fermataContext([introHold, verse], introHold.id, { bpm: 120, meter: '4/4' }),
    ).toMatchObject({
      prevEnd: 0,
      prevLabel: null,
      nextLabel: 'Verse',
    });

    const untimed = makeSection('Free', null, { fermata: true });
    const tlUntimed = buildSectionTimeline([verse, untimed, makeSection('Outro', 4)], {
      bpm: 120,
      meter: '4/4',
    })!;
    expect(tlUntimed.segments[1]).toMatchObject({ start: 8, duration: 0, fermata: true });
    expect(positionAt(tlUntimed, 8).index).toBe(2);
    expect(timingLabel(untimed)).toBe('Fermata · untimed');
  });
});

describe('arrange, export, share links, pre-gig and schema v1 compatibility', () => {
  it('splits and merges ramps continuously and guards fermata merges/duplicates', () => {
    const song = newSong('Test', 'Band');
    const chart = newChart(song.id);
    chart.content.bpm = 100;
    const s1 = makeSection('Bridge', 8, {
      changes: [{ id: 'r1', bar: 1, toBar: 'end', bpm: 140, meter: '', note: '' }],
    });
    const hold = makeSection('Hold', null, {
      fermata: true,
      fermataUntil: 30,
      fermataCountIn: true,
    });
    chart.content.sections = [s1, hold];

    // Cannot merge across a fermata.
    expect(mergeTarget(chart.content.sections, s1.id)).toBeUndefined();

    // Duplicating a fermata clears its pinned timestamp so the copy never overlaps.
    const dupId = duplicateSection(chart, hold.id)!;
    const dup = chart.content.sections.find((s) => s.id === dupId)!;
    expect(dup.fermata).toBe(true);
    expect(dup.fermataUntil).toBeUndefined();

    // Splitting a whole-section ramp across bar 4 keeps both halves continuous (100->120, 120->140).
    const secondId = splitSection(chart, s1.id, 4)!;
    const first = chart.content.sections.find((s) => s.id === s1.id)!;
    const second = chart.content.sections.find((s) => s.id === secondId)!;
    expect(first.changes[0]).toMatchObject({ bar: 1, toBar: 'end', bpm: 120 });
    expect(second.changes[0]).toMatchObject({ bar: 1, toBar: 'end', bpm: 140 });

    // Merging them back converts the first 'end' ramp to bar 5 (arrival at bar 5 beat 1).
    expect(mergeWithNext(chart, first.id)).toBe(true);
    expect(first.changes[0]).toMatchObject({ bar: 1, toBar: 5, bpm: 120 });
    expect(first.changes[1]).toMatchObject({ bar: 5, toBar: 'end', bpm: 140 });
  });

  it('renders ramps and fermata cleanly in export documents with zero unprintable PDF glyphs', () => {
    const song = newSong('Golden Hour', 'The Fixtures');
    const chart = newChart(song.id);
    chart.content.bpm = 96;
    chart.content.sections = [
      makeSection('Bridge', 8, {
        role: 'bridge',
        changes: [{ id: 'r1', bar: 5, toBar: 8, bpm: 128, meter: '', note: 'Build' }],
      }),
      makeSection('Vocal Hold', null, {
        role: 'breakdown',
        fermata: true,
        fermataUntil: 30,
        notes: 'Crash ring-out',
      }),
      makeSection('Final Chorus', 8, { role: 'chorus' }),
    ];

    const doc = buildRenderDocument(song, chart.content);
    expect(doc.warnings).toEqual([]);
    expect(doc.totalBars).toBe(16);
    expect(doc.sections[0].changes[0]).toEqual({
      bar: 'Bar 5 to Bar 8',
      text: 'Speed up 96 to 128 BPM · Build',
    });
    expect(doc.sections[1]).toMatchObject({ count: 'Free', countWord: '' });

    const pages = layoutChart(doc);
    expect(unprintable(pages)).toEqual([]);
  });

  it('round-trips ramps and fermata through share links and reports overlap in pre-gig & start-again', async () => {
    const song = newSong('Lanterns', 'The Fixtures');
    const chart = newChart(song.id);
    chart.content.bpm = 120;
    chart.content.sections = [
      makeSection('Verse', 8, {
        role: 'verse',
        changes: [
          { id: 'c1', bar: 3, toBar: 6, bpm: 140, meter: '', note: '' },
          { id: 'c2', bar: 6, toBar: 'end', bpm: 100, meter: '', note: '' },
        ],
      }),
      makeSection('Hold', null, {
        role: 'breakdown',
        fermata: true,
        fermataUntil: 10, // overlaps Verse (~16s)
        fermataCountIn: true,
      }),
    ];

    const encoded = await encodeShare(
      { kind: 'chart', song, chart },
      { lyrics: false, artwork: false },
    );
    const decoded = await decodeShare(encoded);
    expect(decoded.kind).toBe('chart');
    if (decoded.kind !== 'chart') return;
    const [v, h] = decoded.charts[0].chart.content.sections;
    expect(v.changes.map((c) => ({ bar: c.bar, toBar: c.toBar, bpm: c.bpm }))).toEqual([
      { bar: 3, toBar: 6, bpm: 140 },
      { bar: 6, toBar: 'end', bpm: 100 },
    ]);
    expect(h).toMatchObject({ fermata: true, fermataUntil: 10, fermataCountIn: true });

    // Pre-gig exempts fermata from missing bars, but reports the overlap.
    const setlist = {
      id: 'sl1',
      name: 'Gig',
      notes: '',
      updatedAt: chart.updatedAt,
      entries: [{ id: 'e1', versionId: 'v1', chartId: chart.id, note: '' }],
    };
    const checks = checkSetlist(
      {
        schemaVersion: 1,
        revision: 1,
        songs: [song],
        charts: [chart],
        versions: [
          {
            id: 'v1',
            chartId: chart.id,
            song,
            number: 1,
            createdAt: chart.updatedAt,
            content: chart.content,
            lyricsPermitted: true,
            attribution: '',
            sourceWarnings: [],
          },
        ],
        setlists: [setlist],
      },
      setlist,
    );
    expect(checks[0].issues.map((i) => i.kind)).toEqual(['fermata']);

    // Start-again counts fermata under section timing.
    const clear = startAgainOptions(chart).find((o) => o.choice === 'clear')!;
    expect(clear.clears?.some((line) => /2 section timings/.test(line))).toBe(true);

    // Schema v1 backwards compatibility: chart without any new fields still parses identically.
    const legacy = newChart(song.id);
    legacy.content.sections = [makeSection('Intro', 4)];
    expect(() => ChartSchema.parse(legacy)).not.toThrow();
  });
});
