'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { artworkCandidates } from '@/lib/artwork';
import {
  SAMPLE_PX,
  cssColour,
  dominantColours,
  washColours,
  washSeed,
  washPools,
  type Rgb,
} from '@/lib/cover-colours';
import type { Song } from '@/lib/model';

/** Songs without usable artwork lend the wash one of the monogram tones, made brighter. */
const FALLBACK_TONES: readonly Rgb[] = [
  [138, 58, 92],
  [138, 106, 42],
  [90, 58, 138],
];

/** Colours per sampled cover URL for this session; `null` means the cover could not be read. */
const palettes = new Map<string, Rgb[] | null>();
const listeners = new Set<() => void>();
let version = 0;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function settle(url: string, colours: Rgb[] | null) {
  palettes.set(url, colours);
  version += 1;
  for (const listener of listeners) listener();
}

/** Reads a cover's main colours through a small canvas. Apple's artwork CDN allows CORS. */
function sample(url: string) {
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.referrerPolicy = 'no-referrer';
  image.decoding = 'async';
  image.onload = () => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = SAMPLE_PX;
      canvas.height = SAMPLE_PX;
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) return settle(url, null);
      context.drawImage(image, 0, 0, SAMPLE_PX, SAMPLE_PX);
      const colours = dominantColours(context.getImageData(0, 0, SAMPLE_PX, SAMPLE_PX).data);
      settle(url, colours.length ? colours : null);
    } catch {
      // A cover served without CORS taints the canvas; fall back to a tone.
      settle(url, null);
    }
  };
  image.onerror = () => settle(url, null);
  image.src = url;
}

/** Covers already asked for, so each is read at most once per session. */
const requested = new Set<string>();

function sampleUrl(song: Song) {
  return artworkCandidates(song.artworkUrl, SAMPLE_PX * 2)[0];
}

function fallbackTone(song: Song): Rgb[] {
  let hash = 0;
  for (const char of song.title) hash = (hash + char.charCodeAt(0)) % FALLBACK_TONES.length;
  return [FALLBACK_TONES[hash]];
}

/**
 * A wash behind the top of a page in the predominant colours of up to three covers, blended
 * as three soft pools of colour. Pass one song (Home's Latest) or the blend from
 * `coverWashSongs`. It fades in once every cover has been read.
 *
 * Home's pinned card passes its own `className`, the page wash's songs as `beside` so its
 * colours suit the page's, and a `fallback` tone for a setlist with no songs. The fallback
 * gives way to the page's own colour when the two would clash.
 */
export function CoverWash({
  songs,
  beside = [],
  preload = [],
  fallback,
  fixedPools = false,
  keepPrevious = false,
  className = 'cover-wash',
}: {
  songs: readonly Song[];
  beside?: readonly Song[];
  /** Extra songs whose covers should be sampled ahead of time (e.g. hoverable matches). */
  preload?: readonly Song[];
  fallback?: Rgb | readonly [Rgb, Rgb, Rgb];
  /** Keep ellipse coordinates stationary so colour changes cross-fade instead of snapping. */
  fixedPools?: boolean;
  /** Hold the last ready palette while a new cover is still being sampled. */
  keepPrevious?: boolean;
  className?: string;
}) {
  useSyncExternalStore(
    subscribe,
    () => version,
    () => 0,
  );
  const urls = [...songs, ...beside].map(sampleUrl);
  const preloadUrls = preload.map(sampleUrl);
  useEffect(() => {
    for (const url of [...urls, ...preloadUrls]) {
      if (url && !requested.has(url)) {
        requested.add(url);
        sample(url);
      }
    }
  });
  const ready = urls.every((url) => !url || palettes.has(url));
  const [instant] = useState(ready);
  const [held, setHeld] = useState<{ key: string; colours: Rgb[] } | null>(null);
  const fallbackPalette = fallback
    ? typeof fallback[0] === 'number'
      ? ([[fallback as Rgb]] as Rgb[][])
      : ((fallback as readonly [Rgb, Rgb, Rgb]).map((tone) => [tone]) as Rgb[][])
    : null;
  const paletteOf = (song: Song) => palettes.get(sampleUrl(song) ?? '') ?? fallbackTone(song);
  let colours: Rgb[] = [];
  if (ready && (songs.length > 0 || fallbackPalette)) {
    const suit = beside.length ? washColours(beside.map(paletteOf))[0] : undefined;
    colours = washColours(songs.length ? songs.map(paletteOf) : fallbackPalette!, suit);
  }
  const colourKey = colours.map((tone) => tone.join(',')).join('|');
  if (keepPrevious && colours.length === 3 && held?.key !== colourKey) {
    setHeld({ key: colourKey, colours });
  }
  if (songs.length === 0 && !fallback) return null;
  const shown = colours.length === 3 ? colours : keepPrevious && held ? held.colours : [];
  const pools = washPools(fixedPools ? 0 : washSeed(songs.map((song) => song.id).join()));
  return (
    <div className={className} data-instant={instant || undefined} aria-hidden="true">
      {shown.length === 3 && (
        <svg className="cover-wash-pools" viewBox="0 0 100 100" preserveAspectRatio="none">
          <rect width="100" height="100" fill={cssColour(shown[0])} opacity="0.55" />
          {pools.map((pool, index) => (
            <ellipse key={index} {...pool} fill={cssColour(shown[index])} />
          ))}
        </svg>
      )}
    </div>
  );
}
