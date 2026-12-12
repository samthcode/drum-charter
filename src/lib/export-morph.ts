/**
 * Scroll-linked "Wildcard · Deal-out" morph for the export page (#47).
 *
 * Every visual value is a pure function of scroll progress `p`, so scrolling up is an exact
 * reverse of scrolling down. Geometry is measured by the page (on load, resize and content
 * change) and passed in; nothing here reads layout.
 */

/** Scroll distance (px) over which the page morphs from layout A to layout B. */
export const MORPH_DISTANCE = 440;
/** Scrolling counts as stopped this long after the last scroll event. */
export const SNAP_IDLE_MS = 300;
/** Minimum space under the title block in both resting layouts (spec: at least 16px). */
export const EXPORT_TITLE_GAP = 20;
/** Number of layout cards and settings rows that fade in during the morph. */
export const LAYOUT_CARD_COUNT = 3;
export const SETTINGS_ROW_COUNT = 6;
/** Delay between one settings row and the next fading in. */
export const ROW_STAGGER = 0.04;

export type Ease = (t: number) => number;

export const clamp01 = (value: number) => (value <= 0 ? 0 : value >= 1 ? 1 : value);

/** CSS-compatible cubic-bezier timing function (Newton iterations with bisection fallback). */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): Ease {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sampleX = (t: number) => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t: number) => ((ay * t + by) * t + cy) * t;
  const slopeX = (t: number) => (3 * ax * t + 2 * bx) * t + cx;
  return (input: number) => {
    const x = clamp01(input);
    if (x === 0 || x === 1) return x;
    let t = x;
    for (let i = 0; i < 8; i++) {
      const error = sampleX(t) - x;
      if (Math.abs(error) < 1e-7) return sampleY(t);
      const slope = slopeX(t);
      if (Math.abs(slope) < 1e-6) break;
      t -= error / slope;
    }
    let lo = 0;
    let hi = 1;
    t = x;
    for (let i = 0; i < 30; i++) {
      const value = sampleX(t);
      if (Math.abs(value - x) < 1e-7) break;
      if (value < x) lo = t;
      else hi = t;
      t = (lo + hi) / 2;
    }
    return sampleY(t);
  };
}

export const easeSine = cubicBezier(0.37, 0, 0.63, 1);
export const easeOut = cubicBezier(0.22, 1, 0.36, 1);
export const easeDock = cubicBezier(0.32, 0.72, 0, 1);
const linear: Ease = (t) => t;

/** `ease(clamp((p - a) / (b - a)))`. */
export function seg(p: number, a: number, b: number, ease: Ease = linear): number {
  return ease(clamp01((p - a) / (b - a)));
}

export function morphProgress(scrollTop: number, distance = MORPH_DISTANCE): number {
  return clamp01(scrollTop / distance);
}

export type Point = { x: number; y: number };
export type Box = Point & { width: number; height: number };

/** Resting positions measured from the page (stage coordinates, untransformed). */
export type MorphGeometry = {
  /** Title block top-left in layout A and layout B, plus its (shared) size. */
  titleA: Point;
  titleB: Point;
  titleSize: { width: number; height: number };
  /** Large preview in layout A and the thumbnail slot in layout B. */
  previewA: Box;
  previewB: Box;
};

export type FadeIn = { opacity: number; y: number };

export type MorphPose = {
  /** Title translation from its A position. */
  title: Point;
  /** Preview translation (of its top-left) from its A position, and its scale. */
  preview: Point & { scale: number };
  /** A-only chrome: format segment, page dots, chips and the short labels. */
  aChrome: number;
  /** B's longer header labels. */
  bLabels: number;
  /** Whole-stage opacity (only dips under reduced motion). */
  stage: number;
  /** Settings panel frame. */
  panel: number;
  /** Layout cards: fade + rise, plus how much of the deal-out is still to travel (1 → 0). */
  cards: (FadeIn & { deal: number })[];
  rows: FadeIn[];
};

const BOW_PX = 24;
const FADE_RISE_PX = 16;

function fadeIn(p: number, a: number, b: number): FadeIn {
  const t = seg(p, a, b, easeOut);
  return { opacity: t, y: FADE_RISE_PX * (1 - t) };
}

