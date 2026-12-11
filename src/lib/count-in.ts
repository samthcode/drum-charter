import type { Preferences } from './preferences';

export type ClickSound = Preferences['clickSound'];
export type CountInLength = Preferences['countInLength'];

export type CountInOptions = {
  sound: ClickSound;
  accentBeatOne: boolean;
  length: CountInLength;
  volume: number; // 10..100
  meter?: string;
};

/** Parse the beats per bar from a meter string like "4/4", "3/4", "6/8". Falls back to 4. */
export function beatsPerBar(meter?: string): number {
  if (!meter) return 4;
  const match = meter.trim().match(/^(\d{1,2})\/(\d{1,2})$/);
  if (!match) return 4;
  const top = Number(match[1]);
  if (!Number.isInteger(top) || top < 1 || top > 16) return 4;
  return top;
}

/** Maximum beats to play for finite count-ins, or null for continuous loop. */
export function maxCountInBeats(length: CountInLength, meter?: string): number | null {
  const bar = beatsPerBar(meter);
  if (length === '1bar') return bar;
  if (length === '2bars' || length === 'call') return bar * 2;
  return null;
}

/**
 * Beats of the first bar that click in a called count-in ("1 … 2 … 1 2 3 4"): beat one and the
 * middle of an even bar (beat 3 in 4/4, 4 in 6/8), or just beat one in an odd bar.
 */
export function callBeats(meter?: string): number[] {
  const bar = beatsPerBar(meter);
  return bar >= 4 && bar % 2 === 0 ? [0, bar / 2] : [0];
}

/** Whether count-in beat `index` (0-based from the first beat) sounds. */
export function countInBeatSounds(length: CountInLength, index: number, meter?: string): boolean {
  if (length !== 'call' || index >= beatsPerBar(meter)) return true;
  return callBeats(meter).includes(index);
}

/**
 * The number to show for count-in beat `index` (0-based): the call ("1", "2") during a called
 * count-in's first bar, then the beat in its bar. Silent beats keep the last call.
 */
export function countInBeatLabel(length: CountInLength, index: number, meter?: string): number {
  const bar = beatsPerBar(meter);
  if (length === 'call' && index < bar) {
    return callBeats(meter).filter((beat) => beat <= index).length;
  }
  return (index % bar) + 1;
}

/** Synthesize a single count-in click at exact Web Audio timestamp `time`. */
export function playCountInClick(
  audio: AudioContext,
  time: number,
  options: { sound: ClickSound; accent: boolean; volume: number },
): void {
  if (options.sound === 'silent') return;
  const level = Math.max(0.02, Math.min(1, options.volume / 100));
  const peak = level * (options.accent ? 0.55 : 0.34);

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
    gain.connect(audio.destination);
    osc.start(time);
    osc.stop(time + 0.055);
    return;
  }

  if (options.sound === 'rim') {
    osc.type = 'sine';
    osc.frequency.setValueAtTime(options.accent ? 1920 : 1420, time);
    osc.frequency.exponentialRampToValueAtTime(options.accent ? 1100 : 880, time + 0.022);

    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(peak * 1.1, time + 0.0015);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.03);

    osc.connect(gain);
    gain.connect(audio.destination);
    osc.start(time);
    osc.stop(time + 0.035);
    return;
  }

  // Classic electronic beep (original DrumCharter timbre with accent & volume support)
  osc.type = 'square';
  osc.frequency.setValueAtTime(options.accent ? 1760 : 1320, time);
  gain.gain.setValueAtTime(0.0001, time);
  gain.gain.exponentialRampToValueAtTime(peak * 0.72, time + 0.002);
  gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.028);
  osc.connect(gain);
  gain.connect(audio.destination);
  osc.start(time);
  osc.stop(time + 0.04);
}

/**
 * Shared scheduler for both song sheet count-in and Settings 120 BPM live preview.
 * Fires `onBeat(beatInBar, isDownbeat)` tightly synchronized with each scheduled audio beat,
 * and calls `onComplete()` when a finite 1-bar or 2-bar count-in finishes.
 */
export function startCountInLoop({
  audio,
  bpm,
  options,
  onBeat,
  onComplete,
}: {
  audio: AudioContext | null;
  bpm: number;
  options: CountInOptions;
  onBeat?: (beatIndex: number, isDownbeat: boolean) => void;
  onComplete?: () => void;
}): () => void {
  const intervalSec = 60 / bpm;
  const barBeats = beatsPerBar(options.meter);
  const limit = maxCountInBeats(options.length, options.meter);

  let stopped = false;
  let beatCount = 0;
  let timer = 0;
  const beatTimers = new Set<number>();

  const scheduleVisual = (
    delayMs: number,
    beatInBar: number,
    isDownbeat: boolean,
    final: boolean,
  ) => {
    const id = window.setTimeout(
      () => {
        beatTimers.delete(id);
        if (stopped) return;
        onBeat?.(beatInBar, isDownbeat);
        if (final) {
          const doneId = window.setTimeout(
            () => {
              beatTimers.delete(doneId);
              if (!stopped) onComplete?.();
            },
            Math.min(intervalSec * 750, 380),
          );
          beatTimers.add(doneId);
        }
      },
      Math.max(0, delayMs),
    );
    beatTimers.add(id);
  };

  if (audio && options.sound !== 'silent') {
    let nextTime = audio.currentTime + 0.05;
    const pump = () => {
      if (stopped) return;
      while (nextTime < audio.currentTime + 0.14) {
        if (limit !== null && beatCount >= limit) {
          window.clearInterval(timer);
          return;
        }
        const beatInBar = beatCount % barBeats;
        const isDownbeat = beatInBar === 0 && options.accentBeatOne;
        const final = limit !== null && beatCount + 1 >= limit;
        // A called count-in rests between its calls; the rests still take their time.
        if (countInBeatSounds(options.length, beatCount, options.meter)) {
          playCountInClick(audio, nextTime, {
            sound: options.sound,
            accent: isDownbeat,
            volume: options.volume,
          });
          scheduleVisual((nextTime - audio.currentTime) * 1000, beatInBar, isDownbeat, final);
        }
        beatCount++;
        nextTime += intervalSec;
      }
    };
    pump();
    timer = window.setInterval(pump, 35);
  } else {
    // Silent visual-only pulse (or fallback when Web Audio isn't available)
    const tick = () => {
      if (stopped) return;
      if (limit !== null && beatCount >= limit) {
        window.clearInterval(timer);
        return;
      }
      const beatInBar = beatCount % barBeats;
      const isDownbeat = beatInBar === 0 && options.accentBeatOne;
      const final = limit !== null && beatCount + 1 >= limit;
      if (countInBeatSounds(options.length, beatCount, options.meter))
        onBeat?.(beatInBar, isDownbeat);
      beatCount++;
      if (final) {
        window.clearInterval(timer);
        const doneId = window.setTimeout(
          () => {
            beatTimers.delete(doneId);
            if (!stopped) onComplete?.();
          },
          Math.min(intervalSec * 750, 380),
        );
        beatTimers.add(doneId);
      }
    };
    tick();
    timer = window.setInterval(tick, intervalSec * 1000);
  }

  return () => {
    stopped = true;
    window.clearInterval(timer);
    for (const id of beatTimers) window.clearTimeout(id);
    beatTimers.clear();
  };
}
