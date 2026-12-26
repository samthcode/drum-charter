import { keepAhead } from './keep-ahead';
import { clickGain } from './playback/mix';
import type { Preferences } from './preferences';
import { clicksPerBar, tempoBeats, type TempoUnit } from './tempo-unit';

export { beatsPerBar } from './tempo-unit';

export type ClickSound = Preferences['clickSound'];
export type CountInLength = Preferences['countInLength'];

export type ClickOptions = {
  sound: ClickSound;
  accentBeatOne: boolean;
  /** The count-in pattern the click opens with before its steady beat. */
  countIn: CountInLength;
  meter?: string;
  /** What the BPM counts, when it is not the metre's written beat. */
  unit?: TempoUnit;
};

/** Beats in a count-in: none, one bar, or two (a called count-in is two bars long). */
export function countInBeats(length: CountInLength, meter?: string, unit?: TempoUnit): number {
  const bar = clicksPerBar(meter, unit);
  if (length === 'none') return 0;
  return length === '1bar' ? bar : bar * 2;
}

/**
 * Beats of the first bar that click in a called count-in ("1 … 2 … 1 2 3 4"): beat one and the
 * middle of an even bar (beat 3 in 4/4, 4 in 6/8 counted in quavers), or just beat one in an odd
 * bar or one of two beats.
 */
export function callBeats(meter?: string, unit?: TempoUnit): number[] {
  const bar = clicksPerBar(meter, unit);
  return bar >= 4 && bar % 2 === 0 ? [0, bar / 2] : [0];
}

/** Whether count-in beat `index` (0-based from the first beat) sounds. */
export function countInBeatSounds(
  length: CountInLength,
  index: number,
  meter?: string,
  unit?: TempoUnit,
): boolean {
  if (length !== 'call' || index >= clicksPerBar(meter, unit)) return true;
  return callBeats(meter, unit).includes(index);
}

/**
 * The number to show for count-in beat `index` (0-based): the call ("1", "2") during a called
 * count-in's first bar, then the beat in its bar. Silent beats keep the last call.
 */
export function countInBeatLabel(
  length: CountInLength,
  index: number,
  meter?: string,
  unit?: TempoUnit,
): number {
  const bar = clicksPerBar(meter, unit);
  if (length === 'call' && index < bar) {
    return callBeats(meter, unit).filter((beat) => beat <= index).length;
  }
  return (index % bar) + 1;
}

const faders = new WeakMap<AudioContext, GainNode>();
/** What an app-wide click plays through. */
export function clickFader(audio: AudioContext): GainNode {
  let fader = faders.get(audio);
  if (!fader) {
    fader = audio.createGain();
    fader.gain.value = clickGain();
    fader.connect(audio.destination);
    faders.set(audio, fader);
  }
  return fader;
}
/** Set how loud it is, in decibels up or down, even while it plays. */
export function setClickLevel(audio: AudioContext, level: number) {
  const fresh = !faders.has(audio);
  const { gain } = clickFader(audio);
  if (fresh) gain.value = clickGain(level);
  else gain.setTargetAtTime(clickGain(level), audio.currentTime, 0.015);
}

/**
 * Synthesize a single click at exact Web Audio timestamp `time`. Returns a function that
 * silences it if it has not sounded yet.
 */
