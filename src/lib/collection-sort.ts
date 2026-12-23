export const COLLECTION_SORTS = [
  { value: 'name-asc', label: 'Name A–Z' },
  { value: 'name-desc', label: 'Name Z–A' },
  { value: 'edited-desc', label: 'Recently edited' },
  { value: 'edited-asc', label: 'Oldest edited' },
] as const;
export type CollectionSort = (typeof COLLECTION_SORTS)[number]['value'] | 'original';

/** Songs also sort by artist and tempo, which earlier versions of the app don't know. */
export const SONG_SORT_KEYS = ['name', 'artist', 'tempo', 'edited'] as const;
export type SongSortKey = (typeof SONG_SORT_KEYS)[number];
export type SongSort = `${SongSortKey}-${'asc' | 'desc'}`;
export const SONG_SORTS = SONG_SORT_KEYS.flatMap(
  (key) => [`${key}-asc`, `${key}-desc`] as const,
) as readonly SongSort[];
export type ExtraSongSort = Exclude<SongSort, CollectionSort>;
export const EXTRA_SONG_SORTS = SONG_SORTS.filter(
  (order) => !COLLECTION_SORTS.some(({ value }) => value === order),
) as readonly ExtraSongSort[];

/** Sort a reading view without changing saved records or a performance's running order. */
export function sortCollection<T>(
  items: readonly T[],
  order: CollectionSort,
  describe: (item: T) => { name: string; updatedAt: string },
): T[] {
  if (order === 'original') return [...items];
  return items
    .map((item) => ({ item, ...describe(item) }))
    .sort((a, b) => {
      const name = a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
      if (order === 'name-asc') return name;
      if (order === 'name-desc') return -name;
      const date = a.updatedAt.localeCompare(b.updatedAt);
      return (order === 'edited-desc' ? -date : date) || name;
    })
    .map(({ item }) => item);
}
