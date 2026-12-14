/**
 * Physics and lighting calculations for the interactive full-screen cover art
 * fidget preview (R2·1 Endless Foil Sleeve).
 *
 * Frame-rate independent (normalised to a 60Hz tick) so 60Hz and 120Hz
 * displays share the same low-friction flick spin, tap-to-catch, and
 * magnet-snap settle feel.
 */

export interface FidgetState {
  /** Pitch in degrees (tilts top/bottom toward the viewer). */
  rx: number;
  /** Yaw in degrees (unbounded; 0 / ±360 is front, ±180 is back). */
  ry: number;
  /** Pitch angular velocity (deg per 60Hz tick). */
  vx: number;
  /** Yaw angular velocity (deg per 60Hz tick). */
  vy: number;
  /** True when smoothly springing onto `snapTarget`. */
  snapping: boolean;
  /** Target yaw (always a multiple of 180°) when `snapping` is true. */
  snapTarget: number;
}

export interface FoilLighting {
  /** Horizontal specular / foil hotspot (0–100%). */
  gx: number;
  /** Vertical specular / foil hotspot (0–100%). */
  gy: number;
  /** Foil sheen gradient angle in degrees. */
  foilAngle: number;
  /** Foil sheen opacity (0–1). */
  foilOpacity: number;
}

export const FIDGET_FRICTION = 0.992;
export const FIDGET_SNAP_THRESHOLD = 1.1;
export const FIDGET_MAX_PITCH = 24;
export const FIDGET_MAX_SPIN_VELOCITY = 48;
export const FIDGET_TAP_SLOP_PX = 6;
/** Sliding window (ms) used to compute frame-rate-independent flick release velocity. */
export const FIDGET_VELOCITY_WINDOW_MS = 80;

export interface DragSample {
  dx: number;
  time: number;
}

/**
 * Compute horizontal release velocity in deg per 60Hz tick from recent pointermove samples.
 * Normalising over elapsed time ensures 60Hz and 120Hz/144Hz screens impart the same spin,
 * and pausing longer than `FIDGET_VELOCITY_WINDOW_MS` before release yields 0.
 */
export function releaseVelocityFromSamples(samples: readonly DragSample[], now: number): number {
  const cutoff = now - FIDGET_VELOCITY_WINDOW_MS;
  let totalDx = 0;
  let firstTime = -1;
  let lastTime = -1;
  for (const sample of samples) {
    if (sample.time < cutoff) continue;
    totalDx += sample.dx;
    if (firstTime === -1) firstTime = sample.time;
    lastTime = sample.time;
  }
  if (firstTime === -1) return 0;
  // Use at least one 60Hz frame (16.667ms) as the denominator so a single fast sample still flicks.
  const spanMs = Math.max(16.667, now - firstTime, lastTime - firstTime);
  const pxPer60HzFrame = (totalDx / spanMs) * 16.667;
  return pxPer60HzFrame * 1.25;
}

export function createFidgetState(): FidgetState {
  return {
    rx: 0,
    ry: 0,
    vx: 0,
    vy: 0,
    snapping: false,
    snapTarget: 0,
  };
}

/** Nearest multiple of 180° (front or back face). */
export function nearestFaceAngle(ry: number): number {
  return Math.round(ry / 180) * 180;
}

/** Whether the back (liner-note) face is currently turned toward the viewer. */
export function isShowingBack(ry: number): boolean {
  const norm = ((ry % 360) + 360) % 360;
  return norm > 90 && norm < 270;
}

/** Apply pointer drag delta while the user holds the cover. */
export function applyDrag(state: FidgetState, dx: number, dy: number): FidgetState {
  const vy = dx * 1.25;
  const vx = -dy * 0.62;
  const rx = Math.max(-FIDGET_MAX_PITCH, Math.min(FIDGET_MAX_PITCH, state.rx + vx));
  return {
    ...state,
    rx,
    ry: state.ry + dx * 0.95,
    vx,
    vy,
    snapping: false,
  };
}

/**
 * Resolve pointer release:
 * - Tap while spinning: catch/stop and magnet-snap square to the nearest face.
 * - Tap while still: flip cleanly 180° to the opposite face.
 * - Fast flick: impart amplified low-friction momentum (stacking onto an existing
 *   spin in the same direction so repeated flicks keep it whipping).
 * - Slow release: magnet-snap square to the nearest face.
 */
