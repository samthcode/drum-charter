import type { Bank, Take } from './bank';
import {
  BUILT_IN,
  hasOwn,
  kitFor,
  loudnessFor,
  partOf,
  PARTS,
  sourceOf,
  type KitChoice,
  type KitSound,
  type Part,
  type Source,
} from './kits';
import { faderGain, isHeard, levelIn, type Mix } from './mix';
import type { Voice } from './performance';
import { randomFrom, type Hit } from './realise';
import type { Strip } from './settings';

export const gainOf = (decibels: number) => 10 ** (decibels / 20);

export type Balance = Pick<Mix, 'levels'> & {
  muted: readonly Strip[];
  /** When anything is soloed, only that sounds. */
  solo: readonly Strip[];
  /** How much of the room is heard, from 0 to 1. */
  room: number;
};

/** What a full snare stroke comes to before the overall volume. It leaves room for a whole kit
 * struck together, and for an accent over that: any less, and the limiter flattens accents in *ff*. */
const HEADROOM = -17;
const LIMIT = -2.5;
const RATIO = 20;
/** Web Audio's compressor turns everything up by this much to make up for what it takes off.
 * Take it away again, so the limiter is silent until it is needed. */
const MAKE_UP = gainOf(0.6 * -LIMIT * (1 - 1 / RATIO));

/** How much of each part goes to the room. */
const SENDS: Record<Part, number> = {
  kick: 0.35,
  snare: 1,
  hat: 0.55,
  toms: 0.9,
  ride: 0.6,
  cymbals: 0.65,
  cowbell: 0.9,
};
/** Where the drum machine's drums sit, from the drummer's seat. Recordings are already spread out. */
const PAN: Partial<Record<Voice, number>> = {
  hat: -0.4,
  high: -0.28,
  mid: 0.05,
  floor: 0.32,
  floor2: 0.42,
  ride: 0.35,
  crash: -0.38,
  crash2: 0.38,
  china: 0.45,
  splash: -0.12,
  cowbell: 0.15,
};

/** The sound of a wooden live room: a handful of early reflections, then a short, dense tail
 * whose highs die first. Made once, so there is nothing to download. */
export function roomResponse(context: BaseAudioContext): AudioBuffer {
  const { sampleRate: rate } = context;
  const seconds = 1.1;
  const buffer = context.createBuffer(2, Math.ceil(seconds * rate), rate);
  for (let channel = 0; channel < 2; channel++) {
    const out = buffer.getChannelData(channel);
    const random = randomFrom(41 + channel * 97);
    let low = 0;
    let mid = 0;
    let rumble = 0;
    const start = Math.round(0.011 * rate);
    for (let i = start; i < out.length; i++) {
      const t = (i - start) / rate;
      const white = random() * 2 - 1;
      // Split the noise into three bands, each with its own fall.
      low += (white - low) * 0.035;
      mid += (white - mid) * 0.3;
      rumble += (low - rumble) * 0.012;
      out[i] =
        ((low - rumble) * 3.2 * Math.exp(-t / 0.105) +
          (mid - low) * 1.1 * Math.exp(-t / 0.095) +
          (white - mid) * 0.5 * Math.exp(-t / 0.045)) *
        Math.min(1, 0.25 + t / 0.02);
    }
    for (let n = 0; n < 9; n++) {
      const at = Math.round((0.004 + n * 0.0043 + random() * 0.003) * rate);
      const level = 0.75 * 0.8 ** n * (random() < 0.5 ? -1 : 1);
      for (let i = 0; i < 24; i++) out[at + i] += level * Math.exp(-i / 5);
    }
    for (let i = 1; i <= 400; i++) out[out.length - i] *= i / 400;
  }
  return buffer;
}

/** Clean up to three quarters of full scale, then it bends smoothly and never passes 1. */
function softClip() {
  const curve = new Float32Array(new ArrayBuffer(4 * 4097));
  const knee = 0.76;
  for (let i = 0; i < curve.length; i++) {
    const x = (i / (curve.length - 1)) * 4 - 2;
    const size = Math.abs(x);
    const bent = size < knee ? size : knee + (0.985 - knee) * Math.tanh((size - knee) / 0.225);
    curve[i] = Math.sign(x) * bent;
  }
  return curve;
}

type Playing = {
  source: AudioBufferSourceNode;
  gain: GainNode;
  voice: Voice;
  start: number;
  end: number;
  /** When it would end if nothing stopped it. */
  rings: number;
  /** When it is asked to stop early, if it is, and when the stroke that asked for it starts. */
  fade?: { at: number; length: number; by: number };
};

/** A cymbal opens up as a roll grows, but the mallet recordings hold single strokes, which stay
 * dark. So each brings in some of the cymbal's own wash, from after the stick has gone. */
