import { describe, expect, it } from 'vitest';
import {
  EXPORT_TITLE_GAP,
  LAYOUT_CARD_COUNT,
  MORPH_DISTANCE,
  ROW_STAGGER,
  SETTINGS_ROW_COUNT,
  boxGap,
  easeDock,
  easeOut,
  easeSine,
  morphPose,
  morphProgress,
  previewBoxAt,
  seg,
  morphSamples,
  timelineOffset,
  snapTarget,
  titleBoxAt,
  type MorphGeometry,
} from './export-morph';

/** Resting layouts measured in the app (stage coordinates). */
const GEOMETRIES: Record<string, MorphGeometry> = {
  'iPhone 12 · one-line title': {
    titleA: { x: 0, y: 47 },
    titleB: { x: 108, y: 76 },
    titleSize: { width: 242, height: 30 },
    previewA: { x: 32, y: 183, width: 286, height: 404 },
    previewB: { x: 0, y: 28, width: 92, height: 130 },
  },
  'iPhone SE · one-line title': {
    titleA: { x: 0, y: 47 },
    titleB: { x: 108, y: 76 },
    titleSize: { width: 227, height: 30 },
    previewA: { x: 84, y: 183, width: 168, height: 238 },
    previewB: { x: 0, y: 28, width: 92, height: 130 },
  },
  'iPhone SE · two-line title': {
    titleA: { x: 0, y: 47 },
    titleB: { x: 108, y: 61 },
    titleSize: { width: 227, height: 60 },
    previewA: { x: 84, y: 213, width: 168, height: 238 },
    previewB: { x: 0, y: 28, width: 92, height: 130 },
  },
  'desktop · one-line title': {
    titleA: { x: 0, y: 47 },
    titleB: { x: 108, y: 76 },
    titleSize: { width: 452, height: 30 },
    previewA: { x: 130, y: 183, width: 300, height: 424 },
    previewB: { x: 0, y: 28, width: 92, height: 130 },
  },
};
const geo = GEOMETRIES['iPhone 12 · one-line title'];
const samples = (count = 1000) => Array.from({ length: count + 1 }, (_, i) => i / count);

describe('easing', () => {
  it('matches the CSS cubic-bezier endpoints and stays monotonic', () => {
    for (const ease of [easeSine, easeOut, easeDock]) {
      expect(ease(0)).toBe(0);
      expect(ease(1)).toBe(1);
      let previous = 0;
      for (const t of samples(200)) {
        expect(ease(t)).toBeGreaterThanOrEqual(previous - 1e-9);
        previous = ease(t);
      }
    }
    expect(easeSine(0.5)).toBeCloseTo(0.5, 5);
    expect(seg(0.1, 0.2, 0.4)).toBe(0);
    expect(seg(0.3, 0.2, 0.4)).toBeCloseTo(0.5);
    expect(seg(0.9, 0.2, 0.4)).toBe(1);
  });

  it('maps scroll to progress over the morph distance', () => {
    expect(MORPH_DISTANCE).toBe(440);
    expect(morphProgress(-20)).toBe(0);
    expect(morphProgress(220)).toBe(0.5);
    expect(morphProgress(900)).toBe(1);
  });
});

