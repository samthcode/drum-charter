'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { BookmarkPlus, House, Link2Off, LoaderCircle, Pin } from 'lucide-react';
import { scoreMeta, scoreName } from '@/lib/drums';
import {
  artistLabel,
  bpmLabel,
  compactDuration,
  pluralize,
  totalDurationLabel,
} from '@/lib/format';
import { hydrateChartLyrics, type HydratedChart } from '@/lib/lyric-hydration';
import {
  replaceUrl,
  underHash,
  useAppRouter,
  useAppSearchParams,
  usePlayingPath,
} from '@/lib/navigation';
import { coverWashSongs, resolveSetlistEntry, setlistCoverSongs } from '@/lib/setlists';
import { decodeShare, ShareLinkError, type SharedItem } from '@/lib/share/codec';
import {
  savedPlace,
  saveShared,
  sharedLibrary,
  type HydratedCharts,
  type SharedCharts,
} from '@/lib/share/library';
import { AppLink } from './app-link';
import { CoverWash } from './cover-wash';
import { DrumKey, DrumScore } from './drum-stave';
import { GigView, StandaloneGigView } from './gig';
import { NotFoundPage } from './not-found';
import { PillAnchorLink, PillDock, PillHeroButton, PillHeroLink } from './pill-dock';
import { PlayFullScreen } from './play-full-screen';
import { pickBars, ScoreMixer, ScorePlayerBar, usePlayerPanel } from './score-player';
import { ScoreStage } from './score-stage';
import { CoverStack, SongArt } from './song-art';
import { useToast } from './toast';
import { Busy, ErrorMessage } from './ui';
import { useScorePlayer } from './use-score-player';
import { ReadOnlyWorkspace, useWorkspace } from './workspace';
import styles from './share-view.module.css';

const followHash = (changed: () => void) => {
  window.addEventListener('hashchange', changed);
  window.addEventListener('popstate', changed);
  return () => {
    window.removeEventListener('hashchange', changed);
    window.removeEventListener('popstate', changed);
  };
};

/** Something shared, read from the address alone. Opening it saves nothing. */
export function ShareView() {
  const hash = useSyncExternalStore(
    followHash,
    () => window.location.hash,
    () => '',
  );
  // A score being played full screen has the address, so the page beneath goes by the last one
  // (or the hash stored in history state if reloaded while full-screen was open).
  const playing = usePlayingPath();
  const [kept, keep] = useState(() => hash || (playing ? underHash() : ''));
  if (!playing && kept !== hash) keep(hash);
  const fragment = (playing ? kept || underHash() : hash).slice(1);
  return <SharedLink key={fragment} fragment={fragment} />;
}

type Unreadable = ShareLinkError['reason'];
const UNREADABLE: Record<Unreadable, { title: string; detail: string }> = {
  damaged: {
    title: 'This share link looks incomplete or damaged.',
    detail:
      'Part of it may have been lost on the way. Ask for the link again, and open or copy all of it.',
  },
  newer: {
    title: 'This link was made with a newer DrumCharter.',
    detail: 'Reload the page to get the latest version, then open the link again.',
  },
  browser: {
    title: 'This browser can’t open share links.',
    detail: 'Update it, or open the link in an up-to-date Chrome, Edge, Firefox or Safari.',
  },
};

function SharedLink({ fragment }: { fragment: string }) {
  const [opened, setOpened] = useState<SharedItem | Unreadable | null>(null);
  useEffect(() => {
    let gone = false;
    decodeShare(fragment).then(
      (item) => !gone && setOpened(item),
      (error) => !gone && setOpened(error instanceof ShareLinkError ? error.reason : 'damaged'),
    );
    return () => {
      gone = true;
    };
  }, [fragment]);
  if (!opened)
    return (
      <div className="page">
        <Busy>Opening the shared link…</Busy>
      </div>
    );
  if (typeof opened === 'string') {
    const { title, detail } = UNREADABLE[opened];
    return (
      <NotFoundPage
        title={title}
        kicker="Shared link"
        code={<Link2Off size={28} aria-hidden="true" />}
      >
        {detail}
      </NotFoundPage>
    );
  }
  if (opened.kind === 'score') return <SharedScore item={opened} />;
  return <SharedReader item={opened} fragment={fragment} />;
}

