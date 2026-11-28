'use client';

import Link from 'next/link';
import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useWorkspace } from './workspace';
import { Busy } from './ui';
import { HomeView } from './home';
import { EditorView } from './chart-sheet';
import { SettingsView } from './settings';
import { SetlistsView, SetlistView } from './setlists';
import { NotFoundPage } from './not-found';
import { primaryChart, newChartForSong } from '@/lib/chart-names';
import { useOpenChart } from './use-open-chart';
import { GigView } from './gig';

export function DrumCharterApp() {
  const { ready } = useWorkspace();
  const path = usePathname();
  if (!ready)
    return (
      <div className="page opening-library">
        <Busy>Opening your device-local workspace…</Busy>
      </div>
    );
  if (path === '/' || path === '/library' || path === '/search') return <HomeView />;
  if (path === '/new') return <NewChartPage />;
  if (path === '/settings/look') return <Replace href="/settings" />;
  const look = path.match(/^\/charts\/([\w-]+)\/look$/);
  if (look) return <Replace href={`/charts/${look[1]}/edit`} />;
  if (path === '/settings') return <SettingsView />;
  if (path === '/setlists') return <SetlistsView />;
  const song = path.match(/^\/songs\/([\w-]+)$/);
  if (song) return <OpenSong key={song[1]} id={song[1]} />;
  const setlist = path.match(/^\/setlists\/([\w-]+)$/);
  if (setlist) return <SetlistView key={setlist[1]} id={setlist[1]} />;
  const gig = path.match(/^\/setlists\/([\w-]+)\/play\/([\w-]+)(?:\/(chart|lyrics))?$/);
  if (gig)
    return (
      <GigView
        setlistId={gig[1]}
        entryId={gig[2]}
        view={gig[3] as 'chart' | 'lyrics' | undefined}
      />
    );
  const legacyExport = path.match(/^\/charts\/([\w-]+)\/export$/);
  if (legacyExport) return <Replace href={`/charts/${legacyExport[1]}/edit`} />;
  const chart = path.match(/^\/charts\/([\w-]+)\/edit$/);
  if (chart) return <EditorView key={chart[1]} id={chart[1]} />;
  return <NotFoundPage />;
}

function Replace({ href }: { href: string }) {
  const router = useRouter();
  useEffect(() => {
    router.replace(href);
  }, [href, router]);
  return (
    <div className="page">
      <Busy>Opening…</Busy>
    </div>
  );
}

function NewChartPage() {
  const { blank } = useOpenChart();
  const once = useRef(false);
  useEffect(() => {
    if (once.current) return;
    once.current = true;
    blank('', true);
  }, [blank]);
  return (
    <div className="page">
      <Busy>Starting a blank chart…</Busy>
    </div>
  );
}

function OpenSong({ id }: { id: string }) {
  const { library, mutate } = useWorkspace();
  const router = useRouter();
  const started = useRef(false);
  const song = library.songs.find((item) => item.id === id);
  useEffect(() => {
    if (!song || started.current) return;
    started.current = true;
    const existing = primaryChart(library.charts, id);
    if (existing) {
      router.replace(`/charts/${existing.id}/edit`);
      return;
    }
    const chart = newChartForSong(
      id,
      library.charts,
      undefined,
      library.looks?.defaultProfile ?? undefined,
    );
    mutate((current) => {
      current.charts.unshift(chart);
    });
    router.replace(`/charts/${chart.id}/edit`);
  }, [song, id, library, mutate, router]);
  if (!song)
    return (
      <NotFoundPage
        title="Song not found on this device"
        action={
          <Link className="button button-secondary" href="/settings">
            Import project
          </Link>
        }
      >
        Songs live in the browser where you created them. Import a project or library backup to open
        this song here.
      </NotFoundPage>
    );
  return (
    <div className="page">
      <Busy>Opening chart…</Busy>
    </div>
  );
}
