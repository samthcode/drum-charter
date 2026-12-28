'use client';

import { usePathname as useNextPathname } from 'next/navigation';
import { useMemo, useSyncExternalStore } from 'react';
import {
  parsePlayPath,
  playPath,
  setPlayStart,
  type PlayRoute,
  type PlayStart,
} from './play-route';
import type { NavigationKind } from './route-transition';

type LocationSnapshot = {
  pathname: string;
  search: string;
  /** The score open over that page, if one is being played full screen. */
  playing: string | null;
};

type NavigateOptions = {
  replace?: boolean;
  scroll?: boolean;
};

const listeners = new Set<() => void>();
let snapshot: LocationSnapshot | null = null;
let listening = false;
let routePreloader: ((href: string) => void) | null = null;
let lastNavigationKind: NavigationKind = 'push';
let historyIndex = 0;
/** Open drafts, the one on top last: how each asks before it is lost, and the history entry it
 * lives in. */
const openDrafts: { onDismiss: () => void; index: number }[] = [];

function readHistoryIndex(state: unknown): number | null {
  if (state && typeof state === 'object' && '__dcIdx' in state) {
    const idx = (state as { __dcIdx?: unknown }).__dcIdx;
    if (typeof idx === 'number' && Number.isFinite(idx)) return idx;
  }
  return null;
}

export function getLastNavigationKind(): NavigationKind {
  return lastNavigationKind;
}

/** Protect a modal draft from Back/Forward between app routes, and (by default) from a tab
 * reload/close via beforeunload. Return to the existing entry without pushing a duplicate or
 * discarding the forward stack. A draft opened over another asks first, and leaves the one below
 * guarded. */
export function guardDraftNavigation(
  onDismiss: () => void,
  { warnUnload = true }: { warnUnload?: boolean } = {},
) {
  const mine = { onDismiss, index: historyIndex };
  openDrafts.push(mine);
  const warn = (event: BeforeUnloadEvent) => {
    event.preventDefault();
    event.returnValue = '';
  };
  if (warnUnload) window.addEventListener('beforeunload', warn);
  return () => {
    if (warnUnload) window.removeEventListener('beforeunload', warn);
    openDrafts.splice(openDrafts.lastIndexOf(mine), 1);
  };
}

/** The page an entry was opened over, which stays as it was beneath it. */
function readUnder(state: unknown): string | null {
  const under = state && typeof state === 'object' && (state as { __dcUnder?: unknown }).__dcUnder;
  return typeof under === 'string' && under.startsWith('/') ? under : null;
}

function readBrowserLocation(): LocationSnapshot {
  let pathname = window.location.pathname || '/';
  let search = window.location.search || '';
  const play = parsePlayPath(pathname);
  const playing = play ? pathname : null;
  if (play) {
    const under = new URL(readUnder(window.history.state) ?? play.under, window.location.origin);
    ({ pathname, search } = under);
  }
  if (
    snapshot &&
    snapshot.pathname === pathname &&
    snapshot.search === search &&
    snapshot.playing === playing
  ) {
    return snapshot;
  }
  snapshot = { pathname, search, playing };
  return snapshot;
}

function notify() {
  readBrowserLocation();
  listeners.forEach((listener) => listener());
}

function handlePopstate(event: PopStateEvent) {
  const targetIdx = readHistoryIndex(event.state);
  // Guard here, before notifying subscribers. A separate window listener can
  // run after React has already unmounted the editor and its draft.
  const draft = openDrafts.at(-1);
  // Playing a draft full screen is a step within its page, so going there and back loses nothing.
  const page = snapshot && snapshot.pathname + snapshot.search;
  const kept = targetIdx === draft?.index || (page && readUnder(event.state) === page);
  if (draft && !kept && targetIdx !== null && targetIdx !== historyIndex) {
    event.stopImmediatePropagation();
    window.history.go(draft.index - targetIdx);
    draft.onDismiss();
    return;
  }
  if (targetIdx !== null) {
    lastNavigationKind = targetIdx > historyIndex ? 'pop-forward' : 'pop-back';
    historyIndex = targetIdx;
  } else {
    lastNavigationKind = 'pop-back';
    historyIndex = Math.max(0, historyIndex - 1);
  }
  notify();
}

function ensurePopstateListener() {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  const existingIdx = readHistoryIndex(window.history.state);
  if (existingIdx !== null) {
    historyIndex = existingIdx;
  } else {
    historyIndex = 0;
    const baseState =
      window.history.state && typeof window.history.state === 'object' ? window.history.state : {};
    window.history.replaceState({ ...baseState, __dcIdx: 0 }, '', window.location.href);
  }
  window.addEventListener('popstate', handlePopstate);
}

