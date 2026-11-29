/** Local silent PCM WAV: exercises real browser playback without fetching provider audio. */
export function silentPreview(seconds = 45) {
  const sampleCount = 8000 * seconds,
    audio = Buffer.alloc(44 + sampleCount);
  audio.write('RIFF', 0);
  audio.writeUInt32LE(36 + sampleCount, 4);
  audio.write('WAVEfmt ', 8);
  audio.writeUInt32LE(16, 16);
  audio.writeUInt16LE(1, 20);
  audio.writeUInt16LE(1, 22);
  audio.writeUInt32LE(8000, 24);
  audio.writeUInt32LE(8000, 28);
  audio.writeUInt16LE(1, 32);
  audio.writeUInt16LE(8, 34);
  audio.write('data', 36);
  audio.writeUInt32LE(sampleCount, 40);
  audio.fill(128, 44);
  return audio;
}
