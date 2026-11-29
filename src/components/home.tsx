'use client';

import { ListMusic, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { recentSongs } from '@/lib/chart-names';
import { useWorkspace } from './workspace';
import { Button, EmptyState, SurfaceItem } from './ui';
import { SongArt } from './song-art';
import { SongSearch } from './song-search';
import { useOpenChart } from './use-open-chart';

export function HomeView() {
  const { library } = useWorkspace();
  const { openSong, demo } = useOpenChart();
  const recent = recentSongs(library.songs, library.charts);
  const setlists = [...library.setlists]
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
    .slice(0, 5);
  return (
    <div className="home">
      <h1 className="sr-only">Home</h1>
      <div className="home-columns">
        <section className="home-section home-songs" aria-labelledby="recent-songs">
          <div className="home-section-head">
            <h2 id="recent-songs">Recent Songs</h2>
            <Link href="/songs">All songs</Link>
          </div>
          {recent.length === 0 ? (
            <EmptyState
              title="No songs yet"
              action={
                <Button onClick={demo}>
                  <Sparkles size={16} aria-hidden="true" />
                  Try the demo
                </Button>
              }
            >
              Search for a song below, or use New chart in the top right to search or start from
              scratch.
            </EmptyState>
          ) : (
            <ul className="surface-list">
              {recent.map(({ song, chart }) => {
                const sections = chart.content.sections.filter((section) => !section.candidate);
                const lyricsOnly =
                  sections.length === 0 &&
                  (chart.view === 'lyrics' ||
                    chart.source.raw.trim().length > 0 ||
                    chart.source.lines.length > 0);
                return (
                  <li key={song.id}>
                    <SurfaceItem
                      title={song.title}
                      meta={songLine(song.artist, chart.content.bpm, sections.length, lyricsOnly)}
                      icon={<SongArt song={song} />}
                      onClick={() => openSong(song.id)}
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </section>
        <section className="home-section home-setlists" aria-labelledby="home-setlists">
          <h2 id="home-setlists">Setlists</h2>
          {setlists.length === 0 ? (
            <SurfaceItem
              href="/setlists"
              title="No setlists yet"
              meta="Create one when a gig needs a running order"
              icon={<ListBadge />}
            />
          ) : (
            <ul className="surface-list">
              {setlists.map((setlist) => (
                <li key={setlist.id}>
                  <SurfaceItem
                    href={`/setlists/${setlist.id}`}
                    title={setlist.name}
                    meta={`${setlist.entries.length} ${setlist.entries.length === 1 ? 'song' : 'songs'}`}
                    icon={<ListBadge />}
                  />
                </li>
              ))}
              {library.setlists.length > setlists.length && (
                <li>
                  <SurfaceItem href="/setlists" title="All setlists" icon={<ListBadge />} />
                </li>
              )}
            </ul>
          )}
        </section>
      </div>
      <SongSearch prioritizeSetlists />
    </div>
  );
}

function ListBadge() {
  return (
    <span className="surface-badge" aria-hidden="true">
      <ListMusic size={16} />
    </span>
  );
}

function songLine(artist: string, bpm: number | null, sections: number, lyricsOnly = false) {
  const sectionLabel = lyricsOnly
    ? 'Lyrics'
    : sections === 1
      ? '1 section'
      : `${sections} sections`;
  return [artist || 'Artist not set', bpm ? `${bpm} BPM` : '', sectionLabel]
    .filter(Boolean)
    .join(' · ');
}
