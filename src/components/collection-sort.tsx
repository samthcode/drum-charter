'use client';

import { useState } from 'react';
import { ArrowDownWideNarrow } from 'lucide-react';
import { COLLECTION_SORTS, type CollectionSort } from '@/lib/collection-sort';
import { syncSortPreference } from '@/lib/preferences';
import { usePreferences } from './preferences';
import { ChoiceDrawer } from './choice-drawer';
import { IconButton } from './ui';

export function useCollectionSort(
  collection: 'songs' | 'setlists' | 'arrangements',
  fallback: CollectionSort,
) {
  const { prefs, setPref } = usePreferences();
  const prefOrder: CollectionSort =
    collection === 'songs'
      ? prefs.songsSort
      : collection === 'setlists'
        ? prefs.setlistsSort
        : prefs.arrangementsSort;
  const isValid =
    (prefOrder === 'original' && fallback === 'original') ||
    COLLECTION_SORTS.some((option) => option.value === prefOrder);
  const order: CollectionSort = isValid ? prefOrder : fallback;

  function choose(next: CollectionSort) {
    syncSortPreference(collection, next);
    if (collection === 'songs' && next !== 'original') {
      setPref('songsSort', next);
    } else if (collection === 'setlists' && next !== 'original') {
      setPref('setlistsSort', next);
    } else if (collection === 'arrangements') {
      setPref('arrangementsSort', next);
    }
  }
  return [order, choose] as const;
}

export function CollectionSortControl({
  noun,
  value,
  onChange,
  originalLabel,
}: {
  noun: string;
  value: CollectionSort;
  onChange: (value: CollectionSort) => void;
  originalLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const options = originalLabel
    ? [{ value: 'original' as const, label: originalLabel }, ...COLLECTION_SORTS]
    : COLLECTION_SORTS;
  const label = options.find((option) => option.value === value)?.label;
  return (
    <>
      <IconButton
        label={`Sort ${noun}: ${label}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <ArrowDownWideNarrow size={18} aria-hidden="true" />
      </IconButton>
      {open && (
        <ChoiceDrawer
          title={`Sort ${noun}`}
          groupLabel={`Sort ${noun}`}
          value={value}
          options={options}
          onSelect={onChange}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
