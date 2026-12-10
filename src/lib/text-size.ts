/** Shared chart / lyric text-size range and formatting (14–30, 18 = 100%). */
export const MIN_TEXT_SIZE = 14;
export const MAX_TEXT_SIZE = 30;
const PX_PER_SCRUB_STEP = 11;

export function clampTextSize(value: number): number {
  return Math.max(MIN_TEXT_SIZE, Math.min(MAX_TEXT_SIZE, Math.round(value)));
}

/** Maps a horizontal drag distance to a clamped size: one step per `pxPerStep` pixels. */
export function scrubSizeFromDelta(
  startValue: number,
  deltaX: number,
  pxPerStep = PX_PER_SCRUB_STEP,
): number {
  const step = pxPerStep > 0 ? Math.round(deltaX / pxPerStep) : 0;
  return clampTextSize(startValue + step);
}

/** Chart scale reads as a percentage of 18; lyric size reads in pixels. */
export function formatTextSizeValue(value: number, relative: boolean): string {
  return relative ? `${Math.round((value / 18) * 100)}%` : `${value}px`;
}

/** Spoken equivalent of `formatTextSizeValue` for `aria-valuetext`. */
export function textSizeValueText(value: number, relative: boolean): string {
  return relative ? `${Math.round((value / 18) * 100)} percent` : `${value} pixels`;
}
