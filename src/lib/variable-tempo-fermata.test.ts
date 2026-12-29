import { describe, expect, it } from 'vitest';
import {
  duplicateSection,
  mergeTarget,
  mergeWithNext,
  removeSection,
  splitSection,
} from './arrange';
import { sectionBars } from './bar-count';
import {
  canAutoUpdateBars,
  computeSectionBarSuggestions,
  computeSectionSpans,
} from './bar-detection';
import { copySectionMetadata, pasteSectionMetadata } from './cut';
import { newDrumSheet } from './drums';
import { ChartSchema, newChart, newSection, newSong, type Chart, type Section } from './model';
import { buildSectionTimeline, fermataContext, positionAt, songClicks } from './play-follow';
import { chartStrokes } from './playback/grooves';
import { checkSetlist } from './pre-gig';
import { unprintable } from './print/fonts';
import { layoutChart } from './print/layout';
import { beatTime, keepBeats, offsetOf, syncAt } from './reference-media/anchor';
import { adjustSectionBoundary, boundaryAdjustRefusal } from './reference-media/tap-split';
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
import { convertTempoUnit } from './song-tempo';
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

  it('preserves active ramps across note-only and metre-only changes', () => {
    const noted = makeSection('Build', 8, {
      changes: [
        { id: 'r1', bar: 1, toBar: 9, bpm: 140, meter: '', note: '' },
        { id: 'n1', bar: 4, bpm: null, meter: '', note: 'Fill' },
      ],
    });
    const afterNoted = makeSection('Drop', 4);
    const tNoted = sectionTimings([noted, afterNoted], 100, '4/4');
    expect(tNoted.get(afterNoted.id)!.runs[0].bpm).toBe(140);
    const notedLabels = timelineTempoChanges([noted, afterNoted], 100, '4/4').get(noted.id)!;
    expect(notedLabels[0]).toMatchObject({ bar: 1, toBar: 'end', endTempo: { bpm: 140 } });
    expect(notedLabels[1]).toMatchObject({ bar: 4, note: 'Fill' });

    const metred = makeSection('Odd Build', 8, {
      changes: [
        { id: 'r1', bar: 1, toBar: 9, bpm: 140, meter: '', note: '' },
        { id: 'm1', bar: 4, bpm: null, meter: '2/4', note: '' },
      ],
    });
    const afterMetred = makeSection('After', 4);
    const tMetred = sectionTimings([metred, afterMetred], 100, '4/4');
    const metredRuns = tMetred.get(metred.id)!.runs;
    expect(metredRuns).toHaveLength(2);
    expect(metredRuns[0]).toMatchObject({
      offset: 0,
      endOffset: 3,
      bpm: 100,
      endBpm: 115,
      meter: '4/4',
    });
    expect(metredRuns[1]).toMatchObject({
      offset: 3,
      endOffset: 8,
      bpm: 115,
      endBpm: 140,
      meter: '2/4',
    });
    expect(tMetred.get(afterMetred.id)!.runs[0]).toMatchObject({ bpm: 140, meter: '2/4' });
  });

  it('converts song tempo units accurately for plain, interrupted, and metre-changing ramps', () => {
    const song = newSong('Compound', 'Band');
    const compoundChart = newChart(song.id);
    compoundChart.content.bpm = 180;
    compoundChart.content.meter = '6/8';
    compoundChart.content.tempoUnit = 'eighth';
    compoundChart.content.sections = [
      makeSection('Bridge', 8, {
        changes: [{ id: 'r1', bar: 1, toBar: 'end', bpm: 240, meter: '', note: '' }],
      }),
    ];
    convertTempoUnit(compoundChart.content, 'dotted-quarter');
    expect(compoundChart.content.bpm).toBe(60);
    expect(compoundChart.content.sections[0].changes[0].bpm).toBe(80);

    // Jump-interrupted ramp keeps its authored target BPM on unit conversion.
    const jumpChart = newChart(song.id);
    jumpChart.content.bpm = 80;
    jumpChart.content.meter = '6/8';
    jumpChart.content.tempoUnit = 'dotted-quarter';
    jumpChart.content.sections = [
      makeSection('Build', 8, {
        changes: [
          { id: 'r1', bar: 1, toBar: 'end', bpm: 100, meter: '', note: '' },
          { id: 'j1', bar: 5, bpm: 70, meter: '', note: '' },
        ],
      }),
    ];
    const jumpBefore = buildSectionTimeline(jumpChart.content.sections, {
      bpm: jumpChart.content.bpm,
      meter: jumpChart.content.meter,
      unit: jumpChart.content.tempoUnit,
    })!.total;
    convertTempoUnit(jumpChart.content, 'eighth');
    expect(jumpChart.content.sections[0].changes[0].bpm).toBe(300);
    expect(jumpChart.content.sections[0].changes[1].bpm).toBe(210);
    const jumpAfter = buildSectionTimeline(jumpChart.content.sections, {
      bpm: jumpChart.content.bpm,
      meter: jumpChart.content.meter,
      unit: jumpChart.content.tempoUnit,
    })!.total;
    expect(jumpAfter).toBeCloseTo(jumpBefore, 3);

    // Metre-interrupted ramp keeps speed and never assigns a BPM to the metre-only change.
    const metreChart = newChart(song.id);
    metreChart.content.bpm = 80;
    metreChart.content.meter = '6/8';
    metreChart.content.tempoUnit = 'dotted-quarter';
    metreChart.content.sections = [
      makeSection('Build', 8, {
        changes: [
          { id: 'r1', bar: 1, toBar: 'end', bpm: 100, meter: '', note: '' },
          { id: 'm1', bar: 5, bpm: null, meter: '12/8', tempoUnit: 'dotted-quarter', note: '' },
        ],
      }),
    ];
    const metreBefore = buildSectionTimeline(metreChart.content.sections, {
      bpm: metreChart.content.bpm,
      meter: metreChart.content.meter,
      unit: metreChart.content.tempoUnit,
    })!.total;
    convertTempoUnit(metreChart.content, 'eighth');
    expect(metreChart.content.sections[0].changes[0]).toMatchObject({
      bpm: 100,
      tempoUnit: 'dotted-quarter',
    });
    expect(metreChart.content.sections[0].changes[1].bpm).toBeNull();
    const metreAfter = buildSectionTimeline(metreChart.content.sections, {
      bpm: metreChart.content.bpm,
      meter: metreChart.content.meter,
      unit: metreChart.content.tempoUnit,
    })!.total;
    expect(metreAfter).toBeCloseTo(metreBefore, 3);

    // Bar-1 ramp that also changes metre converts the section's own BPM from SectionTiming.start.
    const barOneMetreChart = newChart(song.id);
    barOneMetreChart.content.bpm = 111;
    barOneMetreChart.content.meter = '6/8';
    barOneMetreChart.content.tempoUnit = 'dotted-quarter';
    barOneMetreChart.content.sections = [
      makeSection('Shift', 4, {
        bpm: 130,
        changes: [{ id: 'r1', bar: 1, toBar: 'end', bpm: 73, meter: '2/4', note: '' }],
      }),
    ];
    const barOneBefore = buildSectionTimeline(barOneMetreChart.content.sections, {
      bpm: barOneMetreChart.content.bpm,
      meter: barOneMetreChart.content.meter,
      unit: barOneMetreChart.content.tempoUnit,
    })!.total;
    convertTempoUnit(barOneMetreChart.content, 'eighth');
    expect(barOneMetreChart.content.sections[0].bpm).toBe(390);
    const barOneAfter = buildSectionTimeline(barOneMetreChart.content.sections, {
      bpm: barOneMetreChart.content.bpm,
      meter: barOneMetreChart.content.meter,
      unit: barOneMetreChart.content.tempoUnit,
    })!.total;
    expect(barOneAfter).toBeCloseTo(barOneBefore, 3);
  });

  it('starts mixed-unit and metre-changing ramps at the real carried speed in the target unit', () => {
    const song = newSong('Mixed', 'Band');
    const mixed = makeSection('Mixed', 4, {
      changes: [
        {
          id: 'r1',
          bar: 1,
          toBar: 'end',
          bpm: 100,
          meter: '',
          tempoUnit: 'dotted-quarter',
          note: '',
        },
      ],
    });
    const tMixed = sectionTimings([mixed], 120, '6/8', 'quarter');
    const mixedRun = tMixed.get(mixed.id)!.runs[0];
    expect(mixedRun).toMatchObject({ bpm: 80, endBpm: 100, unit: 'dotted-quarter' });

    const metreRampChart = newChart(song.id);
    metreRampChart.content.bpm = 120;
    metreRampChart.content.meter = '4/4';
    metreRampChart.content.sections = [
      makeSection('CompoundRamp', 4, {
        changes: [
          {
            id: 'r1',
            bar: 1,
            toBar: 'end',
            bpm: 90,
            meter: '6/8',
            tempoUnit: 'dotted-quarter',
            note: '',
          },
        ],
      }),
    ];
    const mrRun = sectionTimings(metreRampChart.content.sections, 120, '4/4').get(
      metreRampChart.content.sections[0].id,
    )!.runs[0];
    expect(mrRun).toMatchObject({ bpm: 80, endBpm: 90, meter: '6/8', unit: 'dotted-quarter' });
    const mrBefore = buildSectionTimeline(metreRampChart.content.sections, {
      bpm: 120,
      meter: '4/4',
    })!.total;
    convertTempoUnit(metreRampChart.content, 'quarter');
    const mrAfter = buildSectionTimeline(metreRampChart.content.sections, {
      bpm: metreRampChart.content.bpm,
      meter: metreRampChart.content.meter,
      unit: metreRampChart.content.tempoUnit,
    })!.total;
    expect(mrAfter).toBeCloseTo(mrBefore, 3);
  });

  it('solves barsInSeconds and automatic bar suggestions accurately for end-of-section ramps', () => {
    const song = newSong('Estimate', 'Band');
    const wholeRamp = makeSection('Ramp', 8, {
      changes: [{ id: 'r1', bar: 1, toBar: 'end', bpm: 140, meter: '', note: '' }],
    });
    const wholeRuns = sectionTimings([wholeRamp], 100, '4/4').get(wholeRamp.id)!.runs;
    const totalSec = secondsInBars(wholeRuns, 8);
    expect(barsInSeconds(wholeRuns, totalSec + 2)).toBeGreaterThan(8);

    const openRamp = makeSection('OpenRamp', null, {
      lyricRange: { start: 0, end: 1 },
      changes: [{ id: 'r1', bar: 1, toBar: 'end', bpm: 200, meter: '', note: '' }],
    });
    const openRuns = sectionTimings([openRamp], 120, '4/4').get(openRamp.id)!.runs;
    const estBars = barsInSeconds(openRuns, 24);
    expect(secondsInBars(openRuns, estBars)).toBeCloseTo(24, 6);

    const rampSource: Chart['source'] = {
      ...newChart(song.id).source,
      raw: 'Build line\nNext line',
      lines: [
        { id: 'l1', text: 'Build line', stanza: 0, time: 0 },
        { id: 'l2', text: 'Next line', stanza: 1, time: 24 },
      ],
      timing: { raw: '[00:00.00]Build line\n[00:24.00]Next line', duration: 32, emptyTimes: [] },
    };
    const nextAfterOpen = makeSection('Next', 4, { lyricRange: { start: 1, end: 2 } });
    const estNull = computeSectionBarSuggestions([openRamp, nextAfterOpen], rampSource, {
      bpm: 120,
      meter: '4/4',
      duration: 32,
    }).find((x) => x.sectionId === openRamp.id)!.snap.bars;
    const estWithOld = computeSectionBarSuggestions(
      [{ ...openRamp, bars: 17, barsAuto: true }, nextAfterOpen],
      rampSource,
      { bpm: 120, meter: '4/4', duration: 32 },
    ).find((x) => x.sectionId === openRamp.id)!.snap.bars;
    expect(estNull).toBe(16);
    expect(estWithOld).toBe(16);

    // End ramp interrupted by a later metre change resolves exact bar count without relying on old bars.
    const interruptedRamp = makeSection('Interrupted', null, {
      lyricRange: { start: 0, end: 1 },
      changes: [
        { id: 'r1', bar: 1, toBar: 'end', bpm: 60, meter: '', note: '' },
        { id: 'm1', bar: 3, bpm: null, meter: '3/4', note: '' },
      ],
    });
    const exact12 = secondsInBars(
      sectionTimings([{ ...interruptedRamp, bars: 12 }], 120, '4/4').get(interruptedRamp.id)!.runs,
      12,
    );
    const interruptedSource: Chart['source'] = {
      ...newChart(song.id).source,
      raw: 'Line 1\nLine 2',
      lines: [
        { id: 'l1', text: 'Line 1', stanza: 0, time: 0 },
        { id: 'l2', text: 'Line 2', stanza: 1, time: exact12 },
      ],
      timing: { raw: '', duration: exact12 + 8, emptyTimes: [] },
    };
    const interruptedEst = computeSectionBarSuggestions(
      [interruptedRamp, makeSection('Next', 4, { lyricRange: { start: 1, end: 2 } })],
      interruptedSource,
      { bpm: 120, meter: '4/4', duration: exact12 + 8 },
    ).find((x) => x.sectionId === interruptedRamp.id)!.snap.bars;
    expect(interruptedEst).toBe(12);
  });

  it('keeps total duration invariant across ramp splits, merges, removes, and seam guards', () => {
    const song = newSong('Edits', 'Band');
    const chart = newChart(song.id);
    chart.content.bpm = 100;
    const a = makeSection('A', 8, {
      changes: [{ id: 'r1', bar: 1, toBar: 'end', bpm: 140, meter: '', note: '' }],
    });
    const b = makeSection('B', 8);
    chart.content.sections = [a, b];

    // Waveform seam adjustment refuses sections with gradual ramps without mutating chart.
    expect(boundaryAdjustRefusal(chart, a.id, -2)).toMatch(/gradual tempo ramp/i);
    const seamRes = adjustSectionBoundary(chart, a.id, -2);
    expect(seamRes.ok).toBe(false);
    expect(chart.content.sections[0].changes[0]).toMatchObject({ bar: 1, toBar: 'end', bpm: 140 });

    // Truncated ramp does not revive after a split past the truncating jump.
    const splitChart = newChart(song.id);
    splitChart.content.bpm = 100;
    const s = makeSection('Mixed', 8, {
      changes: [
        { id: 'r1', bar: 1, toBar: 9, bpm: 140, meter: '', note: '' },
        { id: 'j1', bar: 5, bpm: 90, meter: '', note: '' },
      ],
    });
    splitChart.content.sections = [s];
    const beforeDur = buildSectionTimeline(splitChart.content.sections, {
      bpm: 100,
      meter: '4/4',
    })!.total;
    const secondId = splitSection(splitChart, s.id, 6)!;
    const afterDur = buildSectionTimeline(splitChart.content.sections, {
      bpm: 100,
      meter: '4/4',
    })!.total;
    expect(afterDur).toBeCloseTo(beforeDur, 4);
    expect(splitChart.content.sections.find((x) => x.id === secondId)!.changes).toEqual([]);

    // Split inside an 'end' ramp before a later jump preserves slope.
    const slopeChart = newChart(song.id);
    slopeChart.content.bpm = 120;
    const slopeSec = makeSection('Slope', 8, {
      changes: [
        { id: 'r1', bar: 1, toBar: 'end', bpm: 160, meter: '', note: '' },
        { id: 'j1', bar: 7, bpm: 90, meter: '', note: '' },
      ],
    });
    slopeChart.content.sections = [slopeSec];
    const slopeBefore = buildSectionTimeline(slopeChart.content.sections, {
      bpm: 120,
      meter: '4/4',
    })!.total;
    splitSection(slopeChart, slopeSec.id, 4);
    const slopeAfter = buildSectionTimeline(slopeChart.content.sections, {
      bpm: 120,
      meter: '4/4',
    })!.total;
    expect(slopeAfter).toBeCloseTo(slopeBefore, 3);

    // Split inside an uneven ramp before a later metre-only change preserves the continuation.
    const unitSplitChart = newChart(song.id);
    unitSplitChart.content.bpm = 120;
    const unitSplitSec = makeSection('UnitSplit', 11, {
      changes: [
        { id: 'r1', bar: 5, toBar: 'end', bpm: 55, meter: '', note: '' },
        { id: 'm1', bar: 10, bpm: null, meter: '2/4', note: '' },
      ],
    });
    unitSplitChart.content.sections = [unitSplitSec];
    const unitSplitBefore = buildSectionTimeline(unitSplitChart.content.sections, {
      bpm: 120,
      meter: '4/4',
    })!.total;
    const splitSecondId = splitSection(unitSplitChart, unitSplitSec.id, 7)!;
    const splitSecond = unitSplitChart.content.sections.find((x) => x.id === splitSecondId)!;
    expect(splitSecond.changes.find((c) => c.meter === '2/4')?.bpm).toBeNull();
    const unitSplitAfter = buildSectionTimeline(unitSplitChart.content.sections, {
      bpm: 120,
      meter: '4/4',
    })!.total;
    expect(unitSplitAfter).toBeCloseTo(unitSplitBefore, 2);

    // Section-scoped splits preserve start tempo and compound-metre tempoUnit.
    const bpmScopeChart = newChart(song.id);
    bpmScopeChart.content.bpm = 120;
    const bpmScopeSec = makeSection('BpmScoped', 13, {
      bpm: 63,
      bpmScope: 'section',
      changes: [
        { id: 'r1', bar: 4, toBar: 13, bpm: 166, meter: '', note: '' },
        { id: 'm1', bar: 5, bpm: null, meter: '2/4', note: '' },
      ],
    });
    bpmScopeChart.content.sections = [bpmScopeSec];
    const bpmScopeBefore = buildSectionTimeline(bpmScopeChart.content.sections, {
      bpm: 120,
      meter: '4/4',
    })!.total;
    splitSection(bpmScopeChart, bpmScopeSec.id, 9);
    const bpmScopeAfter = buildSectionTimeline(bpmScopeChart.content.sections, {
      bpm: 120,
      meter: '4/4',
    })!.total;
    expect(bpmScopeAfter).toBeCloseTo(bpmScopeBefore, 2);

    const changeScopeChart = newChart(song.id);
    changeScopeChart.content.bpm = 180;
    const changeScopeSec = makeSection('ChangeScoped', 8, {
      changeScope: 'section',
      changes: [
        { id: 'r1', bar: 1, toBar: 'end', bpm: 119, meter: '', note: '' },
        { id: 'm1', bar: 3, bpm: null, meter: '6/8', tempoUnit: 'dotted-quarter', note: '' },
      ],
    });
    changeScopeChart.content.sections = [changeScopeSec];
    const changeScopeBefore = buildSectionTimeline(changeScopeChart.content.sections, {
      bpm: 180,
      meter: '4/4',
    })!.total;
    splitSection(changeScopeChart, changeScopeSec.id, 3);
    const changeScopeAfter = buildSectionTimeline(changeScopeChart.content.sections, {
      bpm: 180,
      meter: '4/4',
    })!.total;
    expect(changeScopeAfter).toBeCloseTo(changeScopeBefore, 2);

    // Removing a preceding 6/8 "Same quavers" section keeps a following bar-1 ramp speeding up 80->100.
    const removeChart = newChart(song.id);
    removeChart.content.bpm = 120;
    removeChart.content.meter = '4/4';
    const v68 = makeSection('Verse', 4, { meter: '6/8', tempoUnit: 'quarter' });
    const cRamp = makeSection('Chorus', 8, {
      changes: [
        {
          id: 'r1',
          bar: 1,
          toBar: 'end',
          bpm: 100,
          meter: '',
          tempoUnit: 'dotted-quarter',
          note: '',
        },
      ],
    });
    removeChart.content.sections = [v68, cRamp];
    const chorusDurBefore = buildSectionTimeline(removeChart.content.sections, {
      bpm: 120,
      meter: '4/4',
    })!.segments[1].duration;
    removeSection(removeChart, v68.id);
    const chorusDurAfter = buildSectionTimeline(removeChart.content.sections, {
      bpm: 120,
      meter: '4/4',
    })!.segments[0].duration;
    expect(chorusDurAfter).toBeCloseTo(chorusDurBefore, 2);

    // Merge clamps numeric toBar past the first section's bar count.
    const mergeChart = newChart(song.id);
    mergeChart.content.bpm = 100;
    const m1 = makeSection('M1', 4, {
      changes: [{ id: 'r1', bar: 1, toBar: 8, bpm: 140, meter: '', note: '' }],
    });
    const m2 = makeSection('M2', 4);
    mergeChart.content.sections = [m1, m2];
    const mergeBefore = buildSectionTimeline(mergeChart.content.sections, {
      bpm: 100,
      meter: '4/4',
    })!.total;
    expect(mergeWithNext(mergeChart, m1.id)).toBe(true);
    const mergeAfter = buildSectionTimeline(mergeChart.content.sections, {
      bpm: 100,
      meter: '4/4',
    })!.total;
    expect(mergeAfter).toBeCloseTo(mergeBefore, 4);
  });

  it('handles cut copy/paste for fermatas, post-fermata recording anchors, bar-grid ramp skipping, and display formatting', () => {
    const song = newSong('Sync', 'Band');
    const hold = makeSection('Hold', null, {
      fermata: true,
      fermataUntil: 25,
      fermataCountIn: true,
    });
    const counted = makeSection('Counted', 8);
    const holdClip = copySectionMetadata(hold, 'Hold');
    pasteSectionMetadata(counted, holdClip);
    expect(counted).toMatchObject({ fermata: true, fermataCountIn: true, bars: null });
    expect(counted.fermataUntil).toBeUndefined();
    const countedClip = copySectionMetadata(makeSection('Ref', 8), 'Ref');
    pasteSectionMetadata(counted, countedClip);
    expect(counted.fermata).toBeUndefined();
    expect(counted.fermataCountIn).toBeUndefined();
    expect(counted.bars).toBe(8);

    // Recording-captured fermata keeps bar 1 fixed even when SyncAnchor sits after the fermata.
    const verse = makeSection('Verse', 8);
    const ferm = makeSection('Hold', null, { fermata: true, fermataUntil: 24 });
    const chorus = makeSection('Chorus', 4);
    const beforeTl = buildSectionTimeline([verse, ferm, chorus], { bpm: 120, meter: '4/4' })!;
    const sync = syncAt(beforeTl, { section: chorus.id, bar: 1, beat: 1 }, 30);
    expect(sync.offset).toBeCloseTo(6, 4);
    const fermChart = newChart(song.id);
    const afterTl = buildSectionTimeline([verse, { ...ferm, fermataUntil: 25 }, chorus], {
      bpm: 120,
      meter: '4/4',
    })!;
    keepBeats(
      fermChart,
      [sync],
      { timeline: beforeTl, beats: fermChart.heardBeats },
      afterTl,
      true,
    );
    const newOffset = offsetOf(sync, { timeline: afterTl, beats: fermChart.heardBeats });
    expect(newOffset).toBeCloseTo(6, 4);
    expect(newOffset + beatTime(afterTl, { section: chorus.id, bar: 1, beat: 1 })!).toBeCloseTo(
      31,
      4,
    );

    // Bar-grid alignment skips whole-section ramps.
    const rampSec = makeSection('Ramp', 8, {
      lyricRange: { start: 0, end: 1 },
      changes: [{ id: 'r1', bar: 1, toBar: 'end', bpm: 140, meter: '', note: '' }],
    });
    const nextSec = makeSection('Next', 8, {
      lyricRange: { start: 1, end: 2 },
    });
    const spans = computeSectionSpans(
      [rampSec, nextSec],
      {
        ...newChart(song.id).source,
        raw: 'Line one\nLine two',
        lines: [
          { id: 'l1', text: 'Line one', stanza: 0, time: 0.4 },
          { id: 'l2', text: 'Line two', stanza: 1, time: 16.5 },
        ],
        timing: { raw: '[00:00.40]Line one\n[00:16.50]Line two', duration: 32, emptyTimes: [] },
      },
      { bpm: 100, meter: '4/4', duration: 32 },
    );
    expect(spans.get(rampSec.id)?.start).toBeCloseTo(0.4, 2);

    // Overlapping ramp rounds displayed BPM and labels its real arrival bar; fermata timingLabel omits stray dot.
    const overlapRamp = makeSection('Build', 8, {
      changes: [
        { id: 'r1', bar: 2, toBar: 5, bpm: 128, meter: '', note: '' },
        { id: 'r2', bar: 3, toBar: 6, bpm: 140, meter: '', note: '' },
      ],
    });
    const labels = timelineTempoChanges([overlapRamp], 96, '4/4').get(overlapRamp.id)!;
    expect(labels[0]).toMatchObject({ bar: 2, toBar: 3, endTempo: { bpm: 106.7 } });
    expect(timingLabel({ ...ferm, fermataUntil: 22 }, undefined, 16)).toBe(
      'Fermata · 6.0s → 0:22.0',
    );
  });
});
