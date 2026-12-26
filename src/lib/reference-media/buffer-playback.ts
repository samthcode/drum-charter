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
  const started = context.currentTime;
  let origin = started - from;
  const elapsed = () => context.currentTime - origin;
  const fold = (t: number, range = loop) =>
    range && t >= range.end ? range.start + ((t - range.end) % (range.end - range.start)) : t;
  const time = () => fold(elapsed());

  // currentTime advances in render blocks. Interpolate between them for drawing only. Bound
  // the estimate to the audio clock, even after a stall, and never run past an unheard turn.
  // Render time leads the speakers, especially on Bluetooth. A turn already in the
  // output queue must still be drawn even if Loop is released before we hear it.
  const queued: { until: number; origin: number; loop: Range }[] = [];
  let drawn = started;
  let last = performance.now();
  function read(now: number) {
    const latency = Math.min(0.35, context.outputLatency || context.baseLatency || 0);
    const audio = context.currentTime - latency;
    const next = drawn + Math.max(0, now - last) / 1000;
    last = Math.max(last, now);
    drawn = Math.max(drawn, clamp(next, audio - 0.02, audio));
    while (queued.length && drawn >= queued[0].until) queued.shift();
    const pending = queued[0];
    return pending ? fold(drawn - pending.origin, pending.loop) : fold(drawn - origin);
  }

  function setLoop(next: Range | null) {
    const at = context.currentTime;
    const here = fold(at - origin);
    const end = Math.min(next?.end ?? 0, buffer.duration);
    const valid = next && here < end && next.start < end ? { start: next.start, end } : null;
    if (valid?.start === loop?.start && valid?.end === loop?.end) return;
    // Rebase after any number of laps without stopping or replacing the source.
    if (loop && at - origin >= loop.end && drawn < at) queued.push({ until: at, origin, loop });
    origin = at - here;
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
