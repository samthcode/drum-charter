import type { analyseSamples } from './analysis';
import { openSound, UNREADABLE } from './audio-engine';

/** Low enough to decode a long song on a phone, and still above every drum's useful range. */
const SAMPLE_RATE = 22_050;
/** Decoded sound is many times the size of the file, so a longer one is only played. */
const LONGEST = 20 * 60;
/** About 20 minutes of an MP3, for a file that doesn't say how long it is. */
const LARGEST_UNKNOWN = 20 * 1024 * 1024;

type Analysed = ReturnType<typeof analyseSamples>;

/** How long a file plays, or an error in words when this browser can't play it at all. */
export function readDuration(file: Blob): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    const done = new AbortController();
    const finish = (settle: () => void) => {
      done.abort();
      audio.removeAttribute('src');
      URL.revokeObjectURL(url);
      settle();
    };
    audio.preload = 'metadata';
    audio.addEventListener(
      'loadedmetadata',
      () => {
        const { duration } = audio;
        // A recording made in a browser may not say.
        finish(() => resolve(Number.isFinite(duration) ? duration : 0));
      },
      { signal: done.signal },
    );
    openSound(audio, url, {
      signal: done.signal,
      onError: () => finish(() => reject(new Error(UNREADABLE))),
    });
  });
}

async function decode(file: Blob) {
  const bytes = await file.arrayBuffer();
  let context: BaseAudioContext;
  let close = () => {};
  try {
    // An offline context resamples as it decodes, and needs no press to start it.
    context = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  } catch {
    const live = new AudioContext();
    context = live;
    close = () => void live.close();
  }
  try {
    return await context.decodeAudioData(bytes);
  } finally {
    close();
  }
}

/** One channel of everything, on the page's thread but quick: it only adds and copies. */
function mixDown(buffer: AudioBuffer) {
  const mono = new Float32Array(buffer.length);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < mono.length; i++) mono[i] += data[i] / buffer.numberOfChannels;
  }
  return mono;
}

/** The waveform and findings of a file. The work is done in a worker, so the page stays free. */
export async function analyseFile(
  file: Blob,
  duration: number,
  signal: AbortSignal,
): Promise<Analysed> {
  if (duration > LONGEST)
    throw new Error('It plays, but is too long to analyse. Up to 20 minutes shows a waveform.');
  if (!duration && file.size > LARGEST_UNKNOWN)
    throw new Error(
      'It plays, but doesn’t say how long it is, and is too big to analyse without knowing.',
    );
  const buffer = await decode(file).catch(() => {
    throw new Error('It plays, but this browser couldn’t read its waveform.');
  });
  signal.throwIfAborted();
  const samples = mixDown(buffer);
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../../workers/reference-audio.worker.ts', import.meta.url));
    const finish = (settle: () => void) => {
      signal.removeEventListener('abort', abort);
      worker.terminate();
      settle();
    };
    const abort = () => finish(() => reject(signal.reason));
    signal.addEventListener('abort', abort, { once: true });
    worker.onerror = () =>
      finish(() => reject(new Error('It plays, but its waveform couldn’t be worked out.')));
    worker.onmessage = ({ data }: MessageEvent<Analysed>) => finish(() => resolve(data));
    worker.postMessage({ samples, sampleRate: buffer.sampleRate }, [samples.buffer]);
  });
}
