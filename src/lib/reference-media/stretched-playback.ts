import { keepAhead } from '../keep-ahead';
import { createGate } from './gate';
import { createStretch } from './stretch';

/** How much is made at once, in hundredths of a second, and how far ahead. */
const PIECES = 20;
const AHEAD = 0.6;
const PUMP_MS = 100;

/**
 * A decoded recording slowed down or sped up at its own pitch, for where an audio element can't be:
 * an iPhone can't turn one of those down. Its place comes from the context's own clock.
 */
export function startStretched(
  context: AudioContext,
  buffer: AudioBuffer,
  from: number,
  rate: number,
  level: number,
  ended: () => void,
) {
  const { sampleRate } = buffer;
  // On a whole sample, so that pieces laid end to end meet.
  const at = Math.ceil((context.currentTime + 0.01) * context.sampleRate) / context.sampleRate;
  const gate = createGate(context, level, at);
  const nodes = new Set<AudioBufferSourceNode>();
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, channel) =>
    buffer.getChannelData(channel),
  );
  const stretch = createStretch(channels, sampleRate, rate, from);
  let rest = () => {};
  let over = false;
  const finish = () => {
    if (over) return;
    over = true;
    rest();
    ended();
  };
  let laid = 0;
  const pump = (ahead: number) => {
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
      const node = context.createBufferSource();
      const last = stretch.over();
      node.buffer = piece;
      node.connect(gate.input);
      nodes.add(node);
      node.onended = () => {
        nodes.delete(node);
        if (last) finish();
      };
      node.start(when + late, late);
    }
  };
  // Nothing is left to play, and Safari never says that nothing has ended.
  if (from >= buffer.duration - 1 / sampleRate) window.setTimeout(finish);
  else {
    // Just enough to start on time, as making it all would hold that up. The rest follows at once.
    pump(PIECES / 200);
    window.setTimeout(() => {
      if (!over) rest = keepAhead(pump, AHEAD, PUMP_MS);
    });
  }
  return {
    time: () => Math.min(buffer.duration, from + Math.max(0, context.currentTime - at) * rate),
    setLevel: gate.setLevel,
    stop() {
      over = true;
      rest();
      const end = gate.close();
      for (const node of nodes) {
        node.onended = null;
        node.stop(end);
      }
    },
  };
}
