import type { Strip } from './settings';

/** How loud each strip is just now, as its biggest swing from 0 to 1. It listens until closed. */
export function openMeters(context: BaseAudioContext, taps: Partial<Record<Strip, AudioNode>>) {
  const wave = new Float32Array(1024);
  const ears = Object.entries(taps).map(([strip, node]) => {
    const ear = context.createAnalyser();
    ear.fftSize = wave.length;
    node.connect(ear);
    return { strip, node, ear };
  });
  return {
    read(strip: Strip): number {
      const ear = ears.find((e) => e.strip === strip)?.ear;
      // A context that has been put to sleep still holds the last thing it heard.
      if (!ear || context.state !== 'running') return 0;
      ear.getFloatTimeDomainData(wave);
      return wave.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0);
    },
    close: () => ears.forEach(({ node, ear }) => node.disconnect(ear)),
  };
}
export type Meters = ReturnType<typeof openMeters>;
