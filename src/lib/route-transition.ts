export type NavigationKind = 'push' | 'replace' | 'pop-back' | 'pop-forward';
export type PageTransitionDirection = 'forward' | 'back' | 'none';

/**
 * Canonical transition key for an app route.
 * Routes sharing a key (such as song-to-song navigation or chart/lyrics view switches
 * inside the same setlist gig) skip the outer page transition so in-view motion owns it.
 */
export function routeTransitionKey(path: string): string {
  if (path === '/' || path === '/search') return 'home';
  if (path === '/songs' || path === '/library') return 'songs';
  if (path === '/setlists') return 'setlists';
  if (path === '/sheet-music') return 'sheet-music';
  if (path === '/settings' || path === '/settings/look') return 'settings';
  const settingsPage = path.match(/^\/settings\/([\w-]+)$/);
  if (settingsPage) return `settings:${settingsPage[1]}`;
  if (path === '/new') return 'new';

  const gig = path.match(/^\/setlists\/([\w-]+)\/play\/[\w-]+(?:\/(?:chart|lyrics))?$/);
  if (gig) return `gig-setlist:${gig[1]}`;

  const standaloneGig = path.match(/^\/charts\/([\w-]+)\/play(?:\/(?:chart|lyrics))?$/);
  if (standaloneGig) return `gig-chart:${standaloneGig[1]}`;

  const exportPage = path.match(/^\/(charts|setlists)\/([\w-]+)\/export$/);
  if (exportPage) return `export:${exportPage[1]}:${exportPage[2]}`;

  const chart = path.match(/^\/charts\/([\w-]+)\/(edit|quick|cut|look)$/);
  if (chart) {
    const mode = chart[2] === 'look' ? 'edit' : chart[2];
    return `chart:${chart[1]}:${mode}`;
  }

  const song = path.match(/^\/songs\/([\w-]+)$/);
  if (song) return `song:${song[1]}`;

  const setlist = path.match(/^\/setlists\/([\w-]+)$/);
  if (setlist) return `setlist:${setlist[1]}`;

  return `other:${path}`;
}

/**
 * Spatial section order matching the navigation PillSheet:
 * Home (0) → Songs / Charts (1) → Setlists (2) → Sheet Music (3) → Settings (4).
 */
export function routeSectionOrder(path: string): number {
  if (path === '/' || path === '/search') return 0;
  if (
    path === '/songs' ||
    path === '/library' ||
    path === '/new' ||
    path.startsWith('/songs/') ||
    path.startsWith('/charts/')
  ) {
    return 1;
  }
  if (path === '/setlists' || path.startsWith('/setlists/')) return 2;
  if (path === '/sheet-music') return 3;
  if (path === '/settings' || path.startsWith('/settings/')) return 4;
  return 1;
}

/** Hierarchical depth of a route, used to infer drill-down vs back direction. */
export function routeDepth(path: string): number {
  if (
    path === '/' ||
    path === '/search' ||
    path === '/songs' ||
    path === '/library' ||
    path === '/setlists' ||
    path === '/sheet-music' ||
    path === '/settings' ||
    path === '/settings/look'
  ) {
    return 0;
  }
  if (
    /^\/songs\/[\w-]+$/.test(path) ||
    /^\/setlists\/[\w-]+$/.test(path) ||
    /^\/settings\/[\w-]+$/.test(path)
  ) {
    return 1;
  }
  if (
    /^\/charts\/[\w-]+\/(edit|quick|look)$/.test(path) ||
    /^\/setlists\/[\w-]+\/(play\/[\w-]+|export$)/.test(path)
  ) {
    return 2;
  }
  if (/^\/charts\/[\w-]+\/(cut|play|export)/.test(path)) {
    return 3;
  }
  return 1;
}

/** Fallback parent route when edge-swiping back with no browser history. */
export function fallbackBackHref(path: string): string | null {
  const cut = path.match(/^\/charts\/([\w-]+)\/cut$/);
  if (cut) return `/charts/${cut[1]}/edit`;

  const standaloneGig = path.match(/^\/charts\/([\w-]+)\/play/);
  if (standaloneGig) return `/charts/${standaloneGig[1]}/edit`;

  const chartExport = path.match(/^\/charts\/([\w-]+)\/export$/);
  if (chartExport) return `/charts/${chartExport[1]}/edit`;

  const setlistExport = path.match(/^\/setlists\/([\w-]+)\/export$/);
  if (setlistExport) return `/setlists/${setlistExport[1]}`;

  const setlistGig = path.match(/^\/setlists\/([\w-]+)\/play\/[\w-]+/);
  if (setlistGig) return `/setlists/${setlistGig[1]}`;

  if (/^\/charts\/[\w-]+\/(edit|quick)$/.test(path)) return '/songs';
  if (/^\/songs\/[\w-]+$/.test(path)) return '/songs';
  if (/^\/setlists\/[\w-]+$/.test(path)) return '/setlists';
  if (/^\/settings\/[\w-]+$/.test(path)) return '/settings';
  return null;
}

/**
 * Determine spatially continuous page transition direction between two paths:
 * - Drilling deeper slides right-to-left (`forward`); backing out slides left-to-right (`back`).
 * - Moving across top-level tabs follows the navigation PillSheet order
 *   (Home → Songs → Setlists → Sheet Music → Settings),
 *   so e.g. Songs → Home slides left-to-right (`back`) and Home → Songs slides right-to-left (`forward`).
 * - Sibling routes at the same depth & section follow browser history direction (`pop-back` vs `forward`).
 */
export function resolvePageTransitionDirection(
  fromPath: string,
  toPath: string,
  kind: NavigationKind,
): PageTransitionDirection {
  if (kind === 'replace') return 'none';
  if (routeTransitionKey(fromPath) === routeTransitionKey(toPath)) return 'none';

  const fromDepth = routeDepth(fromPath);
  const toDepth = routeDepth(toPath);
  if (toDepth !== fromDepth) {
    return toDepth > fromDepth ? 'forward' : 'back';
  }

  const fromSection = routeSectionOrder(fromPath);
  const toSection = routeSectionOrder(toPath);
  if (toSection !== fromSection) {
    return toSection > fromSection ? 'forward' : 'back';
  }

  return kind === 'pop-back' ? 'back' : 'forward';
}

let lastRouteDirection: PageTransitionDirection = 'forward';

export function setLastRouteDirection(direction: PageTransitionDirection): void {
  lastRouteDirection = direction;
}

export function getLastRouteDirection(): PageTransitionDirection {
  return lastRouteDirection;
}
