/* Made-up recordings for tests: nothing here is anybody's music. */

export const RATE = 22_050;

/** The same noise every run. */
export function noise(seed = 1) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 0x80000000 - 1;
  };
}

type Beat = { bpm: number; seconds: number; lead?: number; tail?: number; offbeats?: boolean };

/** A kick on one and three, a snare on two and four, and hats, over a quiet floor. */
export function drumTrack({ bpm, seconds, lead = 0, tail = 0, offbeats = true }: Beat) {
  const samples = new Float32Array(Math.round((lead + seconds + tail) * RATE));
  const hiss = noise(7);
  const beat = 60 / bpm;
  const hit = (time: number, length: number, sound: (t: number) => number) => {
    const from = Math.round((lead + time) * RATE);
    for (let i = 0; i < length * RATE && from + i < samples.length; i++)
      samples[from + i] += sound(i / RATE);
  };
  for (let i = 0; i * beat < seconds - 0.2; i++) {
    if (i % 2 === 0)
      hit(i * beat, 0.16, (t) => 0.8 * Math.sin(2 * Math.PI * 60 * t) * Math.exp(-t * 22));
    else hit(i * beat, 0.14, (t) => 0.5 * hiss() * Math.exp(-t * 30));
    hit(i * beat, 0.04, (t) => 0.18 * hiss() * Math.exp(-t * 90));
    if (offbeats) hit((i + 0.5) * beat, 0.04, (t) => 0.12 * hiss() * Math.exp(-t * 90));
  }
  return samples;
}

/** Steady noise at each level for its number of seconds. */
export function levels(...parts: [amplitude: number, seconds: number][]) {
  const hiss = noise(3);
  const total = parts.reduce((sum, [, seconds]) => sum + seconds, 0);
  const samples = new Float32Array(Math.round(total * RATE));
  let at = 0;
  for (const [amplitude, seconds] of parts) {
    const end = Math.min(samples.length, at + Math.round(seconds * RATE));
    for (; at < end; at++) samples[at] = hiss() * amplitude;
  }
  return samples;
}
