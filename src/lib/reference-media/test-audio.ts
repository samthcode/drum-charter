/* Made-up recordings for tests: nothing here is anybody's music. */

export const RATE = 22_050;

/** The same noise every run. */
export function noise(seed = 1) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 0x80000000 - 1;
  };
}

type Beat = { bpm: number; seconds: number; lead?: number; tail?: number; offbeats?: boolean };

/** A kick on one and three, a snare on two and four, and hats, over a quiet floor. */
export function drumTrack({ bpm, seconds, lead = 0, tail = 0, offbeats = true }: Beat) {
  const samples = new Float32Array(Math.round((lead + seconds + tail) * RATE));
  const hiss = noise(7);
  const beat = 60 / bpm;
  const hit = (time: number, length: number, sound: (t: number) => number) => {
    const from = Math.round((lead + time) * RATE);
    for (let i = 0; i < length * RATE && from + i < samples.length; i++)
      samples[from + i] += sound(i / RATE);
  };
  for (let i = 0; i * beat < seconds - 0.2; i++) {
    if (i % 2 === 0)
      hit(i * beat, 0.16, (t) => 0.8 * Math.sin(2 * Math.PI * 60 * t) * Math.exp(-t * 22));
    else hit(i * beat, 0.14, (t) => 0.5 * hiss() * Math.exp(-t * 30));
    hit(i * beat, 0.04, (t) => 0.18 * hiss() * Math.exp(-t * 90));
    if (offbeats) hit((i + 0.5) * beat, 0.04, (t) => 0.12 * hiss() * Math.exp(-t * 90));
  }
  return samples;
}

/** Steady noise at each level for its number of seconds. */
export function levels(...parts: [amplitude: number, seconds: number][]) {
  const hiss = noise(3);
  const total = parts.reduce((sum, [, seconds]) => sum + seconds, 0);
  const samples = new Float32Array(Math.round(total * RATE));
  let at = 0;
  for (const [amplitude, seconds] of parts) {
    const end = Math.min(samples.length, at + Math.round(seconds * RATE));
    for (; at < end; at++) samples[at] = hiss() * amplitude;
  }
  return samples;
}

export type SyntheticSection = {
  bars: number;
  /** Chord root frequencies in Hz for distinct harmonic chroma per section type. */
  chords: readonly number[];
  /** Relative overall loudness (0.15..1.0). */
  energy: number;
  /** Drum density: sparse (kick/hat only), groove (kick+snare+8ths), heavy (16ths+crash). */
  density: 'sparse' | 'groove' | 'heavy';
  /** Optional drum fill in the final bar. */
  fillAtEnd?: boolean;
  /** Optional silent stop (in beats) at the start of the final bar. */
  stopAtEnd?: boolean;
};

/**
 * Synthesizes a multi-section song with drums, harmonic chords, optional count-in, metre,
 * fills and stops — deterministic and 100% synthetic.
 */