describe('scroll-linked morph pose', () => {
  it('is a pure function of p, so scrolling up exactly reverses scrolling down', () => {
    const down = samples(50).map((p) => morphPose(p, geo));
    const up = samples(50)
      .reverse()
      .map((p) => morphPose(p, geo))
      .reverse();
    expect(up).toEqual(down);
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

  it('moves the title on a straight, monotonic line, arriving early', () => {
    let previous = { x: 0, y: 0 };
    for (const p of samples(200)) {
      const { title } = morphPose(p, geo);
      const tx = title.x / (geo.titleB.x - geo.titleA.x);
      const ty = title.y / (geo.titleB.y - geo.titleA.y);
      expect(tx).toBeCloseTo(ty, 9);
      expect(title.x).toBeGreaterThanOrEqual(previous.x);
      expect(title.y).toBeGreaterThanOrEqual(previous.y);
      previous = title;
    }
    const half = morphPose(0.5, geo).title.x / (geo.titleB.x - geo.titleA.x);
    expect(half).toBeCloseTo(0.875, 2);
  });

  it('bows the preview 24px down mid-scroll and leads with scale', () => {
    const mid = morphPose(0.5, geo).preview;
    const straightY = (geo.previewB.y - geo.previewA.y) * 0.125;
    expect(mid.y - straightY).toBeCloseTo(24, 5);
    const slotScale = geo.previewB.width / geo.previewA.width;
    expect(mid.scale - slotScale).toBeLessThan((1 - slotScale) * 0.1);
  });

  it.each(Object.entries(GEOMETRIES))(
    'keeps the title and preview at least 8px apart at every p (%s)',
    (_, geometry) => {
      for (const p of samples(2000)) {
        const pose = morphPose(p, geometry);
        expect(boxGap(titleBoxAt(pose, geometry), previewBoxAt(pose, geometry))).toBeGreaterThan(8);
      }
    },
  );

  it('fades options continuously over their ranges, never in one step', () => {
    let previous = morphPose(0, geo);
    for (const p of samples(1000).slice(1)) {
      const pose = morphPose(p, geo);
      for (let i = 0; i < LAYOUT_CARD_COUNT; i++) {
        expect(Math.abs(pose.cards[i].opacity - previous.cards[i].opacity)).toBeLessThan(0.02);
      }
      for (let i = 0; i < SETTINGS_ROW_COUNT; i++) {
        expect(Math.abs(pose.rows[i].opacity - previous.rows[i].opacity)).toBeLessThan(0.02);
      }
      expect(Math.abs(pose.panel - previous.panel)).toBeLessThan(0.02);
      previous = pose;
    }
    for (let i = 0; i < LAYOUT_CARD_COUNT; i++) {
      const start = morphPose(0.3 + 0.06 * i, geo).cards[i];
      const end = morphPose(0.66 + 0.06 * i + 1e-9, geo).cards[i];
      expect(start.opacity).toBeCloseTo(0, 6);
      expect(start.y).toBeCloseTo(16, 6);
      expect(end.opacity).toBeCloseTo(1, 6);
      expect(end.y).toBeCloseTo(0, 6);
    }
    for (let i = 0; i < SETTINGS_ROW_COUNT; i++) {
      expect(morphPose(0.52 + ROW_STAGGER * i, geo).rows[i].opacity).toBeCloseTo(0, 6);
      // The last row's range ends at p = 1.04, so at rest it is within a rounding error of opaque.
      const end = Math.min(1, 0.84 + ROW_STAGGER * i + 1e-9);
      expect(morphPose(end, geo).rows[i].opacity).toBeCloseTo(1, 3);
    }
    expect(morphPose(0.5, geo).panel).toBe(0);
    expect(morphPose(0.8, geo).panel).toBe(1);
    expect(morphPose(0.22, geo).aChrome).toBe(0);
  });

  it('keeps at least 16px under the title in both resting layouts', () => {
    expect(EXPORT_TITLE_GAP).toBeGreaterThanOrEqual(16);
  });
});

describe('reduced motion', () => {
  it('swaps A ↔ B at p = 0.5 with a fade and no travel or scale', () => {
    for (const p of samples(100)) {
      const pose = morphPose(p, geo, true);
      const expected = morphPose(p < 0.5 ? 0 : 1, geo);
      expect(pose.title).toEqual(expected.title);
      expect(pose.preview).toEqual(expected.preview);
      expect(pose.stage).toBeCloseTo(Math.abs(2 * p - 1), 9);
    }
    expect(morphPose(0.49, geo, true).aChrome).toBe(1);
    expect(morphPose(0.5, geo, true).aChrome).toBe(0);
    expect(morphPose(0.5, geo, true).stage).toBe(0);
  });
});

describe('idle snap', () => {
  it('settles by direction with the agreed thresholds', () => {
    expect(snapTarget(0.29, 'down')).toBe(0);
    expect(snapTarget(0.3, 'down')).toBe(1);
    expect(snapTarget(0.7, 'up')).toBe(0);
    expect(snapTarget(0.71, 'up')).toBe(1);
  });

  it('maps progress onto a timeline that may run past the morph', () => {
    expect(timelineOffset(1, MORPH_DISTANCE)).toBe(1);
    expect(timelineOffset(0.5, MORPH_DISTANCE * 2)).toBeCloseTo(0.25);
    expect(timelineOffset(1, MORPH_DISTANCE * 2)).toBeCloseTo(0.5);
    expect(timelineOffset(1, 0)).toBe(1);
  });

  it('samples the timeline densely, with a hard edge for the reduced-motion swap', () => {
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
