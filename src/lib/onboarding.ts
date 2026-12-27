import type { Library } from './model-core';

export const ONBOARDING_STORAGE_KEY = 'drumcharter:onboarding:v1';

/** True only when the library holds no songs, charts, setlists, standalone scores, or bin items. */
export function isLibraryEmpty(library: Library): boolean {
  return (
    library.songs.length === 0 &&
    library.charts.length === 0 &&
    library.setlists.length === 0 &&
    (library.sheetMusic?.length ?? 0) === 0 &&
    (library.deleted?.length ?? 0) === 0
  );
}

export function hasSeenOnboarding(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(ONBOARDING_STORAGE_KEY) === 'seen';
  } catch {
    return false;
  }
}

export function markOnboardingSeen(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ONBOARDING_STORAGE_KEY, 'seen');
  } catch {
    /* Ignore restricted storage; in-memory dismissal still hides it for this session. */
  }
}

export function shouldShowOnboarding(ready: boolean, library: Library, seen: boolean): boolean {
  return ready && !seen && isLibraryEmpty(library);
}
