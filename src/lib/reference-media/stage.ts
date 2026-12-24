import type { MediaSource } from './player';
import { clamp } from './sync';
import { ZOOMS } from './tape';

/**
 * How tall the waveform and the video may be. YouTube's terms ask for a player of at least 200 by
 * 200 pixels, so no drag, key or stored height goes under that. The waveform's controls come out
 * below it between `bare` and `chips`.
 */
export const HEIGHTS = {
  audio: { min: 48, compact: 52, bare: 88, chips: 128, expanded: 156, max: 220 },
  youtube: { min: 200, compact: 200, expanded: 320, max: 360 },
} as const;

/**
 * A waveform can't rest with half a row of controls below it, so a height in between goes to the
 * nearer end, or on past the gap in the direction (`by`) it was moving.
 */
export function settle(source: MediaSource, height: number, by = 0): number {
  if (source === 'youtube') return height;
  const { bare, chips } = HEIGHTS.audio;
  if (height <= bare || height >= chips) return height;
  return by > 0 || (by === 0 && height - bare > chips - height) ? chips : bare;
}

/** The tallest it may be drawn where there is `room` for so many pixels. */
export function tallest(source: MediaSource, room: number): number {
  const { min, max } = HEIGHTS[source];
  return settle(source, clamp(Math.floor(room), min, max), -1);
}

export type StageLook = Record<MediaSource, number> & { zoom: (typeof ZOOMS)[number] };

/** From nearer the small size to the large one, and back, where `most` is all that fits. */
export function nextHeight(source: MediaSource, height: number, most = Infinity) {
  const { compact, expanded } = HEIGHTS[source];
  return height < (compact + Math.min(expanded, most)) / 2 ? expanded : compact;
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
    return typeof value === 'number' && Number.isFinite(value)
      ? settle(source, clamp(value, min, max))
      : compact;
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
