'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, ExternalLink, FilePlus2, Music2, Search } from 'lucide-react';
import { DEFAULT_SEARCH_PROVIDER, newChart, SongSchema, type Song } from '@/lib/model';
import { safeExternalUrl } from '@/lib/storage';
import { api, SongPreview } from './audio';
import { Button, Busy, durationLabel, EmptyState, ErrorMessage, Field, Modal } from './ui';
import { useWorkspace } from './workspace';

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
  function save(song: Song, create: boolean) {
    const existing = library.songs.find(
      (s) => s.provider === song.provider && s.providerId === song.providerId,
    );
    const actual = existing ?? song;
    const chart = create ? newChart(actual.id) : null;
    mutate((lib) => {
      if (!existing) lib.songs.unshift(actual);
      else {
        const stored = lib.songs.find((s) => s.id === existing.id);
        if (stored) stored.previewMatch = song.previewMatch;
      }
      if (chart) lib.charts.unshift(chart);
    });
    setSelected(null);
    if (chart) router.push(`/charts/${chart.id}/edit`);
    else setNotice(`${song.title} saved to your local library.`);
  }
  return (
    <div className="page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">FIND THE RIGHT RECORDING</p>
          <h1>Find a song</h1>
          <p className="muted">Start with the song. We’ll help you find its shape.</p>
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
        <Field label="Music source">
          <select value={provider} onChange={(e) => setProvider(e.target.value)}>
            <option value="itunes">Apple song search</option>
            <option value="musicbrainz">MusicBrainz (alternative)</option>
          </select>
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
      <p className="small muted">
        Apple provides song metadata, not verified structure or lyrics. Check live/studio versions
        before charting. Try MusicBrainz if a recording is missing.
      </p>
      <ErrorMessage>{error}</ErrorMessage>
      {notice && (
        <p className="notice" role="status">
          <Check size={16} />
          {notice}
        </p>
      )}
      {results === null ? (
        <EmptyState icon={<Search size={30} />} title="What’s on the setlist?">
          Search for a song to choose its recording, find lyrics, and start your chart. Manual entry
          always works.
        </EmptyState>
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
                <div className="song-art">
                  <Music2 size={21} />
                </div>
                <div className="result-title">
                  <strong>{song.title}</strong>
                  <span>
                    {song.artist || 'Unknown artist'}
                    {song.version && ` · ${song.version}`}
                  </span>
                </div>
                <span className="result-album muted">{song.album || 'Release unknown'}</span>
                <span className="muted small">{durationLabel(song.duration)}</span>
                <ArrowRight size={18} />
              </button>
            ))}
          </div>
        </section>
      )}
      {selected && (
        <Modal title="Confirm this recording" onClose={() => setSelected(null)} wide>
          <div className="recording-detail">
            <div className="song-art big">
              <Music2 size={32} />
            </div>
            <div>
              <h3>{selected.title}</h3>
              <p>{selected.artist}</p>
              <p className="muted">
                {selected.album}
                {selected.version && ` · ${selected.version}`} · {durationLabel(selected.duration)}
              </p>
              <a
                href={safeExternalUrl(selected.sourceUrl)}
                target="_blank"
                rel="noreferrer"
                className="text-link"
              >
                View source
                <ExternalLink size={13} />
              </a>
            </div>
          </div>
          <SongPreview
            key={selected.id}
            song={selected}
            onChoose={(match) =>
              setSelected((current) => (current ? { ...current, previewMatch: match } : null))
            }
          />
          <p className="callout">
            Lyrics and structure are separate from recording metadata. You can look up matching
            lyrics or paste your own in the editor.
          </p>
          <div className="button-row end">
            <Button onClick={() => save(selected, false)}>Save song only</Button>
            <Button kind="primary" onClick={() => save(selected, true)}>
              Use this recording
              <ArrowRight size={16} />
            </Button>
          </div>
        </Modal>
      )}
    </div>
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
