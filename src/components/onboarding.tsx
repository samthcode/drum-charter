'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { FileText, LoaderCircle, Search, X, Zap } from 'lucide-react';
import type { Rgb } from '@/lib/cover-colours';
import { artistLabel, compactDuration, pluralize } from '@/lib/format';
import type { Song } from '@/lib/model-core';
import { useAppRouter as useRouter } from '@/lib/navigation';
import { quickInputHref } from '@/lib/new-chart-events';
import { markOnboardingSeen } from '@/lib/onboarding';
import { CoverWash } from './cover-wash';
import { PillDock } from './pill-dock';
import { SongArt } from './song-art';
import { useCatalogue } from './song-search';
import { SAMPLE_SONG, useOpenChart } from './use-open-chart';

/** Three-pool opening wash (orchid, warm gold, rose) matching the approved CoverWash Bloom look. */
const ONBOARDING_WASH_FALLBACK: readonly [Rgb, Rgb, Rgb] = [
  [150, 100, 220],
  [138, 106, 42],
  [138, 58, 92],
];

const SUGGESTED_SONGS = [SAMPLE_SONG.title, 'Superstition', 'Rosanna'] as const;

const SKELETON_ROWS = [
  { title: '72%', artist: '44%' },
  { title: '58%', artist: '52%' },
  { title: '66%', artist: '38%' },
] as const;

