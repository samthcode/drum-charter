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

/** Width of the bar controls beside the stave, and the space between them (CSS px). */
export const BAR_OPS_WIDTH = 172;
export const BAR_OPS_GAP = 14;
/** Below this the stave needs the full width, staying above the 519px phone layout breakpoint. */
export const MIN_BESIDE_WIDTH = 520;
/** The bar must grow by 6% to move the controls beside it, and shrink by 2% to move them back. */
const ENTER_BESIDE = 1.06;
const LEAVE_BESIDE = 0.98;

/**
 * Whether the bar controls sit beside the current bar rather than above it. Beside, the bar
 * gains the controls' height and loses their width, which suits tall or sparse bars.
 */
export function barOpsBeside({
  width,
  staveHeight,
  opsHeight,
  aspect,
  beside,
}: {
  /** Editor body width. */
  width: number;
  /** Height available to the stave while the controls are stacked above it. */
  staveHeight: number;
  /** Height of the stacked controls, reclaimed when they move beside the stave. */
  opsHeight: number;
  /** Width over height of the drawn bar. */
  aspect: number;
  /** The current layout, so a hit near the cutoff cannot flicker between the two. */
  beside: boolean;
}): boolean {
  if (width < MIN_BESIDE_WIDTH || staveHeight <= 0 || !(aspect > 0)) return false;
  const stackedHeight = Math.min(width / aspect, staveHeight);
  const besideHeight = Math.min(
    (width - BAR_OPS_WIDTH - BAR_OPS_GAP) / aspect,
    staveHeight + opsHeight,
  );
  const gain = besideHeight / stackedHeight;
  return beside ? gain > LEAVE_BESIDE : gain >= ENTER_BESIDE;
}
