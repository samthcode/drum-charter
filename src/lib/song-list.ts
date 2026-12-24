import { chartSubstance, mainChart } from './chart-names';
import type { SongSort, SongSortKey } from './collection-sort';
import { dayLabel } from './dates';
import { bpmLabel } from './format';
import type { Chart, Library, Song } from './model-core';
import { sectionsToCheck } from './sheet';
import { songTempo } from './song-tempo';
import { pulseBpm } from './tempo-unit';

/** What the Songs list shows, sorts and filters by. Tempo and metre are the main arrangement's. */
export type SongFacts = {
  song: Song;
  main: Chart;
  /** In creation order. */
  charts: Chart[];
  /** The latest edit of any arrangement. */
  editedAt: string;
  /** The beat as felt, so a 6/8 counted in quavers sorts beside one counted in dotted crotchets. */
  bpm: number | null;
  /** Every metre the main arrangement uses, its own first. */
  metres: string[];
  empty: boolean;
  /** Sections with something left to check, as the chart counts them. */
  uncertain: number;
};

function describe(song: Song, charts: Chart[]): SongFacts {
  const main = mainChart(charts, song)!;
  const sections = main.content.sections.filter((section) => !section.candidate);
  const metres = [
    main.content.meter,
    ...sections.flatMap((section) => [section.meter, ...section.changes.map((item) => item.meter)]),
  ];
  return {
    song,
    main,
    charts,
    editedAt: charts.reduce((last, chart) => (chart.updatedAt > last ? chart.updatedAt : last), ''),
    bpm: main.content.bpm && pulseBpm(songTempo(main.content)),
    metres: [...new Set(metres.filter(Boolean))],
    empty: chartSubstance(main) === 0,
    uncertain: sectionsToCheck(sections).length,
  };
}

/** Every song that has an arrangement, in the library's own order. */
export function songList(library: Pick<Library, 'songs' | 'charts'>): SongFacts[] {
  const bySong = new Map<string, Chart[]>();
  for (let index = library.charts.length - 1; index >= 0; index--) {
    const chart = library.charts[index];
    const group = bySong.get(chart.songId);
    if (group) group.push(chart);
    else bySong.set(chart.songId, [chart]);
  }
  return library.songs.flatMap((song) => {
    const charts = bySong.get(song.id);
    return charts ? [describe(song, charts)] : [];
  });
}

const needsChecking = (facts: SongFacts) => facts.empty || !facts.bpm || facts.uncertain > 0;

/** A row's last line: "117 BPM · 4/4 · Edited 3 Dec · 2 to check". */
export function songDetail(facts: SongFacts, today?: Date): string {
  const { metres } = facts;
  return [
    facts.empty ? 'Empty chart' : '',
    bpmLabel(facts.main.content, 'No tempo'),
    metres.length > 2 ? `${metres[0]} and ${metres.length - 1} more metres` : metres.join(', '),
    `Edited ${dayLabel(facts.editedAt, today)}`,
    facts.uncertain ? `${facts.uncertain} to check` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

const naturalOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

const SORT_VALUE: Record<SongSortKey, (facts: SongFacts) => string | number> = {
  name: (facts) => facts.song.title,
  artist: (facts) => facts.song.artist.trim(),
  tempo: (facts) => facts.bpm ?? '',
  edited: (facts) => facts.editedAt,
};

/** Songs without the value being sorted by come last in both directions. */
export function sortSongs(songs: readonly SongFacts[], order: SongSort): SongFacts[] {
  const [key, direction] = order.split('-') as [SongSortKey, 'asc' | 'desc'];
  const value = SORT_VALUE[key];
  const sign = direction === 'asc' ? 1 : -1;
  return [...songs].sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    const compared =
      x === '' || y === ''
        ? Number(x === '') - Number(y === '')
        : sign *
          (typeof x === 'number' && typeof y === 'number'
            ? x - y
            : key === 'edited'
              ? String(x).localeCompare(String(y))
              : naturalOrder.compare(String(x), String(y)));
    return compared || naturalOrder.compare(a.song.title, b.song.title);
  });
}

const TEMPO_BANDS = [
  { value: '0', label: 'Under 80', below: 80 },
  { value: '80', label: '80–99', below: 100 },
  { value: '100', label: '100–119', below: 120 },
  { value: '120', label: '120–139', below: 140 },
  { value: '140', label: '140 and over', below: Infinity },
] as const;

