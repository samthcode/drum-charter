/*
 * A media element says where it is in steps: some browsers move `currentTime` only every few
 * dozen milliseconds, and YouTube's player reports a few times a second. Drawn as it is, a tape
 * would stutter. This clock runs on `performance.now()` instead and leans gently towards what the
 * media says, so it moves every frame, never backwards, and never drifts away.
 */

/** Seconds over which a small error is worked off. */
const SETTLE = 0.6;
/** The most the clock may speed up or slow down to work it off. */
const MAX_LEAN = 0.05;
/** Further out than this, the media really is somewhere else. */
export const SNAP = 0.35;
/** How long after a seek the media may go on reporting where it was. */
export const SEEK_WAIT = 1500;

export type SmoothClock = ReturnType<typeof createSmoothClock>;

export function createSmoothClock() {
  let position = 0;
  let at = 0;
  let rate = 1;
  let running = false;
  /** Seconds still to work off. */
  let error = 0;
  let reported: number | null = null;
  let sought: { to: number; until: number } | null = null;

  function advance(now: number) {
    const dt = (now - at) / 1000;
    if (dt <= 0) return;
    at = now;
    if (!running) return;
    const step = dt * rate;
    const lean = Math.max(
      -step * MAX_LEAN,
      Math.min(step * MAX_LEAN, error * (1 - Math.exp(-dt / SETTLE))),
    );
    position += step + lean;
    error -= lean;
  }

  return {
    /** Where the media is at `now`. Reading an earlier moment looks back without moving the clock. */
    read(now: number) {
      advance(now);
      return running && now < at ? position + ((now - at) / 1000) * rate : position;
    },
    /**
     * What the media says of itself. The same answer twice is a step not yet taken: not news.
     * Returns whether it turned out to be somewhere else, and the clock jumped there.
     */
    observe(time: number, now: number): boolean {
      if (!running || time === reported) return false;
      advance(now);
      const out = time - position;
      const jumped = Math.abs(out) > SNAP;
      // Wait for a report near the moving playhead. A stale report must not undo a
      // short skip, even when playing faster than normal.
      if (sought && now < sought.until && jumped) return false;
      sought = null;
      reported = time;
      if (jumped) position = time;
      error = jumped ? 0 : out;
      return jumped;
    },
    start(time: number, now: number) {
      advance(now);
      // A late buffering event may have let the clock run ahead. On restart either
      // the original seek target or the moving playhead can be a valid report.
      const lagging =
        sought &&
        now < sought.until &&
        Math.abs(time - sought.to) > SNAP &&
        Math.abs(time - position) > SNAP;
      const from = lagging ? sought!.to : time;
      // Started from about where it stands, it carries on without a jump.
      const near = Math.abs(from - position) <= SNAP;
      error = near ? from - position : 0;
      if (!near) position = from;
      at = now;
      reported = null;
      running = true;
    },
    stop(now: number) {
      advance(now);
      at = Math.max(at, now);
      running = false;
      error = 0;
    },
    seek(time: number, now: number) {
      advance(now);
      at = Math.max(at, now);
      position = time;
      error = 0;
      reported = null;
      sought = { to: time, until: now + SEEK_WAIT };
    },
    setRate(next: number, now: number) {
      advance(now);
      rate = next;
    },
  };
}
