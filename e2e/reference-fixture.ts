import type { Page } from '@playwright/test';
import { drumTrack, RATE } from '../src/lib/reference-media/test-audio';

/** Encode any synthetic mono sample buffer as a 16-bit PCM WAV file for E2E uploads. */
export function samplesToWav(samples: Float32Array, name = 'rehearsal take.wav') {
  const wav = Buffer.alloc(44 + samples.length * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + samples.length * 2, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(RATE, 24);
  wav.writeUInt32LE(RATE * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((value, i) => wav.writeInt16LE(Math.round(value * 32_000), 44 + i * 2));
  return { name, mimeType: 'audio/wav', buffer: wav };
}

/** A made-up drum track as a WAV file, so no recording is ever committed. */
export function drumWav(track: Parameters<typeof drumTrack>[0], name = 'rehearsal take.wav') {
  return samplesToWav(drumTrack(track), name);
}

/**
 * YouTube's player API, played by the page's own clock. `window.youTube` has the calls it was
 * given and lets a test press the video's own buttons. Everything else at YouTube is refused.
 */
export async function mockYouTube(page: Page, { error }: { error?: number } = {}) {
  const requests: string[] = [];
  await page.route(/youtube(?:-nocookie)?\.com|ytimg\.com/, (route) => {
    requests.push(route.request().url());
    if (!route.request().url().endsWith('/iframe_api')) return route.abort();
    return route.fulfill({
      contentType: 'text/javascript',
      body: `
        const calls = [];
        class Player {
          constructor(slot, options) {
            this.on = options.events; this.at = 0; this.since = null; this.rate = 1; this.cued = true;
            calls.push('video ' + options.videoId);
            const frame = document.createElement('iframe');
            frame.width = options.width; frame.height = options.height;
            slot.replaceWith(frame);
            window.youTube = { calls, player: this };
            setTimeout(() => ${error ?? 0}
              ? this.on.onError({ data: ${error ?? 0}, target: this })
              : this.on.onReady({ target: this }), 20);
          }
          say(data) { setTimeout(() => this.on.onStateChange({ data, target: this }), 10); }
          getCurrentTime() {
            // It hears from its frame only a few times a second.
            const at = this.since === null ? this.at
              : this.at + ((performance.now() - this.since) / 1000) * this.rate;
            return Math.floor(at * 4) / 4;
          }
          getAvailablePlaybackRates() { return [0.25, 0.5, 0.75, 1, 1.5]; }
          getDuration() { return this.cued ? 0 : 150; }
          playVideo() {
            calls.push('play'); this.cued = false;
            if (this.since === null) this.since = performance.now();
            this.say(1);
          }
          pauseVideo() {
            calls.push('pause'); this.at = this.getCurrentTime(); this.since = null; this.say(2);
          }
          seekTo(time) {
            calls.push('seek ' + time.toFixed(1)); this.at = time;
            if (this.since !== null) this.since = performance.now();
          }
          // Cueing puts the speed back, as YouTube does.
          cueVideoById({ startSeconds }) { calls.push('cue ' + startSeconds.toFixed(1)); this.at = startSeconds; this.rate = 1; }
          setPlaybackRate(rate) {
            calls.push('rate ' + rate); this.at = this.getCurrentTime(); this.rate = rate;
            if (this.since !== null) this.since = performance.now();
            setTimeout(() => this.on.onPlaybackRateChange({ data: rate, target: this }), 10);
          }
          setVolume(volume) { this.volume = volume; }
          mute() { this.muted = true; }
          unMute() { this.muted = false; }
          destroy() { calls.push('destroy'); this.since = null; }
        }
        window.YT = { Player };
        window.onYouTubeIframeAPIReady();
      `,
    });
  });
  return requests;
}
export const youTubeCalls = (page: Page) =>
  page.evaluate(() => (window as unknown as { youTube: { calls: string[] } }).youTube.calls);
