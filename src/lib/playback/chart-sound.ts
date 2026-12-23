import { createBank } from './bank';
import { BUILT_IN, soundsFor, type KitChoice } from './kits';
import { createMixer, type Mix } from './mixer';
import type { Stroke } from './performance';
import { randomFrom, realise } from './realise';
import type { GrooveStroke } from './grooves';

/** The limiter looks this far ahead, so a stroke is handed over this much early. */
const LIMITER = 0.006;

/** Plays scores under a chart on the click's own audio clock, so the two stay together. */
export function createChartSound(context: AudioContext) {
  const bank = createBank(context);
  const mixer = createMixer(context, bank);
  const random = randomFrom(1);
  return {
    /** Load what these strokes need. Until it is ready the song simply plays without them. */
    async use(strokes: readonly Stroke[], kit: KitChoice, mix: Mix) {
      mixer.setMix(mix);
      const load = (choice: KitChoice) => Promise.all(soundsFor(strokes, choice).map(bank.load));
      try {
        await load(kit);
        mixer.setKit(kit);
      } catch {
        // With no signal the built-in kit steps in.
        mixer.setKit(BUILT_IN);
        await load(BUILT_IN).catch(() => undefined);
      }
    },
    strike({ stroke, rate }: GrooveStroke, at: number, humanise: number) {
      for (const hit of realise(stroke, { rate, humanise, random, has: mixer.has })) {
        const time = at + hit.offset - LIMITER;
        if (time > context.currentTime - 0.03) mixer.strike(hit, time, random);
      }
    },
    /** Take back what has not sounded yet and let the rest die away. */
    hush: () => mixer.hush(0.2),
  };
}
export type ChartSound = ReturnType<typeof createChartSound>;