type Lyrics = {
  /** What was found for each chart whose lyrics have been looked for. */
  found: ReadonlyMap<number, HydratedChart>;
  /** The charts with lyrics to look for. */
  wanted: readonly number[];
  looking: boolean;
  again: () => void;
};

const isMatched = (answer?: HydratedChart) => !!answer && answer.status !== 'fallback-no-lyrics';
/** Not looked for yet, or with no answer from LRCLIB. */
const isMissing = (answer?: HydratedChart) =>
  !answer || (answer.status === 'fallback-no-lyrics' && answer.reason === 'unavailable');

/**
 * Looks for the lyrics of each chart, one chart at a time and the one being read first, as LRCLIB
 * takes its requests one by one. With no answer twice running it stops, until asked again or back
 * online.
 */
function useSharedLyrics(item: SharedCharts, reading: number | undefined): Lyrics {
  const [wanted] = useState(() => item.charts.flatMap(({ lyrics }, i) => (lyrics ? [i] : [])));
  const [found, setFound] = useState<Lyrics['found']>(new Map());
  const [looking, setLooking] = useState(wanted.length > 0);
  const [round, setRound] = useState(0);
  const first = useRef(reading);
  useEffect(() => {
    first.current = reading;
  }, [reading]);
  const answers = useRef(new Map<number, HydratedChart>());

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const left = new Set(wanted.filter((i) => isMissing(answers.current.get(i))));
    async function look() {
      let silent = 0;
      while (left.size && silent < 2) {
        const next =
          first.current !== undefined && left.has(first.current) ? first.current : [...left][0];
        left.delete(next);
        const { chart, lyrics, song } = item.charts[next];
        const answer = await hydrateChartLyrics({ chart, lyrics }, song, { signal });
        silent = isMissing(answer) ? silent + 1 : 0;
        answers.current.set(next, answer);
        setFound(new Map(answers.current));
      }
      setLooking(false);
    }
    const start = setTimeout(() => {
      // Only leaving the page stops it part-way.
      look().catch(() => {});
    });
    return () => {
      clearTimeout(start);
      controller.abort();
    };
  }, [item, wanted, round]);

  const again = useCallback(() => {
    setLooking(true);
    setRound((n) => n + 1);
  }, []);
  const incomplete = !looking && wanted.some((i) => isMissing(found.get(i)));
  useEffect(() => {
    if (!incomplete) return;
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, [incomplete, again]);
  return { found, wanted, looking, again };
}

/** Saves to the library on the device, or opens the copy already there. */
function useSaving(item: SharedItem, lyrics?: Lyrics & { ready: HydratedCharts }) {
  const { library, getLibrary, mutate } = useWorkspace();
  const { showToast } = useToast();
  const router = useAppRouter();
  const [error, setError] = useState('');
  const [waiting, setWaiting] = useState(false);
  const place = useMemo(() => savedPlace(library, item), [library, item]);
  const looking = !!lyrics?.looking;

  function save() {
    setWaiting(false);
    try {
      const { library: next, saved } = saveShared(getLibrary(), item, lyrics?.ready);
      mutate((lib) => Object.assign(lib, next));
      const bare = (lyrics?.wanted ?? []).filter((i) => !isMatched(lyrics?.found.get(i))).length;
      const without = !bare
        ? ''
        : item.kind === 'chart'
          ? ', without its lyrics'
          : `, ${pluralize(bare, 'song')} without lyrics`;
      showToast(`${saved.message}${without}`);
      router.push(saved.href);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'This could not be saved.');
    }
  }
  useEffect(() => {
    if (!waiting || looking) return;
    // Not in the render that brought the lyrics, as saving leaves the page.
    const timer = setTimeout(save);
    return () => clearTimeout(timer);
  });

  const action = place ? (
    <PillHeroLink href={place}>Open in library</PillHeroLink>
  ) : (
    <PillHeroButton
      className={styles.saveAction}
      onClick={() => (looking && !waiting ? setWaiting(true) : save())}
    >
      {looking && waiting ? (
        'Save now'
      ) : (
        <>
          <BookmarkPlus size={15} aria-hidden="true" />
          Save to library
        </>
      )}
    </PillHeroButton>
  );
  return {
    action,
    error,
    waiting: waiting && looking,
    /** Going on to read a song puts off a save still waiting for lyrics. */
    cancel: () => setWaiting(false),
  };
}

