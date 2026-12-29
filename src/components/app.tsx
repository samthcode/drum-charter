'use client';

import { Suspense, useEffect, useLayoutEffect, useRef } from 'react';
import { lazyView } from '@/lib/lazy-view';
import { DUR_INSTANT, MOTION_EASE, prefersReducedMotion } from '@/lib/motion';
import {
  getLastNavigationKind,
  registerRoutePreloader,
  useAppPathname,
  useAppRouter,
  usePlayingPath,
} from '@/lib/navigation';
import {
  resolvePageTransitionDirection,
  routeTransitionKey,
  setLastRouteDirection,
} from '@/lib/route-transition';
import { parsePlayPath } from '@/lib/play-route';
import { isSettingsPageId } from '@/lib/settings-catalogue';
import { useWorkspaceReady } from './workspace';
import { Busy } from './ui';

export const HomeViewLazy = lazyView(() => import('./home').then((m) => m.HomeView));
export const SongsViewLazy = lazyView(() => import('./songs').then((m) => m.SongsView));
export const SongHubLazy = lazyView(() => import('./song-hub').then((m) => m.SongHub));
export const EditorViewLazy = lazyView(() => import('./chart-sheet').then((m) => m.EditorView));
const RecentlyDeletedLazy = lazyView(() =>
  import('./recently-deleted').then((m) => m.RecentlyDeleted),
);
export const SheetMusicViewLazy = lazyView(() =>
  import('./sheet-music-page').then((m) => m.SheetMusicView),
);
export const SettingsViewLazy = lazyView(() => import('./settings').then((m) => m.SettingsView));
export const SetlistsViewLazy = lazyView(() => import('./setlists').then((m) => m.SetlistsView));
export const SetlistViewLazy = lazyView(() =>
  import('./setlist-detail').then((m) => m.SetlistView),
);
export const GigViewLazy = lazyView(() => import('./gig').then((m) => m.GigView));
export const StandaloneGigViewLazy = lazyView(() =>
  import('./gig').then((m) => m.StandaloneGigView),
);
export const ExportPageLazy = lazyView(() => import('./export-page').then((m) => m.ExportPage));
const ShareViewLazy = lazyView(() => import('./share-view').then((m) => m.ShareView));
const PlayViewLazy = lazyView(() => import('./play-view').then((m) => m.PlayView));
export const NotFoundPageLazy = lazyView(() => import('./not-found').then((m) => m.NotFoundPage));

import {
  CutPageLazy,
  GigDockLazy,
  NewQuickInputLazy,
  QuickInputLazy,
  SectionEditSheetLazy,
} from './chart-subviews';

function preloadRouteForHref(href: string) {
  let pathname = href;
  try {
    pathname = new URL(href, 'http://local').pathname;
  } catch {
    /* keep raw */
  }
  if (pathname === '/' || pathname === '/search') {
    void HomeViewLazy.preload();
    return;
  }
  if (pathname === '/songs' || pathname === '/library') {
    void SongsViewLazy.preload();
    return;
  }
  if (pathname === '/s') {
    void ShareViewLazy.preload();
    void EditorViewLazy.preload();
    void GigDockLazy.preload();
    return;
  }
  if (pathname === '/recently-deleted') {
    void RecentlyDeletedLazy.preload();
    return;
  }
  if (parsePlayPath(pathname)) {
    void PlayViewLazy.preload();
    return;
  }
  if (pathname.startsWith('/sheet-music/')) {
    void ExportPageLazy.preload();
    return;
  }
  if (pathname === '/sheet-music') {
    void SheetMusicViewLazy.preload();
    return;
  }
  if (pathname === '/settings' || pathname.startsWith('/settings/')) {
    void SettingsViewLazy.preload();
    return;
  }
  if (pathname === '/setlists') {
    void SetlistsViewLazy.preload();
    return;
  }
  if (/^\/songs\/(?!export$)[\w-]+$/.test(pathname)) {
    void SongHubLazy.preload();
    return;
  }
  if (/^\/setlists\/[\w-]+$/.test(pathname)) {
    void SetlistViewLazy.preload();
    return;
  }
  if (/^\/setlists\/[\w-]+\/play\/[\w-]+/.test(pathname)) {
    void GigViewLazy.preload();
    void EditorViewLazy.preload();
    void GigDockLazy.preload();
    return;
  }
  if (/^\/charts\/[\w-]+\/play/.test(pathname)) {
    void StandaloneGigViewLazy.preload();
    void EditorViewLazy.preload();
    void GigDockLazy.preload();
    return;
  }
  if (/^\/charts\/[\w-]+\/cut$/.test(pathname)) {
    void EditorViewLazy.preload();
    void CutPageLazy.preload();
    void SectionEditSheetLazy.preload();
    return;
  }
  if (pathname === '/charts/new/quick') {
    void NewQuickInputLazy.preload();
    return;
  }
  if (/^\/charts\/[\w-]+\/quick$/.test(pathname)) {
    void EditorViewLazy.preload();
    void QuickInputLazy.preload();
    return;
  }
  if (pathname === '/songs/export' || /^\/(charts|setlists)\/[\w-]+\/export$/.test(pathname)) {
    void ExportPageLazy.preload();
    return;
  }
  if (/^\/charts\/[\w-]+\/(edit|look)$/.test(pathname)) {
    void EditorViewLazy.preload();
  }
}

