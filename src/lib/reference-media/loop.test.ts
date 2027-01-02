import { describe, expect, it } from 'vitest';
import { newSection } from '../model';
import type { Role } from '../model-core';
import { buildSectionTimeline } from '../play-follow';
import { dice } from '../test-dice';
import {
  buildLoopGrid,
  defaultLoopAt,
  describeLoop,
  effectiveSnap,
  formatPointLabel,
  makeLoop,
  MIN_LOOP_SECONDS,
  nextSnapMode,
  nudgeLoopEdge,
  precisionScale,
  resetLoopToSection,
  resolveLoop,
  sectionLoop,
  setLoopEdgeAtTime,
  shiftLoop,
  slideLoopTo,
  snapLoopPoint,
  spineLoopSpan,
} from './loop';
import { mediaSections } from './sync';

const mkSection = (
  name: string,
  role: Role,
  bars: number,
  extra?: Partial<ReturnType<typeof newSection>>,
) => ({
  ...newSection(name, role),
  bars,
  ...extra,
});

function makeGrid(
  sectionsList = [
    mkSection('Intro', 'intro', 4),
    mkSection('Verse 1', 'verse', 8),
    mkSection('Chorus 1', 'chorus', 8),
    mkSection('Outro', 'outro', 4),
  ],
  { bpm = 120, meter = '4/4', offset = 2, duration = 60 } = {},
) {
  const timeline = buildSectionTimeline(sectionsList, { bpm, meter })!;
  const roles = new Map<string, Role>(sectionsList.map((s) => [s.id, s.role]));
  const placed = mediaSections(timeline, offset, duration).map((s) => ({
    ...s,
    role: roles.get(s.id) ?? ('unknown' as Role),
  }));
  const grid = buildLoopGrid({ timeline, sections: placed, roles, offset, duration });
  return { timeline, roles, placed, grid, sections: sectionsList };
}