export function FirstVisitOnboarding({
  hasMusicProviders,
  onSkip,
}: {
  hasMusicProviders: boolean;
  onSkip: () => void;
}) {
  const router = useRouter();
  const { blank, openRecording, cancelOpening, demo, opening } = useOpenChart();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [hoveredSong, setHoveredSong] = useState<Song | null>(null);
  const [lastWashSong, setLastWashSong] = useState<Song | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);

  const trimmed = query.trim();
  const catalogue = useCatalogue(trimmed);
  const matches = catalogue.songs;
  const activeMatchSong =
    hoveredSong && matches.some((song) => song.id === hoveredSong.id)
      ? hoveredSong
      : (matches[0] ?? null);

  // Hold the previous song's wash while a new query is still loading so it never snaps back
  // mid-typing, and return to the default 3-pool palette once cleared or settled with no match.
  const settledWashSong = !trimmed ? null : catalogue.busy ? lastWashSong : activeMatchSong;
  if (settledWashSong !== lastWashSong && !catalogue.busy) {
    setLastWashSong(settledWashSong);
  }
  const washSong = settledWashSong;

  useEffect(() => () => cancelOpening(), [cancelOpening]);

  const selectRecording = useCallback(
    (song: Song) => {
      if (opening) return;
      setWaiting(false);
      setOpeningId(song.id);
      setHoveredSong(song);
      markOnboardingSeen();
      void openRecording(song).finally(() => setOpeningId(null));
    },
    [opening, openRecording],
  );

  // If Enter was pressed while search was still running, open the first recording once it arrives.
  const openFirstRef = useRef(() => {});
  useEffect(() => {
    openFirstRef.current = () => {
      setWaiting(false);
      if (trimmed.length >= 2 && matches.length > 0) {
        selectRecording(matches[0]);
      }
    };
  });
  useEffect(() => {
    if (!waiting || catalogue.busy) return;
    const timer = window.setTimeout(() => openFirstRef.current(), 0);
    return () => window.clearTimeout(timer);
  }, [waiting, catalogue.busy]);

  function handleQueryChange(next: string) {
    setQuery(next);
    setHoveredSong(null);
    setWaiting(false);
    if (!next.trim()) setLastWashSong(null);
    if (opening) {
      cancelOpening();
      setOpeningId(null);
    }
  }

  function handleSkip() {
    cancelOpening();
    markOnboardingSeen();
    onSkip();
  }

  function handleInputNotes() {
    cancelOpening();
    setWaiting(false);
    markOnboardingSeen();
    router.push(quickInputHref(trimmed));
  }

  function handleStartFromScratch() {
    cancelOpening();
    setWaiting(false);
    markOnboardingSeen();
    blank(trimmed, false, 'chart');
  }

  function handleStartBlankUntitled() {
    cancelOpening();
    setWaiting(false);
    markOnboardingSeen();
    blank('', false, 'chart');
  }

  function handleExploreDemo() {
    cancelOpening();
    setWaiting(false);
    markOnboardingSeen();
    void demo();
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!trimmed) {
      inputRef.current?.focus();
      return;
    }
    if (trimmed.length < 2) return;
    if (catalogue.busy) {
      setWaiting(true);
      return;
    }
    if (matches.length > 0) {
      selectRecording(matches[0]);
    }
  }

  const statusAnnouncement = opening
    ? 'Preparing lyrics and sections…'
    : waiting
      ? 'Opening the first recording found…'
      : trimmed.length >= 2 && catalogue.busy
        ? 'Searching recordings…'
        : trimmed.length >= 2 && catalogue.error
          ? 'Could not reach recordings right now.'
          : trimmed.length >= 2 && matches.length === 0
            ? `No recording match for ${trimmed}.`
            : trimmed.length >= 2 && matches.length > 0
              ? `${pluralize(matches.length, 'recording')} found.`
              : '';

  return (
    <div className="onboarding">
      <CoverWash
        songs={washSong ? [washSong] : []}
        preload={matches.slice(0, 3)}
        fallback={ONBOARDING_WASH_FALLBACK}
        fixedPools
        keepPrevious
      />

      <p className="sr-only" role="status" aria-live="polite">
        {statusAnnouncement}
      </p>

      <div className="onboarding-inner">
        <header className="onboarding-top">
          <span className="onboarding-wordmark">DrumCharter</span>
          <button type="button" className="onboarding-skip" onClick={handleSkip}>
            Skip
          </button>
        </header>

        <div className="onboarding-hero">
          <h1>Start with a song title.</h1>
          <p>
            Pull lyrics &amp; tempo, write quick bars, or open a blank sheet — all saved offline.
          </p>
        </div>

        <form className="onboarding-search" role="search" onSubmit={handleSubmit}>
          <Search className="onboarding-search-icon" size={16} aria-hidden="true" />
          <input
            ref={inputRef}
            className="onboarding-search-input"
            type="search"
            value={query}
            maxLength={160}
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
            aria-label="Song title"
            placeholder="Song name…"
            onChange={(event) => handleQueryChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape' && query) {
                event.preventDefault();
                handleQueryChange('');
              }
            }}
          />
          {query ? (
            <button
              type="button"
              className="onboarding-search-clear"
              aria-label="Clear song title"
              onClick={() => {
                handleQueryChange('');
                inputRef.current?.focus();
              }}
            >
              <X size={16} aria-hidden="true" />
            </button>
          ) : null}
        </form>

        {!trimmed ? (
          <div className="onboarding-empty">
            <p>
              {hasMusicProviders
                ? 'Type any song above to search recordings, input quick notes, or start blank — or try one:'
                : 'Type any song title above to input quick notes or start blank.'}
            </p>
            {hasMusicProviders ? (
              <div className="onboarding-samples" role="group" aria-label="Example songs">
                {SUGGESTED_SONGS.map((title) => (
                  <button
                    key={title}
                    type="button"
                    className="onboarding-sample-chip"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => {
                      handleQueryChange(title);
                      inputRef.current?.focus();
                    }}
                  >
                    {title}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="onboarding-options">
            <section className="onboarding-get-card" aria-labelledby="onboarding-get-heading">
              <div className="onboarding-get-head">
                <h2 id="onboarding-get-heading" className="onboarding-get-title">
                  <span className="onboarding-get-dot" aria-hidden="true" />
                  Get your chart
                </h2>
                <span className="onboarding-get-meta">
                  {waiting
                    ? 'Opening first match…'
                    : !catalogue.busy && matches.length > 3
                      ? `${matches.length} recordings`
                      : 'Recordings'}
                </span>
              </div>

              <div className="onboarding-get-body">
                {trimmed.length < 2 ? (
                  <p className="onboarding-get-note">Keep typing to search recordings…</p>
                ) : catalogue.busy ? (
                  <div
                    className="onboarding-skel-list"
                    role="group"
                    aria-busy="true"
                    aria-label="Searching recordings"
                  >
                    {SKELETON_ROWS.map((row, index) => (
                      <div key={index} className="onboarding-skel-row">
                        <span className="onboarding-skel-box onboarding-skel-art" />
                        <span className="onboarding-skel-lines">
                          <span
                            className="onboarding-skel-box onboarding-skel-l1"
                            style={{ '--skel-w': row.title } as CSSProperties}
                          />
                          <span
                            className="onboarding-skel-box onboarding-skel-l2"
                            style={{ '--skel-w': row.artist } as CSSProperties}
                          />
                        </span>
                        <span className="onboarding-skel-box onboarding-skel-meta" />
                      </div>
                    ))}
                  </div>
                ) : catalogue.error ? (
                  <div className="onboarding-get-error">
                    <span>
                      Couldn&rsquo;t reach recordings right now — you can still use{' '}
                      <strong>Input your notes</strong> or <strong>Start from scratch</strong>.
                    </span>
                    <button
                      type="button"
                      className="onboarding-retry"
                      onClick={() => catalogue.retry()}
                    >
                      Retry
                    </button>
                  </div>
                ) : matches.length === 0 ? (
                  <p className="onboarding-get-note">
                    No recording match for{' '}
                    <strong className="onboarding-quoted">&ldquo;{trimmed}&rdquo;</strong> — jump
                    straight into <strong>Input your notes</strong> or{' '}
                    <strong>Start from scratch</strong>.
                  </p>
                ) : (
                  <ul className="onboarding-results" aria-label="Recording matches">
                    {matches.map((song, index) => {
                      const isOpening = openingId === song.id;
                      const badge = song.bpm
                        ? `${Math.round(song.bpm)} BPM`
                        : compactDuration(song.duration);
                      return (
                        <li key={`${trimmed}:${song.id}`}>
                          <button
                            type="button"
                            className="onboarding-result"
                            disabled={opening}
                            style={
                              { '--stagger-delay': `${Math.min(index, 4) * 55}ms` } as CSSProperties
                            }
                            onMouseDown={(event) => event.preventDefault()}
                            onMouseEnter={() => setHoveredSong(song)}
                            onFocus={() => setHoveredSong(song)}
                            onClick={() => selectRecording(song)}
                          >
                            <SongArt song={song} className="onboarding-result-art" />
                            <span className="onboarding-result-copy">
                              <strong>{song.title}</strong>
                              <small>{artistLabel(song.artist)}</small>
                            </span>
                            {isOpening ? (
                              <span className="onboarding-result-badge">
                                <LoaderCircle className="spin" size={13} aria-hidden="true" />
                                Opening…
                              </span>
                            ) : badge ? (
                              <span className="onboarding-result-badge">{badge}</span>
                            ) : null}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </section>

            <div className="onboarding-split">
              <button
                type="button"
                className="onboarding-tile onboarding-tile-notes"
                disabled={opening}
                onMouseDown={(event) => event.preventDefault()}
                onClick={handleInputNotes}
              >
                <Zap size={19} aria-hidden="true" />
                <span>
                  <strong>Input your notes</strong>
                  <small>Quick bars &amp; BPM</small>
                </span>
              </button>

              <button
                type="button"
                className="onboarding-tile onboarding-tile-scratch"
                disabled={opening}
                onMouseDown={(event) => event.preventDefault()}
                onClick={handleStartFromScratch}
              >
                <FileText size={19} aria-hidden="true" />
                <span>
                  <strong>Start from scratch</strong>
                  <small>Blank for &ldquo;{trimmed}&rdquo;</small>
                </span>
              </button>
            </div>
          </div>
        )}
      </div>

      <PillDock
        className="onboarding-pill-dock"
        idle={
          <div className="onboarding-dock-cells" role="group" aria-label="Other ways to start">
            <button
              type="button"
              className="pill-cell pill-flex pill-vdiv onboarding-dock-cell"
              disabled={opening}
              onClick={handleStartBlankUntitled}
            >
              <small aria-hidden="true">No title</small>
              <strong>Start blank</strong>
            </button>
            <button
              type="button"
              className="pill-cell pill-flex onboarding-dock-cell onboarding-dock-demo"
              title="Adds an editable Northbound demo chart to your library"
              disabled={opening}
              onClick={handleExploreDemo}
            >
              <small aria-hidden="true">Just looking</small>
              <strong>Explore demo</strong>
            </button>
          </div>
        }
      />
    </div>
  );
}
