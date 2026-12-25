import type { Analysis, LyricHint } from './analysis';
import { openSound, UNREADABLE } from './audio-engine';
import type { Peaks } from './peaks';
import { parsePcmWavHeader } from './wav';
import type { WorkerInput, WorkerMessage } from '../../workers/reference-audio.worker';

/** Low enough to decode a long song on a phone, and still above every drum's useful range. */
const SAMPLE_RATE = 22_050;
/** Decoded sound is many times the size of the file, so a longer one is only played. */
const LONGEST = 20 * 60;
/** About 20 minutes of an MP3, for a file that doesn't say how long it is. */
const LARGEST_UNKNOWN = 20 * 1024 * 1024;

export type Analysed = { analysis: Analysis; peaks: Peaks };

export type AnalyseFileOptions = {
  lyricHints?: readonly LyricHint[];
  onPeaks?: (peaks: Peaks) => void;
  onFast?: (analysis: Analysis) => void;
};

/** How long a file plays, or an error in words when this browser can't play it at all. */
export async function readDuration(file: Blob): Promise<number> {
  // Fast-path PCM WAV header inspection avoids spinning up a throwaway `<audio>` / GStreamer
  // pipeline immediately before the real player attaches to the same file.
  if (file.size >= 44) {
    try {
      const head = await file.slice(0, 65_536).arrayBuffer();
      const wav = parsePcmWavHeader(head, file.size);
      if (wav) return wav.srcFrames / wav.srcRate;
    } catch {
      // Fall through to HTMLAudioElement probe below.
    }
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const audio = new Audio();
    const done = new AbortController();
    const finish = (settle: () => void) => {
      done.abort();
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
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

async function decodeWithContext(
  bytes: ArrayBuffer,
  useLive: boolean,
  timeoutMs: number | null,
): Promise<AudioBuffer> {
  let context: BaseAudioContext;
  let close = () => {};
  if (!useLive) {
    try {
      // An offline context resamples as it decodes, and needs no press to start it.
      context = new OfflineAudioContext(1, 1, SAMPLE_RATE);
    } catch {
      const live = new AudioContext();
      context = live;
      close = () => void live.close();
    }
  } else {
    const live = new AudioContext();
    context = live;
    close = () => void live.close();
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if (timeoutMs === null) return await context.decodeAudioData(bytes);
    return await Promise.race([
      context.decodeAudioData(bytes),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('decode-stall')), timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    close();
  }
}

type DecodedSource =
  | { kind: 'samples'; samples: Float32Array; sampleRate: number }
  | { kind: 'wav'; wavBytes: ArrayBuffer };

async function decode(file: Blob, duration: number): Promise<DecodedSource> {
  const bytes = await file.arrayBuffer();
  // O(1) header check: send standard PCM WAV bytes straight to the worker so decoding large
  // studio WAVs never blocks the main thread or hits WebKit OfflineAudioContext stalls.
  if (parsePcmWavHeader(bytes)) return { kind: 'wav', wavBytes: bytes };

  // Scale the first-attempt stall watchdog with duration/file size; leave the final fallback
  // unbounded so slow devices decoding long compressed files aren't rejected prematurely.
  const firstTimeoutMs = Math.max(
    10_000,
    Math.min(30_000, Math.round(Math.max(duration * 150, (file.size / 1_000_000) * 1500))),
  );
  try {
    // Pass a copy on the first attempt so a WebKit OfflineAudioContext stall can retry cleanly.
    const buffer = await decodeWithContext(bytes.slice(0), false, firstTimeoutMs);
    return { kind: 'samples', samples: mixDown(buffer), sampleRate: buffer.sampleRate };
  } catch (reason) {
    if (reason instanceof Error && reason.message === 'decode-stall') {
      const buffer = await decodeWithContext(bytes, true, null);
      return { kind: 'samples', samples: mixDown(buffer), sampleRate: buffer.sampleRate };
    }
    throw reason;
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

const WORKER_PROGRESS_MS = 3500;
/** Hold a strong reference to running workers so WebKit/JSC never GCs an in-flight worker. */
const activeWorkers = new Set<Worker>();

function runWorker(
  source: DecodedSource,
  signal: AbortSignal,
  options: AnalyseFileOptions,
  attempt = 0,
): Promise<Analysed> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../../workers/reference-audio.worker.ts', import.meta.url));
    activeWorkers.add(worker);
    let latestPeaks: Peaks | null = null;
    let sent = false;
    let started = false;
    let settled = false;
    let progressTimer: ReturnType<typeof setTimeout> | undefined;
    const finish = (settle: () => void) => {
      if (settled) return;
      settled = true;
      if (progressTimer !== undefined) clearTimeout(progressTimer);
      signal.removeEventListener('abort', abort);
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      activeWorkers.delete(worker);
      worker.terminate();
      settle();
    };
    const abort = () => finish(() => reject(signal.reason));
    const fail = () =>
      finish(() => reject(new Error('It plays, but its waveform couldn’t be worked out.')));
    signal.addEventListener('abort', abort, { once: true });
    worker.onerror = fail;
    worker.onmessageerror = fail;

    // WebKit's worker startup / `importScripts` can occasionally stall before `ready` without
    // firing `onerror`. Arm the startup watchdog initially and reset it to a fresh ack window
    // on `ready` (before zero-copy transfer) so slow cold-starts never time out `started`.
    const armWatchdog = () => {
      if (progressTimer !== undefined) clearTimeout(progressTimer);
      progressTimer = setTimeout(() => {
        if (settled || started) return;
        if (!sent && attempt < 2) {
          finish(() => {
            runWorker(source, signal, options, attempt + 1).then(resolve, reject);
          });
        } else {
          fail();
        }
      }, WORKER_PROGRESS_MS);
    };
    armWatchdog();

    worker.onmessage = ({ data }: MessageEvent<WorkerMessage>) => {
      if (settled) return;
      if (data.stage === 'ready') {
        if (sent) return;
        sent = true;
        armWatchdog();
        const lyricHints = options.lyricHints?.length ? [...options.lyricHints] : undefined;
        try {
          if (source.kind === 'wav') {
            const payload: WorkerInput = {
              wavBytes: source.wavBytes,
              targetRate: SAMPLE_RATE,
              ...(lyricHints ? { lyricHints } : {}),
            };
            worker.postMessage(payload, [source.wavBytes]);
          } else {
            const payload: WorkerInput = {
              samples: source.samples,
              sampleRate: source.sampleRate,
              ...(lyricHints ? { lyricHints } : {}),
            };
            worker.postMessage(payload, [source.samples.buffer]);
          }
        } catch {
          fail();
        }
      } else if (data.stage === 'started') {
        started = true;
        if (progressTimer !== undefined) clearTimeout(progressTimer);
      } else if (data.stage === 'peaks') {
        started = true;
        if (progressTimer !== undefined) clearTimeout(progressTimer);
        latestPeaks = data.peaks;
        options.onPeaks?.(data.peaks);
      } else if (data.stage === 'fast') {
        options.onFast?.(data.analysis);
      } else if (data.stage === 'complete') {
        if (!latestPeaks) {
          fail();
          return;
        }
        finish(() => resolve({ peaks: latestPeaks!, analysis: data.analysis }));
      } else if (data.stage === 'error') {
        fail();
      }
    };
  });
}

/**
 * The waveform and findings of a file. Work streams progressively from a Web Worker so peaks paint
 * immediately while beat tracking, structure segmentation and drummer cues finish in the background.
 */
export async function analyseFile(
  file: Blob,
  duration: number,
  signal: AbortSignal,
  options: AnalyseFileOptions = {},
): Promise<Analysed> {
  if (duration > LONGEST)
    throw new Error('It plays, but is too long to analyse. Up to 20 minutes shows a waveform.');
  if (!duration && file.size > LARGEST_UNKNOWN)
    throw new Error(
      'It plays, but doesn’t say how long it is, and is too big to analyse without knowing.',
    );
  const source = await decode(file, duration).catch(() => {
    throw new Error('It plays, but this browser couldn’t read its waveform.');
  });
  signal.throwIfAborted();
  return runWorker(source, signal, options);
}
