'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight, Download, Library, Pin, Play, Plus, Sparkles, X } from 'lucide-react';
import { AppLink as Link } from './app-link';
import {
  chartStats,
  homeMainChart,
  homePinnedSetlist,
  homeRecentCount,
  homeRecents,
  homeSetlistsFirst,
} from '@/lib/home';
import type { Chart, Song } from '@/lib/model-core';
import type { Rgb } from '@/lib/cover-colours';
import {
  hasSeenOnboarding,
  isLibraryEmpty,
  markOnboardingSeen,
  shouldShowOnboarding,
} from '@/lib/onboarding';
import { useRecoveryFiles } from './recovery-files';
import { downloadLibraryBackup } from '@/lib/backup';
import { artistLabel, bpmLabel, pluralize } from '@/lib/format';
import { gigHref, setlistCoverSongs } from '@/lib/setlists';
import { useWorkspace, useWorkspaceStatus } from './workspace';
import { useBackupHealth, usePreferences } from './preferences';
import { useBackupCheck } from './use-backup-check';
import { Busy, Button, EmptyState, SurfaceItem } from './ui';
import { NewSetlistSheet } from './new-setlist-sheet';
import { FirstVisitOnboarding } from './onboarding';
import { PillDock, PillHeroButton } from './pill-dock';
import { PillMenuButton } from './shell';
import { CoverStack, SongArt } from './song-art';
import { CoverWash } from './cover-wash';
import { FIND_SONG, requestNewChart } from '@/lib/new-chart-events';
import { PillSearchBar, usePillSearch } from './song-search';
import { SAMPLE_SONG, useOpenChart } from './use-open-chart';
import { focusInPlace } from './use-visual-viewport';

/** The pinned card's wash for a setlist with no covers yet: the orchid of the chart's anchor. */
const PINNED_FALLBACK: Rgb = [150, 100, 220];

