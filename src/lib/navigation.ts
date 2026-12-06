'use client';

import { usePathname as useNextPathname } from 'next/navigation';
import { useMemo, useSyncExternalStore } from 'react';

type LocationSnapshot = {
  pathname: string;
  search: string;
};

type NavigateOptions = {
  replace?: boolean;
  scroll?: boolean;
};

const listeners = new Set<() => void>();
let snapshot: LocationSnapshot | null = null;
let listening = false;
let routePreloader: ((href: string) => void) | null = null;

function readBrowserLocation(): LocationSnapshot {
  const pathname = window.location.pathname || '/';
  const search = window.location.search || '';
  if (snapshot && snapshot.pathname === pathname && snapshot.search === search) {
    return snapshot;
  }
  snapshot = { pathname, search };
  return snapshot;
}

function notify() {
  readBrowserLocation();
  listeners.forEach((listener) => listener());
}

function ensurePopstateListener() {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  window.addEventListener('popstate', notify);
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
    if (options.replace) window.history.replaceState(null, '', nextUrl);
    else window.history.pushState(null, '', nextUrl);
    notify();
  }

  if (options.scroll !== false && pathnameChanged && !target.hash) {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }
}

export function pushUrl(href: string, options?: { scroll?: boolean }): void {
  navigate(href, { replace: false, scroll: options?.scroll });
}

export function replaceUrl(href: string, options?: { scroll?: boolean }): void {
  navigate(href, { replace: true, scroll: options?.scroll });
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

export function useAppSearchParams(): URLSearchParams {
  const search = useSyncExternalStore(subscribe, getSearchSnapshot, () => '');
  return useMemo(() => new URLSearchParams(search), [search]);
}
