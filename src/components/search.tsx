'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, ChevronDown, ExternalLink, FilePlus2, Search } from 'lucide-react';
import { DEFAULT_SEARCH_PROVIDER, SongSchema, type LyricSource, type Song } from '@/lib/model';
import { newChartForSong } from '@/lib/chart-names';
import { attachLyricTiming, parseLyrics } from '@/lib/sectioning';
import { safeExternalUrl } from '@/lib/storage';
import { api, SongPreview } from './audio';
import { Button, Busy, durationLabel, EmptyState, ErrorMessage, Field, Modal } from './ui';
import { useWorkspace } from './workspace';
import { SongArt } from './song-art';
import type { LyricsMatch } from './source-import';
import styles from './search-desk.module.css';
import { Select } from './select';
import checkboxStyles from './checkbox.module.css';

const musicSources = [
  { value: 'itunes', label: 'Apple song search' },
  { value: 'musicbrainz', label: 'MusicBrainz' },
];

export function SearchView() {
  const [query, setQuery] = useState(''),
    [provider, setProvider] = useState<string>(DEFAULT_SEARCH_PROVIDER);
  const [results, setResults] = useState<Song[] | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [selected, setSelected] = useState<Song | null>(null),
    [notice, setNotice] = useState('');
  const request = useRef<AbortController | null>(null);
  const router = useRouter();
  const { library, mutate } = useWorkspace();
  useEffect(() => () => request.current?.abort(), []);
  async function search() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      setResults(
        SongSchema.array().parse(
          await api({ action: 'search', q: query.trim(), provider }, controller.signal),
        ),
      );
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'Search failed.');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  function save(song: Song, create: boolean, source?: LyricSource, instrumental = false) {
    const existing = library.songs.find(
      (s) => s.provider === song.provider && s.providerId === song.providerId,
    );
    const actual = existing ?? song;
    const chart = create
      ? newChartForSong(
          actual.id,
          library.charts,
          source,
          library.looks?.defaultProfile ?? undefined,
        )
      : null;
    mutate((lib) => {
      if (!existing) lib.songs.unshift(actual);
      else {
        const stored = lib.songs.find((s) => s.id === existing.id);
        if (stored) {
          stored.previewMatch = song.previewMatch;
          if (song.artworkUrl) stored.artworkUrl = song.artworkUrl;
          if (instrumental) stored.instrumental = true;
        }
      }
      if (!existing && instrumental) actual.instrumental = true;
      if (chart) lib.charts.unshift(chart);
    });
    setSelected(null);
    if (chart) router.push(`/charts/${chart.id}/edit`);
    else setNotice(`${song.title} saved to your local library.`);
  }
  return (
    <div className={`page ${styles.searchDesk}`} data-select-scope>
      <div className="page-heading">
        <div>
          <h1>Find a song</h1>
          <p className="muted">Choose the recording you want to chart.</p>
        </div>
        <Link className="button button-secondary" href="/new">
          <FilePlus2 size={16} />
          Start from scratch
        </Link>
      </div>
      <form
        className="search-panel panel"
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
      >
        <Field label="Song title or artist" inputId="song-search-input">
          <div className="search-field search-large">
            <Search size={20} />
            <input
              required
              minLength={2}
              maxLength={160}
              autoFocus
              id="song-search-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search songs, artists, or both…"
            />
          </div>
        </Field>
        <Field label="Music source" inputId="music-source">
          <Select
            id="music-source"
            value={provider}
            onValueChange={setProvider}
            options={musicSources}
          />
        </Field>
        <Button type="submit" kind="primary" disabled={busy}>
          {busy ? (
            <Busy>Searching</Busy>
          ) : (
            <>
              <Search size={16} />
              Search songs
            </>
          )}
        </Button>
      </form>
      <p className={`small muted ${styles.sourceNote}`}>
        Search results provide recording information, not verified song structure or lyrics. Check
        the version before charting.
      </p>
      <ErrorMessage>{error}</ErrorMessage>
      {notice && (
        <p className="notice" role="status">
          <Check size={16} />
          {notice}
        </p>
      )}
      {results === null ? (
        <div className={styles.searchHint}>
          <Search size={18} aria-hidden="true" />
          <p>Search by song title, artist, or both. You can also start with a blank chart.</p>
        </div>
      ) : results.length === 0 ? (
        <EmptyState
          title="No matching recordings"
          action={
            <Link className="button button-secondary" href="/new">
              Create it manually
            </Link>
          }
        >
          Try another spelling, add the artist, or switch music sources.
        </EmptyState>
      ) : (
        <section aria-label="Search results">
          <div className="library-toolbar">
            <h2>Recordings</h2>
            <span className="muted small">Select a result to review its details</span>
          </div>
          <div className="search-results">
            {results.map((song) => (
              <button
                className="result-row"
                key={song.id}
                onClick={() => {
                  const saved = library.songs.find(
                    (s) => s.provider === song.provider && s.providerId === song.providerId,
                  );
                  setSelected({ ...song, previewMatch: saved?.previewMatch ?? null });
                }}
              >
                <SongArt song={song} />
                <div className="result-title">
                  <strong>{song.title}</strong>
                  <span>
                    {song.artist || 'Unknown artist'}
                    {song.version && ` · ${song.version}`}
                  </span>
                </div>
                <span className="result-album muted">{song.album || 'Release unknown'}</span>
                <span className="muted small result-duration">{durationLabel(song.duration)}</span>
                <ArrowRight size={18} />
              </button>
            ))}
          </div>
        </section>
      )}
      {selected && (
        <RecordingConfirmation
          key={selected.id}
          song={selected}
          onClose={() => setSelected(null)}
          onChoosePreview={(match) =>
            setSelected((current) => (current ? { ...current, previewMatch: match } : null))
          }
          onSave={save}
        />
      )}
    </div>
  );
}
function RecordingConfirmation({
  song,
  onClose,
  onChoosePreview,
  onSave,
}: {
  song: Song;
  onClose: () => void;
  onChoosePreview: (match: Song['previewMatch']) => void;
  onSave: (song: Song, create: boolean, source?: LyricSource, instrumental?: boolean) => void;
}) {
  const [lookup, setLookup] = useState<{ matches: LyricsMatch[]; busy: boolean; error: string }>({
    matches: [],
    busy: true,
    error: '',
  });
  const [chosenId, setChosenId] = useState<number | null>(null);
  const [permitted, setPermitted] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const lyricMenu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const closeMenu = (event: PointerEvent) => {
      const menu = lyricMenu.current;
      if (menu?.open && event.target instanceof Node && !menu.contains(event.target))
        menu.open = false;
    };
    document.addEventListener('pointerdown', closeMenu);
    return () => document.removeEventListener('pointerdown', closeMenu);
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    api<LyricsMatch[]>({ action: 'lyrics', title: song.title, artist: song.artist }, abort.signal)
      .then((matches) => {
        if (!abort.signal.aborted) setLookup({ matches, busy: false, error: '' });
      })
      .catch((e) => {
        if (!abort.signal.aborted)
          setLookup({
            matches: [],
            busy: false,
            error: e instanceof Error ? e.message : 'Lyrics lookup failed.',
          });
      });
    return () => abort.abort();
  }, [song.title, song.artist, attempt]);
  const normalize = (value: string) => value.toLocaleLowerCase().trim().replace(/\s+/g, ' ');
  const suggested = lookup.matches
    .filter(
      (match) =>
        normalize(match.title) === normalize(song.title) &&
        normalize(match.artist) === normalize(song.artist) &&
        (song.duration === null || Math.abs(match.duration - song.duration) <= 10) &&
        (match.instrumental || !!match.lyrics.trim()),
    )
    .sort((a, b) => {
      const album = (m: LyricsMatch) =>
        song.album && normalize(m.album) === normalize(song.album) ? 1 : 0;
      return (
        album(b) - album(a) ||
        Math.abs(a.duration - (song.duration ?? a.duration)) -
          Math.abs(b.duration - (song.duration ?? b.duration))
      );
    })[0];
  const selected = chosenId === null ? suggested : lookup.matches.find((m) => m.id === chosenId);
  const displayed = selected ?? lookup.matches[0];
  function chooseLyrics(match: LyricsMatch) {
    setChosenId(match.id);
    setPermitted(false);
    setError('');
    if (lyricMenu.current) lyricMenu.current.open = false;
  }
  function create() {
    if (!selected) {
      onSave(song, true);
      return;
    }
    try {
      const source = attachLyricTiming(
        parseLyrics(selected.lyrics, 'lrclib'),
        selected.timedLyrics,
        selected.duration,
      );
      source.permitted = true;
      source.attribution = `Lyrics: LRCLIB · ${selected.title} (${selected.id})`.slice(0, 300);
      onSave(song, true, source, selected.instrumental);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not import these lyrics.');
    }
  }
  return (
    <Modal title="Confirm this recording" onClose={onClose} wide>
      <div className="recording-detail">
        <SongArt song={song} big />
        <div>
          <h3>{song.title}</h3>
          <p>{song.artist}</p>
          <p className="muted">
            {song.album}
            {song.version && ` · ${song.version}`} · {durationLabel(song.duration)}
          </p>
          <a
            href={safeExternalUrl(song.sourceUrl)}
            target="_blank"
            rel="noreferrer"
            className="text-link"
          >
            View source <ExternalLink size={13} />
          </a>
        </div>
      </div>
      <SongPreview song={song} onChoose={onChoosePreview} />
      <section className="recording-lyrics" aria-label="Lyrics for this recording">
        <h3>Lyrics from LRCLIB</h3>
        {lookup.busy ? (
          <p role="status">
            <Busy>Finding lyrics…</Busy>
          </p>
        ) : lookup.error ? (
          <>
            <ErrorMessage>{lookup.error}</ErrorMessage>
            <Button
              onClick={() => {
                setLookup({ matches: [], busy: true, error: '' });
                setAttempt((n) => n + 1);
              }}
            >
              Retry lyrics lookup
            </Button>
          </>
        ) : lookup.matches.length === 0 ? (
          <p className="small muted">
            No lyrics found. You can paste your own or create sections in the editor.
          </p>
        ) : (
          <>
            <p className="small muted">
              Check the album and duration; lyric versions can differ from the recording.
            </p>
            <div className="lyric-selection">
              <div className="lyric-selection-copy">
                <span className="lyric-selection-label">
                  {selected ? 'Selected lyrics' : 'Possible match · check version'}
                </span>
                <LyricMatchDetails match={displayed} song={song} />
              </div>
              {lookup.matches.length > 1 && (
                <details
                  className="lyric-menu"
                  ref={lyricMenu}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape' && event.currentTarget.open) {
                      event.preventDefault();
                      event.stopPropagation();
                      event.currentTarget.open = false;
                      event.currentTarget.querySelector('summary')?.focus();
                    }
                  }}
                >
                  <summary>
                    Other versions <ChevronDown size={14} />
                  </summary>
                  <div className="lyric-menu-options" aria-label="Other lyric versions">
                    {lookup.matches
                      .filter((match) => match.id !== displayed.id)
                      .map((match) => (
                        <button
                          key={match.id}
                          className="lyric-match"
                          onClick={() => chooseLyrics(match)}
                        >
                          <LyricMatchDetails match={match} song={song} />
                        </button>
                      ))}
                  </div>
                </details>
              )}
            </div>
            {!selected && (
              <div className="lyric-confirm">
                <p className="small muted">
                  No confident match was found. Confirm this version or choose another before
                  importing.
                </p>
                <Button onClick={() => chooseLyrics(displayed)}>Use this lyric version</Button>
              </div>
            )}
            {selected && !selected.instrumental && (
              <>
                <details>
                  <summary>Preview lyrics</summary>
                  <pre className="lyrics-preview">{selected.lyrics}</pre>
                </details>
                <label className="check-field">
                  <input
                    type="checkbox"
                    className={checkboxStyles.checkbox}
                    checked={permitted}
                    onChange={(e) => setPermitted(e.target.checked)}
                  />
                  I wrote this text or have permission to use, save, and export it.
                </label>
                <p className="small muted">
                  LRCLIB availability does not itself grant rights in the lyrics.
                </p>
              </>
            )}
          </>
        )}
        <ErrorMessage>{error}</ErrorMessage>
      </section>
      <div className="button-row end">
        <Button onClick={() => onSave(song, false)}>Save song only</Button>
        {(lookup.busy || selected) && (
          <Button onClick={() => onSave(song, true)}>Continue without lyrics</Button>
        )}
        <Button
          kind="primary"
          disabled={
            lookup.busy ||
            (!!selected && !selected.instrumental && (!permitted || !selected.lyrics.trim()))
          }
          onClick={create}
        >
          Use this recording <ArrowRight size={16} />
        </Button>
      </div>
    </Modal>
  );
}
function LyricMatchDetails({ match, song }: { match: LyricsMatch; song: Song }) {
  return (
    <>
      <strong>
        {match.title} — {match.artist}
      </strong>
      <span>
        {match.album || 'Album unknown'} · {durationLabel(match.duration)}
        {match.instrumental ? ' · Instrumental' : ''}
        {song.duration !== null && Math.abs(match.duration - song.duration) > 3
          ? ' · Duration differs—check version'
          : ''}
      </span>
    </>
  );
}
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
