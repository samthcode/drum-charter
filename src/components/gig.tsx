'use client';

import { AppLink as Link } from './app-link';
import { replaceUrl } from '@/lib/navigation';
import { useCallback, useState } from 'react';
import { resolveSetlistEntry, type SongView, type SetlistEntry } from '@/lib/setlists';
import type { Setlist } from '@/lib/model';
import { useWorkspace } from './workspace';
import { usePreferences } from './preferences';
import { EditorView } from './chart-sheet';
import { ChartNotFound, NotFoundPage } from './not-found';

export type GigContext = {
  setlist?: Setlist;
  entry?: SetlistEntry;
  index?: number;
  exitHref: string;
  requestedView?: SongView;
  archived: boolean;
  focused: boolean;
  onFocus: (focused: boolean) => void;
  chartSize: number | null;
  onChartSize: (value: number) => void;
  lyricSize: number | null;
  onLyricSize: (value: number) => void;
  transitionDirection?: -1 | 0 | 1;
};

/** Shared reading-only stage state (URL-scoped focus and sizing, never mutating chart data). */
function useGigReadingState() {
  const { prefs } = usePreferences();
  const [lyricSize, setLyricSize] = useState<number | null>(() => {
    const value =
      typeof window === 'undefined'
        ? NaN
        : Number(new URLSearchParams(window.location.search).get('lyricSize'));
    return Number.isInteger(value) && value >= 14 && value <= 30 ? value : null;
  });
  const changeLyricSize = useCallback((value: number) => {
    setLyricSize(value);
    const url = new URL(window.location.href);
    url.searchParams.set('lyricSize', String(value));
    replaceUrl(`${url.pathname}${url.search}`, { scroll: false });
  }, []);
  const [chartSize, setChartSize] = useState<number | null>(() => {
    const value =
      typeof window === 'undefined'
        ? NaN
        : Number(new URLSearchParams(window.location.search).get('chartSize'));
    return Number.isInteger(value) && value >= 14 && value <= 30 ? value : null;
  });
  const changeChartSize = useCallback((value: number) => {
    setChartSize(value);
    const url = new URL(window.location.href);
    url.searchParams.set('chartSize', String(value));
    replaceUrl(`${url.pathname}${url.search}`, { scroll: false });
  }, []);
  const [explicitFocus, setExplicitFocus] = useState<boolean | null>(() => {
    if (typeof window === 'undefined') return null;
    const param = new URLSearchParams(window.location.search).get('focus');
    if (param === '1') return true;
    if (param === '0') return false;
    return null;
  });
  const focused = explicitFocus ?? prefs.gigStartFocus;
  const changeFocus = useCallback((value: boolean) => {
    setExplicitFocus(value);
    const url = new URL(window.location.href);
    if (value) url.searchParams.set('focus', '1');
    else url.searchParams.delete('focus');
    replaceUrl(`${url.pathname}${url.search}`, { scroll: false });
  }, []);

  return {
    focused,
    onFocus: changeFocus,
    chartSize: chartSize ?? (prefs.gigUniformScale ? prefs.defaultChartScale : null),
    onChartSize: changeChartSize,
    lyricSize: lyricSize ?? (prefs.gigUniformScale ? prefs.defaultLyricSize : null),
    onLyricSize: changeLyricSize,
  };
}

export function GigView({
  setlistId,
  entryId,
  view,
}: {
  setlistId: string;
  entryId: string;
  view?: SongView;
}) {
  const { library } = useWorkspace();
  const stage = useGigReadingState();

  const setlist = library.setlists.find((item) => item.id === setlistId);
  const index = setlist?.entries.findIndex((entry) => entry.id === entryId) ?? -1;
  const entry = setlist?.entries[index];
  const resolved = entry && resolveSetlistEntry(library, entry);

  const [navState, setNavState] = useState<{ index: number; direction: -1 | 0 | 1 }>({
    index,
    direction: 0,
  });
  if (navState.index !== index) {
    const direction: -1 | 0 | 1 =
      navState.index >= 0 && index >= 0 ? (index > navState.index ? 1 : -1) : 0;
    setNavState({ index, direction });
  }

  if (!setlist || !entry || !resolved)
    return (
      <NotFoundPage
        title="Song unavailable in this setlist"
        action={
          <Link className="button button-secondary" href={`/setlists/${setlistId}`}>
            Back to setlist
          </Link>
        }
      >
        The running order may have changed. Open the setlist to choose a song.
      </NotFoundPage>
    );
  return (
    <EditorView
      key={entry.id}
      id={resolved.chart.id}
      snapshot={resolved.archived ? resolved : undefined}
      gig={{
        setlist,
        entry,
        index,
        exitHref: `/setlists/${setlist.id}`,
        requestedView: view,
        archived: resolved.archived,
        ...stage,
        transitionDirection: navState.direction,
      }}
    />
  );
}

/** Read-only gig mode for a standalone song, reusing the exact same gig stage and dock. */
export function StandaloneGigView({ chartId, view }: { chartId: string; view?: SongView }) {
  const { library } = useWorkspace();
  const stage = useGigReadingState();
  const chart = library.charts.find((item) => item.id === chartId);
  const song = library.songs.find((item) => item.id === chart?.songId);

  if (!chart || !song) return <ChartNotFound />;

  return (
    <EditorView
      key={chart.id}
      id={chart.id}
      gig={{
        exitHref: `/charts/${chart.id}/edit`,
        requestedView: view,
        archived: false,
        ...stage,
      }}
    />
  );
}
