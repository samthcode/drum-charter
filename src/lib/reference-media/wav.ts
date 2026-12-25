export type PcmWavHeader = {
  isFloatPcm: boolean;
  channels: number;
  srcRate: number;
  bits: number;
  bytesPerSample: number;
  frameBytes: number;
  dataOffset: number;
  srcFrames: number;
};

/** Parse a standard uncompressed PCM WAV header (16/24-bit int or 32-bit float). */
export function parsePcmWavHeader(
  bytes: ArrayBuffer,
  totalBytes = bytes.byteLength,
): PcmWavHeader | null {
  if (bytes.byteLength < 44) return null;
  const view = new DataView(bytes);
  const tag = (off: number) =>
    String.fromCharCode(
      view.getUint8(off),
      view.getUint8(off + 1),
      view.getUint8(off + 2),
      view.getUint8(off + 3),
    );
  if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;

  let format = 0;
  let channels = 0;
  let srcRate = 0;
  let bits = 0;
  let dataOffset = -1;
  let dataSize = 0;
  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const id = tag(offset);
    const size = view.getUint32(offset + 4, true);
    const body = offset + 8;
    if (id === 'fmt ' && size >= 16 && body + 16 <= bytes.byteLength) {
      format = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      srcRate = view.getUint32(body + 4, true);
      bits = view.getUint16(body + 14, true);
    } else if (id === 'data') {
      dataOffset = body;
      dataSize = Math.min(size, Math.max(0, totalBytes - body));
      break;
    }
    offset = body + size + (size & 1);
  }

  const isIntPcm = format === 1 && (bits === 16 || bits === 24);
  const isFloatPcm = format === 3 && bits === 32;
  if (
    (!isIntPcm && !isFloatPcm) ||
    channels < 1 ||
    channels > 8 ||
    srcRate < 8000 ||
    srcRate > 192_000 ||
    dataOffset < 0
  )
    return null;

  const bytesPerSample = bits / 8;
  const frameBytes = channels * bytesPerSample;
  const srcFrames = Math.floor(dataSize / frameBytes);
  if (srcFrames <= 0) return null;
  return { isFloatPcm, channels, srcRate, bits, bytesPerSample, frameBytes, dataOffset, srcFrames };
}

/**
 * Mono PCM WAV decoder (16/24-bit int or 32-bit float) with box-average downsampling to
 * `targetRate`. Runs in the analysis worker so large studio WAVs never block the main thread.
 */
export function tryDecodePcmWav(
  bytes: ArrayBuffer,
  targetRate: number,
): { samples: Float32Array; sampleRate: number } | null {
  const wav = parsePcmWavHeader(bytes);
  if (!wav) return null;
  const view = new DataView(bytes);
  const { isFloatPcm, channels, srcRate, bits, bytesPerSample, frameBytes, dataOffset, srcFrames } =
    wav;

  const readMono = (frame: number) => {
    let sum = 0;
    const base = dataOffset + frame * frameBytes;
    for (let ch = 0; ch < channels; ch++) {
      const pos = base + ch * bytesPerSample;
      if (isFloatPcm) {
        sum += view.getFloat32(pos, true);
      } else if (bits === 16) {
        sum += view.getInt16(pos, true) / 32768;
      } else {
        const lo = view.getUint8(pos);
        const mid = view.getUint8(pos + 1);
        const hi = view.getInt8(pos + 2);
        sum += ((hi << 16) | (mid << 8) | lo) / 8388608;
      }
    }
    return sum / channels;
  };

  if (srcRate === targetRate) {
    const samples = new Float32Array(srcFrames);
    for (let i = 0; i < srcFrames; i++) samples[i] = readMono(i);
    return { samples, sampleRate: srcRate };
  }

  const outFrames = Math.max(1, Math.round((srcFrames * targetRate) / srcRate));
  const samples = new Float32Array(outFrames);
  const ratio = srcRate / targetRate;
  if (ratio > 1) {
    // Box-average across each output frame window to attenuate aliasing above Nyquist.
    for (let i = 0; i < outFrames; i++) {
      const start = Math.floor(i * ratio);
      const end = Math.min(srcFrames, Math.max(start + 1, Math.ceil((i + 1) * ratio)));
      let sum = 0;
      for (let j = start; j < end; j++) sum += readMono(j);
      samples[i] = sum / (end - start);
    }
  } else {
    for (let i = 0; i < outFrames; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const a = readMono(Math.min(srcFrames - 1, idx));
      const b = readMono(Math.min(srcFrames - 1, idx + 1));
      samples[i] = a + (b - a) * frac;
    }
  }
  return { samples, sampleRate: targetRate };
}
