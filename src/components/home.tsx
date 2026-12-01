'use client';

import { Sparkles } from 'lucide-react';
import Link from 'next/link';
import { recentSongs } from '@/lib/chart-names';
import { artistLabel, bpmLabel, pluralize } from '@/lib/format';
import { useWorkspace } from './workspace';
import { Busy, Button, EmptyState, ListBadge, SurfaceItem } from './ui';
import { SongArt } from './song-art';
import { SongSearch } from './song-search';
import { SAMPLE_SONG, useOpenChart } from './use-open-chart';

export function HomeView({ hasMusicProviders = false }: { hasMusicProviders?: boolean }) {
  const { library } = useWorkspace();
  const { openSong, trySampleSong, demo, opening } = useOpenChart();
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
                hasMusicProviders ? (
                  <div className="empty-suggestion">
                    <Button kind="primary" disabled={opening} onClick={() => void trySampleSong()}>
                      {opening ? (
                        <Busy>Preparing lyrics and sections…</Busy>
                      ) : (
                        <>
                          <Sparkles size={16} aria-hidden="true" />
                          {`Chart "${SAMPLE_SONG.title}"`}
                        </>
                      )}
                    </Button>
                    <span className="empty-suggestion-note">
                      Just a suggestion to try it out · {SAMPLE_SONG.artist}
                    </span>
                  </div>
                ) : (
                  <Button kind="primary" onClick={demo}>
                    <Sparkles size={16} aria-hidden="true" />
                    Try the demo
                  </Button>
                )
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
                    icon={<ListBadge name={setlist.name} />}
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