const WASH_FROM = 0.07;
const WASH_ATTACK = 0.05;
/** How far the wash sits below its stroke, in decibels, from no strength to full. */
const washLevel = (velocity: number) => -21 + 18 * velocity;
/** Seconds a ringing hi-hat takes to close under each new stroke. */
const HAT_CLOSE: Partial<Record<KitSound, number>> = { hit: 0.035, pedal: 0.03, foot: 0.05 };
const HAT_OPEN_OVER = 0.16;
/** How many strokes ring together on one instrument, and how gently older ones give way. */
const RINGING: Partial<Record<Part, [count: number, fade: number]>> = {
  kick: [2, 0.05],
  snare: [3, 0.08],
  toms: [3, 0.12],
  ride: [7, 0.5],
  cymbals: [9, 0.7],
  cowbell: [3, 0.08],
};

/** A drum kit you can play: it chooses recordings, sets levels, lets cymbals ring and closes the
 * hi-hat. It works the same live and when rendering to a file. */
export function createMixer(context: BaseAudioContext, bank: Bank) {
  const input = context.createGain();
  const volume = context.createGain();
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = LIMIT;
  limiter.knee.value = 0;
  limiter.ratio.value = RATIO;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.05;
  const trim = context.createGain();
  trim.gain.value = 1 / MAKE_UP / 2;
  const clip = context.createWaveShaper();
  clip.curve = softClip();
  input.connect(volume);
  volume.connect(limiter).connect(trim).connect(clip).connect(context.destination);

  const room = context.createConvolver();
  room.buffer = roomResponse(context);
  const roomLevel = context.createGain();
  room.connect(roomLevel).connect(input);

  const parts = Object.fromEntries(
    PARTS.map((part) => {
      const level = context.createGain();
      const send = context.createGain();
      send.gain.value = SENDS[part];
      level.connect(input);
      level.connect(send).connect(room);
      return [part, level];
    }),
  ) as Record<Part, GainNode>;

  let choice: KitChoice = BUILT_IN;
  let playing: Playing[] = [];
  /** Which strokes were last used for each sound, so the same recording never plays twice running
   * unless it is asked for. */
  const recent = new Map<string, number[]>();

  const sourceFor = (voice: Voice, sound: KitSound): Source | undefined =>
    sourceOf(kitFor(choice, voice), voice, sound);

  /** Ask a sounding stroke to give way. The request that ends it soonest wins. */
  const fadeVoice = (voice: Playing, at: number, length: number, by = at) => {
    const from = Math.max(at, voice.start);
    if (voice.fade && voice.fade.at + voice.fade.length * 2 <= from + length * 2) return;
    const { gain } = voice.gain;
    gain.cancelScheduledValues(from);
    gain.setTargetAtTime(0, from, length / 3);
    voice.fade = { at: from, length, by };
    voice.end = Math.min(voice.end, from + length * 2);
    voice.source.stop(voice.end);
  };

  const pick = (
    id: string,
    takes: Take[],
    velocity: number,
    random: () => number,
    exact?: boolean,
  ) => {
    const near = takes
      .map((take) => ({ take, miss: Math.abs(take.strength - velocity) }))
      .sort((a, b) => a.miss - b.miss);
    if (exact) return near[0].take;
    const used = recent.get(id) ?? [];
    const reach = near[0].miss + 0.13;
    const close = near.filter((n) => n.miss <= reach).slice(0, 5);
    // Take the next nearest when only the last one played is close enough.
    if (close.length < 3) close.push(...near.slice(close.length, 3));
    const fresh = close.filter((n) => !used.includes(takes.indexOf(n.take)));
    const pool = fresh.length ? fresh : close.filter((n) => takes.indexOf(n.take) !== used[0]);
    const { take } = pool[Math.floor(random() * random() * pool.length)] ?? near[0];
    recent.set(id, [takes.indexOf(take), ...used].slice(0, 2));
    return take;
  };

  /** Start a take, from a little way in if `skip` says so. */
  const sounding = (
    voice: Voice,
    source: Source,
    take: Take,
    start: number,
    loudness: number,
    skip = 0,
  ): Playing => {
    const node = context.createBufferSource();
    node.buffer = take.buffer;
    node.playbackRate.value = source.pitch;
    const gain = context.createGain();
    let level = gainOf(loudness - take.loudness);
    const part = parts[partOf(voice)];
    if (take.buffer.numberOfChannels === 1 && PAN[voice] && 'model' in source) {
      const pan = context.createStereoPanner();
      pan.pan.value = PAN[voice];
      // A panned sound is shared between the speakers rather than doubled in both.
      level *= Math.SQRT2;
      gain.connect(pan).connect(part);
    } else gain.connect(part);
    gain.gain.value = level;
    if (skip) {
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(level, start + WASH_ATTACK);
    }
    node.connect(gain);
    const length = Math.max(0.05, take.length - skip);
    node.start(start, Math.max(0, take.offset) + skip, length);
    const end = start + length / source.pitch;
    const now: Playing = { source: node, gain, voice, start, end, rings: end };
    playing.push(now);
    return now;
  };

  return {
    /** For a click, which has its own level but must arrive exactly with the drums. The limiter
     * looks 6 ms ahead, so anything that went around it would sound early. */
    side: limiter as AudioNode,
    /** Where each strip can be listened to. */
    taps: { ...parts, drums: volume } as Record<Part | 'drums', AudioNode>,
    setKit(next: KitChoice) {
      choice = next;
    },
    setMix({ levels, muted, solo, room: r }: Balance, at = 0) {
      const time = Math.max(at, context.currentTime);
      const glide = (param: AudioParam, value: number) =>
        at ? param.setTargetAtTime(value, time, 0.015) : (param.value = value);
      glide(roomLevel.gain, r * r * 1.1);
      const through = (strip: Strip) =>
        isHeard(strip, muted, solo) ? faderGain(levelIn(levels, strip)) : 0;
      glide(volume.gain, through('drums'));
      for (const part of PARTS) glide(parts[part].gain, through(part));
    },
    has: (voice: Voice, sound: KitSound) => hasOwn(choice, voice, sound),
    /** Start one sound. Returns whether anything was ready to play. */
    strike(hit: Hit, time: number, random: () => number = Math.random): boolean {
      const { voice, sound, velocity, exact, damp } = hit;
      const source = sourceFor(voice, sound);
      const takes = source && bank.takes(source);
      if (!source || !takes?.length) return false;
      const start = Math.max(time, context.currentTime);
      const take = pick(source.id, takes, velocity, random, exact);
      const part = partOf(voice);

      playing = playing.filter((p) => p.end > context.currentTime);
      if (part === 'hat') {
        const close = HAT_CLOSE[sound] ?? HAT_OPEN_OVER;
        for (const p of playing) if (p.voice === 'hat') fadeVoice(p, start, close);
      } else {
        const [most, fade] = RINGING[part]!;
        // A rolled stroke is two sounds: the mallet and the wash.
        const count = sound === 'mallet' ? most * 2 : most;
        const same = playing.filter((p) => p.voice === voice && !p.fade && p.start <= start);
        for (const p of same.slice(0, Math.max(0, same.length - count + 1)))
          fadeVoice(p, start, fade);
      }

      const loudness = HEADROOM + loudnessFor(voice, sound, velocity);
      const now = sounding(voice, source, take, start, loudness);
      if (damp) {
        // A hand on a cymbal stops all of it, whatever set it ringing.
        const stopped = part === 'hat' || sound === 'buzz' ? [now] : playing;
        for (const p of stopped)
          if (p.voice === voice && p.start <= start && p.end > start + damp)
            fadeVoice(p, start + damp, part === 'hat' ? 0.05 : 0.11, start);
      }
      if (sound !== 'mallet' || 'model' in source) return true;
      const wash = sourceFor(voice, 'hit');
      const washes = wash && bank.takes(wash);
      if (washes?.length)
        sounding(
          voice,
          wash!,
          pick(wash!.id, washes, velocity, random),
          start,
          loudness + washLevel(velocity),
          WASH_FROM,
        );
      return true;
    },
    /** Take back every stroke that has not sounded by `time`, and let what is ringing ring. */
    cancelFrom(time: number) {
      for (const p of playing)
        if (p.start >= time) {
          p.source.stop();
          p.gain.disconnect();
        } else if (p.fade && p.fade.by >= time) {
          // It was closing for a stroke that will not come.
          p.gain.gain.cancelScheduledValues(time);
          p.fade = undefined;
          p.end = p.rings;
          p.source.stop(p.end);
        }
      playing = playing.filter((p) => p.start < time);
    },
    /** Forget everything that was playing, and with it the sounds it held on to. */
    clear() {
      for (const p of playing) {
        p.source.stop();
        p.gain.disconnect();
      }
      playing = [];
    },
    /** Let everything die away at once. */
    hush(length = 0.09) {
      const now = context.currentTime;
      for (const p of playing)
        if (p.start > now) {
          p.source.stop();
          p.gain.disconnect();
        } else fadeVoice(p, now, length);
      playing = playing.filter((p) => p.start <= now);
    },
  };
}
export type Mixer = ReturnType<typeof createMixer>;
