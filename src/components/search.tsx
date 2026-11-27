'use client';

import { ExternalLink } from 'lucide-react';
import type { Song } from '@/lib/model';

export function SheetMusicLinks({ song }: { song: Song }) {
  const q = encodeURIComponent(`${song.title} ${song.artist} drum sheet music free`);
  return (
    <div className="resource-links">
      <strong>Looking for sheet music?</strong>
      <p className="small muted">
        External searches, not verified matches or guaranteed free downloads. Check each score’s
        license and availability.
      </p>
      <a href={`https://www.google.com/search?q=${q}`} target="_blank" rel="noreferrer">
        Search for drum sheet music
        <ExternalLink size={13} />
      </a>
      <a
        href={`https://imslp.org/index.php?search=${encodeURIComponent(`${song.title} ${song.artist}`)}&title=Special:Search&go=Go`}
        target="_blank"
        rel="noreferrer"
      >
        Search IMSLP (mostly classical)
        <ExternalLink size={13} />
      </a>
    </div>
  );
}
