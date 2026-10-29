'use client';

import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { useWorkspace } from './workspace';
import { Busy, EmptyState } from './ui';
import { LibraryView, NewChartView } from './library';
import { SearchView } from './search';
import { EditorView } from './editor';
import { ExportView } from './exporter';
import { SettingsView } from './settings';
import { SetlistsView, SetlistView } from './setlists';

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
    <div className="page">
      <EmptyState
        title="That page isn’t here"
        action={
          <Link className="button button-primary" href="/">
            Back to library
          </Link>
        }
      >
        Your local library is a good place to start.
      </EmptyState>
    </div>
  );
}
