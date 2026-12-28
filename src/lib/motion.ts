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
  pill: { from: 1.012, k: 520, c: 44 },
} as const;

export const SAVE_FLASH_MS = 140;

/**
 * Approved R3·2 · Header holds (measured): one sheet morphing into the next. The old
 * content fades out while the height springs on B2 `open`; the new content fades in a
 * moment later. An unchanged title or subtitle stays where it is.
 */
export const SHEET_SWAP = {
  out: 160,
  outEase: 'cubic-bezier(0.33, 0, 0.67, 1)',
  inDelay: 110,
  in: 320,
  inEase: MOTION_EASE,
  /** How long a leaving sheet waits for the next one before closing into the pill. */
  claimWindow: 100,
  /** The least a replacing sheet's height spring travels, so a near-equal swap still bounces. */
  minSwing: 24,
  /** Critically damped spring that brings that aim back to the sheet's own height. */
  swing: { k: 600, c: 49 },
} as const;

/** A closing sheet: its content leaves first, then the dock returns as the surface lands. */
export const SHEET_LANDING = {
  /** Time (ms) the body and actions take to fade, and how far (px) the actions move. */
  contentOut: 100,
  contentShift: 8,
  /** How near (px) the surface is to the pill when the dock returns beneath it. */
  gap: 10,
  /** The surface's own fade (ms) over the returned dock. */
  fade: 120,
  ease: 'ease-out',
} as const;

/** Swipe-down-to-close thresholds for PillSheet (B2). */
export const SHEET_CLOSE_DISTANCE_RATIO = 0.3;
export const SHEET_CLOSE_VELOCITY_PX_MS = 0.5;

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
  /** A moving destination keeps the current velocity when content reflows. */
  to: number | (() => number);
  velocity?: number;
  config: SpringConfig;
  precision?: number;
  onUpdate: (value: number, velocity: number) => void;
  onComplete?: () => void;
}): { cancel: () => void } {
  if (prefersReducedMotion() || typeof requestAnimationFrame !== 'function') {
    onUpdate(typeof to === 'function' ? to() : to, 0);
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
    const target = typeof to === 'function' ? to() : to;
    const next = stepSpring(value, target, vel, config, dt, precision);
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
 * Tallest temporary height a PillSheet may reach during a spring overshoot while keeping
 * its top edge inside the visible viewport by at least `minTopGap`.
 */
export function sheetOvershootCeiling({
  restingMax,
  rectBottom,
  viewportTop = 0,
  minTopGap = 4,
}: {
  restingMax: number;
  rectBottom: number;
  viewportTop?: number;
  minTopGap?: number;
}): number {
  if (rectBottom <= 0) return restingMax;
  const headroom = Math.max(0, rectBottom - restingMax - viewportTop - minTopGap);
  return restingMax + headroom;
}