function subscribe(listener: () => void) {
  ensurePopstateListener();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getPathnameSnapshot(): string {
  return readBrowserLocation().pathname;
}

function getSearchSnapshot(): string {
  return readBrowserLocation().search;
}

export function registerRoutePreloader(preloader: (href: string) => void): void {
  routePreloader = preloader;
}

export function preloadRoute(href: string): void {
  routePreloader?.(href);
}

/**
 * Synchronous client-side navigation using the History API.
 * Avoids Next.js dynamic catch-all RSC round-trips so route switches commit in a single frame.
 */
export function navigate(href: string, options: NavigateOptions = {}): void {
  if (typeof window === 'undefined') return;
  ensurePopstateListener();

  const current = new URL(window.location.href);
  const target = new URL(href, current);

  // External origins fall back to native browser navigation.
  if (target.origin !== current.origin) {
    if (options.replace) window.location.replace(target.href);
    else window.location.assign(target.href);
    return;
  }

  const nextUrl = `${target.pathname}${target.search}${target.hash}`;
  const currentUrl = `${current.pathname}${current.search}${current.hash}`;
  const pathnameChanged = target.pathname !== current.pathname;

  if (nextUrl !== currentUrl) {
    if (options.replace) {
      lastNavigationKind = 'replace';
      window.history.replaceState({ __dcIdx: historyIndex }, '', nextUrl);
    } else {
      lastNavigationKind = 'push';
      historyIndex++;
      window.history.pushState({ __dcIdx: historyIndex, __dcFrom: currentUrl }, '', nextUrl);
    }
    notify();
  }

  if (options.scroll !== false && pathnameChanged && !target.hash) {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }
}

/** The page this one was opened from, which `back` returns to as it was left. */
export function openedFrom(): string | null {
  const state = window.history.state as { __dcFrom?: unknown } | null;
  return typeof state?.__dcFrom === 'string' ? state.__dcFrom : null;
}

export function pushUrl(href: string, options?: { scroll?: boolean }): void {
  navigate(href, { replace: false, scroll: options?.scroll });
}

export function replaceUrl(href: string, options?: { scroll?: boolean }): void {
  navigate(href, { replace: true, scroll: options?.scroll });
}

/** The hash of the page a full-screen score was opened over, if any (e.g. a share link). */
export function underHash(): string {
  const state = window.history.state as { __dcHash?: unknown } | null;
  return typeof state?.__dcHash === 'string' && state.__dcHash.startsWith('#')
    ? state.__dcHash
    : '';
}

/** Whether the page beneath a full-screen score is the shared-link viewer. */
export function isUnderShare(): boolean {
  const under = readUnder(window.history.state);
  return under === '/s' || Boolean(under?.startsWith('/s?'));
}

/** Open a score to play full screen, over the page as it stands. */
export function openToPlay(route: PlayRoute, start: PlayStart): void {
  ensurePopstateListener();
  const path = playPath(route);
  setPlayStart(start);
  const { pathname, search } = readBrowserLocation();
  const hash = window.location.hash;
  lastNavigationKind = 'push';
  historyIndex++;
  window.history.pushState(
    { __dcIdx: historyIndex, __dcUnder: pathname + search, ...(hash && { __dcHash: hash }) },
    '',
    path,
  );
  notify();
}

/** Leave the full-screen score for the page it was opened over, or the one it belongs to. */
export function leavePlay(): void {
  if (readUnder(window.history.state) !== null) window.history.back();
  else navigate(readBrowserLocation().pathname, { replace: true, scroll: false });
}

export type AppRouter = {
  push: (href: string, options?: { scroll?: boolean }) => void;
  replace: (href: string, options?: { scroll?: boolean }) => void;
  back: () => void;
  prefetch: (href: string) => void;
};

const APP_ROUTER: AppRouter = Object.freeze({
  push: pushUrl,
  replace: replaceUrl,
  back: () => {
    if (typeof window !== 'undefined') window.history.back();
  },
  prefetch: preloadRoute,
});

export function useAppRouter(): AppRouter {
  return APP_ROUTER;
}

export function useAppPathname(): string {
  const nextPathname = useNextPathname() || '/';
  return useSyncExternalStore(subscribe, getPathnameSnapshot, () => nextPathname);
}

/** The address of the score being played full screen, if one is. */
export const playingPath = () => readBrowserLocation().playing;
export function usePlayingPath(): string | null {
  return useSyncExternalStore(subscribe, playingPath, () => null);
}

export function useAppSearchParams(): URLSearchParams {
  const search = useSyncExternalStore(subscribe, getSearchSnapshot, () => '');
  return useMemo(() => new URLSearchParams(search), [search]);
}
