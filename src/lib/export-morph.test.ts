import { describe, expect, it } from 'vitest';
import {
  MORPH_DISTANCE,
  morphPose,
  morphProgress,
  morphSamples,
  previewBoxAt,
  timelineOffset,
  titleBoxAt,
  type MorphGeometry,
} from './export-morph';

const geo: MorphGeometry = {
  titleA: { x: 0, y: 47 },
  titleB: { x: 108, y: 76 },
  titleSize: { width: 242, height: 30 },
  previewA: { x: 32, y: 183, width: 286, height: 404 },
  previewB: { x: 0, y: 28, width: 92, height: 130 },
};

describe('export morph', () => {
  it('clamps scroll progress to [0, 1] over the morph distance', () => {
    expect(morphProgress(-20)).toBe(0);
    expect(morphProgress(MORPH_DISTANCE / 2)).toBeCloseTo(0.5);
    expect(morphProgress(MORPH_DISTANCE * 2)).toBe(1);
  });

  it('rests on layout A at p = 0 and layout B at p = 1', () => {
    const a = morphPose(0, geo);
    expect(Math.abs(a.title.x) + Math.abs(a.title.y)).toBe(0);
    expect(Math.abs(a.preview.x) + Math.abs(a.preview.y)).toBe(0);
    expect(a.preview.scale).toBe(1);
    expect(a.aChrome).toBe(1);
    expect(a.bLabels).toBe(0);

    const b = morphPose(1, geo);
    expect(titleBoxAt(b, geo)).toMatchObject(geo.titleB);
    const preview = previewBoxAt(b, geo);
    expect(preview.x).toBeCloseTo(geo.previewB.x);
    expect(preview.y).toBeCloseTo(geo.previewB.y);
    expect(preview.width).toBeCloseTo(geo.previewB.width);
    expect(b.aChrome).toBe(0);
    expect(b.bLabels).toBe(1);
    expect(b.panel).toBe(1);
  });

  it('swaps A ↔ B at p = 0.5 under reduced motion without travel or scale', () => {
    const before = morphPose(0.49, geo, true);
    const after = morphPose(0.5, geo, true);
    expect(before.title).toEqual(morphPose(0, geo).title);
    expect(before.preview).toEqual(morphPose(0, geo).preview);
    expect(before.aChrome).toBe(1);
    expect(after.title).toEqual(morphPose(1, geo).title);
    expect(after.preview).toEqual(morphPose(1, geo).preview);
    expect(after.aChrome).toBe(0);
    expect(after.stage).toBe(0);
  });

  it('maps progress onto a timeline that may run past the morph', () => {
    expect(timelineOffset(1, MORPH_DISTANCE)).toBe(1);
    expect(timelineOffset(0.5, MORPH_DISTANCE * 2)).toBeCloseTo(0.25);
    expect(timelineOffset(1, MORPH_DISTANCE * 2)).toBeCloseTo(0.5);
    expect(timelineOffset(1, 0)).toBe(1);
  });

  it('samples the timeline monotonically, with a hard edge for the reduced-motion swap', () => {
    const samples = morphSamples(false);
    expect(samples[0]).toBe(0);
    expect(samples.at(-1)).toBe(1);
    expect(samples.every((p, i) => i === 0 || p > samples[i - 1])).toBe(true);
    const reduced = morphSamples(true);
    const edge = reduced.indexOf(0.5);
    expect(0.5 - reduced[edge - 1]).toBeLessThan(0.001);
    expect(morphPose(reduced[edge - 1], geo, true).title).toEqual({ x: 0, y: 0 });
  });
});
