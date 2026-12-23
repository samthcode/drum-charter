import { vi } from 'vitest';
import type { Take } from './bank';
import type { Source } from './kits';

/** A stand-in for Web Audio that makes no sound but remembers what it was asked to play. */
export type Started = { buffer: { name: string }; at: number; ends: number; cancelled: boolean };

const param = () => ({
  value: 0,
  setValueAtTime() {},
  setTargetAtTime() {},
  linearRampToValueAtTime() {},
  exponentialRampToValueAtTime() {},
  cancelScheduledValues() {},
});

export class FakeContext {
  static opened: FakeContext[] = [];
  currentTime = 0;
  sampleRate = 1000;
  state = 'running';
  destination = {};
  onstatechange = null;
  drums: Started[] = [];
  clicks: Started[] = [];
  constructor() {
    FakeContext.opened.push(this);
  }
  resume = async () => void (this.state = 'running');
  suspend = async () => void (this.state = 'suspended');
  private node(disconnect = () => {}) {
    const node = {
      gain: param(),
      pan: param(),
      frequency: param(),
      playbackRate: param(),
      threshold: param(),
      knee: param(),
      ratio: param(),
      attack: param(),
      release: param(),
      into: undefined as unknown,
      connect: (to: unknown) => (node.into = to),
      disconnect,
    };
    return node;
  }
  /** Something that starts and stops. Disconnecting what it plays through silences it too. */
  private sounder(list: Started[]) {
    const heard: Started = { buffer: { name: '' }, at: NaN, ends: Infinity, cancelled: false };
    const node = this.node();
    return Object.assign(node, {
      connect: (to: { disconnect?: () => void }) => {
        if (to.disconnect) to.disconnect = () => (heard.cancelled = heard.at >= this.currentTime);
        return to;
      },
      start: (at: number, ...[, length = Infinity]: number[]) => {
        heard.buffer = (node as unknown as { buffer?: { name: string } }).buffer ?? heard.buffer;
        heard.at = at;
        heard.ends = at + length;
        list.push(heard);
      },
      stop: (at = this.currentTime) => {
        if (at <= heard.at) heard.cancelled = true;
        heard.ends = at;
      },
    });
  }
  createGain = () => this.node();
  createConvolver = () => this.node();
  createDynamicsCompressor = () => this.node();
  createWaveShaper = () => this.node();
  createStereoPanner = () => this.node();
  createBufferSource = () => this.sounder(this.drums);
  createOscillator = () => this.sounder(this.clicks);
  createBuffer = (channels: number, length: number, sampleRate: number, name = '') => ({
    name,
    numberOfChannels: channels,
    length,
    sampleRate,
    duration: length / sampleRate,
    getChannelData: () => new Float32Array(length),
    copyToChannel() {},
  });
  /** The sound file's own name comes back as its sound. */
  decodeAudioData = async (data: ArrayBuffer) =>
    this.createBuffer(2, 400, 1000, new TextDecoder().decode(data));
  /** What will really be heard, in order. */
  heard = (from = 0, to = Infinity) =>
    this.drums.filter((d) => !d.cancelled && d.at >= from && d.at < to).sort((a, b) => a.at - b.at);
}

/** One long take for every sound, named after it. */
export const fakeTakes = (context: FakeContext) => (source: Source) =>
  [
    {
      buffer: context.createBuffer(2, 5000, 1000, source.id),
      offset: 0,
      length: 5,
      strength: 0.7,
      loudness: 0,
    },
  ] as unknown as Take[];

/** The sound bank keeps its worker from one test to the next, so this must outlive them too. */
const network = { missing: [] as string[], delay: 0, drawing: 0 };

/** Put a fake speaker, network and drawing worker in place of the browser's. `missing` names
 * files that will not download, `delay` is how long the others take and `drawing` how long a
 * drawn sound takes, in milliseconds. */
export function fakeBrowser() {
  FakeContext.opened = [];
  Object.assign(network, { missing: [], delay: 0, drawing: 0 });
  class Drawer {
    listeners = new Set<(event: { data: unknown }) => void>();
    addEventListener(kind: string, listener: (event: { data: unknown }) => void) {
      if (kind === 'message') this.listeners.add(listener);
    }
    removeEventListener(_: string, listener: (event: { data: unknown }) => void) {
      this.listeners.delete(listener);
    }
    postMessage({ id }: { id: number }) {
      const takes = [{ samples: new Float32Array(3000), strength: 0.7, loudness: 0 }];
      const send = () => this.listeners.forEach((l) => l({ data: { id, takes } }));
      if (network.drawing) setTimeout(send, network.drawing);
      else queueMicrotask(send);
    }
  }
  vi.stubGlobal('window', {
    AudioContext: FakeContext,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  });
  vi.stubGlobal('document', { hidden: false, addEventListener() {} });
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('Worker', Drawer);
  vi.stubGlobal('fetch', async (url: string) => {
    if (network.delay) await new Promise((resolve) => setTimeout(resolve, network.delay));
    const file = /sounds\/(.*)\.mp3/.exec(url)![1];
    if (network.missing.some((name) => file.includes(name))) throw new Error('offline');
    return new Response(new TextEncoder().encode(file), {
      headers: { 'content-type': 'audio/mpeg' },
    });
  });
  return {
    network,
    context: () => FakeContext.opened.at(-1)!,
    /** Let time pass, for the page and the speaker alike. */
    async pass(seconds: number) {
      for (let i = 0; i < Math.round(seconds * 100); i++) {
        for (const context of FakeContext.opened)
          if (context.state === 'running') context.currentTime += 0.01;
        await vi.advanceTimersByTimeAsync(10);
      }
    },
  };
}
