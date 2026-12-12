'use client';

import Image from 'next/image';
import { useState } from 'react';
import { Music } from 'lucide-react';
import { artworkCandidates } from '@/lib/artwork';
import type { Song } from '@/lib/model';

const tones = ['rose', 'indigo', 'plum'] as const;

/** Apple serves its artwork at any square size; covers ask for one sharp at 3× density. */
const COVER_PX = 400;
/** Home's setlist stacks are at most 80px wide, so they need less. */
const STACK_PX = 240;

/**
 * Cover URLs that have already loaded this session. A cached cover starts visible instead of
 * fading in again every time Home mounts; only a first load fades.
 */
const loadedCovers = new Set<string>();

function monogram(title: string) {
  const words = title
    .replace(/['’]/g, '')
    .split(/[^A-Za-z0-9]+/)
    .filter((word) => word && !/^(the|a|an)$/i.test(word));
  const letters = `${words[0]?.[0] ?? ''}${words[1]?.[0] ?? words[0]?.[1] ?? ''}`;
  return letters.toUpperCase() || '•';
}

function monogramTone(title: string) {
  let hash = 0;
  for (const char of title) hash = (hash + char.charCodeAt(0)) % tones.length;
  return tones[hash];
}

export function SongArt({
  song,
  big = false,
  cover = false,
  eager = false,
  className = '',
}: {
  song: Song;
  big?: boolean;
  /** Large covers (Home header, grid and setlist stacks) load a sharper image, optionally at a given size. */
  cover?: boolean | number;
  /** Above-the-fold art loads straight away instead of waiting on lazy loading. */
  eager?: boolean;
  className?: string;
}) {
  const [failed, setFailed] = useState<readonly string[]>([]);
  const coverPx = cover === true ? COVER_PX : cover || undefined;
  const url =
    artworkCandidates(song.artworkUrl, coverPx).find((candidate) => !failed.includes(candidate)) ??
    '';
  const [loaded, setLoaded] = useState(() => (loadedCovers.has(url) ? url : ''));
  const markLoaded = () => {
    loadedCovers.add(url);
    setLoaded(url);
  };
  const showImage = Boolean(url);
  return (
    <span
      className={`song-art${big ? ' big' : ''}${showImage ? '' : ` monogram ${monogramTone(song.title)}`}${className ? ` ${className}` : ''}`}
      // Large covers fade in once decoded instead of snapping on over an empty tile.
      data-loaded={
        coverPx && showImage ? String(loaded === url || loadedCovers.has(url)) : undefined
      }
      aria-hidden="true"
    >
      {showImage ? (
        <Image
          key={url}
          src={url}
          alt=""
          width={coverPx ?? 100}
          height={coverPx ?? 100}
          unoptimized
          loading={eager ? 'eager' : 'lazy'}
          referrerPolicy="no-referrer"
          ref={(img) => {
            if (coverPx && loaded !== url && img?.complete && img.naturalWidth) markLoaded();
          }}
          onLoad={coverPx ? markLoaded : undefined}
          onError={() => setFailed((list) => [...list, url])}
        />
      ) : (
        // Drawn by CSS so axe's visible-text check (label-content-name-mismatch) doesn't read
        // the decorative monogram as the label of a link that wraps the art.
        <span className="song-art-monogram" data-monogram={monogram(song.title)} />
      )}
    </span>
  );
}

/**
 * A setlist icon: the front cover with up to two more peeking out behind it. Pass the songs
 * from `setlistCoverSongs`; with none, it falls back to the purple music-note tile. `cover`
 * loads sharper (240px) art for large stacks (Home, the setlist header); small list icons keep
 * the stored thumbnail.
 */
export function CoverStack({ songs, cover = false }: { songs: readonly Song[]; cover?: boolean }) {
  return (
    <span className="cover-stack" aria-hidden="true">
      {songs.length === 0 ? (
        <span className="cover-stack-empty">
          <Music aria-hidden="true" />
        </span>
      ) : (
        songs.map((song, index) => (
          <SongArt
            key={song.id}
            song={song}
            cover={cover && STACK_PX}
            className={`cover-stack-item depth-${index}`}
          />
        ))
      )}
    </span>
  );
}
