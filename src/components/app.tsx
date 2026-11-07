'use client';

import { usePathname } from 'next/navigation';
import { useWorkspace } from './workspace';
import { Busy } from './ui';
import { LibraryView, NewChartView } from './library';
import { SearchView } from './search';
import { EditorView } from './editor';
import { ChartLookView } from './appearance-editor';
import { ExportView } from './exporter';
import { SettingsView } from './settings';
import { SetlistsView, SetlistView } from './setlists';
import { SongView } from './song';
import { NotFoundPage } from './not-found';
import workspacePage from './workspace-page.module.css';

export function DrumCharterApp() {
  const { ready } = useWorkspace();
  const path = usePathname();
  if (!ready)
    return (
      <div className={`page opening-library ${workspacePage.studio}`}>
        <Busy>Opening your device-local workspace…</Busy>
      </div>
    );
  if (path === '/' || path === '/library') return <LibraryView />;
  if (path === '/new') return <NewChartView />;
  if (path === '/search') return <SearchView />;
  if (path === '/settings/look') return <ChartLookView />;
  const look = path.match(/^\/charts\/([\w-]+)\/look$/);
  if (look) return <ChartLookView key={look[1]} id={look[1]} />;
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
  return <NotFoundPage />;
}