describe('arbitrary loop grid and musical snapping', () => {
  it('maps bars, beats, and section boundaries accurately with offsets', () => {
    // 120 BPM 4/4 -> 2s/bar. Intro 0–8 (media 2–10), Verse 8–24 (media 10–26), Chorus 24–40 (media 26–42), Outro 40–48 (media 42–50).
    const { grid } = makeGrid();
    expect(grid.hasBars).toBe(true);
    expect(grid.hasBeats).toBe(true);
    expect(grid.bars).toHaveLength(24);
    expect(grid.bars[0]).toMatchObject({
      sectionLabel: 'Intro',
      bar: 1,
      mediaStart: 2,
      mediaEnd: 4,
      beats: 4,
      isSectionStart: true,
      isSectionEnd: false,
    });
    expect(grid.bars[4]).toMatchObject({
      sectionLabel: 'Verse 1',
      bar: 1,
      mediaStart: 10,
      mediaEnd: 12,
      isSectionStart: true,
    });
    // Coarse snapping pulls magnetically to section seams.
    const snappedSeam = snapLoopPoint(grid, 25.4, 'coarse', {
      edge: 'end',
      coarseMagnetSeconds: 1.5,
    });
    expect(snappedSeam.mediaTime).toBeCloseTo(26, 3);
    // End edge anchors to Verse 1's end (bar 9), not Chorus 1 bar 1.
    expect(snappedSeam.anchor).toMatchObject({ kind: 'bar', bar: 9 });
  });

  it('describes single-section, multi-section, intra-section bar, cross-section bar and free-time loops', () => {
    const { grid, placed } = makeGrid();
    // Whole single section
    const verse = sectionLoop(placed[1], 2);
    expect(describeLoop(verse, grid)).toMatchObject({
      label: 'Verse 1',
      lengthLabel: '8 bars',
      exactSectionId: placed[1].id,
      barsCount: 8,
    });

    // Multi-section span: Verse 1 through Chorus 1 (media 10–42)
    const multi = makeLoop(grid, 10, 42)!;
    expect(multi.id).toBe('custom');
    expect(describeLoop(multi, grid)).toMatchObject({
      label: 'Verse 1 – Chorus 1',
      lengthLabel: '16 bars',
      exactSectionId: null,
      barsCount: 16,
    });

    // Intra-section bar subset: Verse 1 bars 5–8 (media 18–26)
    const bars5to8 = makeLoop(grid, 18, 26)!;
    expect(describeLoop(bars5to8, grid)).toMatchObject({
      label: 'Verse 1 · bars 5–8',
      compactLabel: 'Verse 1 · b.5–8',
      lengthLabel: '4 bars',
      barsCount: 4,
    });

    // Single bar: Verse 1 bar 5 (media 18–20)
    const oneBar = makeLoop(grid, 18, 20)!;
    expect(describeLoop(oneBar, grid)).toMatchObject({
      label: 'Verse 1 · bar 5',
      lengthLabel: '1 bar',
      barsCount: 1,
    });

    // Cross-section transition: Verse 1 bar 7 into Chorus 1 bar 2 (media 22–30)
    const transition = makeLoop(grid, 22, 30)!;
    expect(describeLoop(transition, grid)).toMatchObject({
      label: 'Verse 1 b.7 – Chorus 1 b.2',
      lengthLabel: '4 bars',
      barsCount: 4,
    });

    // Beat-aligned range inside one bar: Verse 1 bar 1 beats 2–4 (media 10.5–12)
    const beatSub = makeLoop(grid, 10.5, 12)!;
    expect(describeLoop(beatSub, grid)).toMatchObject({
      label: 'Verse 1 · b.1 beats 2–4',
      lengthLabel: '3 beats',
      beatsCount: 3,
    });

    // Beat-aligned pickup across a section seam: Verse 1 bar 8 beat 3 into Chorus 1 bar 1 end (media 25–28)
    const pickup = makeLoop(grid, 25, 28)!;
    expect(describeLoop(pickup, grid)).toMatchObject({
      label: 'Verse 1 b.8.3 – Chorus 1 b.1',
      lengthLabel: '6 beats',
      beatsCount: 6,
    });

    // Free time before bar 1 (media 0–1.5)
    const preIntro = makeLoop(grid, 0, 1.5)!;
    expect(describeLoop(preIntro, grid).label).toBe('0:00.0 – 0:01.5');
    expect(describeLoop(preIntro, grid).barsCount).toBeNull();
  });

  it('re-resolves bar-anchored custom loops after tempo or bar-count edits, and drops deleted sections', () => {
    const { grid, sections } = makeGrid();
    // Loop Verse 1 bars 5–8 (media 18–26, song 16–24)
    const from = snapLoopPoint(grid, 18, 'bars', { edge: 'start' });
    const to = snapLoopPoint(grid, 26, 'bars', { edge: 'end' });
    const loop = makeLoop(grid, from.mediaTime, to.mediaTime, {
      from: from.anchor,
      to: to.anchor,
    })!;
    expect(loop.start).toBeCloseTo(16);
    expect(loop.end).toBeCloseTo(24);

    // Edit: double Intro from 4 to 8 bars and delete Chorus 1!
    const edited = [{ ...sections[0], bars: 8 }, sections[1], sections[3]];
    const next = makeGrid(edited, { bpm: 120, meter: '4/4', offset: 2, duration: 80 });
    const resolved = resolveLoop(loop, next.timeline, next.grid)!;
    // Verse 1 moved 8s later (from song 8s to song 16s), so bars 5–8 are now song 24–32s!
    expect(resolved).not.toBeNull();
    expect(resolved.start).toBeCloseTo(24);
    expect(resolved.end).toBeCloseTo(32);
    expect(resolved.label).toBe('Verse 1 · bars 5–8');

    // Deleting Verse 1 clears the loop cleanly.
    const withoutVerse = makeGrid([sections[0], sections[3]]);
    expect(resolveLoop(loop, withoutVerse.timeline, withoutVerse.grid)).toBeNull();
  });

  it('steps loop edges by bars, beats, and free time without collapsing A past B', () => {
    const { grid, placed } = makeGrid();
    const verse = sectionLoop(placed[1], 2); // song 8–24 (media 10–26)
    const trimmed = nudgeLoopEdge(verse, 'start', 1, grid, 'bars')!;
    expect(trimmed.start).toBeCloseTo(10); // Verse bar 2
    expect(trimmed.end).toBeCloseTo(24);
    expect(trimmed.label).toBe('Verse 1 · bars 2–8');

    // Beat nudge moves by 0.5s (1 beat at 120 BPM)
    const beatNudged = nudgeLoopEdge(trimmed, 'start', -1, grid, 'beats')!;
    expect(beatNudged.start).toBeCloseTo(9.5);

    // Cannot collapse a 1-bar loop further when stepping bars
    const oneBar = makeLoop(grid, 10, 12)!;
    const same = nudgeLoopEdge(oneBar, 'start', 1, grid, 'bars')!;
    expect(same.start).toBeCloseTo(oneBar.start);
    expect(same.end).toBeCloseTo(oneBar.end);
  });

  it('walks whole-section loops section-by-section and bar ranges span-by-span', () => {
    const { grid, placed } = makeGrid();
    // Whole section walk: Verse 1 -> Chorus 1
    const verse = sectionLoop(placed[1], 2);
    const nextSec = shiftLoop(verse, 1, grid)!;
    expect(nextSec.id).toBe(placed[2].id);
    expect(nextSec.label).toBe('Chorus 1');

    // 4-bar span walk: Verse 1 bars 1–4 -> Verse 1 bars 5–8 -> Chorus 1 bars 1–4
    const v1First4 = makeLoop(grid, 10, 18)!;
    const v1Last4 = shiftLoop(v1First4, 1, grid)!;
    expect(v1Last4.label).toBe('Verse 1 · bars 5–8');
    const c1First4 = shiftLoop(v1Last4, 1, grid)!;
    expect(c1First4.label).toBe('Chorus 1 · bars 1–4');
    // Slide loop directly bar-by-bar
    const slid = slideLoopTo(c1First4, 14, grid, 'bars')!;
    expect(slid.label).toBe('Verse 1 · bars 3–6');
  });

  it('handles setLoopEdgeAtTime (live A/B marking) cleanly even when no loop exists or A crosses B', () => {
    const { grid } = makeGrid();
    // Press A with no active loop -> starts a 4-bar loop from playhead
    const started = setLoopEdgeAtTime(null, 'start', 14.1, grid, 'bars')!;
    expect(started.label).toBe('Verse 1 · bars 3–6');
    // Press B at media 20 (end of Verse 1 bar 5) -> shrinks to bars 3–5
    const narrowed = setLoopEdgeAtTime(started, 'end', 20, grid, 'bars')!;
    expect(narrowed.label).toBe('Verse 1 · bars 3–5');
    // Press A past B (at media 28, Chorus bar 2) -> shifts loop forward preserving ~6s length
    const shifted = setLoopEdgeAtTime(narrowed, 'start', 28, grid, 'bars')!;
    expect(shifted.start).toBeCloseTo(26);
    expect(shifted.end - shifted.start).toBeGreaterThanOrEqual(MIN_LOOP_SECONDS);
    // Reset back to full section containing start
    const full = resetLoopToSection(shifted, 28, grid)!;
    expect(full.label).toBe('Chorus 1');
  });

  it('supports unsectioned audio and video recordings cleanly without a BPM or timeline', () => {
    const grid = buildLoopGrid({
      timeline: null,
      sections: [],
      roles: new Map(),
      offset: 0,
      duration: 180,
    });
    expect(grid.hasBars).toBe(false);
    expect(grid.hasBeats).toBe(false);
    expect(effectiveSnap('bars', grid)).toBe('free');
    expect(nextSnapMode('free', grid)).toBe('free');

    const created = defaultLoopAt(grid, 42)!;
    expect(created).not.toBeNull();
    expect(created.start).toBeCloseTo(42);
    expect(created.end).toBeCloseTo(50);
    expect(created.label).toBe('0:42 – 0:50');

    const nudged = nudgeLoopEdge(created, 'end', 1, grid, 'free')!;
    expect(nudged.end).toBeCloseTo(50.5);
    const shifted = shiftLoop(created, 1, grid)!;
    expect(shifted.start).toBeCloseTo(50);
    expect(shifted.end).toBeCloseTo(58);
    expect(precisionScale(grid, 42, 360)).toBeGreaterThan(20);
    expect(formatPointLabel(42.4, grid)).toBe('0:42.4');
  });

  it('computes chart spine loop spans accurately for partial bars and section seams', () => {
    const { timeline } = makeGrid();
    const rowHeight = 80;
    const boxOf = (seg: (typeof timeline.segments)[number]) => {
      const i = timeline.segments.indexOf(seg);
      return { top: i * rowHeight, bottom: (i + 1) * rowHeight };
    };
    // Whole Verse 1 (song 8–24, row index 1 -> top 80, bottom 160)
    const verseSpan = spineLoopSpan(timeline, { start: 8, end: 24 }, boxOf)!;
    expect(verseSpan.top).toBeCloseTo(80);
    expect(verseSpan.bottom).toBeCloseTo(160);
    // Second half of Verse 1 into first quarter of Chorus 1 (song 16–28 -> 120 to 180)
    const crossSpan = spineLoopSpan(timeline, { start: 16, end: 28 }, boxOf)!;
    expect(crossSpan.top).toBeCloseTo(120);
    expect(crossSpan.bottom).toBeCloseTo(180);
  });

  it('preserves loop invariants under randomized mixed metres, tempo ramps, fermatas and offsets', () => {
    const rng = dice(20270101);
    const int = (min: number, max: number) => min + rng.upTo(max - min);
    const meters = ['4/4', '3/4', '6/8', '7/8', '5/4', '12/8'] as const;
    const roles: Role[] = ['intro', 'verse', 'pre-chorus', 'chorus', 'bridge', 'outro'];

    for (let trial = 0; trial < 40; trial++) {
      const count = int(2, 6);
      const baseBpm = int(64, 195);
      const baseMeter = rng.pick(meters);
      const offset = int(-4, 12) * 0.5;
      let cursor = 0;
      const secs = Array.from({ length: count }, (_, i) => {
        const isFermata = i > 0 && i < count - 1 && rng.chance(0.15);
        const bars = int(2, 12);
        const sec = mkSection(`Part ${i + 1}`, rng.pick(roles), bars);
        if (rng.chance(0.35)) sec.meter = rng.pick(meters);
        if (rng.chance(0.35)) sec.bpm = int(72, 180);
        if (!isFermata && bars >= 4 && rng.chance(0.3)) {
          sec.changes = [
            {
              id: `chg-${trial}-${i}`,
              bar: 2,
              toBar: bars,
              bpm: int(72, 180),
              meter: '',
              note: '',
            },
          ];
        }
        if (isFermata) {
          sec.fermata = true;
          sec.bars = null;
          sec.fermataUntil = cursor + int(3, 8);
        }
        cursor += bars * 2;
        return sec;
      });
      const timeline = buildSectionTimeline(secs, { bpm: baseBpm, meter: baseMeter });
      if (!timeline || timeline.total <= 1) continue;
      const duration = Math.max(10, timeline.total + Math.max(0, offset) + 6);
      const roleMap = new Map(secs.map((s) => [s.id, s.role]));
      const placed = mediaSections(timeline, offset, duration).map((s) => ({
        ...s,
        role: roleMap.get(s.id) ?? ('unknown' as Role),
      }));
      const grid = buildLoopGrid({ timeline, sections: placed, roles: roleMap, offset, duration });

      // All boundaries strictly monotonic and finite
      for (const list of [grid.coarseBoundaries, grid.barBoundaries, grid.beatBoundaries]) {
        for (let i = 0; i < list.length; i++) {
          expect(Number.isFinite(list[i].mediaTime)).toBe(true);
          expect(list[i].mediaTime).toBeGreaterThanOrEqual(0);
          expect(list[i].mediaTime).toBeLessThanOrEqual(duration + 1e-3);
          if (i > 0) expect(list[i].mediaTime).toBeGreaterThan(list[i - 1].mediaTime);
        }
      }

      // Random sequence of loop edits never produces NaN, inverted bounds or sub-minimum loops
      let loop = defaultLoopAt(grid, int(0, Math.floor(duration)));
      for (let step = 0; step < 12 && loop; step++) {
        const snap = rng.pick(['bars', 'beats', 'free'] as const);
        const op = int(0, 4);
        if (op === 0) {
          loop = setLoopEdgeAtTime(
            loop,
            rng.pick(['start', 'end']),
            int(0, Math.floor(duration * 10)) / 10,
            grid,
            snap,
          );
        } else if (op === 1) {
          loop = nudgeLoopEdge(
            loop,
            rng.pick(['start', 'end']),
            rng.pick([-1, 1]),
            grid,
            snap,
            rng.chance(0.3),
          );
        } else if (op === 2) {
          loop = shiftLoop(loop, rng.pick([-1, 1]), grid);
        } else if (op === 3) {
          loop = slideLoopTo(loop, int(0, Math.floor(duration)), grid, snap);
        } else {
          loop = resolveLoop(loop, timeline, grid);
        }
        if (loop) {
          expect(Number.isFinite(loop.start)).toBe(true);
          expect(Number.isFinite(loop.end)).toBe(true);
          expect(loop.end).toBeGreaterThan(loop.start);
          const meta = describeLoop(loop, grid);
          expect(meta.label.length).toBeGreaterThan(0);
          expect(meta.lengthLabel.length).toBeGreaterThan(0);
        }
      }
    }
  });
});
