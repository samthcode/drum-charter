'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Files, Plus, Trash2 } from 'lucide-react';
import { chartDisplayNames, chartsForSong, newChartForSong } from '@/lib/chart-names';
import { useWorkspace } from './workspace';
import { Button, EmptyState } from './ui';
import { SongArt } from './song-art';
import { DeleteItemDialog } from './delete-item';
import workspacePage from './workspace-page.module.css';
import styles from './song.module.css';

export function SongView({ id }: { id: string }) {
  const { library, mutate } = useWorkspace();
  const router = useRouter();
  const [deleting, setDeleting] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const chartsHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (notice && !deleting) chartsHeading.current?.focus();
  }, [notice, deleting]);
  const song = library.songs.find((item) => item.id === id);
  const chartNames = chartDisplayNames(library.charts);
  const charts = chartsForSong(library.charts, id);
  function createChart() {
    const chart = newChartForSong(
      id,
      library.charts,
      undefined,
      library.looks?.defaultProfile ?? undefined,
    );
    mutate((current) => current.charts.unshift(chart));
    router.push(`/charts/${chart.id}/edit`);
  }
  return (
    <div className={`page ${workspacePage.studio} ${styles.page}`}>
      <Link className="back-link" href="/">
        <ArrowLeft size={15} aria-hidden="true" />
        Back to library
      </Link>
      {!song ? (
        <EmptyState
          title="Song not found on this device"
          action={
            <Link className="button button-primary" href="/settings">
              Import project
            </Link>
          }
        >
          Songs live in the browser where you created them. Import a project/library backup to open
          this song here.
        </EmptyState>
      ) : (
        <>
          <div className={`page-heading ${styles.heading}`}>
            <div className={styles.identity}>
              <SongArt song={song} />
              <div>
                <h1>{song.title}</h1>
                <p className="muted">
                  {song.artist || 'Artist not set'}
                  {song.version && ` · ${song.version}`}
                </p>
                {song.album && <p className="muted">{song.album}</p>}
              </div>
            </div>
            <Button kind="primary" onClick={createChart}>
              <Plus size={16} aria-hidden="true" />
              New chart for this song
            </Button>
          </div>
          <div className={workspacePage.listToolbar}>
            <h2 ref={chartsHeading} tabIndex={-1}>
              Charts <span>{charts.length}</span>
            </h2>
            <p className="muted small">Open an arrangement or start a new one.</p>
          </div>
          {notice && (
            <p className="notice" role="status">
              {notice}
            </p>
          )}
          {charts.length === 0 ? (
            <EmptyState icon={<Files size={28} />} title="No charts for this song yet">
              Create a new chart above to start an arrangement for {song.title}.
            </EmptyState>
          ) : (
            <ul className={styles.charts} aria-label={`Charts for ${song.title}`}>
              {charts.map((chart) => {
                const sections = chart.content.sections.filter((section) => !section.candidate);
                return (
                  <li key={chart.id} className={styles.chart}>
                    <div className={styles.chartInfo}>
                      <h3>
                        <Link href={`/charts/${chart.id}/edit`}>
                          {chartNames.get(chart.id)}
                          <ArrowRight size={16} aria-hidden="true" />
                        </Link>
                      </h3>
                      <p className="muted small">
                        {sections.length} {sections.length === 1 ? 'section' : 'sections'} ·{' '}
                        {chart.content.bpm
                          ? `${chart.content.bpm} ${chart.content.beatUnit === 'quarter' ? '' : `${chart.content.beatUnit.replace('-', ' ')} `}BPM`
                          : 'Tempo not set'}{' '}
                        · {chart.content.meter || 'Meter not set'}
                      </p>
                      <p className="muted small">
                        Edited{' '}
                        <time dateTime={chart.updatedAt}>
                          {new Date(chart.updatedAt).toLocaleDateString()}
                        </time>
                      </p>
                    </div>
                    <div className={`button-row ${styles.actions}`}>
                      <Link
                        className="button button-secondary"
                        href={`/charts/${chart.id}/export`}
                        aria-label={`Export ${chartNames.get(chart.id)}`}
                      >
                        Export
                      </Link>
                      <Button
                        kind="ghost"
                        className="destructive-action"
                        aria-label={`Delete chart ${chartNames.get(chart.id)}`}
                        onClick={() => {
                          setNotice('');
                          setDeleting(chart.id);
                        }}
                      >
                        <Trash2 size={15} aria-hidden="true" />
                        Delete chart
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {deleting && (
            <DeleteItemDialog
              target={{ kind: 'chart', id: deleting }}
              onClose={() => setDeleting(null)}
              onDeleted={() => {
                setDeleting(null);
                setNotice(
                  'Chart deleted. Other charts and versions used by setlists have been kept.',
                );
              }}
            />
          )}
        </>
      )}
    </div>
  );
}