registerRoutePreloader(preloadRouteForHref);

// For catch-all routes whose view wasn't statically primed by a dedicated entry page,
// start loading the active route chunk immediately so it overlaps with IDB open + hydration.
if (typeof window !== 'undefined') {
  queueMicrotask(() => {
    const pathname = window.location.pathname;
    if (
      (pathname === '/' && HomeViewLazy.isLoaded()) ||
      (pathname === '/songs' && SongsViewLazy.isLoaded()) ||
      (pathname === '/setlists' && SetlistsViewLazy.isLoaded()) ||
      (pathname === '/sheet-music' && SheetMusicViewLazy.isLoaded()) ||
      ((pathname === '/settings' || pathname.startsWith('/settings/')) &&
        SettingsViewLazy.isLoaded()) ||
      (/^\/setlists\/[\w-]+$/.test(pathname) && SetlistViewLazy.isLoaded()) ||
      (/^\/charts\/[\w-]+\/edit$/.test(pathname) && EditorViewLazy.isLoaded())
    ) {
      return;
    }
    preloadRouteForHref(pathname);
  });
}

const IDLE_PRELOAD_QUEUE: readonly {
  check?: () => boolean;
  load: () => Promise<unknown>;
}[] = [
  { check: () => EditorViewLazy.isLoaded(), load: () => EditorViewLazy.preload() },
  { check: () => SongsViewLazy.isLoaded(), load: () => SongsViewLazy.preload() },
  { check: () => SetlistsViewLazy.isLoaded(), load: () => SetlistsViewLazy.preload() },
  { check: () => SetlistViewLazy.isLoaded(), load: () => SetlistViewLazy.preload() },
  {
    check: () => GigViewLazy.isLoaded() && StandaloneGigViewLazy.isLoaded(),
    load: () => Promise.all([GigViewLazy.preload(), StandaloneGigViewLazy.preload()]),
  },
  { check: () => GigDockLazy.isLoaded(), load: () => GigDockLazy.preload() },
  { check: () => SongHubLazy.isLoaded(), load: () => SongHubLazy.preload() },
  { check: () => SectionEditSheetLazy.isLoaded(), load: () => SectionEditSheetLazy.preload() },
  { check: () => CutPageLazy.isLoaded(), load: () => CutPageLazy.preload() },
  { check: () => HomeViewLazy.isLoaded(), load: () => HomeViewLazy.preload() },
  { check: () => SheetMusicViewLazy.isLoaded(), load: () => SheetMusicViewLazy.preload() },
  { check: () => SettingsViewLazy.isLoaded(), load: () => SettingsViewLazy.preload() },
  { check: () => ShareViewLazy.isLoaded(), load: () => ShareViewLazy.preload() },
];