export function structuredSong({
  bpm = 120,
  meter = '4/4',
  lead = 0,
  countInBeats = 0,
  sections,
}: {
  bpm?: number;
  meter?: '4/4' | '3/4' | '6/8';
  lead?: number;
  countInBeats?: number;
  sections: readonly SyntheticSection[];
}) {
  const hiss = noise(42);
  const beatsPerBar = meter === '3/4' ? 3 : meter === '6/8' ? 2 : 4;
  const beatSec = 60 / bpm;
  const totalBars = sections.reduce((sum, s) => sum + s.bars, 0);
  const totalSec = lead + (countInBeats + totalBars * beatsPerBar) * beatSec + 0.5;
  const samples = new Float32Array(Math.round(totalSec * RATE));

  const add = (startSec: number, lenSec: number, fn: (t: number) => number) => {
    const from = Math.round(startSec * RATE);
    const count = Math.round(lenSec * RATE);
    for (let i = 0; i < count && from + i < samples.length; i++) {
      if (from + i >= 0) samples[from + i] += fn(i / RATE);
    }
  };
  const kick = (t: number, gain: number) =>
    add(
      t,
      0.16,
      (x) => gain * Math.sin(2 * Math.PI * (55 + 45 * Math.exp(-x * 35)) * x) * Math.exp(-x * 20),
    );
  const snare = (t: number, gain: number) =>
    add(
      t,
      0.14,
      (x) => gain * (0.65 * hiss() + 0.35 * Math.sin(2 * Math.PI * 190 * x)) * Math.exp(-x * 26),
    );
  const hat = (t: number, gain: number) => add(t, 0.04, (x) => gain * hiss() * Math.exp(-x * 85));
  const stick = (t: number) =>
    add(t, 0.035, (x) => 0.55 * Math.sin(2 * Math.PI * 2400 * x) * Math.exp(-x * 110));

  // Optional crisp high-frequency stick count-in before bar 1.
  for (let c = 0; c < countInBeats; c++) {
    stick(lead + c * beatSec);
  }

  let barCursor = lead + countInBeats * beatSec;
  for (const sec of sections) {
    const barSec = beatsPerBar * beatSec;
    for (let b = 0; b < sec.bars; b++) {
      const barStart = barCursor + b * barSec;
      const isLastBar = b === sec.bars - 1;
      if (sec.stopAtEnd && isLastBar) {
        // Hard hit on beat 1, then dramatic silence for the rest of the bar.
        kick(barStart, 0.9 * sec.energy);
        snare(barStart, 0.7 * sec.energy);
        continue;
      }

      // Harmonic chord pad so chroma distinguishes Verse / Chorus / Bridge cleanly.
      const root = sec.chords[b % sec.chords.length];
      add(barStart, barSec * 0.94, (x) => {
        const env = Math.min(1, x / 0.03) * Math.exp(-x * 0.5);
        return (
          0.18 *
          sec.energy *
          env *
          (Math.sin(2 * Math.PI * root * x) +
            0.6 * Math.sin(2 * Math.PI * root * 1.25 * x) +
            0.5 * Math.sin(2 * Math.PI * root * 1.5 * x))
        );
      });

      for (let beat = 0; beat < beatsPerBar; beat++) {
        const bt = barStart + beat * beatSec;
        if (meter === '3/4') {
          if (beat === 0) kick(bt, 0.85 * sec.energy);
          else snare(bt, 0.35 * sec.energy);
          hat(bt, 0.16 * sec.energy);
          if (sec.density !== 'sparse') hat(bt + beatSec * 0.5, 0.1 * sec.energy);
        } else if (meter === '6/8') {
          if (beat === 0) kick(bt, 0.85 * sec.energy);
          else snare(bt, 0.55 * sec.energy);
          // Compound triple subdivisions (1/3 and 2/3 of each dotted-crotchet beat).
          hat(bt, 0.18 * sec.energy);
          hat(bt + beatSec / 3, 0.16 * sec.energy);
          hat(bt + (beatSec * 2) / 3, 0.18 * sec.energy);
          if (sec.density === 'heavy') kick(bt + (beatSec * 2) / 3, 0.45 * sec.energy);
        } else {
          // 4/4
          if (beat === 0) kick(bt, 0.9 * sec.energy);
          else if (beat === 2 && sec.density !== 'sparse') kick(bt, 0.72 * sec.energy);
          if ((beat === 1 || beat === 3) && sec.density !== 'sparse') snare(bt, 0.65 * sec.energy);
          hat(bt, 0.18 * sec.energy);
          if (sec.density !== 'sparse') hat(bt + beatSec * 0.5, 0.14 * sec.energy);
          if (sec.density === 'heavy') {
            hat(bt + beatSec * 0.25, 0.14 * sec.energy);
            hat(bt + beatSec * 0.75, 0.14 * sec.energy);
          }
        }
      }

      // Rapid snare/tom fill in the final half-bar before a transition.
      if (sec.fillAtEnd && isLastBar) {
        const fillStart = barStart + barSec * 0.5;
        for (let k = 0; k < 8; k++) {
          snare(fillStart + k * (beatSec * 0.25), 0.75 * sec.energy);
          hat(fillStart + k * (beatSec * 0.25), 0.35 * sec.energy);
        }
      }
    }
    barCursor += sec.bars * barSec;
  }

  // Gentle soft clip to keep within [-1, 1].
  for (let i = 0; i < samples.length; i++) samples[i] = Math.tanh(samples[i]);
  return samples;
}

/** Synthesizes a drum track whose tempo shifts cleanly partway through. */
export function tempoShiftTrack({
  bpmA,
  secondsA,
  bpmB,
  secondsB,
}: {
  bpmA: number;
  secondsA: number;
  bpmB: number;
  secondsB: number;
}) {
  const a = drumTrack({ bpm: bpmA, seconds: secondsA });
  const b = drumTrack({ bpm: bpmB, seconds: secondsB });
  const out = new Float32Array(a.length + b.length);
  out.set(a, 0);
  out.set(b, a.length);
  return out;
}
