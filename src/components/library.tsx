'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Download,
  FilePlus2,
  Files,
  FolderOpen,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { newChart, newSong, type Song } from '@/lib/model';
import { createDemo } from '@/lib/demo';
import { parseLyrics } from '@/lib/sectioning';
import { createBackup, downloadFile } from '@/lib/storage';
import { useWorkspace } from './workspace';
import { Button, EmptyState, ErrorMessage, Field } from './ui';
import { SongArt } from './song-art';
import { DeleteItemDialog, type DeleteTarget } from './delete-item';

export function LibraryView() {
  const { library, mutate } = useWorkspace();
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [deleting, setDeleting] = useState<DeleteTarget | null>(null),
    [notice, setNotice] = useState('');
  const filterRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (notice && !deleting) filterRef.current?.focus();
  }, [notice, deleting]);
  const songs = library.songs.filter((s) =>
    `${s.title} ${s.artist} ${s.album}`.toLowerCase().includes(query.toLowerCase()),
  );
  function demo() {
    const { song, chart } = createDemo();
    mutate((lib) => {
      lib.songs.push(song);
      lib.charts.unshift(chart);
    });
    router.push(`/charts/${chart.id}/edit`);
  }
  function addChart(song: Song) {
    const chart = newChart(song.id);
    mutate((lib) => {
      lib.charts.unshift(chart);
    });
    router.push(`/charts/${chart.id}/edit`);
  }
  return (
    <div className="page library-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">YOUR WORKSPACE</p>
          <h1>Library</h1>
          <p className="muted">
            Songs, roadmaps, and the little details that make a great performance.
          </p>
        </div>
        <div className="button-row">
          <Button
            onClick={() =>
              downloadFile(
                'drumcharter-library.json',
                JSON.stringify(createBackup(library), null, 2),
                'application/json',
              )
            }
          >
            <Download size={16} />
            Back up library
          </Button>
          <Link className="button button-primary" href="/new">
            <Plus size={17} />
            New chart
          </Link>
        </div>
      </div>
      <section className="welcome-panel">
        <div className="welcome-copy">
          <span className="tag">BUILT FOR THE DRUMMER</span>
          <h2>
            Know the song.
            <br />
            Own the moment.
          </h2>
          <p>
            Turn lyrics into a clear roadmap. Find the form, mark the changes, and leave the
            guesswork behind.
          </p>
          <div className="button-row">
            <Link className="button button-primary" href="/search">
              <Search size={16} />
              Find a song
            </Link>
            <Button kind="ghost" onClick={demo}>
              <Sparkles size={16} />
              Explore an original demo
              <ArrowRight size={16} />
            </Button>
          </div>
        </div>
        <div className="welcome-chart" aria-hidden="true">
          <div className="mini-chart-head">
            <span>SONG ROADMAP</span>
            <span>4/4</span>
          </div>
          <div>
            <span className="section-dot intro" />
            INTRO<span className="mini-bars">4 bars</span>
          </div>
          <div>
            <span className="section-dot verse" />
            VERSE<span className="mini-bars">8 bars</span>
          </div>
          <div className="mini-chorus">
            <span className="section-dot chorus" />
            CHORUS<span className="mini-bars">8 bars</span>
          </div>
          <div>
            <span className="section-dot bridge" />
            BRIDGE<span className="mini-bars">4 bars</span>
          </div>
          <small>Illustrative structure, not song analysis</small>
        </div>
      </section>
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      <div className="library-toolbar">
        <div className="tabs-label">
          <h2>Saved songs</h2>
          <span className="count-badge">{library.songs.length}</span>
        </div>
        <label className="search-field">
          <Search size={16} />
          <input
            ref={filterRef}
            aria-label="Filter your library"
            placeholder="Filter songs or artists…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </div>
      {library.songs.length === 0 ? (
        <EmptyState
          icon={<FolderOpen size={30} />}
          title="Your next set starts here"
          action={
            <>
              <Link className="button button-secondary" href="/search">
                Find a song
              </Link>
              <Link className="button button-primary" href="/new">
                <FilePlus2 size={16} />
                Create a blank chart
              </Link>
            </>
          }
        >
          Save your first song or start a chart from scratch. Everything stays in this browser—no
          account needed.
        </EmptyState>
      ) : songs.length === 0 ? (
        <EmptyState title="No songs match that filter">Try another title or artist.</EmptyState>
      ) : (
        <div className="song-list">
          <div className="song-list-head">
            <span>SONG / ARTIST</span>
            <span>CHARTS</span>
            <span>LAST EDITED</span>
            <span />
          </div>
          {songs.map((song) => {
            const charts = library.charts.filter((c) => c.songId === song.id);
            return (
              <div className="song-row" key={song.id}>
                <div className="song-info">
                  <SongArt song={song} />
                  <div>
                    <strong>{song.title}</strong>
                    <span>
                      {song.artist || 'Artist not set'}
                      {song.version && ` · ${song.version}`}
                    </span>
                  </div>
                </div>
                <div className="chart-links">
                  {charts.length ? (
                    charts.map((c) => (
                      <div className="chart-link-row" key={c.id}>
                        <Link href={`/charts/${c.id}/edit`}>
                          <Files size={13} />
                          {c.content.name}
                        </Link>
                        <Button
                          kind="ghost"
                          className="chart-delete destructive-action"
                          aria-label={`Delete ${c.content.name} for ${song.title}`}
                          title="Delete chart"
                          onClick={() => {
                            setNotice('');
                            setDeleting({ kind: 'chart', id: c.id });
                          }}
                        >
                          <Trash2 size={14} />
                        </Button>
                      </div>
                    ))
                  ) : (
                    <span className="muted">No charts yet</span>
                  )}
                </div>
                <span className="muted small">
                  {charts.length ? new Date(charts[0].updatedAt).toLocaleDateString() : '—'}
                </span>
                <div className="song-actions">
                  <Button
                    kind="ghost"
                    onClick={() => addChart(song)}
                    aria-label={`New chart for ${song.title}`}
                  >
                    <Plus size={16} />
                    <span className="desktop-only">Chart</span>
                  </Button>
                  <Button
                    kind="ghost"
                    className="remove-song destructive-action"
                    aria-label={`Remove ${song.title} from library`}
                    title="Remove song from library"
                    onClick={() => {
                      setNotice('');
                      setDeleting({ kind: 'song', id: song.id });
                    }}
                  >
                    <Trash2 size={15} />
                    <span className="desktop-only">Remove</span>
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      <p className="local-footnote">
        Saved on this device, in this browser. Download a library backup to protect your work or
        move it elsewhere.
      </p>
      {deleting && (
        <DeleteItemDialog
          target={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            setNotice(
              deleting.kind === 'song'
                ? 'Song and its charts removed. Versions used by setlists have been kept.'
                : 'Chart deleted. The song, other variants, and versions used by setlists have been kept.',
            );
          }}
        />
      )}
    </div>
  );
}
export function NewChartView() {
  const router = useRouter();
  const { mutate } = useWorkspace();
  const [title, setTitle] = useState(''),
    [artist, setArtist] = useState(''),
    [lyrics, setLyrics] = useState(''),
    [error, setError] = useState('');
  return (
    <div className="page narrow-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">START WITH WHAT YOU KNOW</p>
          <h1>Create a chart</h1>
          <p className="muted">
            A song, some lyrics, or just a few notes. No account, no barriers.
          </p>
        </div>
      </div>
      <form
        className="panel form-panel"
        onSubmit={(e) => {
          e.preventDefault();
          try {
            const song = newSong(title.trim() || 'Untitled song', artist.trim());
            const chart = newChart(song.id, parseLyrics(lyrics));
            mutate((lib) => {
              lib.songs.push(song);
              lib.charts.unshift(chart);
            });
            router.push(`/charts/${chart.id}/edit`);
          } catch (e) {
            setError(e instanceof Error ? e.message : 'Could not create chart.');
          }
        }}
      >
        <div className="field-grid">
          <Field label="Song title">
            <input
              autoFocus
              required
              maxLength={160}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="What are we playing?"
            />
          </Field>
          <Field label="Artist">
            <input
              maxLength={160}
              value={artist}
              onChange={(e) => setArtist(e.target.value)}
              placeholder="Artist or band"
            />
          </Field>
        </div>
        <Field
          label="Lyrics or outline (optional)"
          hint="Paste original lyrics or material you have permission to use. You can auto-section or slice them yourself next."
        >
          <textarea
            rows={12}
            maxLength={60_000}
            value={lyrics}
            onChange={(e) => setLyrics(e.target.value)}
            placeholder={
              'Paste lyrics here…\n\nOr leave this empty for a blank/instrumental chart.'
            }
          />
        </Field>
        <ErrorMessage>{error}</ErrorMessage>
        <div className="button-row end">
          <Link className="button button-ghost" href="/">
            Cancel
          </Link>
          <Button type="submit" kind="primary">
            <FilePlus2 size={16} />
            Create chart
            <ArrowRight size={16} />
          </Button>
        </div>
      </form>
    </div>
  );
}
