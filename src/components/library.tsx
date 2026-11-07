'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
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
import { newChart, newSong, resolveSectionTitles, type Song } from '@/lib/model';
import { chartDisplayNames, chartsForSong, newChartForSong } from '@/lib/chart-names';
import { createDemo } from '@/lib/demo';
import { parseLyrics } from '@/lib/sectioning';
import { createBackup, downloadFile } from '@/lib/storage';
import { useWorkspace } from './workspace';
import { Button, EmptyState, ErrorMessage, Field } from './ui';
import { SongArt } from './song-art';
import { DeleteItemDialog, type DeleteTarget } from './delete-item';
import styles from './library-desk.module.css';
import workspacePage from './workspace-page.module.css';

export function LibraryView() {
  const { library, mutate } = useWorkspace();
  const chartNames = chartDisplayNames(library.charts);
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
  const songById = new Map(library.songs.map((song) => [song.id, song]));
  const recentChart = library.charts.reduce<(typeof library.charts)[number] | undefined>(
    (latest, chart) =>
      songById.has(chart.songId) && (!latest || chart.updatedAt > latest.updatedAt)
        ? chart
        : latest,
    undefined,
  );
  const recentSong = recentChart ? songById.get(recentChart.songId) : undefined;
  const recentSections = recentChart
    ? resolveSectionTitles(recentChart.content.sections).filter((section) => !section.candidate)
    : [];
  function openFromSurface(event: MouseEvent<HTMLElement>, href: string) {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      (event.target instanceof Element &&
        event.target.closest('a, button, input, select, textarea')) ||
      window.getSelection()?.toString()
    )
      return;
    router.push(href);
  }
  function demo() {
    const { song, chart } = createDemo();
    if (library.looks?.defaultProfile)
      chart.content.profile = structuredClone(library.looks.defaultProfile);
    mutate((lib) => {
      lib.songs.push(song);
      lib.charts.unshift(chart);
    });
    router.push(`/charts/${chart.id}/edit`);
  }
  function addChart(song: Song) {
    const chart = newChartForSong(
      song.id,
      library.charts,
      undefined,
      library.looks?.defaultProfile ?? undefined,
    );
    mutate((lib) => {
      lib.charts.unshift(chart);
    });
    router.push(`/charts/${chart.id}/edit`);
  }
  return (
    <div className={`page library-page ${styles.desk}`}>
      <div className="page-heading">
        <div>
          <h1>Library</h1>
          <p className="muted">
            {library.songs.length} {library.songs.length === 1 ? 'song' : 'songs'} ·{' '}
            {library.charts.length} {library.charts.length === 1 ? 'chart' : 'charts'} · stored on
            this device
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
      <div className="library-quick-actions button-row">
        <Link className="button button-secondary" href="/search">
          <Search size={16} />
          Find a song
        </Link>
        <Button kind="ghost" onClick={demo}>
          <Sparkles size={16} />
          Explore an original demo
          <ArrowRight size={14} />
        </Button>
      </div>
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {recentChart && recentSong && (
        <section
          className={styles.recent}
          aria-labelledby="recent-chart-heading"
          onClick={(event) => openFromSurface(event, `/charts/${recentChart.id}/edit`)}
        >
          <div className={styles.recentTop}>
            <div className={styles.recentIdentity}>
              <SongArt song={recentSong} />
              <div className={styles.recentText}>
                <p className={styles.recentLabel}>Recently edited</p>
                <h2 id="recent-chart-heading">{recentSong.title}</h2>
                <p>{recentSong.artist || 'Artist not set'}</p>
              </div>
            </div>
          </div>
          <div className={styles.chartInfo}>
            <div>
              <span>Chart</span>
              <strong>{chartNames.get(recentChart.id)}</strong>
            </div>
            <div>
              <span>Tempo</span>
              <strong>
                {recentChart.content.bpm
                  ? `${recentChart.content.bpm} ${recentChart.content.beatUnit === 'quarter' ? '' : `${recentChart.content.beatUnit.replace('-', ' ')} `}BPM`
                  : 'Not set'}
              </strong>
            </div>
            <div>
              <span>Meter</span>
              <strong>{recentChart.content.meter || 'Not set'}</strong>
            </div>
            <div>
              <span>Edited</span>
              <strong>{new Date(recentChart.updatedAt).toLocaleDateString()}</strong>
            </div>
          </div>
          <Link
            className={`button button-primary ${styles.openChart}`}
            href={`/charts/${recentChart.id}/edit`}
            aria-label="Open chart"
            title="Open chart"
          >
            <span>Open chart</span> <ArrowRight size={16} />
          </Link>
          <div className={styles.arrangement}>
            <div className={styles.arrangementHeading}>
              <h3>Song form</h3>
              <span>
                {recentSections.length} {recentSections.length === 1 ? 'section' : 'sections'}
              </span>
            </div>
            {recentSections.length ? (
              <ol
                className={styles.sectionStrip}
                aria-label="Chart sections; scroll to see more"
                tabIndex={0}
              >
                {recentSections.slice(0, 8).map((section) => (
                  <li
                    key={section.id}
                    className={section.role === 'chorus' ? styles.chorus : undefined}
                  >
                    <strong>{section.name}</strong>
                    <span>
                      {section.bars === null
                        ? 'Bars not set'
                        : `${section.bars} ${section.bars === 1 ? 'bar' : 'bars'}`}
                    </span>
                  </li>
                ))}
                {recentSections.length > 8 && (
                  <li className={styles.moreSections}>+{recentSections.length - 8} more</li>
                )}
              </ol>
            ) : (
              <p className={styles.noSections}>
                No sections yet. Open the chart to add an arrangement.
              </p>
            )}
          </div>
        </section>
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
          title="No songs yet"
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
          Find a recording, create a blank chart, or try the original demo above. No account needed.
        </EmptyState>
      ) : songs.length === 0 ? (
        <EmptyState title="No songs match that filter">Try another title or artist.</EmptyState>
      ) : (
        <table className="song-list" aria-label="Saved songs and charts">
          <colgroup>
            <col className="song-column" />
            <col className="charts-column" />
            <col className="edited-column" />
            <col className="actions-column" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">Song / artist</th>
              <th scope="col">Charts</th>
              <th scope="col">Last edited</th>
              <th scope="col">Song actions</th>
            </tr>
          </thead>
          <tbody>
            {songs.map((song) => {
              const charts = chartsForSong(library.charts, song.id);
              const latestChart = charts.reduce<(typeof charts)[number] | undefined>(
                (latest, chart) => (!latest || chart.updatedAt > latest.updatedAt ? chart : latest),
                undefined,
              );
              const lastEdited = latestChart?.updatedAt ?? '';
              const songHref =
                charts.length === 1 ? `/charts/${charts[0].id}/edit` : `/songs/${song.id}`;
              return (
                <tr
                  className={`song-row ${styles.clickableSong}`}
                  key={song.id}
                  onClick={(event) => openFromSurface(event, songHref)}
                >
                  <th scope="row">
                    <div className="song-info">
                      <SongArt song={song} />
                      <div>
                        <strong>
                          <Link
                            href={songHref}
                            aria-label={
                              charts.length === 1
                                ? `Open chart for ${song.title}`
                                : `View song ${song.title}`
                            }
                          >
                            {song.title}
                          </Link>
                        </strong>
                        <span>
                          {song.artist || 'Artist not set'}
                          {song.version && ` · ${song.version}`}
                        </span>
                      </div>
                    </div>
                  </th>
                  <td className={`chart-links ${charts.length === 1 ? styles.singleChart : ''}`}>
                    {charts.length ? (
                      charts.map((c) => (
                        <div className="chart-link-row" key={c.id}>
                          <Link href={`/charts/${c.id}/edit`}>
                            <Files size={14} />
                            {chartNames.get(c.id)}
                          </Link>
                          <Button
                            kind="ghost"
                            className="chart-delete destructive-action"
                            aria-label={`Delete chart ${chartNames.get(c.id)} for ${song.title}`}
                            title="Delete this chart only"
                            onClick={() => {
                              setNotice('');
                              setDeleting({ kind: 'chart', id: c.id });
                            }}
                          >
                            <Trash2 size={14} />
                            <span>Delete chart</span>
                          </Button>
                        </div>
                      ))
                    ) : (
                      <span className="muted">No charts yet</span>
                    )}
                  </td>
                  <td className="song-edited">
                    <span className="mobile-song-label">Last edited: </span>
                    {lastEdited ? new Date(lastEdited).toLocaleDateString() : '—'}
                  </td>
                  <td>
                    <div
                      className="song-actions"
                      role="group"
                      aria-label={`Actions for ${song.title}`}
                    >
                      <Button
                        onClick={() => addChart(song)}
                        aria-label={`New chart for ${song.title}`}
                        title="New chart"
                      >
                        <Plus size={15} />
                        <span>New chart</span>
                      </Button>
                      <Button
                        kind="ghost"
                        className="remove-song destructive-action"
                        aria-label={`Remove song ${song.title} from library`}
                        title="Remove song and its charts"
                        onClick={() => {
                          setNotice('');
                          setDeleting({ kind: 'song', id: song.id });
                        }}
                      >
                        <Trash2 size={15} />
                        <span>Remove song</span>
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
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
  const { library, mutate } = useWorkspace();
  const [title, setTitle] = useState(''),
    [artist, setArtist] = useState(''),
    [lyrics, setLyrics] = useState(''),
    [error, setError] = useState('');
  return (
    <div className={`page ${workspacePage.studio}`}>
      <div className="page-heading">
        <div>
          <h1>Create a chart</h1>
          <p className="muted">Add a title and any lyrics or outline you want to start with.</p>
        </div>
      </div>
      <form
        className="panel form-panel"
        onSubmit={(e) => {
          e.preventDefault();
          try {
            const song = newSong(title.trim() || 'Untitled song', artist.trim());
            const chart = newChart(
              song.id,
              parseLyrics(lyrics),
              library.looks?.defaultProfile ?? undefined,
            );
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
            rows={8}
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
          </Button>
        </div>
      </form>
    </div>
  );
}
