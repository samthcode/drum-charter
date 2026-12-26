import { clamp, type Range } from './sync';

// Eight minutes of stereo at 48 kHz is ~176 MiB before the file and analysis working set.
// Never start a full decode for an unbounded recording.
const MAX_SECONDS = 8 * 60;
const SAMPLE_RATE = 48_000;

export async function prepareBuffer(file: Blob, duration: number, signal: AbortSignal) {
  if (!(duration > 0 && duration <= MAX_SECONDS) || typeof OfflineAudioContext === 'undefined')
    return null;
  try {
    const bytes = await file.arrayBuffer();
    if (signal.aborted) return null;
    const decoder = new OfflineAudioContext(2, 1, SAMPLE_RATE);
    const buffer = await decoder.decodeAudioData(bytes);
    return buffer.length * buffer.numberOfChannels <= SAMPLE_RATE * MAX_SECONDS * 2 ? buffer : null;
  } catch {
    // Some formats play in a media element but cannot be decoded by Web Audio.
    return null;
  }
}

/** A single uninterrupted run. The render thread owns both the turn and the exit. */
export function startBuffer(
  context: AudioContext,
  buffer: AudioBuffer,
  from: number,
  range: Range | null,
  ended: () => void,
) {
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(context.destination);
  let loop: Range | null = null;
  let origin = context.currentTime - from;
  const elapsed = () => context.currentTime - origin;
  const fold = (t: number) =>
    loop && t >= loop.end ? loop.start + ((t - loop.end) % (loop.end - loop.start)) : t;
  const time = () => fold(elapsed());

  // currentTime advances in render blocks. Interpolate between them for drawing only. Bound
  // the estimate to the audio clock, even after a stall, and never run past an unheard turn.
  let drawn = from;
  let last = performance.now();
  function read(now: number) {
    const audio = elapsed();
    const next = drawn + Math.max(0, now - last) / 1000;
    last = Math.max(last, now);
    drawn = Math.max(drawn, clamp(next, audio - 0.02, audio));
    return fold(drawn);
  }

  function setLoop(next: Range | null) {
    const at = context.currentTime;
    const here = fold(at - origin);
    const end = Math.min(next?.end ?? 0, buffer.duration);
    const valid = next && here < end && next.start < end ? { start: next.start, end } : null;
    if (valid?.start === loop?.start && valid?.end === loop?.end) return;
    // Rebase after any number of laps without stopping or replacing the source.
    origin = at - here;
    drawn = here;
    last = performance.now();
    loop = valid;
    if (loop) {
      source.loopStart = loop.start;
      source.loopEnd = loop.end;
    }
    source.loop = !!loop;
  }
  setLoop(range);
  source.onended = ended;
  source.start(0, from);
  return {
    from,
    read,
    time,
    setLoop,
    /** Unwrapped time lets the click schedule across a turn before it happens. */
    progress: () => ({ time: elapsed(), origin, loop }),
    stop() {
      source.onended = null;
      source.stop();
      source.disconnect();
    },
  };
}
export type BufferPlayback = ReturnType<typeof startBuffer>;
