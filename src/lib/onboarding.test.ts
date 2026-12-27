import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyLibrary, newChart, newSong } from './model-core';
import { newDrumSheet } from './drums';
import {
  ONBOARDING_STORAGE_KEY,
  hasSeenOnboarding,
  isLibraryEmpty,
  markOnboardingSeen,
  resetOnboardingSession,
  shouldShowOnboarding,
} from './onboarding';

beforeEach(() => {
  resetOnboardingSession();
  const items = new Map<string, string>();
  const storage = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    clear: () => items.clear(),
  };
  vi.stubGlobal('window', { localStorage: storage });
  vi.stubGlobal('localStorage', storage);
});

afterEach(() => {
  resetOnboardingSession();
  vi.unstubAllGlobals();
});

describe('onboarding visibility rules', () => {
  it('treats a fresh library as empty and detects songs, setlists, standalone scores, or deleted items', () => {
    expect(isLibraryEmpty(emptyLibrary())).toBe(true);

    const withSong = emptyLibrary();
    const song = newSong('Northbound');
    withSong.songs.push(song);
    withSong.charts.push(newChart(song.id));
    expect(isLibraryEmpty(withSong)).toBe(false);

    const withScoreOnly = emptyLibrary();
    withScoreOnly.sheetMusic = [newDrumSheet('4/4')];
    expect(isLibraryEmpty(withScoreOnly)).toBe(false);

    const withSetlist = emptyLibrary();
    withSetlist.setlists.push({
      id: 'set-1',
      name: 'Friday gig',
      notes: '',
      updatedAt: '2026-01-01T00:00:00.000Z',
      entries: [],
    });
    expect(isLibraryEmpty(withSetlist)).toBe(false);

    const withDeleted = emptyLibrary();
    withDeleted.deleted = [
      {
        id: 'del-1',
        kind: 'song',
        deletedAt: '2026-01-01T00:00:00.000Z',
        song: newSong('Old tune'),
        charts: [],
        versions: [],
        index: 0,
      },
    ];
    expect(isLibraryEmpty(withDeleted)).toBe(false);
  });

  it('shows only when ready, loaded cleanly, unseen, and the library is empty', () => {
    const empty = emptyLibrary();
    expect(shouldShowOnboarding(false, empty, false)).toBe(false);
    expect(shouldShowOnboarding(true, empty, true)).toBe(false);
    expect(shouldShowOnboarding(true, empty, false, true)).toBe(false);
    expect(shouldShowOnboarding(true, empty, false)).toBe(true);

    const populated = emptyLibrary();
    populated.sheetMusic = [newDrumSheet('4/4')];
    expect(shouldShowOnboarding(true, populated, false)).toBe(false);
  });

  it('persists the seen flag in localStorage and survives blocked storage for the session', () => {
    expect(hasSeenOnboarding()).toBe(false);
    markOnboardingSeen();
    expect(localStorage.getItem(ONBOARDING_STORAGE_KEY)).toBe('seen');
    expect(hasSeenOnboarding()).toBe(true);

    resetOnboardingSession();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => {
          throw new Error('blocked');
        },
        setItem: () => {
          throw new Error('blocked');
        },
      },
    });
    expect(hasSeenOnboarding()).toBe(false);
    markOnboardingSeen();
    expect(hasSeenOnboarding()).toBe(true);
  });
});
