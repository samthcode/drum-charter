import type { MediaSource } from './player';
import { clamp } from './sync';
import { ZOOMS } from './tape';

/**
 * How tall the waveform and the video may be. YouTube's terms ask for a player of at least 200 by
 * 200 pixels, so no drag, key or stored height goes under that. `chips` is where the waveform has
 * room for its controls below it.
 */
export const HEIGHTS = {
  audio: { min: 48, compact: 52, chips: 128, expanded: 156, max: 220 },
  youtube: { min: 200, compact: 200, expanded: 320, max: 360 },
} as const;

export type StageLook = Record<MediaSource, number> & { zoom: (typeof ZOOMS)[number] };

/** From nearer the small size to the large one, and back. */
export function nextHeight(source: MediaSource, height: number) {
  const { compact, expanded } = HEIGHTS[source];
  return height < (compact + expanded) / 2 ? expanded : compact;
}

/** What was last chosen on this device, less anything it can't be. */
export function parseStage(text: string | null): StageLook {
  let stored: Partial<Record<keyof StageLook, unknown>> = {};
  try {
    stored = JSON.parse(text ?? '{}') ?? {};
  } catch {
    /* Written by something else. */
  }
  const height = (source: MediaSource) => {
    const value = stored[source];
    const { min, compact, max } = HEIGHTS[source];
    return typeof value === 'number' && Number.isFinite(value) ? clamp(value, min, max) : compact;
  };
  return {
    audio: height('audio'),
    youtube: height('youtube'),
    zoom: ZOOMS.find((zoom) => zoom === stored.zoom) ?? 1,
  };
}

const KEY = 'drumcharter:reference-stage:v1';
export function readStage(): StageLook {
  try {
    return parseStage(localStorage.getItem(KEY));
  } catch {
    return parseStage(null); // Storage is blocked.
  }
}
export function writeStage(look: StageLook) {
  try {
    localStorage.setItem(KEY, JSON.stringify(look));
  } catch {
    /* It lasts as long as the page. */
  }
}
