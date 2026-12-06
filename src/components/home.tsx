'use client';

import { useEffect, useRef } from 'react';
import { Download, Play, Plus, Sparkles, X } from 'lucide-react';
import { AppLink as Link } from './app-link';
import { preloadRoute, useAppRouter as useRouter } from '@/lib/navigation';
import { mainChart, recentSongs } from '@/lib/chart-names';
import { downloadLibraryBackup } from '@/lib/backup';
import { artistLabel, bpmLabel, pluralize } from '@/lib/format';
import { gigHref } from '@/lib/setlists';
import { useWorkspace } from './workspace';
import { useBackupHealth, usePreferences } from './preferences';
import { useToast } from './toast';
import { Busy, Button, EmptyState, IconButton, ListBadge, SurfaceItem } from './ui';
import { PillDock, PillHeroButton } from './pill-dock';
import { PillMenuButton } from './shell';
import { SongArt } from './song-art';
import { FIND_SONG, requestNewChart } from '@/lib/new-chart-events';
import { PillSearchBar, usePillSearch } from './song-search';
import { SAMPLE_SONG, useOpenChart } from './use-open-chart';

export function HomeView({ hasMusicProviders = false }: { hasMusicProviders?: boolean }) {
  const router = useRouter();
  const { library, ready } = useWorkspace();
  const { prefs } = usePreferences();
  const { backupReminder, markBackupDone, dismissBackupNudge } = useBackupHealth();
  const { showToast } = useToast();
  const { openSong, trySampleSong, demo, opening } = useOpenChart();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const search = usePillSearch({ prioritizeSetlists: true });
  const recent = recentSongs(library.songs, library.charts, prefs.recentLimit);
  const sortedSetlists = [...library.setlists].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  const setlists = sortedSetlists.slice(0, 5);
  const pinnedSetlist =
    prefs.homeOrder === 'pinned-first'
      ? (library.setlists.find((s) => s.id === prefs.pinnedSetlistId) ?? sortedSetlists[0] ?? null)
      : null;

  useEffect(() => {
    const focus = () => searchInputRef.current?.focus({ preventScroll: true });
    window.addEventListener(FIND_SONG, focus);
    return () => window.removeEventListener(FIND_SONG, focus);
  }, []);

  const songsSection = (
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
          Search for a song below, or tap + in the pill to start from scratch.
        </EmptyState>
      ) : (
        <ul className="surface-list">
          {recent.map(({ song, chart }) => {
            const targetChart =
              prefs.homeSongTarget === 'main' ? (mainChart(library.charts, song) ?? chart) : chart;
            const sections = targetChart.content.sections.filter((section) => !section.candidate);
            const lyricsOnly =
              sections.length === 0 &&
              (targetChart.view === 'lyrics' ||
                targetChart.source.raw.trim().length > 0 ||
                targetChart.source.lines.length > 0);
            return (
              <li
                key={song.id}
                onPointerEnter={() => preloadRoute(`/charts/${targetChart.id}/edit`)}
                onTouchStart={() => preloadRoute(`/charts/${targetChart.id}/edit`)}
              >
                <SurfaceItem
                  title={song.title}
                  meta={songLine(song.artist, targetChart.content.bpm, sections.length, lyricsOnly)}
                  icon={<SongArt song={song} />}
                  onClick={() => {
                    if (prefs.homeSongTarget === 'main') {
                      const preferred = mainChart(library.charts, song);
                      if (preferred) {
                        router.push(`/charts/${preferred.id}/edit`);
                        return;
                      }
                    }
                    openSong(song.id);
                  }}
                />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );

  const setlistsSection = (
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
  );

  return (
    <div className="home">
      <h1 className="home-wordmark">DrumCharter</h1>
      {backupReminder.due && (
        <div className="backup-nudge-banner" role="status">
          <div className="backup-nudge-copy">
            <strong>Back up your library</strong>
            <span>{backupReminder.reason}</span>
          </div>
          <div className="backup-nudge-actions">
            <Button
              kind="secondary"
              onClick={() => {
                downloadLibraryBackup(
                  library,
                  'drumcharter-library',
                  prefs.includePrefsInBackup ? prefs : undefined,
                );
                markBackupDone();
                showToast('Library backup downloaded');
              }}
            >
              <Download size={14} aria-hidden="true" />
              Back up now
            </Button>
            <IconButton label="Dismiss backup reminder" onClick={dismissBackupNudge}>
              <X size={16} aria-hidden="true" />
            </IconButton>
          </div>
        </div>
      )}
      {pinnedSetlist && (
        <section className="home-pinned-setlist" aria-labelledby="home-pinned-heading">
          <div className="home-pinned-info">
            <ListBadge name={pinnedSetlist.name} />
            <div className="home-pinned-copy">
              <span className="home-pinned-kicker">Pinned setlist</span>
              <h2 id="home-pinned-heading">{pinnedSetlist.name}</h2>
              <p className="muted small">{pluralize(pinnedSetlist.entries.length, 'song')}</p>
            </div>
          </div>
          <div className="home-pinned-actions">
            {pinnedSetlist.entries.length > 0 && (
              <Link
                className="button button-primary"
                href={gigHref(
                  pinnedSetlist.id,
                  pinnedSetlist.entries[0].id,
                  undefined,
                  prefs.gigStartFocus,
                )}
              >
                <Play size={15} aria-hidden="true" />
                Start set
              </Link>
            )}
            <Link className="button button-secondary" href={`/setlists/${pinnedSetlist.id}`}>
              Open setlist
            </Link>
          </div>
        </section>
      )}
      <div className="home-columns">
        {prefs.homeOrder === 'setlists-first' ? (
          <>
            {setlistsSection}
            {songsSection}
          </>
        ) : (
          <>
            {songsSection}
            {setlistsSection}
          </>
        )}
      </div>
      <PillDock
        above={search.results}
        anchor={<PillMenuButton />}
        idle={
          <PillSearchBar
            search={search}
            inputRef={searchInputRef}
            suffix={
              <PillHeroButton
                aria-label="New chart"
                iconOnly
                disabled={!ready}
                onClick={requestNewChart}
              >
                <Plus size={18} aria-hidden="true" />
              </PillHeroButton>
            }
          />
        }
      />
    </div>
  );
}

function songLine(artist: string, bpm: number | null, sections: number, lyricsOnly = false) {
  const sectionLabel = lyricsOnly ? 'Lyrics' : pluralize(sections, 'section');
  return [artistLabel(artist), bpm ? bpmLabel(bpm) : '', sectionLabel].filter(Boolean).join(' · ');
}
