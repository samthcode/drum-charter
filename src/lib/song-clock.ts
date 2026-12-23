/** Re-align audio time to the song clock when they drift further apart than this. */
const RESYNC = 0.02;
const offsets = new WeakMap<object, number>();

/** Audio time minus song time. It is fixed for each run of the clock, so beats do not jitter with
 * each reading, and shared, so everything that sounds under the song sounds together. */
export function songOffset(run: object, audio: AudioContext, elapsed: number): number {
  const fresh = audio.currentTime - elapsed;
  const kept = offsets.get(run);
  if (kept !== undefined && Math.abs(fresh - kept) <= RESYNC) return kept;
  offsets.set(run, fresh);
  return fresh;
}
