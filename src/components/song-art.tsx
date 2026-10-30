'use client';

import Image from 'next/image';
import { Music2 } from 'lucide-react';
import { useState } from 'react';
import type { Song } from '@/lib/model';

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

export function SongArt({ song, big = false }: { song: Song; big?: boolean }) {
  const [failedUrl, setFailedUrl] = useState('');
  const url = appleArtwork(song.artworkUrl);
  return (
    <div className={`song-art${big ? ' big' : ''}`} aria-hidden="true">
      {url && url !== failedUrl ? (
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
        <Music2 size={big ? 32 : 21} />
      )}
    </div>
  );
}