function useIdleRouteWarmup(ready: boolean) {
  const started = useRef(false);
  useEffect(() => {
    if (!ready || started.current || typeof window === 'undefined') return;
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } })
      .connection;
    if (connection?.saveData) return;
    started.current = true;

    let cancelled = false;
    let index = 0;
    let idleHandle: number | null = null;
    let delayHandle: number | null = null;
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };

    const scheduleNext = () => {
      delayHandle = null;
      while (index < IDLE_PRELOAD_QUEUE.length && IDLE_PRELOAD_QUEUE[index].check?.()) {
        index++;
      }
      if (cancelled || index >= IDLE_PRELOAD_QUEUE.length) return;
      const run = () => {
        idleHandle = null;
        delayHandle = null;
        if (cancelled) return;
        const item = IDLE_PRELOAD_QUEUE[index++];
        void item
          .load()
          .catch(() => {})
          .finally(() => {
            if (!cancelled && index < IDLE_PRELOAD_QUEUE.length) {
              delayHandle = window.setTimeout(scheduleNext, 60);
            }
          });
      };
      if (typeof win.requestIdleCallback === 'function') {
        idleHandle = win.requestIdleCallback(run, { timeout: 2000 });
      } else {
        delayHandle = window.setTimeout(run, 150);
      }
    };

    // Wait until after the active route has painted before warming sibling routes.
    let raf2: number | null = null;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        delayHandle = window.setTimeout(scheduleNext, 500);
      });
    });

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf1);
      if (raf2 !== null) cancelAnimationFrame(raf2);
      if (delayHandle !== null) window.clearTimeout(delayHandle);
      if (idleHandle !== null && typeof win.cancelIdleCallback === 'function') {
        win.cancelIdleCallback(idleHandle);
      }
    };
  }, [ready]);
}

export function DrumCharterApp({ hasMusicProviders = false }: { hasMusicProviders?: boolean }) {
  const ready = useWorkspaceReady();
  const path = useAppPathname();
  const playing = usePlayingPath();
  useIdleRouteWarmup(ready);

  const incomingRef = useRef<HTMLDivElement>(null);
  const prevPathRef = useRef(path);
  const activeAnimRef = useRef<Animation | null>(null);

  // Single-layer GPU-composited directional glide:
  // avoids DOM cloning / double-exposure overlap, and follows PillSheet spatial order.
  useLayoutEffect(() => {
    const prevPath = prevPathRef.current;
    if (prevPath === path) return;
    prevPathRef.current = path;

    const kind = getLastNavigationKind();
    const dir = resolvePageTransitionDirection(prevPath, path, kind);
    setLastRouteDirection(dir);

    const el = incomingRef.current;
    if (!el || dir === 'none' || typeof el.animate !== 'function') return;

    activeAnimRef.current?.cancel();
    activeAnimRef.current = null;

    if (prefersReducedMotion()) {
      const anim = el.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: DUR_INSTANT,
        easing: 'ease',
      });
      activeAnimRef.current = anim;
      anim.onfinish = () => {
        if (activeAnimRef.current === anim) activeAnimRef.current = null;
      };
      return;
    }

    const isPop = kind === 'pop-back' || kind === 'pop-forward';
    const distance = isPop ? 18 : 28;
    const duration = isPop ? 180 : 250;
    const sign = dir === 'forward' ? 1 : -1;

    const anim = el.animate(
      [
        { opacity: 0, transform: `translate3d(${sign * distance}px, 0, 0)` },
        { opacity: 1, transform: 'translate3d(0, 0, 0)' },
      ],
      { duration, easing: MOTION_EASE },
    );
    activeAnimRef.current = anim;
    anim.onfinish = () => {
      if (activeAnimRef.current === anim) activeAnimRef.current = null;
    };
  }, [path]);

  if (!ready)
    return (
      <div className="page opening-library">
        <Busy>Opening your device-local workspace…</Busy>
      </div>
    );

  const routeKey = routeTransitionKey(path);

  return (
    <div className="route-stage">
      <div ref={incomingRef} key={routeKey} className="route-layer route-layer-incoming">
        <Suspense
          fallback={
            <div className="page opening-library">
              <Busy>Opening…</Busy>
            </div>
          }
        >
          <ActiveRoute path={path} hasMusicProviders={hasMusicProviders} />
        </Suspense>
      </div>
      {/* Over the page, which stays as it is beneath, with any draft it holds. */}
      {playing && (
        <Suspense>
          <PlayViewLazy key={playing} path={playing} />
        </Suspense>
      )}
    </div>
  );
}

