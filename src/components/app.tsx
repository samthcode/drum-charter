'use client';

import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { useWorkspace } from './workspace';
import { Busy } from './ui';
import { LibraryView, NewChartView } from './library';
import { SearchView } from './search';
import { EditorView } from './editor';
import { ExportView } from './exporter';
import { SettingsView } from './settings';
import { SetlistsView, SetlistView } from './setlists';
import { SongView } from './song';
import styles from './not-found.module.css';

export function DrumCharterApp() {
  const { ready } = useWorkspace();
  const path = usePathname();
  if (!ready)
    return (
      <div className="page opening-library">
        <Busy>Opening your device-local workspace…</Busy>
      </div>
    );
  if (path === '/' || path === '/library') return <LibraryView />;
  if (path === '/new') return <NewChartView />;
  if (path === '/search') return <SearchView />;
  if (path === '/settings') return <SettingsView />;
  if (path === '/setlists') return <SetlistsView />;
  const song = path.match(/^\/songs\/([\w-]+)$/);
  if (song) return <SongView key={song[1]} id={song[1]} />;
  const setlist = path.match(/^\/setlists\/([\w-]+)$/);
  if (setlist) return <SetlistView key={setlist[1]} id={setlist[1]} />;
  const chart = path.match(/^\/charts\/([\w-]+)\/(edit|export)$/);
  if (chart)
    return chart[2] === 'export' ? (
      <ExportView key={chart[1]} id={chart[1]} />
    ) : (
      <EditorView key={chart[1]} id={chart[1]} />
    );
  return (
    <div className={`page ${styles.page}`}>
      <section className={styles.notFound} aria-labelledby="not-found-title">
        <div className={styles.measure} aria-hidden="true">
          <span />
          <span />
          <span />
          <b>404</b>
          <span />
          <span />
          <span />
        </div>
        <div className={styles.message}>
          <p className={styles.kicker}>Nothing on this beat</p>
          <h1 id="not-found-title">That page isn’t in the set.</h1>
          <p className={styles.detail}>
            The address may have changed, or the page may never have existed.
          </p>
          <Link className="button button-primary" href="/">
            Return to your library
          </Link>
        </div>
      </section>
    </div>
  );
}