export function scheduleClick(
  audio: AudioContext,
  time: number,
  options: {
    sound: ClickSound;
    accent: boolean;
    /** Beside a beat's, from 0 to 1. */
    strength?: number;
    output: AudioNode;
  },
): () => void {
  const { output, strength = 1 } = options;
  if (options.sound === 'silent') return () => {};
  const peak = strength * (options.accent ? 0.55 : 0.34);

  const osc = audio.createOscillator();
  const gain = audio.createGain();

  if (options.sound === 'woodblock') {
    osc.type = 'triangle';
    const startFreq = options.accent ? 1180 : 840;
    const endFreq = options.accent ? 780 : 560;
    osc.frequency.setValueAtTime(startFreq, time);
    osc.frequency.exponentialRampToValueAtTime(endFreq, time + 0.036);

    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(peak, time + 0.0025);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.05);

    osc.connect(gain);
    gain.connect(output);
    osc.start(time);
    osc.stop(time + 0.055);
    return () => gain.disconnect();
  }

  if (options.sound === 'rim') {
    osc.type = 'sine';
    osc.frequency.setValueAtTime(options.accent ? 1920 : 1420, time);
    osc.frequency.exponentialRampToValueAtTime(options.accent ? 1100 : 880, time + 0.022);

    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(peak * 1.1, time + 0.0015);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.03);

    osc.connect(gain);
    gain.connect(output);
    osc.start(time);
    osc.stop(time + 0.035);
    return () => gain.disconnect();
  }

  // Classic electronic beep (original DrumCharter timbre with accent & volume support)
  osc.type = 'square';
  osc.frequency.setValueAtTime(options.accent ? 1760 : 1320, time);
  gain.gain.setValueAtTime(0.0001, time);
  gain.gain.exponentialRampToValueAtTime(peak * 0.72, time + 0.002);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.028);
  osc.connect(gain);
  gain.connect(output);
  osc.start(time);
  osc.stop(time + 0.04);
  return () => gain.disconnect();
}

/**
 * The click on its own (the sheet's Click, the gig BPM chip and the Settings tester): the
 * count-in pattern, then a steady beat until the returned function stops it. Fires
 * `onBeat(beatInBar, isDownbeat, label)` in step with each sounded beat, where `label` is the
 * number a reader counts (the call during a called count-in, then the beat in its bar).
 */
export function startClickLoop({
  audio,
  bpm,
  options,
  onBeat,
}: {
  audio: AudioContext | null;
  bpm: number;
  options: ClickOptions;
  onBeat?: (beatInBar: number, isDownbeat: boolean, label: number) => void;
}): () => void {
  const barBeats = clicksPerBar(options.meter, options.unit);
  const intervalSec = (60 * tempoBeats(options.meter, options.unit)) / bpm / barBeats;

  let stopped = false;
  let beatCount = 0;
  let rest = () => {};
  const beatTimers = new Set<number>();
  const pending = new Set<() => void>();

  const beat = (index: number) => {
    const beatInBar = index % barBeats;
    return {
      beatInBar,
      isDownbeat: beatInBar === 0 && options.accentBeatOne,
      label: countInBeatLabel(options.countIn, index, options.meter, options.unit),
      // A called count-in rests between its calls; the rests still take their time.
      sounds: countInBeatSounds(options.countIn, index, options.meter, options.unit),
    };
  };

  if (audio && options.sound !== 'silent') {
    const output = clickFader(audio);
    let nextTime = audio.currentTime + 0.05;
    const pump = (ahead: number) => {
      // Catch up after the page was throttled rather than firing a burst of late clicks.
      if (nextTime < audio.currentTime) {
        const missed = Math.ceil((audio.currentTime - nextTime) / intervalSec);
        beatCount += missed;
        nextTime += missed * intervalSec;
      }
      while (nextTime < audio.currentTime + ahead) {
        const { beatInBar, isDownbeat, label, sounds } = beat(beatCount);
        if (sounds) {
          const cancel = scheduleClick(audio, nextTime, {
            sound: options.sound,
            accent: isDownbeat,
            output,
          });
          pending.add(cancel);
          const id = window.setTimeout(
            () => {
              beatTimers.delete(id);
              pending.delete(cancel);
              if (!stopped) onBeat?.(beatInBar, isDownbeat, label);
            },
            Math.max(0, (nextTime - audio.currentTime) * 1000),
          );
          beatTimers.add(id);
        }
        beatCount++;
        nextTime += intervalSec;
      }
    };
    rest = keepAhead(pump, 0.14, 35);
  } else {
    // Silent visual-only pulse (or fallback when Web Audio isn't available)
    const tick = () => {
      if (stopped) return;
      const { beatInBar, isDownbeat, label, sounds } = beat(beatCount);
      if (sounds) onBeat?.(beatInBar, isDownbeat, label);
      beatCount++;
    };
    tick();
    const timer = window.setInterval(tick, intervalSec * 1000);
    rest = () => window.clearInterval(timer);
  }

  return () => {
    stopped = true;
    rest();
    for (const id of beatTimers) window.clearTimeout(id);
    beatTimers.clear();
    for (const cancel of pending) cancel();
    pending.clear();
  };
}
