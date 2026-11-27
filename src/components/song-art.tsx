'use client';

import Image from 'next/image';
import { useState } from 'react';
import type { Song } from '@/lib/model';

const tones = ['rose', 'indigo', 'plum'] as const;

function appleArtwork(value: string | undefined) {
  try {
    const url = new URL(value ?? '');
    return url.protocol === 'https:' && url.hostname.endsWith('.mzstatic.com') && !url.port
      ? url.href
      : '';
  } catch {
    return '';
  }
}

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

export function SongArt({ song, big = false }: { song: Song; big?: boolean }) {
  const [failedUrl, setFailedUrl] = useState('');
  const url = appleArtwork(song.artworkUrl);
  const showImage = Boolean(url) && url !== failedUrl;
  return (
    <div
      className={`song-art${big ? ' big' : ''}${showImage ? '' : ` monogram ${monogramTone(song.title)}`}`}
      aria-hidden="true"
    >
      {showImage ? (
        <Image
          src={url}
          alt=""
          width={100}
          height={100}
          unoptimized
          referrerPolicy="no-referrer"
          onError={() => setFailedUrl(url)}
        />
      ) : (
        <span>{monogram(song.title)}</span>
      )}
    </div>
  );
}