/** What is being read, how its lyrics are coming along, and anything that has not come through. */
function SharedStatus({
  lyrics,
  only,
  saving,
}: {
  lyrics: Lyrics;
  /** The one chart being read, in a set. */
  only?: number;
  saving?: { error: string; waiting: boolean };
}) {
  const { found, looking, again } = lyrics;
  const wanted = only === undefined ? lyrics.wanted : [only];
  const single = wanted.length === 1;
  const answers = wanted.flatMap((i) => found.get(i) ?? []);
  const matched = answers.filter(isMatched).length;
  const missing = wanted.some((i) => isMissing(found.get(i)));
  const pending = looking && missing;
  const progress = single ? '…' : ` · ${answers.length} of ${wanted.length}`;

  let said: string;
  if (!wanted.length) said = 'Read-only. Save it to make it yours.';
  else if (pending)
    said = `${saving?.waiting ? 'Saving once lyrics are matched' : 'Matching lyrics'}${progress}`;
  else if (matched === wanted.length) said = 'Read-only · Lyrics matched';
  else if (matched) said = `Read-only · Lyrics matched for ${matched} of ${wanted.length} songs`;
  else
    said = missing
      ? 'Lyrics can’t be reached, so this is the chart only.'
      : 'No matching lyrics were found, so this is the chart only.';

  const dropped = pending ? [] : answers.flatMap(({ changes }) => changes.droppedCues);
  const scores = dropped.flatMap(({ sheets }) => sheets ?? []).length;
  const droppedText =
    dropped.length > 0
      ? `${pluralize(dropped.length, 'cue')} had no lyric line to go on.${
          scores > 0
            ? ` ${pluralize(scores, 'drum score')} on ${dropped.length === 1 ? 'it' : 'them'} will go to Sheet Music when you save.`
            : ''
        }`
      : '';
  const errorText = saving?.error ?? '';
  const hasDetail = Boolean(droppedText || errorText);
  // Keep the last detail mounted while the fold closes so Try again animates smoothly.
  const [keptDetail, setKeptDetail] = useState({ droppedText, errorText });
  if (hasDetail && (keptDetail.droppedText !== droppedText || keptDetail.errorText !== errorText))
    setKeptDetail({ droppedText, errorText });
  const shown = hasDetail ? { droppedText, errorText } : keptDetail;
  return (
    <div className={styles.status}>
      <p role="status">
        {pending && <LoaderCircle size={13} className="spin" aria-hidden="true" />}
        <span>{said}</span>
        {missing && !pending && (
          <button type="button" className={styles.again} onClick={again}>
            Try again
          </button>
        )}
      </p>
      <div
        className={styles.detailFold}
        data-away={!hasDetail || undefined}
        aria-hidden={!hasDetail || undefined}
      >
        <div>
          {shown.droppedText && <p className={styles.detail}>{shown.droppedText}</p>}
          {shown.errorText && <ErrorMessage>{shown.errorText}</ErrorMessage>}
        </div>
      </div>
    </div>
  );
}

