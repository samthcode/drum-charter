/** Shared motion curves, durations, spring solver, and gesture thresholds matching workspace.css tokens. */
export const MOTION_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
export const MOTION_SPRING = 'cubic-bezier(0.22, 1.28, 0.36, 1)';
export const MOTION_EXIT = 'cubic-bezier(0.4, 0, 1, 1)';

export const DUR_INSTANT = 120;
export const DUR_FAST = 180;
export const DUR_MED = 240;
export const DUR_DOCK = 280;
export const DUR_SLOW = 320;
export const DUR_GIG = 360;

export type SpringConfig = {
  /** Spring stiffness (k), mass = 1. */
  k: number;
  /** Spring damping (c), mass = 1. */
  c: number;
};

/**
 * Approved B2 · Balanced spring parameters (mass = 1).
 * ζ = c / (2 * Math.sqrt(k)): ≈ 0.75 (open), ≈ 0.85 (close), ≈ 0.96 (pill settle).
 * The open spring is stiff and a little under-damped: it overshoots by a few
 * pixels and comes straight back, instead of creeping the last pixel in.
 */
export const B2_SPRINGS = {
  open: { k: 520, c: 34 },
  openRadius: { k: 520, c: 37 },
  close: { k: 400, c: 34 },
  snap: { k: 360, c: 30 },
  land: { k: 520, c: 42, v: -90 },
  pill: { from: 1.012, k: 520, c: 44 },
} as const;

export const SAVE_FLASH_MS = 140;

/** Swipe-down-to-close thresholds for PillSheet (B2). */
export const SHEET_CLOSE_DISTANCE_RATIO = 0.3;
export const SHEET_CLOSE_VELOCITY_PX_MS = 0.5;

/** A2 · Soft peek page transition constants. */
export const PAGE_SLIDE_IN_MS = 340;
export const PAGE_SLIDE_OUT_MS = 300;
export const PAGE_SLIDE_SNAP_MS = 240;
export const PAGE_SLIDE_FROM_RATIO = 0.48;
export const PAGE_PARALLAX_RATIO = -0.12;
export const PAGE_DIM_OPACITY = 0.18;
export const PAGE_OUTGOING_MIN_OPACITY = 0.78;
export const EDGE_SWIPE_ZONE_PX = 28;
export const EDGE_SWIPE_COMPLETE_RATIO = 0.35;
export const EDGE_SWIPE_VELOCITY_PX_MS = 0.4;

export function prefersReducedMotion(): boolean {
  if (typeof document !== 'undefined' && document.documentElement.dataset.motion === 'reduced') {
    return true;
  }
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export type SpringState = {
  value: number;
  velocity: number;
  done: boolean;
};

/**
 * Advance a mass = 1 damped spring (`force = -k * (x - target) - c * velocity`) by `dtSeconds`.
 * Uses fixed sub-stepping (≤ 1/120 s) for unconditional stability on frame drops.
 * Settles once within `precision` of the target and slower than `30 × precision` per
 * second, so the tail never crawls through sub-pixel steps that phones draw as blocky
 * one-device-pixel jumps.
 */
export function stepSpring(
  value: number,
  target: number,
  velocity: number,
  config: SpringConfig,
  dtSeconds: number,
  precision = 0.2,
): SpringState {
  const clampedDt = Math.min(Math.max(dtSeconds, 0), 0.05);
  const maxStep = 1 / 120;
  let remaining = clampedDt;
  let x = value;
  let v = velocity;

  while (remaining > 0) {
    const step = Math.min(remaining, maxStep);
    const force = -config.k * (x - target) - config.c * v;
    v += force * step;
    x += v * step;
    remaining -= step;
  }

  const velocityPrecision = precision * 30;
  if (Math.abs(x - target) <= precision && Math.abs(v) <= velocityPrecision) {
    return { value: target, velocity: 0, done: true };
  }
  return { value: x, velocity: v, done: false };
}

/**
 * Run a single-value mass = 1 spring over requestAnimationFrame.
 * Under reduced motion, jumps straight to `to` without scheduling any frames.
 */
export function runSpring({
  from,
  to,
  velocity = 0,
  config,
  precision = 0.2,
  onUpdate,
  onComplete,
}: {
  from: number;
  to: number;
  velocity?: number;
  config: SpringConfig;
  precision?: number;
  onUpdate: (value: number, velocity: number) => void;
  onComplete?: () => void;
}): { cancel: () => void } {
  if (prefersReducedMotion() || typeof requestAnimationFrame !== 'function') {
    onUpdate(to, 0);
    onComplete?.();
    return { cancel: () => {} };
  }

  let value = from;
  let vel = velocity;
  let lastTime = performance.now();
  let frame = 0;
  let cancelled = false;

  const tick = (now: number) => {
    if (cancelled) return;
    const dt = (now - lastTime) / 1000;
    lastTime = now;
    const next = stepSpring(value, to, vel, config, dt, precision);
    value = next.value;
    vel = next.velocity;
    onUpdate(value, vel);
    if (next.done) {
      frame = 0;
      onComplete?.();
      return;
    }
    frame = requestAnimationFrame(tick);
  };

  frame = requestAnimationFrame(tick);
  return {
    cancel: () => {
      if (cancelled) return;
      cancelled = true;
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
    },
  };
}

/**
 * Decide whether releasing a vertical drag on a PillSheet should close it.
 * Closes past 30% of sheet height or when downward velocity exceeds 0.5 px/ms.
 * Upward drags (`deltaY <= 0`) never close.
 */
export function shouldCloseSheetOnSwipe({
  deltaY,
  velocityY,
  sheetHeight,
}: {
  deltaY: number;
  velocityY: number;
  sheetHeight: number;
}): boolean {
  if (deltaY <= 0 || sheetHeight <= 0) return false;
  return (
    deltaY > sheetHeight * SHEET_CLOSE_DISTANCE_RATIO || velocityY > SHEET_CLOSE_VELOCITY_PX_MS
  );
}

/**
 * Gentle upward rubber-band resistance for PillSheet drags above its resting height.
 * Returns a non-positive offset in px (capped at -18 px).
 */
export function rubberBandUpward(deltaY: number): number {
  if (deltaY >= 0) return 0;
  const distance = Math.abs(deltaY);
  return -Math.min(18, distance * 0.18);
}

/**
 * Map an edge-swipe horizontal distance to normalized progress [0, 1] across the A2 48% travel.
 */
export function edgeSwipeProgress(deltaX: number, viewportWidth: number): number {
  if (deltaX <= 0 || viewportWidth <= 0) return 0;
  const maxTravel = viewportWidth * PAGE_SLIDE_FROM_RATIO;
  if (maxTravel <= 0) return 0;
  return Math.min(1, deltaX / maxTravel);
}

/**
 * Decide whether releasing an interactive edge-swipe back should complete the pop.
 * Finishes past 35% of the 48% travel or faster than 0.4 px/ms.
 */
export function shouldFinishEdgeSwipeBack({
  deltaX,
  velocityX,
  viewportWidth,
}: {
  deltaX: number;
  velocityX: number;
  viewportWidth: number;
}): boolean {
  if (deltaX <= 0 || viewportWidth <= 0) return false;
  const progress = edgeSwipeProgress(deltaX, viewportWidth);
  return progress > EDGE_SWIPE_COMPLETE_RATIO || velocityX > EDGE_SWIPE_VELOCITY_PX_MS;
}
