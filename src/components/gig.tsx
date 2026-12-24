'use client';

import { AppLink as Link } from './app-link';
import { replaceUrl, useAppRouter } from '@/lib/navigation';
import { useWakeLock } from '@/lib/wake-lock';
import { useCallback, useState } from 'react';
import { gigHref, resolveSetlistEntry, type SongView, type SetlistEntry } from '@/lib/setlists';
import type { Setlist } from '@/lib/model';
import { useWorkspace } from './workspace';
import { usePreferences } from './preferences';
import { EditorView } from './chart-sheet';
import { GigDockHost, GigPager } from './gig-pager';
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
  /** Whether the screen is being kept awake for the gig. */
  awake: boolean;
  /** Open another song of the set. */
  onJump?: (entryId: string) => void;
  /** Mounted beside or behind the song on stage: it leaves the keys, dock, clock and scroll alone. */
  standby?: boolean;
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

  const awake = useWakeLock(prefs.keepAwake !== 'off');

  return {
    awake,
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
  const { prefs } = usePreferences();
  const router = useAppRouter();
  const stage = useGigReadingState();

  const setlist = library.setlists.find((item) => item.id === setlistId);
  const index = setlist?.entries.findIndex((entry) => entry.id === entryId) ?? -1;
  const entry = setlist?.entries[index];
  const resolved = entry && resolveSetlistEntry(library, entry);

  // Set once a song has changed under the reader, so a first opening is not announced twice.
  const [opened, setOpened] = useState({ entryId, changed: false });
  if (opened.entryId !== entryId) setOpened({ entryId, changed: true });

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

  const onJump = (id: string) =>
    router.replace(
      gigHref(setlist.id, id, undefined, stage.focused, stage.lyricSize, stage.chartSize),
      { scroll: false },
    );

  return (
    <GigDockHost>
      <p className="sr-only" role="status">
        {opened.changed && `${resolved.song.title}, song ${index + 1} of ${setlist.entries.length}`}
      </p>
      <GigPager
        ids={setlist.entries.map((item) => item.id)}
        current={entry.id}
        swipe={prefs.gigSwipeNav}
        onTurn={onJump}
        renderPage={(id, standby) => {
          const position = setlist.entries.findIndex((item) => item.id === id);
          const page = resolveSetlistEntry(library, setlist.entries[position]);
          if (!page) return null;
          return (
            <EditorView
              id={page.chart.id}
              snapshot={page.archived ? page : undefined}
              gig={{
                setlist,
                entry: setlist.entries[position],
                index: position,
                exitHref: `/setlists/${setlist.id}`,
                requestedView: standby ? undefined : view,
                archived: page.archived,
                ...stage,
                onJump,
                standby,
              }}
            />
          );
        }}
      />
    </GigDockHost>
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
    <GigDockHost>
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
    </GigDockHost>
  );
}
