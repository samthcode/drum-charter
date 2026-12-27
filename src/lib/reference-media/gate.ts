/** Long enough to hide a cut, and too short to hear. */
const FADE = 0.005;

/** What a recording plays through: its fader, which also hides the cuts where it starts and stops. */
export function createGate(context: AudioContext, level: number, at = context.currentTime) {
  const node = context.createGain();
  node.connect(context.destination);
  node.gain.setValueAtTime(0, at);
  node.gain.linearRampToValueAtTime(level, at + FADE);
  return {
    input: node,
    setLevel(next: number) {
      // Not before it has faded in, or the end of that would undo it.
      node.gain.setTargetAtTime(next, Math.max(context.currentTime, at + FADE), 0.015);
    },
    /** Fade out. Returns when that is done and its sources can stop. */
    close() {
      const now = context.currentTime;
      node.gain.cancelScheduledValues(now);
      node.gain.setTargetAtTime(0, now, FADE / 3);
      setTimeout(() => node.disconnect(), 100);
      return now + FADE * 3;
    },
  };
}
