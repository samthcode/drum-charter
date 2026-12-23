'use client';

import { COLLECTION_SORTS, type CollectionSort, type SongSort } from '@/lib/collection-sort';
import { syncSortPreference } from '@/lib/preferences-core';
import { usePreferences } from './preferences';

export function useCollectionSort(
  collection: 'setlists' | 'arrangements',
  fallback: CollectionSort,
) {
  const { prefs, setPref } = usePreferences();
  const prefOrder: CollectionSort =
    collection === 'setlists' ? prefs.setlistsSort : prefs.arrangementsSort;
  const isValid =
    (prefOrder === 'original' && fallback === 'original') ||
    COLLECTION_SORTS.some((option) => option.value === prefOrder);
  const order: CollectionSort = isValid ? prefOrder : fallback;

  function choose(next: CollectionSort) {
    syncSortPreference(collection, next);
    if (collection === 'setlists' && next !== 'original') {
      setPref('setlistsSort', next);
    } else if (collection === 'arrangements') {
      setPref('arrangementsSort', next);
    }
  }
  return [order, choose] as const;
}

export function useSongSort() {
  const { prefs, setPref } = usePreferences();
  function choose(next: SongSort) {
    syncSortPreference('songs', next);
    setPref('songsSort', next);
  }
  return [prefs.songsSort, choose] as const;
}