function poseAt(p: number, geo: MorphGeometry, travel: boolean): MorphPose {
  const e = seg(p, 0, 1, easeSine);
  const ease3 = 1 - (1 - e) ** 3;
  const dTitle = { x: geo.titleB.x - geo.titleA.x, y: geo.titleB.y - geo.titleA.y };
  const dPreview = { x: geo.previewB.x - geo.previewA.x, y: geo.previewB.y - geo.previewA.y };
  const slotScale = geo.previewA.width > 0 ? geo.previewB.width / geo.previewA.width : 1;
  const scaleT = 1 - (1 - e) ** 4;
  const bow = travel ? BOW_PX * 4 * e * (1 - e) : 0;
  return {
    // Straight line: x and y share one eased parameter.
    title: { x: dTitle.x * ease3, y: dTitle.y * ease3 },
    // Gentle C-curve: x leads, y trails, with a mid-scroll bow down and away from the title.
    preview: {
      x: dPreview.x * ease3,
      y: dPreview.y * e ** 3 + bow,
      scale: 1 + (slotScale - 1) * scaleT,
    },
    aChrome: 1 - seg(p, 0, 0.22),
    bLabels: seg(p, 0.4, 0.75),
    stage: 1,
    panel: seg(p, 0.5, 0.8),
    cards: Array.from({ length: LAYOUT_CARD_COUNT }, (_, i) => ({
      ...fadeIn(p, 0.3 + 0.06 * i, 0.66 + 0.06 * i),
      deal: 1 - seg(p, 0.22, 0.9, easeDock),
    })),
    rows: Array.from({ length: SETTINGS_ROW_COUNT }, (_, i) =>
      fadeIn(p, 0.52 + ROW_STAGGER * i, 0.84 + ROW_STAGGER * i),
    ),
  };
}

/**
 * Pose for progress `p`. Under reduced motion there is no travel or scale: the pose swaps
 * A ↔ B at p = 0.5 while the stage fades through `|2p - 1|`.
 */
export function morphPose(p: number, geo: MorphGeometry, reduced = false): MorphPose {
  const progress = clamp01(p);
  if (!reduced) return poseAt(progress, geo, true);
  const pose = poseAt(progress >= 0.5 ? 1 : 0, geo, false);
  return { ...pose, stage: Math.abs(2 * progress - 1) };
}

/** Where an idle snap settles, given the last scroll direction. */
export function snapTarget(p: number, direction: 'up' | 'down'): 0 | 1 {
  if (direction === 'down') return p >= 0.3 ? 1 : 0;
  return p <= 0.7 ? 0 : 1;
}

/**
 * Progress values to sample for a scroll-driven timeline. Linear interpolation between this
 * many samples tracks every curve to well under a pixel; reduced motion gets a hard edge at
 * p = 0.5 so its swap stays a swap.
 */
export function morphSamples(reduced: boolean, steps = 60): number[] {
  const samples = Array.from({ length: steps + 1 }, (_, i) => i / steps);
  if (!reduced) return samples;
  return [...samples.filter((p) => p < 0.5), 0.5 - 1e-4, ...samples.filter((p) => p >= 0.5)];
}

/**
 * Where progress `p` sits on a timeline that spans the whole scroll range (0–1). The morph
 * uses the first `distance` pixels; anything past it (a tall settings list) scrolls normally.
 */
export function timelineOffset(p: number, maxScroll: number, distance = MORPH_DISTANCE): number {
  if (maxScroll <= 0) return clamp01(p);
  return Math.min(1, (clamp01(p) * distance) / maxScroll);
}

/** Translate + scale for the moving preview's on-screen box at a pose. */
export function previewBoxAt(pose: MorphPose, geo: MorphGeometry): Box {
  return {
    x: geo.previewA.x + pose.preview.x,
    y: geo.previewA.y + pose.preview.y,
    width: geo.previewA.width * pose.preview.scale,
    height: geo.previewA.height * pose.preview.scale,
  };
}

export function titleBoxAt(pose: MorphPose, geo: MorphGeometry): Box {
  return {
    x: geo.titleA.x + pose.title.x,
    y: geo.titleA.y + pose.title.y,
    ...geo.titleSize,
  };
}

/** Euclidean gap between two boxes; negative when they overlap. */
export function boxGap(a: Box, b: Box): number {
  const dx = Math.max(b.x - (a.x + a.width), a.x - (b.x + b.width));
  const dy = Math.max(b.y - (a.y + a.height), a.y - (b.y + b.height));
  if (dx < 0 && dy < 0) return Math.max(dx, dy);
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
}
