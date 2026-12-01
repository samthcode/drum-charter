'use client';

import { Sparkles } from 'lucide-react';
import Link from 'next/link';
import { recentSongs } from '@/lib/chart-names';
import { artistLabel, bpmLabel, pluralize } from '@/lib/format';
import { useWorkspace } from './workspace';
import { Button, EmptyState, ListBadge, SurfaceItem } from './ui';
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
                <Button kind="primary" onClick={demo}>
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
          <div className="home-section-head">
            <h2 id="home-setlists">Setlists</h2>
            <Link href="/setlists">All setlists</Link>
          </div>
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
                    meta={pluralize(setlist.entries.length, 'song')}
                    icon={<ListBadge />}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <SongSearch prioritizeSetlists />
    </div>
  );
}

function songLine(artist: string, bpm: number | null, sections: number, lyricsOnly = false) {
  const sectionLabel = lyricsOnly ? 'Lyrics' : pluralize(sections, 'section');
  return [artistLabel(artist), bpm ? bpmLabel(bpm) : '', sectionLabel].filter(Boolean).join(' · ');
}