/** How many columns the grid lays out now (three until it is measured), so rows fill up. */
function useGridColumns(grid: HTMLElement | null) {
  const [columns, setColumns] = useState(3);
  useLayoutEffect(() => {
    if (!grid) return;
    const measure = () => {
      const count = getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length;
      if (count) setColumns(count);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    return () => observer.disconnect();
  }, [grid]);
  return columns;
}

export function HomeView({ hasMusicProviders = false }: { hasMusicProviders?: boolean }) {
  const { library, ready } = useWorkspace();
  const { status, error } = useWorkspaceStatus();
  const recovery = useRecoveryFiles();
  const { prefs } = usePreferences();
  const { backupReminder, markBackupDone, dismissBackupNudge } = useBackupHealth();
  const { reportBackup } = useBackupCheck();
  const { trySampleSong, demo, opening } = useOpenChart();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const search = usePillSearch({ prioritizeSetlists: true });
  const [grid, setGrid] = useState<HTMLUListElement | null>(null);
  const columns = useGridColumns(grid);
  const { latest, rest } = homeRecents(
    library.songs,
    library.charts,
    homeRecentCount(columns, prefs.recentRows),
  );
  const [creatingSetlist, setCreatingSetlist] = useState(false);
  // Read the seen flag once on mount so marking onboarding seen mid-open doesn't unmount it.
  const [onboardingSeen, setOnboardingSeen] = useState(hasSeenOnboarding);
  const storageBlocked = status === 'error' || status === 'conflict' || Boolean(error);
  const showOnboarding = shouldShowOnboarding(ready, library, onboardingSeen, storageBlocked);
  const sortedSetlists = [...library.setlists].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  const pinnedSetlist = homePinnedSetlist(library.setlists, prefs);
  // The pinned card already shows its setlist. Three keep Recent Songs in reach on a phone;
  // All setlists has the rest.
  const setlists = sortedSetlists.filter((s) => s !== pinnedSetlist).slice(0, 3);

  useEffect(() => {
    if (ready && !isLibraryEmpty(library) && !hasSeenOnboarding()) {
      markOnboardingSeen();
    }
  }, [ready, library]);

  useEffect(() => {
    const focus = () => focusInPlace(searchInputRef.current);
    window.addEventListener(FIND_SONG, focus);
    return () => window.removeEventListener(FIND_SONG, focus);
  }, []);

  /** The chart a recent song opens (main arrangement when preferred, else its latest edit). */
  const recentChart = (song: Song, latestChart: Chart) =>
    homeMainChart(library.charts, song, prefs.homeSongTarget) ?? latestChart;

  // With one song, Latest already shows it; a grid holding only the All songs tile reads as empty.
  const songsSection =
    latest && rest.length === 0 ? null : (
      <section className="home-section home-songs" aria-labelledby="recent-songs">
        <div className="home-section-head">
          <h2 id="recent-songs">Recent Songs</h2>
          {latest && <Link href="/songs">All songs</Link>}
        </div>
        {!latest ? (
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
          <ul className="home-grid" ref={setGrid}>
            {rest.map(({ song, chart }) => {
              const target = recentChart(song, chart);
              const { bpm } = chartStats(target);
              return (
                <li key={song.id}>
                  <Link href={chartHref(target)} className="home-tile">
                    <SongArt song={song} cover className="home-tile-art" />
                    <strong className="home-tile-title">{song.title}</strong>
                    <span className="home-tile-artist">{artistLabel(song.artist)}</span>
                    {bpm ? (
                      <span className="home-chip home-tile-bpm">{bpmLabel(target.content)}</span>
                    ) : null}
                  </Link>
                </li>
              );
            })}
            <li>
              <Link href="/songs" className="home-tile home-tile-all">
                <span className="home-tile-all-box">
                  <Library size={20} aria-hidden="true" />
                  <span>All songs</span>
                </span>
              </Link>
            </li>
          </ul>
        )}
      </section>
    );

  const setlistsSection = (
    <section className="home-section home-setlists" aria-labelledby="home-setlists">
      <div className="home-section-head">
        <h2 id="home-setlists">Setlists</h2>
        {library.setlists.length > 0 && <Link href="/setlists">All setlists</Link>}
      </div>
      <ul className="surface-list home-setlist-list">
        {setlists.length === 0 ? (
          <li className="home-setlist-invite">
            <SurfaceItem
              title="Make a setlist"
              meta="Plan a running order"
              icon={<CoverStack songs={[]} />}
              chip={<Plus className="home-setlist-end" size={18} aria-hidden="true" />}
              onClick={() => setCreatingSetlist(true)}
            />
          </li>
        ) : (
          setlists.map((setlist) => (
            <li key={setlist.id}>
              <SurfaceItem
                href={`/setlists/${setlist.id}`}
                title={setlist.name}
                meta={pluralize(setlist.entries.length, 'song')}
                icon={<CoverStack songs={setlistCoverSongs(library, setlist)} cover />}
                chip={<ChevronRight className="home-setlist-end" size={18} aria-hidden="true" />}
              />
            </li>
          ))
        )}
      </ul>
    </section>
  );

  // With no setlists yet, the invitation waits below the songs instead of leading the page.
  const setlistsFirst = homeSetlistsFirst(prefs.homeOrder, setlists.length);
  // When the pinned card is the only setlist, a second invitation below would send mixed signals.
  const setlistsShown = pinnedSetlist && setlists.length === 0 ? null : setlistsSection;

  if (showOnboarding) {
    return (
      <>
        {recovery.dialog}
        <FirstVisitOnboarding
          hasMusicProviders={hasMusicProviders}
          onSkip={() => setOnboardingSeen(true)}
        />
      </>
    );
  }

  return (
    <div className="home">
      {recovery.dialog}
      {latest && <CoverWash songs={[latest.song]} />}
      <h1 className="home-wordmark">DrumCharter</h1>
      {latest && <LatestHeader song={latest.song} chart={recentChart(latest.song, latest.chart)} />}
      {backupReminder.due && (
        <div className="backup-line" role="status">
          <Download className="backup-line-icon" size={16} aria-hidden="true" />
          <span className="backup-line-reason">{backupReminder.reason}</span>
          <button
            type="button"
            className="backup-line-action"
            onClick={() => {
              const downloaded = downloadLibraryBackup(
                library,
                'drumcharter-library',
                prefs.includePrefsInBackup ? prefs : undefined,
              );
              if (!downloaded) {
                recovery.offer(library, prefs.includePrefsInBackup ? prefs : undefined);
                return;
              }
              void reportBackup(downloaded, 'Library backup downloaded', markBackupDone);
            }}
          >
            Back up
          </button>
          <button
            type="button"
            className="backup-line-dismiss"
            aria-label="Dismiss backup reminder"
            onClick={dismissBackupNudge}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      )}
      {pinnedSetlist && (
        <section className="home-pinned-setlist" aria-labelledby="home-pinned-heading">
          <CoverWash
            songs={setlistCoverSongs(library, pinnedSetlist)}
            beside={latest ? [latest.song] : []}
            fallback={PINNED_FALLBACK}
            className="home-pinned-wash"
          />
          <div className="home-pinned-info">
            <CoverStack songs={setlistCoverSongs(library, pinnedSetlist)} cover />
            <div className="home-pinned-copy">
              <span className="home-kicker">
                <Pin size={11} aria-hidden="true" />
                Pinned setlist
              </span>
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
        {setlistsFirst ? (
          <>
            {setlistsShown}
            {songsSection}
          </>
        ) : (
          <>
            {songsSection}
            {setlistsShown}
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
      {creatingSetlist && <NewSetlistSheet onClose={() => setCreatingSetlist(false)} />}
    </div>
  );
}

function chartHref(chart: Chart) {
  return `/charts/${chart.id}/edit`;
}

/** The most recent song, sitting directly on its own blurred cover wash. */
function LatestHeader({ song, chart }: { song: Song; chart: Chart }) {
  const stats = chartStats(chart);
  const detail = stats.lyricsOnly
    ? 'Lyrics'
    : stats.sections > 0
      ? pluralize(stats.sections, 'section')
      : null;
  return (
    <div className="home-latest">
      <Link href={chartHref(chart)} className="home-latest-link">
        <SongArt song={song} cover eager className="home-latest-art" />
        <span className="home-latest-copy">
          <span className="home-kicker">Latest</span>
          <strong className="home-latest-title">{song.title}</strong>
          <span className="home-latest-artist">{artistLabel(song.artist)}</span>
          {stats.bpm || detail ? (
            <span className="home-chips">
              {stats.bpm ? <span className="home-chip">{bpmLabel(chart.content)}</span> : null}
              {detail ? <span className="home-chip">{detail}</span> : null}
            </span>
          ) : null}
        </span>
      </Link>
    </div>
  );
}