function SharedReader({ item, fragment }: { item: SharedCharts; fragment: string }) {
  const song = Number(useAppSearchParams().get('song'));
  const at =
    item.kind === 'setlist' && Number.isInteger(song) && item.entries[song - 1]
      ? song - 1
      : undefined;
  const reading = item.kind === 'chart' ? 0 : at === undefined ? undefined : item.entries[at].chart;
  const lyrics = useSharedLyrics(item, reading);
  const { found } = lyrics;
  const ready = useMemo<HydratedCharts>(
    () =>
      new Map(
        [...found].map(([i, { chart, changes }]) => [i, { chart, leftOver: changes.droppedCues }]),
      ),
    [found],
  );
  const [libraryState, setLibraryState] = useState<{
    item: SharedCharts;
    ready: HydratedCharts;
    library: ReturnType<typeof sharedLibrary>;
  }>(() => ({ item, ready, library: sharedLibrary(item, ready) }));
  if (libraryState.item !== item || libraryState.ready !== ready) {
    const previous =
      libraryState.item === item
        ? { hydrated: libraryState.ready, charts: libraryState.library.charts }
        : undefined;
    setLibraryState({ item, ready, library: sharedLibrary(item, ready, previous) });
  }
  const { library } = libraryState;
  const saving = useSaving(item, { ...lyrics, ready });

  // Songs open at their top, and the running order comes back where it was left.
  const listAt = useRef(0);
  const inSong = at !== undefined;
  useLayoutEffect(() => {
    if (item.kind === 'setlist')
      window.scrollTo({ top: inSong ? 0 : listAt.current, behavior: 'instant' });
  }, [item, inSong]);

  const position = (id?: string) =>
    library.setlists[0].entries.findIndex((entry) => entry.id === id);
  let page: ReactNode;
  if (item.kind === 'chart')
    page = (
      <StandaloneGigView
        chartId={library.charts[0].id}
        // Lyrics arriving must not take the page from under whoever is reading the chart.
        view="chart"
        shared={{
          exitHref: '/',
          status: () => <SharedStatus lyrics={lyrics} saving={saving} />,
          save: saving.action,
        }}
      />
    );
  else if (at !== undefined)
    page = (
      <GigView
        setlistId={item.id}
        entryId={library.setlists[0].entries[at].id}
        shared={{
          exitHref: `/s#${fragment}`,
          status(id) {
            const { chart } = item.entries[position(id)];
            return item.charts[chart].lyrics && <SharedStatus lyrics={lyrics} only={chart} />;
          },
          onJump(id) {
            const url = new URL(window.location.href);
            url.searchParams.set('song', String(position(id) + 1));
            replaceUrl(`${url.pathname}${url.search}${url.hash}`, { scroll: false });
          },
        }}
      />
    );
  else
    page = (
      <SharedRunningOrder
        fragment={fragment}
        status={<SharedStatus lyrics={lyrics} saving={saving} />}
        save={saving.action}
        onOpen={() => {
          listAt.current = window.scrollY;
          saving.cancel();
        }}
      />
    );
  return <ReadOnlyWorkspace library={library}>{page}</ReadOnlyWorkspace>;
}

