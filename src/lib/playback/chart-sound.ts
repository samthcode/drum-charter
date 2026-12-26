import { createBank } from './bank';
import { BUILT_IN, soundsFor, type KitChoice } from './kits';
import { createMixer, type Balance } from './mixer';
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
  let uses = 0;
  return {
    /** Load what these strokes need. Until it is ready the song simply plays without them, or with
     * the kit it had. */
    async use(strokes: readonly Stroke[], kit: KitChoice) {
      const mine = ++uses;
      const change = async (choice: KitChoice) => {
        const sounds = soundsFor(strokes, choice);
        await Promise.all(sounds.map(bank.load));
        if (mine !== uses) return;
        mixer.setKit(choice);
        // Another chart or kit may have needed others.
        bank.keep(sounds);
      };
      // With no signal the drum machine steps in.
      await change(kit).catch(() => change(BUILT_IN));
    },
    /** Move the faders, smoothly if anything is sounding. */
    setMix: (balance: Balance) => mixer.setMix(balance, context.currentTime),
    /** Returns when it starts to sound. */
    strike({ stroke, rate }: GrooveStroke, at: number, humanise: number) {
      for (const hit of realise(stroke, { rate, humanise, random, has: mixer.has })) {
        const time = at + hit.offset - LIMITER;
        if (time > context.currentTime - 0.03) mixer.strike(hit, time, random);
      }
      return Math.max(context.currentTime, at - LIMITER);
    },
    /** Take back what has not sounded yet, and let what is ringing ring. */
    cancel: () => mixer.cancelFrom(context.currentTime),
    /** Take back what has not sounded yet and let the rest die away. */
    hush: () => mixer.hush(0.2),
    taps: mixer.taps,
  };
}
export type ChartSound = ReturnType<typeof createChartSound>;
