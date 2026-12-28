import type { Library } from './model-core';

export const ONBOARDING_STORAGE_KEY = 'drumcharter:onboarding:v1';

/** In-memory fallback so Skip persists across route changes even when localStorage is blocked. */
let seenThisSession = false;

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
  if (seenThisSession) return true;
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(ONBOARDING_STORAGE_KEY) === 'seen';
  } catch {
    return false;
  }
}

export function markOnboardingSeen(): void {
  seenThisSession = true;
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ONBOARDING_STORAGE_KEY, 'seen');
  } catch {
    /* Ignore restricted storage; seenThisSession keeps it dismissed for this session. */
  }
}

/** Test-only helper to reset the in-memory session flag between unit tests. */
export function resetOnboardingSession(): void {
  seenThisSession = false;
}

export function shouldShowOnboarding(
  ready: boolean,
  library: Library,
  seen: boolean,
  hasStorageError = false,
): boolean {
  return ready && !hasStorageError && !seen && isLibraryEmpty(library);
}
