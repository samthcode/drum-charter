/** What is faded into what, and how far around its place each piece may be taken from. */
const WINDOW = 0.02;
const SEARCH = 0.015;
/** Every so many samples are compared first, then each one near the best of those. */
const COARSE = 6;

/**
 * Play samples slower or faster at their own pitch. Short overlapping pieces are laid out at their own speed, each
 * taken from close to where the music has got to, wherever it best carries on the piece before
 * (WSOLA, as Chrome does).
 */
export function createStretch(
  channels: readonly Float32Array[],
  sampleRate: number,
  rate: number,
  from: number,
) {
  const hop = Math.round((WINDOW * sampleRate) / 2);
  const reach = Math.round(SEARCH * sampleRate);
  const fade = Float32Array.from(
    { length: hop },
    (_, i) => 0.5 - 0.5 * Math.cos((Math.PI * i) / hop),
  );
  const start = Math.round(from * sampleRate);
  let made = 0;
  /** Where the piece before would carry on. */
  let next = start;

  const likeness = (a: number, b: number, step: number) => {
    let product = 0;
    let energy = 1e-9;
    // Every channel counts: a backing track may have only its click on one side.
    for (const samples of channels)
      for (let i = 0; i < hop; i += step) {
        const value = samples[b + i] ?? 0;
        product += (samples[a + i] ?? 0) * value;
        energy += value * value;
      }
    return product / Math.sqrt(energy);
  };
  function closest(ideal: number) {
    let best = ideal;
    let score = -Infinity;
    const look = (low: number, high: number, by: number, step: number) => {
      for (let at = Math.max(0, low); at <= high; at += by) {
        const found = likeness(next, at, step);
        if (found > score) [score, best] = [found, at];
      }
    };
    look(ideal - reach, ideal + reach, COARSE, COARSE);
    const near = best;
    score = -Infinity;
    look(near - COARSE, near + COARSE, 1, 2);
    return best;
  }

  return {
    /** The next `pieces` hundredths of a second, a channel at a time. */
    read(pieces: number): Float32Array<ArrayBuffer>[] {
      const out = channels.map(() => new Float32Array(pieces * hop));
      for (let piece = 0; piece < pieces; piece++, made++) {
        const taken = made ? closest(start + Math.round(made * hop * rate)) : start;
        channels.forEach((samples, channel) => {
          const to = out[channel];
          for (let i = 0; i < hop; i++)
            to[piece * hop + i] =
              (samples[next + i] ?? 0) * (1 - fade[i]) + (samples[taken + i] ?? 0) * fade[i];
        });
        next = taken + hop;
      }
      return out;
    },
    /** Whether the music has run out. */
    over: () => start + made * hop * rate >= channels[0].length,
  };
}