function SharedRunningOrder({
  fragment,
  status,
  save,
  onOpen,
}: {
  fragment: string;
  status: ReactNode;
  save: ReactNode;
  onOpen: () => void;
}) {
  const { library } = useWorkspace();
  const setlist = library.setlists[0];
  const items = setlist.entries.map((entry) => ({
    entry,
    ...resolveSetlistEntry(library, entry)!,
  }));
  const totalTime = totalDurationLabel(items.map(({ song }) => song.duration));
  return (
    <div className="page setlist-page running-order-page">
      <CoverWash songs={coverWashSongs(setlistCoverSongs(library, setlist, Infinity))} />
      <div className="running-heading">
        <div className="running-identity">
          <CoverStack songs={setlistCoverSongs(library, setlist)} cover />
          <div>
            <h1>{setlist.name}</h1>
            <p className="muted">
              Shared setlist · {pluralize(items.length, 'song')}
              {totalTime ? ` · ${totalTime}` : ''}
            </p>
          </div>
        </div>
      </div>
      {setlist.notes && <p className="running-notes">{setlist.notes}</p>}
      {status}
      <ol className="running-entries" aria-label="Running order">
        {items.map(({ entry, song, chart }, i) => (
          <li key={entry.id} className="running-entry">
            <span className={`running-position ${styles.position}`} aria-hidden="true">
              {String(i + 1).padStart(2, '0')}
            </span>
            <AppLink
              className="running-song"
              href={`/s?song=${i + 1}#${fragment}`}
              onClick={onOpen}
            >
              <SongArt song={song} />
              <span>
                <strong>{song.title}</strong>
                <small>
                  <span className="running-meta">
                    {[
                      artistLabel(song.artist),
                      [bpmLabel(chart.content, ''), compactDuration(song.duration)]
                        .filter(Boolean)
                        .join(' · '),
                    ]
                      .filter(Boolean)
                      .map((part) => (
                        <span key={part}>{part}</span>
                      ))}
                    {entry.pinnedView && (
                      <span>
                        <span className="running-view-pin">
                          <Pin size={10} aria-hidden="true" />
                          <span>{entry.pinnedView === 'lyrics' ? 'Lyrics' : 'Chart'}</span>
                          <span className="sr-only"> pinned</span>
                        </span>
                      </span>
                    )}
                  </span>
                </small>
                {entry.note && <small className="running-transition">{entry.note}</small>}
              </span>
            </AppLink>
          </li>
        ))}
      </ol>
      <SharedDock save={save} />
    </div>
  );
}

function SharedDock({
  save,
  above,
  children,
}: {
  save: ReactNode;
  above?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <PillDock
      above={above}
      anchor={
        <PillAnchorLink href="/" label="Home">
          <House size={18} aria-hidden="true" />
        </PillAnchorLink>
      }
      idle={
        <>
          {children}
          <span className="pill-spacer" aria-hidden="true" />
          {save}
        </>
      }
    />
  );
}

function SharedScore({ item }: { item: Extract<SharedItem, { kind: 'score' }> }) {
  const { sheet } = item;
  const saving = useSaving(item);
  const player = useScorePlayer({
    owner: `shared:${sheet.id}`,
    sheet,
    mixOwner: { kind: 'score', id: sheet.id, shared: true },
  });
  const { panel, setPanel } = usePlayerPanel();
  const picking = panel === 'loop' && !!player.range;
  return (
    <div className={`page ${styles.score}`}>
      <header className={styles.head}>
        <h1>{scoreName(sheet)}</h1>
        <p className="muted">Shared score · {scoreMeta(sheet)}</p>
      </header>
      {saving.error && <ErrorMessage>{saving.error}</ErrorMessage>}
      <ScoreStage
        sheet={sheet}
        moving={player.running}
        shown={player.active}
        position={player.position}
      >
        <DrumScore
          sheet={sheet}
          large
          onBar={(bar) => {
            if (picking) player.setRange(pickBars(player.range, bar, sheet));
            else if (player.active) player.seek(bar);
            else player.start(bar);
          }}
          barAction={picking ? 'Loop' : player.active ? 'Play from' : 'Start from'}
          selection={player.range ? [...player.range] : undefined}
        />
      </ScoreStage>
      <DrumKey />
      <SharedDock
        save={saving.action}
        above={
          <div className={styles.player}>
            <ScorePlayerBar player={player} sheet={sheet} panel={panel} onPanel={setPanel} />
          </div>
        }
      >
        <PlayFullScreen sheet={sheet} player={player} className="pill-icon-cell" />
      </SharedDock>
      {panel === 'mix' && (
        <ScoreMixer player={player} sheet={sheet} onClose={() => setPanel(null)} />
      )}
    </div>
  );
}
