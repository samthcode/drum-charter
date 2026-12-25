import { analyseSamples, type Analysis, type LyricHint } from '../lib/reference-media/analysis';
import type { Peaks } from '../lib/reference-media/peaks';
import { tryDecodePcmWav } from '../lib/reference-media/wav';

export type WorkerInput =
  | {
      samples: Float32Array;
      sampleRate: number;
      lyricHints?: LyricHint[];
    }
  | {
      wavBytes: ArrayBuffer;
      targetRate: number;
      lyricHints?: LyricHint[];
    };

export type WorkerMessage =
  | { stage: 'ready' }
  | { stage: 'started' }
  | { stage: 'peaks'; peaks: Peaks }
  | { stage: 'fast'; analysis: Analysis }
  | { stage: 'complete'; analysis: Analysis }
  | { stage: 'error'; message: string };

self.onmessage = ({ data }: MessageEvent<WorkerInput>) => {
  // Acknowledge message receipt immediately so the client's startup watchdog only guards worker
  // boot/handoff and never kills an actively decoding long studio WAV on slower devices.
  self.postMessage({ stage: 'started' } satisfies WorkerMessage);
  try {
    let samples: Float32Array;
    let sampleRate: number;
    if ('wavBytes' in data) {
      const decoded = tryDecodePcmWav(data.wavBytes, data.targetRate);
      if (!decoded) throw new Error('Couldn’t decode WAV samples.');
      samples = decoded.samples;
      sampleRate = decoded.sampleRate;
    } else {
      samples = data.samples;
      sampleRate = data.sampleRate;
    }
    const { analysis } = analyseSamples(samples, sampleRate, {
      lyricHints: data.lyricHints,
      callbacks: {
        onPeaks(peaks) {
          const msg: WorkerMessage = { stage: 'peaks', peaks };
          self.postMessage(msg, {
            transfer: [peaks.min.buffer, peaks.max.buffer, peaks.rms.buffer],
          });
        },
        onFast(fast) {
          const msg: WorkerMessage = { stage: 'fast', analysis: fast };
          self.postMessage(msg);
        },
      },
    });
    const done: WorkerMessage = { stage: 'complete', analysis };
    self.postMessage(done);
  } catch (error) {
    const failed: WorkerMessage = {
      stage: 'error',
      message: error instanceof Error ? error.message : 'Analysis failed.',
    };
    self.postMessage(failed);
  }
};

// Signal after `importScripts` and `onmessage` registration so WebKit never drops transferred buffers.
self.postMessage({ stage: 'ready' } satisfies WorkerMessage);
