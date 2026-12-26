async function decodeIn(context: BaseAudioContext, bytes: ArrayBuffer, limit: number | null) {
  if (limit === null) return context.decodeAudioData(bytes);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      context.decodeAudioData(bytes),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('decode-stall')), limit);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Decode a whole file. An offline context resamples as it decodes, and needs no press to start it,
 * but WebKit's can stall: after `stall` milliseconds a live one tries, for as long as `limit` says.
 */
export async function decodeAudio(
  bytes: ArrayBuffer,
  {
    channels,
    sampleRate,
    stall,
    limit = null,
  }: { channels: number; sampleRate: number; stall: number; limit?: number | null },
): Promise<AudioBuffer> {
  let offline: OfflineAudioContext | null = null;
  try {
    offline = new OfflineAudioContext(channels, 1, sampleRate);
  } catch {
    // Some browsers refuse a rate this low.
  }
  if (offline)
    try {
      // A copy, as decoding takes the bytes away.
      return await decodeIn(offline, bytes.slice(0), stall);
    } catch (reason) {
      if (!(reason instanceof Error && reason.message === 'decode-stall')) throw reason;
    }
  const live = new AudioContext();
  try {
    return await decodeIn(live, bytes, limit);
  } finally {
    void live.close().catch(() => undefined);
  }
}
