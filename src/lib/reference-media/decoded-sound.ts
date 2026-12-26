import { createStretch } from './stretch';

/** Long enough to hide a cut, and too short to hear. */
const FADE = 0.005;
/** How much slowed-down sound is made at once, in hundredths of a second, and how far ahead. */
const PIECES = 20;
const AHEAD = 0.6;
/** A hidden page's timers may only run once a second. */
const AHEAD_HIDDEN = 1.6;
const PUMP_MS = 100;

export type DecodedSound = ReturnType<typeof createDecodedSound>;

/**
 * A recording held in memory and played through Web Audio, where its level can always be changed.
 * Its place is worked out from the context's own clock, so it is always what is being heard.
 */
export function createDecodedSound(
  context: AudioContext,
  buffer: AudioBuffer,
  onEnded: () => void,
) {
  const fader = context.createGain();
  fader.connect(context.destination);
  let rate = 1;
  let place = 0;
  let playing: { from: number; at: number; stop: () => void } | null = null;

  const time = () =>
    playing
      ? Math.min(
          buffer.duration,
          playing.from + Math.max(0, context.currentTime - playing.at) * rate,
        )
      : place;

  function start(from: number) {
    const gate = context.createGain();
    gate.connect(fader);
    // On a whole sample, so that pieces laid end to end meet.
    const at = Math.ceil((context.currentTime + 0.01) * context.sampleRate) / context.sampleRate;
    gate.gain.setValueAtTime(0, at);
    gate.gain.linearRampToValueAtTime(1, at + FADE);
    const nodes = new Set<AudioBufferSourceNode>();
    let timer = 0;
    const finish = () => {
      if (playing !== mine) return;
      window.clearInterval(timer);
      playing = null;
      place = buffer.duration;
      gate.disconnect();
      onEnded();
    };
    const sound = (piece: AudioBuffer, when: number, offset: number, last: boolean) => {
      const node = context.createBufferSource();
      node.buffer = piece;
      node.connect(gate);
      nodes.add(node);
      node.onended = () => {
        nodes.delete(node);
        if (last) finish();
      };
      node.start(when, offset);
    };
    const mine = {
      from,
      at,
      stop() {
        window.clearInterval(timer);
        const now = context.currentTime;
        gate.gain.cancelScheduledValues(now);
        gate.gain.setTargetAtTime(0, now, FADE / 3);
        for (const node of nodes) {
          node.onended = null;
          node.stop(now + FADE * 3);
        }
        window.setTimeout(() => gate.disconnect(), 100);
      },
    };
    playing = mine;
    const { sampleRate } = buffer;
    // Nothing is left to play, and Safari never says that nothing has ended.
    if (from >= buffer.duration - 1 / sampleRate) return void window.setTimeout(finish);
    if (rate === 1) return sound(buffer, at, from, true);
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, channel) =>
      buffer.getChannelData(channel),
    );
    const stretch = createStretch(channels, sampleRate, rate, from);
    let laid = 0;
    const pump = (ahead = document.hidden ? AHEAD_HIDDEN : AHEAD) => {
      while (!stretch.over() && at + laid / sampleRate < context.currentTime + ahead) {
        const made = stretch.read(PIECES);
        const when = at + laid / sampleRate;
        laid += made[0].length;
        const late = Math.max(0, context.currentTime - when);
        // After a long hold-up, what should have been heard by now is left out.
        if (late >= made[0].length / sampleRate) {
          if (stretch.over()) window.setTimeout(finish);
          continue;
        }
        const piece = context.createBuffer(made.length, made[0].length, sampleRate);
        made.forEach((samples, channel) => piece.copyToChannel(samples, channel));
        sound(piece, when + late, late, stretch.over());
      }
    };
    // Just enough to start on time, as making it all would hold that up. The rest follows at once.
    pump(PIECES / 200);
    timer = window.setInterval(() => pump(), PUMP_MS);
    window.setTimeout(() => playing === mine && pump());
  }
  function stop() {
    place = time();
    playing?.stop();
    playing = null;
  }

  return {
    time,
    playing: () => playing !== null,
    play() {
      if (!playing) start(place);
    },
    stop,
    seek(to: number) {
      const on = playing !== null;
      stop();
      place = Math.min(Math.max(0, to), buffer.duration);
      if (on) start(place);
    },
    setRate(next: number) {
      if (next === rate) return;
      const on = playing !== null;
      stop();
      rate = next;
      if (on) start(place);
    },
    setLevel(level: number, glide = true) {
      if (glide) fader.gain.setTargetAtTime(level, context.currentTime, 0.015);
      else fader.gain.value = level;
    },
  };
}