function ActiveRoute({ path, hasMusicProviders }: { path: string; hasMusicProviders: boolean }) {
  if (path === '/' || path === '/search')
    return <HomeViewLazy hasMusicProviders={hasMusicProviders} />;
  if (path === '/songs' || path === '/library') return <SongsViewLazy />;
  if (path === '/new') return <NewChartPage />;
  if (path === '/settings/look') return <Replace href="/settings" />;
  const look = path.match(/^\/charts\/([\w-]+)\/look$/);
  if (look) return <Replace href={`/charts/${look[1]}/edit`} />;
  if (path === '/settings') return <SettingsViewLazy />;
  const settingsPage = path.match(/^\/settings\/([\w-]+)$/);
  if (settingsPage && isSettingsPageId(settingsPage[1]))
    return <SettingsViewLazy page={settingsPage[1]} />;
  if (path === '/setlists') return <SetlistsViewLazy />;
  if (path === '/s') return <ShareViewLazy />;
  if (path === '/recently-deleted') return <RecentlyDeletedLazy />;
  const scoreExport = path.match(/^\/sheet-music\/([\w-]+)\/export$/);
  if (scoreExport)
    return <ExportPageLazy key={path} target={{ kind: 'score', id: scoreExport[1] }} />;
  if (path === '/sheet-music') return <SheetMusicViewLazy />;
  if (path === '/songs/export') return <ExportPageLazy key={path} target={{ kind: 'songs' }} />;
  const song = path.match(/^\/songs\/([\w-]+)$/);
  if (song) return <SongHubLazy key={song[1]} id={song[1]} />;
  const setlist = path.match(/^\/setlists\/([\w-]+)$/);
  if (setlist) return <SetlistViewLazy key={setlist[1]} id={setlist[1]} />;
  const gig = path.match(/^\/setlists\/([\w-]+)\/play\/([\w-]+)(?:\/(chart|lyrics))?$/);
  if (gig)
    return (
      <GigViewLazy
        setlistId={gig[1]}
        entryId={gig[2]}
        view={gig[3] as 'chart' | 'lyrics' | undefined}
      />
    );
  const exportPage = path.match(/^\/(charts|setlists)\/([\w-]+)\/export$/);
  if (exportPage)
    return (
      <ExportPageLazy
        key={path}
        target={{ kind: exportPage[1] === 'charts' ? 'chart' : 'setlist', id: exportPage[2] }}
      />
    );
  const standaloneGig = path.match(/^\/charts\/([\w-]+)\/play(?:\/(chart|lyrics))?$/);
  if (standaloneGig)
    return (
      <StandaloneGigViewLazy
        key={standaloneGig[1]}
        chartId={standaloneGig[1]}
        view={standaloneGig[2] as 'chart' | 'lyrics' | undefined}
      />
    );
  if (path === '/charts/new/quick') return <NewQuickInputLazy />;
  const chart = path.match(/^\/charts\/([\w-]+)\/(edit|quick|cut)$/);
  if (chart)
    return (
      <EditorViewLazy
        key={chart[1]}
        id={chart[1]}
        quick={chart[2] === 'quick'}
        cut={chart[2] === 'cut'}
      />
    );
  return <NotFoundPageLazy />;
}

function Replace({ href }: { href: string }) {
  const router = useAppRouter();
  useEffect(() => {
    router.replace(href);
  }, [href, router]);
  return (
    <div className="page">
      <Busy>Opening…</Busy>
    </div>
  );
}

const NewChartPage = lazyView(() =>
  import('./use-open-chart').then(({ useOpenChart }) => {
    function NewChartRoute() {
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
    return NewChartRoute;
  }),
);