export function applyRelease(
  state: FidgetState,
  {
    totalMove,
    wasSpinning,
    carryVy = 0,
    releaseVy = state.vy,
    cancelled = false,
  }: {
    totalMove: number;
    wasSpinning: boolean;
    carryVy?: number;
    releaseVy?: number;
    cancelled?: boolean;
  },
): FidgetState {
  if (cancelled) {
    return {
      ...state,
      vy: 0,
      snapping: true,
      snapTarget: nearestFaceAngle(state.ry),
    };
  }

  if (totalMove < FIDGET_TAP_SLOP_PX) {
    if (wasSpinning) {
      return {
        ...state,
        vy: 0,
        snapping: true,
        snapTarget: nearestFaceAngle(state.ry),
      };
    }
    return triggerFlip(state);
  }

  if (Math.abs(releaseVy) > 3) {
    const sameDir = Math.sign(carryVy) === Math.sign(releaseVy) && Math.abs(carryVy) > 2;
    const boost = sameDir ? carryVy * 0.75 : 0;
    const nextVy = Math.max(
      -FIDGET_MAX_SPIN_VELOCITY,
      Math.min(FIDGET_MAX_SPIN_VELOCITY, boost + releaseVy * 1.4),
    );
    return {
      ...state,
      vy: nextVy,
      snapping: false,
    };
  }

  return {
    ...state,
    vy: 0,
    snapping: true,
    snapTarget: nearestFaceAngle(state.ry),
  };
}

/** Cleanly flip 180° to the opposite face (tap while still, Flip button, or keyboard). */
export function triggerFlip(state: FidgetState): FidgetState {
  const base = state.snapping ? state.snapTarget : nearestFaceAngle(state.ry);
  const dir = Math.sign(state.vy) || 1;
  return {
    ...state,
    snapping: true,
    snapTarget: base + 180 * dir,
    vy: dir * Math.max(6, Math.min(10, Math.abs(state.vy))),
  };
}

/**
 * Advance one animation step. `dtMs` is elapsed time since the previous frame.
 * Returns `settled: true` when the cover is completely at rest so the animation
 * loop can stop until the next interaction.
 */
export function stepFidget(
  state: FidgetState,
  dtMs: number,
): { state: FidgetState; settled: boolean } {
  // Clamp dt so backgrounded tabs never cause a physics jump.
  const dt = Math.min(2.5, Math.max(0.25, dtMs / 16.667));
  let { rx, ry, vx, vy, snapping, snapTarget } = state;

  if (snapping) {
    vy += (snapTarget - ry) * 0.11 * dt;
    vy *= Math.pow(0.66, dt);
    ry += vy * dt;
    if (Math.abs(snapTarget - ry) < 0.08 && Math.abs(vy) < 0.08) {
      ry = snapTarget;
      vy = 0;
      snapping = false;
    }
  } else if (Math.abs(vy) > 0) {
    ry += vy * dt;
    vy *= Math.pow(FIDGET_FRICTION, dt);
    if (Math.abs(vy) < FIDGET_SNAP_THRESHOLD) {
      snapTarget = nearestFaceAngle(ry);
      snapping = true;
    }
  }

  // Pitch relaxes gently back toward flat (0°).
  if (Math.abs(rx) > 0.04 || Math.abs(vx) > 0.04) {
    vx += (0 - rx) * 0.08 * dt;
    vx *= Math.pow(0.82, dt);
    rx += vx * dt;
    if (Math.abs(rx) < 0.04 && Math.abs(vx) < 0.04) {
      rx = 0;
      vx = 0;
    }
  }

  const settled = !snapping && vy === 0 && rx === 0 && vx === 0;
  return {
    state: { rx, ry, vx, vy, snapping, snapTarget },
    settled,
  };
}

/** Derive specular glare and iridescent foil coordinates from the current pose. */
export function foilLighting(rx: number, ry: number, vy: number): FoilLighting {
  const radY = (ry * Math.PI) / 180;
  const radX = (rx * Math.PI) / 180;
  const gx = 50 + Math.sin(radY) * 58;
  const gy = 50 - Math.sin(radX) * 58;
  const foilAngle = 118 + ry * 0.7 + rx * 0.6;
  const speedBoost = Math.min(0.45, Math.abs(vy) / 28);
  const tiltBoost = Math.min(0.38, (Math.abs(rx) + Math.abs(Math.sin(radY) * 28)) / 30);
  const foilOpacity = 0.14 + Math.max(speedBoost, tiltBoost);
  return { gx, gy, foilAngle, foilOpacity };
}
