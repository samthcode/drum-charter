'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useWorkspace } from './workspace';
import { SongHub } from './song-hub';
import { SongsView } from './songs';
import { Busy } from './ui';
import { HomeView } from './home';
import { EditorView } from './chart-sheet';
import { SettingsView } from './settings';
import { SetlistsView, SetlistView } from './setlists';
import { NotFoundPage } from './not-found';
import { useOpenChart } from './use-open-chart';
import { GigView, StandaloneGigView } from './gig';

export function DrumCharterApp({ hasMusicProviders = false }: { hasMusicProviders?: boolean }) {
  const { ready } = useWorkspace();
  const path = usePathname();
  if (!ready)
    return (
      <div className="page opening-library">
        <Busy>Opening your device-local workspace…</Busy>
      </div>
    );
  if (path === '/' || path === '/search') return <HomeView hasMusicProviders={hasMusicProviders} />;
  if (path === '/songs' || path === '/library') return <SongsView />;
  if (path === '/new') return <NewChartPage />;
  if (path === '/settings/look') return <Replace href="/settings" />;
  const look = path.match(/^\/charts\/([\w-]+)\/look$/);
  if (look) return <Replace href={`/charts/${look[1]}/edit`} />;
  if (path === '/settings') return <SettingsView />;
  if (path === '/setlists') return <SetlistsView />;
  const song = path.match(/^\/songs\/([\w-]+)$/);
  if (song) return <SongHub key={song[1]} id={song[1]} />;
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
  const standaloneGig = path.match(/^\/charts\/([\w-]+)\/play(?:\/(chart|lyrics))?$/);
  if (standaloneGig)
    return (
      <StandaloneGigView
        key={standaloneGig[1]}
        chartId={standaloneGig[1]}
        view={standaloneGig[2] as 'chart' | 'lyrics' | undefined}
      />
    );
  const chart = path.match(/^\/charts\/([\w-]+)\/(edit|quick|cut)$/);
  if (chart)
    return (
      <EditorView
        key={chart[1]}
        id={chart[1]}
        quick={chart[2] === 'quick'}
        cut={chart[2] === 'cut'}
      />
    );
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