/** Each filter lists the choices a song falls under, so one song can count under several. */
const FILTERS = {
  check: (facts) => (needsChecking(facts) ? ['check'] : []),
  several: ({ charts }) => (charts.length > 1 ? ['several'] : []),
  tempo: ({ bpm }) => [bpm ? TEMPO_BANDS.find((band) => bpm < band.below)!.value : 'none'],
  metre: ({ metres }) => (metres.length ? metres : ['none']),
  artist: ({ song }) => [song.artist.trim().toLowerCase()],
} satisfies Record<string, (facts: SongFacts) => string[]>;

export type SongFilter = keyof typeof FILTERS;
export type SongFilters = Partial<Record<SongFilter, readonly string[]>>;
export type SongFilterOption = { value: string; label: string; count: number };

const FILTER_KEYS = Object.keys(FILTERS) as SongFilter[];

const passes = (facts: SongFacts, filters: SongFilters, key: SongFilter) =>
  !filters[key]?.length || FILTERS[key](facts).some((value) => filters[key]!.includes(value));

/** Choices within one filter widen it; different filters narrow each other. */
export function filterSongs(
  songs: readonly SongFacts[],
  filters: SongFilters,
  except?: SongFilter,
) {
  return songs.filter((facts) =>
    FILTER_KEYS.every((key) => key === except || passes(facts, filters, key)),
  );
}

function optionLabel(key: SongFilter, value: string, songs: readonly SongFacts[]): string {
  if (key === 'check') return 'Needs checking';
  if (key === 'several') return 'Several arrangements';
  if (key === 'tempo') return TEMPO_BANDS.find((band) => band.value === value)?.label ?? 'No tempo';
  if (key === 'metre') return value === 'none' ? 'No metre' : value;
  const named = songs.find(({ song }) => song.artist.trim().toLowerCase() === value);
  return named?.song.artist.trim() || 'No artist';
}

function optionOrder(key: SongFilter, a: SongFilterOption, b: SongFilterOption) {
  const missing = (value: string) => Number(value === 'none' || value === '');
  return (
    missing(a.value) - missing(b.value) ||
    (key === 'metre' && b.count - a.count) ||
    naturalOrder.compare(key === 'tempo' ? a.value : a.label, key === 'tempo' ? b.value : b.label)
  );
}

/**
 * The choices worth offering for a filter, each with how many songs it would show given the other
 * filters. Every value in the library is listed, so a choice never vanishes under the finger.
 */
export function filterOptions(
  songs: readonly SongFacts[],
  filters: SongFilters,
  key: SongFilter,
): SongFilterOption[] {
  const counts = new Map<string, number>();
  for (const facts of songs) for (const value of FILTERS[key](facts)) counts.set(value, 0);
  for (const facts of filterSongs(songs, filters, key))
    for (const value of FILTERS[key](facts)) counts.set(value, counts.get(value)! + 1);
  return [...counts]
    .map(([value, count]) => ({ value, count, label: optionLabel(key, value, songs) }))
    .sort((a, b) => optionOrder(key, a, b));
}

/** Filters with choices no song has any more left out, so they cannot hide a list unseen. */
export function liveFilters(songs: readonly SongFacts[], filters: SongFilters): SongFilters {
  const live: SongFilters = {};
  for (const key of FILTER_KEYS) {
    const kept = filters[key]?.filter((value) =>
      songs.some((facts) => FILTERS[key](facts).includes(value)),
    );
    if (kept?.length) live[key] = kept;
  }
  return live;
}

export function toggleFilter(filters: SongFilters, key: SongFilter, value: string): SongFilters {
  const chosen = filters[key] ?? [];
  const next = chosen.includes(value) ? chosen.filter((v) => v !== value) : [...chosen, value];
  const changed: SongFilters = { ...filters, [key]: next };
  if (!next.length) delete changed[key];
  return changed;
}

export function chosenFilters(songs: readonly SongFacts[], filters: SongFilters) {
  return FILTER_KEYS.flatMap((key) =>
    (filters[key] ?? []).map((value) => ({ key, value, label: optionLabel(key, value, songs) })),
  );
}
