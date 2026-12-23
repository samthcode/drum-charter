'use client';

import {
  COLLECTION_SORTS,
  EXTRA_SONG_SORTS,
  type CollectionSort,
  type SongSort,
} from '@/lib/collection-sort';
import { syncSortPreference, type Preferences } from '@/lib/preferences-core';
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
  const { prefs, updatePrefs } = usePreferences();
  function choose(next: SongSort) {
    const extra = EXTRA_SONG_SORTS.find((order) => order === next) ?? null;
    if (!extra) syncSortPreference('songs', next as CollectionSort);
    updatePrefs({
      songsExtraSort: extra,
      ...(extra ? {} : { songsSort: next as Preferences['songsSort'] }),
    });
  }
  return [prefs.songsExtraSort ?? prefs.songsSort, choose] as const;
}
