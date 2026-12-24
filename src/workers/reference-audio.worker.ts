import { analyseSamples } from '../lib/reference-media/analysis';

self.onmessage = ({ data }: MessageEvent<{ samples: Float32Array; sampleRate: number }>) => {
  const result = analyseSamples(data.samples, data.sampleRate);
  const { min, max, rms } = result.peaks;
  self.postMessage(result, { transfer: [min.buffer, max.buffer, rms.buffer] });
};
