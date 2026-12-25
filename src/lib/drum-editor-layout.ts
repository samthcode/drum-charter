import { DRUMS, type Drum } from './drums';

/** Drums a tap on the BeatPad stave can enter. Shared lines resolve to the nearest of these. */
export const PAD_DRUMS: readonly Drum[] = [
  'kick',
  'snare',
  'hat',
  'pedal',
  'high',
  'mid',
  'floor',
  'ride',
  'crash',
  'floor2',
  'kick2',
];

/** Hat and ride variants first, then the other cymbals. Drums missing here sort last. */
const NON_PAD_ORDER: readonly Drum[] = ['open', 'bell', 'crash2', 'china', 'splash', 'cowbell'];
const nonPadRank = (drum: Drum) => {
  const i = NON_PAD_ORDER.indexOf(drum);
  return i < 0 ? NON_PAD_ORDER.length : i;
};
/** Everything the pad cannot reach, so the slim kit only has to offer these. */
export const NON_PAD_DRUMS: readonly Drum[] = DRUMS.filter((d) => !PAD_DRUMS.includes(d)).sort(
  (a, b) => nonPadRank(a) - nonPadRank(b),
);

export const SLIM_PAGE_SIZE = 3;
export function slimPages(drums: readonly Drum[], size = SLIM_PAGE_SIZE): Drum[][] {
  return Array.from({ length: Math.ceil(drums.length / size) }, (_, i) =>
    drums.slice(i * size, (i + 1) * size),
  );
}
