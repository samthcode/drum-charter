'use client';

import { useState } from 'react';
import { ArrowDownWideNarrow } from 'lucide-react';
import { COLLECTION_SORTS, type CollectionSort } from '@/lib/collection-sort';
import { ChoiceDrawer } from './choice-drawer';
import { IconButton } from './ui';

export function useCollectionSort(
  collection: 'songs' | 'setlists' | 'arrangements',
  fallback: CollectionSort,
) {
  const key = `drumcharter:sort:v1:${collection}`;
  const [order, setOrder] = useState<CollectionSort>(() => {
    try {
      const saved = localStorage.getItem(key);
      return (saved === 'original' && fallback === 'original') ||
        COLLECTION_SORTS.some((option) => option.value === saved)
        ? (saved as CollectionSort)
        : fallback;
    } catch {
      return fallback;
    }
  });
  function choose(next: CollectionSort) {
    setOrder(next);
    try {
      localStorage.setItem(key, next);
    } catch {
      /* Reading preferences remain usable without storage. */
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
