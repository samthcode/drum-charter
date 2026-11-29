'use client';

import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { flushSync } from 'react-dom';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from 'react';
import { Pause, Pencil, Play, Search, X } from 'lucide-react';
import { analyzeInWorker } from '@/lib/analyze-client';
import {
  contentHash,
  duplicateChart,
  newSection,
  now,
  sourceAnalysisKey,
  type Chart,
  type LyricSource,
  type Song,
} from '@/lib/model';
import { plainLyrics } from '@/lib/lyrics';
import { FIND_SONG } from './new-chart';
import { attachLyricTiming, parseLyrics } from '@/lib/sectioning';
import {
  captureAnalysis,
  hasAnalysisBaseline,
  isUntouchedLyricStart,
  revertToAnalysis,
} from '@/lib/slicing-state';
import { createBackup, downloadFile, fileSlug } from '@/lib/storage';
import { preferredView, resolvedSheetLines, showAutoDetect } from '@/lib/sheet';
import { useWorkspace } from './workspace';
import { ChartActions } from './chart-actions';
import { ChartBackLink } from './chart-navigation';
import { ChartNotFound } from './not-found';
import { DeleteItemDialog } from './delete-item';
import { SongArt } from './song-art';
import { SongHit, useSongMatches } from './song-search';
import { SourceImport } from './source-import';
import { useOpenChart } from './use-open-chart';
import { Busy, ErrorMessage, numeric } from './ui';
import {
  availableSongViews,
  gigHref,
  gigSongView,
  resolveSetlistEntry,
  swipeDirection,
} from '@/lib/setlists';
import type { GigContext } from './gig';
import { GigDock } from './gig-dock';
import { ChartTimeline } from './chart-timeline';

export function EditorView({
  id,
  gig,
  snapshot,
}: {
  id: string;
  gig?: GigContext;
  snapshot?: { chart: Chart; song: Song };
}) {
  const { library, mutate, editChart } = useWorkspace();
  const router = useRouter();
  const chart = snapshot?.chart ?? library.charts.find((item) => item.id === id);
  const song = snapshot?.song ?? library.songs.find((item) => item.id === chart?.songId);
  const view = chart
    ? gig
      ? gigSongView(chart, gig.requestedView)
      : preferredView(chart)
    : 'chart';
  const inGig = Boolean(gig);
  const scrollRef = useRef<HTMLDivElement>(null);
  const previousView = useRef(view);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const [editing, setEditing] = useState(false);
  const [past, setPast] = useState<Chart[]>([]);
  const [future, setFuture] = useState<Chart[]>([]);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const [field, setField] = useState<null | 'title' | 'artist'>(null);
  const [fieldDraft, setFieldDraft] = useState('');
  const [playing, setPlaying] = useState(false);
  const sourceRaw = plainLyrics(chart?.source.raw ?? '');
  const [lyricDraft, setLyricDraft] = useState(sourceRaw);
  const [seenRaw, setSeenRaw] = useState(sourceRaw);
  if (seenRaw !== sourceRaw) {
    setSeenRaw(sourceRaw);
    setLyricDraft(sourceRaw);
  }
  const bpmValue = chart?.content.bpm == null ? '' : String(chart.content.bpm);
  const [bpmDraft, setBpmDraft] = useState(bpmValue);
  const [seenBpm, setSeenBpm] = useState(bpmValue);
  if (seenBpm !== bpmValue) {
    setSeenBpm(bpmValue);
    setBpmDraft(bpmValue);
  }
  const audioRef = useRef<AudioContext | null>(null);

  const sourceKey = chart ? sourceAnalysisKey(chart.source) : '';
  const canDetect = Boolean(
    !gig &&
    chart &&
    chart.view !== 'lyrics' &&
    !hasAnalysisBaseline(chart) &&
    !chart.reviewed &&
    !chart.workspace &&
    chart.source.lines.length > 0 &&
    (chart.content.sections.length === 0 || isUntouchedLyricStart(chart)),
  );

  useEffect(() => {
    if (!canDetect || !chart) return;
    const abort = new AbortController();
    const key = sourceKey;
    analyzeInWorker(chart.source, abort.signal)
      .then((sections) => {
        if (abort.signal.aborted) return;
        editChart(chart.id, (current) => {
          if (current.view === 'lyrics' || sourceAnalysisKey(current.source) !== key) return;
          if (current.reviewed || current.workspace || hasAnalysisBaseline(current)) return;
          if (current.content.sections.length === 0)
            current.content.sections = [
              newSection('Section A', 'unknown', structuredClone(current.source.lines)),
            ];
          if (!isUntouchedLyricStart(current)) return;
          captureAnalysis(current, sections, key, contentHash(current.content.sections));
          current.view = 'chart';
        });
      })
      .catch((reason) => {
        if (!abort.signal.aborted)
          setError(reason instanceof Error ? reason.message : 'Analysis failed.');
      });
    return () => abort.abort();
  }, [canDetect, chart, editChart, sourceKey]);

  useCountIn(playing ? (chart?.content.bpm ?? null) : null, audioRef);
  useLayoutEffect(() => {
    const changed = previousView.current !== view;
    previousView.current = view;
    const sheet = scrollRef.current;
    if (!inGig || !changed || !sheet) return;
    sheet.scrollTop = 0;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const animation = sheet.animate(
      [
        { opacity: 0, transform: 'translateX(12px)' },
        { opacity: 1, transform: 'translateX(0)' },
      ],
      { duration: 240, easing: 'cubic-bezier(.22,1,.36,1)' },
    );
    return () => animation.cancel();
  }, [inGig, view]);
  useEffect(
    () => () => {
      void audioRef.current?.close();
    },
    [],
  );

  if (!chart || !song) return <ChartNotFound />;
  const nextEntry = gig?.setlist.entries[gig.index + 1];
  const nextSong = nextEntry && resolveSetlistEntry(library, nextEntry)?.song;
  function navigateGig(direction: -1 | 1) {
    if (!gig) return;
    const target = gig.setlist.entries[gig.index + direction];
    if (target) router.replace(gigHref(gig.setlist.id, target.id, view), { scroll: false });
  }
  const pending = isUntouchedLyricStart(chart);
  const lines = pending ? [] : resolvedSheetLines(chart.content.sections);
  const detectChip = showAutoDetect(chart);
  function change(fn: (chart: Chart) => void, remember = true) {
    editChart(id, (current) => {
      if (remember) setPast((history) => [...history.slice(-29), structuredClone(current)]);
      setFuture([]);
      const before = contentHash(current.content.sections);
      fn(current);
      if (before !== contentHash(current.content.sections)) current.reviewed = true;
    });
  }

  function undo(redo = false) {
    const source = redo ? future : past;
    const previous = source.at(-1);
    if (!previous) return;
    if (redo) {
      setFuture((history) => history.slice(0, -1));
      setPast((history) => [...history, structuredClone(chart!)]);
    } else {
      setPast((history) => history.slice(0, -1));
      setFuture((history) => [...history, structuredClone(chart!)]);
    }
    mutate((lib) => {
      lib.charts = lib.charts.map((item) =>
        item.id === id ? { ...previous, updatedAt: now() } : item,
      );
    });
  }

  function saveLyrics(raw: string) {
    if (raw === chart!.source.raw) return;
    try {
      const plain = parseLyrics(raw, chart!.source.provider);
      plain.raw = plainLyrics(raw);
      const parsed =
        !plain.timing && chart!.source.timing
          ? attachLyricTiming(plain, chart!.source.timing.raw, chart!.source.timing.duration)
          : plain;
      parsed.timing ??= chart!.source.timing ? structuredClone(chart!.source.timing) : undefined;
      editChart(id, (current) => {
        current.source = {
          ...parsed,
          permitted: current.source.permitted || parsed.permitted,
          attribution: current.source.attribution || parsed.attribution,
          url: current.source.url || parsed.url,
        };
      });
      setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Those lyrics could not be saved.');
    }
  }

  function chooseView(next: 'chart' | 'lyrics') {
    // Shallow URL updates preserve the mounted dock and its return transition.
    if (gig) window.history.replaceState(null, '', gigHref(gig.setlist.id, gig.entry.id, next));
    if (snapshot) return;
    editChart(id, (current) => {
      current.view = next;
    });
  }

  async function imported(
    source: LyricSource,
    asCopy: boolean,
    instrumental: boolean,
    signal?: AbortSignal,
  ) {
    const sections =
      chart!.content.sections.length || chart!.view !== 'lyrics'
        ? await analyzeInWorker(source, signal)
        : null;
    if (signal?.aborted) return;
    setSourceOpen(false);
    if (asCopy) {
      const copy = duplicateChart(chart!, `${chart!.content.name} · lyrics`);
      copy.source = source;
      copy.originalSource = structuredClone(source);
      if (sections) copy.content.sections = sections;
      copy.view = 'lyrics';
      mutate((lib) => {
        lib.charts.unshift(copy);
        if (instrumental) {
          const stored = lib.songs.find((item) => item.id === song!.id);
          if (stored) stored.instrumental = true;
        }
      });
      router.push(`/charts/${copy.id}/edit`);
      return;
    }
    change((current) => {
      current.source = source;
      current.originalSource ??= structuredClone(source);
      if (sections) {
        current.content.sections = sections;
        current.analysisBaseline = {
          sourceKey: sourceAnalysisKey(source),
          sections: structuredClone(sections),
        };
        current.workspace = null;
      }
      if (current.view !== 'lyrics') current.view = 'chart';
    });
    if (instrumental)
      mutate((lib) => {
        const stored = lib.songs.find((item) => item.id === song!.id);
        if (stored) stored.instrumental = true;
      });
  }

  async function redetect() {
    if (!chart!.source.lines.length) {
      setSourceOpen(true);
      return;
    }
    if (
      lines.length > 0 &&
      !window.confirm('Replace the current chart lines with a fresh detection from the lyrics?')
    )
      return;
    const key = sourceAnalysisKey(chart!.source);
    try {
      const sections = await analyzeInWorker(chart!.source);
      editChart(id, (current) => {
        if (sourceAnalysisKey(current.source) !== key) return;
        current.analysisBaseline = { sourceKey: key, sections: structuredClone(sections) };
        current.content.sections = structuredClone(sections);
        current.reviewed = true;
        current.view = 'chart';
      });
      setEditing(true);
      setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Analysis failed.');
    }
  }

  function revert() {
    change((current) => {
      revertToAnalysis(current);
      current.view = 'chart';
    });
  }

  function commitField() {
    const value = fieldDraft.trim();
    mutate((lib) => {
      const stored = lib.songs.find((item) => item.id === song!.id);
      if (!stored || !field) return;
      stored[field] = field === 'title' ? value || 'Untitled song' : value;
    });
    setField(null);
  }

  function commitBpm() {
    const value = numeric(bpmDraft);
    if (value === chart!.content.bpm) return;
    change((current) => {
      current.content.bpm = value;
    });
    if (!value) setPlaying(false);
  }

  function toggleCount() {
    if (!chart!.content.bpm) return;
    setPlaying((on) => {
      const next = !on;
      if (next) {
        const Context =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Context) return on;
        const audio = audioRef.current ?? new Context();
        audioRef.current = audio;
        void audio.resume();
      }
      return next;
    });
  }

  const menuGroups = [
    {
      label: 'History',
      items: [
        ...(past.length ? [{ label: 'Undo', onClick: () => undo() }] : []),
        ...(future.length ? [{ label: 'Redo', onClick: () => undo(true) }] : []),
      ],
    },
    {
      label: 'Lyrics',
      items: [
        { label: 'Choose different lyrics', onClick: () => setSourceOpen(true) },
        ...(chart.originalSource
          ? [
              {
                label: 'Revert to original',
                onClick: async () => {
                  try {
                    const source = structuredClone(chart.originalSource!);
                    const sections =
                      chart.view === 'lyrics' && !chart.content.sections.length
                        ? []
                        : await analyzeInWorker(source);
                    change((current) => {
                      current.source = source;
                      current.content.sections = sections;
                      current.analysisBaseline = {
                        sourceKey: sourceAnalysisKey(source),
                        sections: structuredClone(sections),
                      };
                      current.workspace = null;
                    });
                  } catch (reason) {
                    setError(
                      reason instanceof Error
                        ? reason.message
                        : 'Could not restore original lyrics.',
                    );
                  }
                },
              },
            ]
          : []),
        ...(chart.source.lines.length
          ? [{ label: 'Re-detect from lyrics', onClick: () => void redetect() }]
          : []),
        ...(hasAnalysisBaseline(chart) &&
        contentHash(chart.content.sections) !== contentHash(chart.analysisBaseline!.sections)
          ? [{ label: 'Revert to detected structure', onClick: revert }]
          : []),
      ],
    },
  ];

  return (
    <div
      className="sheet-page"
      data-editing={editing ? 'true' : 'false'}
      data-view={view}
      data-gig={Boolean(gig)}
    >
      {gig && (
        <div className="gig-crumb">
          <Link href={`/setlists/${gig.setlist.id}`}>‹ {gig.setlist.name}</Link>
          <span>
            {gig.index + 1} / {gig.setlist.entries.length}
          </span>
        </div>
      )}
      <header className="sheet-head">
        <div className="sheet-identity">
          {!gig && <ChartBackLink iconOnly />}
          <SongArt song={song} big />
          <div className="sheet-heading">
            {field === 'title' && editing ? (
              <input
                aria-label="Song title"
                className="sheet-title-input"
                value={fieldDraft}
                maxLength={300}
                autoFocus
                onChange={(event) => setFieldDraft(event.target.value)}
                onBlur={commitField}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur();
                  if (event.key === 'Escape') setField(null);
                }}
              />
            ) : (
              <h1>
                <button
                  type="button"
                  className="sheet-title"
                  onClick={() => {
                    if (!editing) return;
                    setField('title');
                    setFieldDraft(song.title);
                  }}
                >
                  {song.title}
                </button>
              </h1>
            )}
            {field === 'artist' && editing ? (
              <input
                aria-label="Artist"
                className="sheet-meta-input"
                value={fieldDraft}
                maxLength={300}
                autoFocus
                onChange={(event) => setFieldDraft(event.target.value)}
                onBlur={commitField}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur();
                  if (event.key === 'Escape') setField(null);
                }}
              />
            ) : (
              <p className="sheet-meta">
                <button
                  type="button"
                  onClick={() => {
                    if (!editing) return;
                    setField('artist');
                    setFieldDraft(song.artist);
                  }}
                >
                  {song.artist || (editing ? 'Add artist' : 'Artist not set')}
                </button>
              </p>
            )}
          </div>
        </div>
        {!gig && (
          <div className="sheet-tools">
            <button
              type="button"
              className="icon-button sheet-icon"
              aria-pressed={editing}
              aria-label={editing ? 'Finish editing' : 'Edit'}
              onClick={() => {
                setEditing((value) => !value);
              }}
            >
              <Pencil size={16} aria-hidden="true" />
            </button>
            <ChartActions
              chart={chart}
              onMeterChange={(value) =>
                change((current) => {
                  current.content.meter = value;
                })
              }
              onBpmChange={(value) => {
                change((current) => {
                  current.content.bpm = value;
                });
                if (!value) setPlaying(false);
              }}
              onDownload={() =>
                downloadFile(
                  `${fileSlug(song.title)}-project.json`,
                  JSON.stringify(createBackup(library, id), null, 2),
                  'application/json',
                )
              }
              onDelete={() => setDeleting(true)}
              groups={menuGroups}
            />
          </div>
        )}
      </header>
      {gig?.archived && (
        <p className="gig-archive" role="status">
          Saved copy · original arrangement unavailable
        </p>
      )}
      {gig?.entry.note && <p className="gig-entry-note">{gig.entry.note}</p>}
      <ErrorMessage>{error}</ErrorMessage>
      <div
        ref={scrollRef}
        className="sheet-scroll"
        onPointerDown={(event) => {
          const control = (event.target as Element).closest(
            'button,a,input,textarea,select,[contenteditable]',
          );
          if (
            !gig ||
            !event.isPrimary ||
            event.pointerType === 'mouse' ||
            (control && !control.closest('.timeline-row'))
          )
            return;
          swipe.current = { x: event.clientX, y: event.clientY };
        }}
        onPointerMove={(event) => {
          if (
            swipe.current &&
            Math.abs(event.clientY - swipe.current.y) > 12 &&
            Math.abs(event.clientY - swipe.current.y) > Math.abs(event.clientX - swipe.current.x)
          )
            swipe.current = null;
        }}
        onPointerCancel={() => {
          swipe.current = null;
        }}
        onPointerUp={(event) => {
          const start = swipe.current;
          swipe.current = null;
          if (start) {
            const direction = swipeDirection(event.clientX - start.x, event.clientY - start.y);
            if (direction) navigateGig(direction);
          }
        }}
      >
        {view === 'lyrics' ? (
          <LyricsSheet
            saved={plainLyrics(chart.source.raw)}
            raw={lyricDraft}
            lines={chart.source.lines}
            attribution={chart.source.attribution}
            reading={!editing}
            onChange={setLyricDraft}
            onCommit={saveLyrics}
            onFind={gig ? undefined : () => setSourceOpen(true)}
          />
        ) : (
          <>
            {detectChip && !gig && (
              <button type="button" className="detect-chip" onClick={() => void redetect()}>
                Auto-detect from lyrics
              </button>
            )}
            <ChartTimeline sections={lines} editing={editing} onChange={change} />
          </>
        )}
      </div>
      <CountIn
        bpm={chart.content.bpm}
        draft={bpmDraft}
        editable={!gig}
        playing={playing}
        onDraft={setBpmDraft}
        onCommit={commitBpm}
        onToggle={toggleCount}
      />
      {gig ? (
        <GigDock
          view={view}
          available={availableSongViews(chart)}
          previous={gig.index > 0}
          next={Boolean(nextEntry)}
          nextTitle={nextSong?.title}
          onView={chooseView}
          onPrevious={() => navigateGig(-1)}
          onNext={() => navigateGig(1)}
        />
      ) : (
        <SheetDock view={view} onView={chooseView} />
      )}
      {sourceOpen && (
        <SourceImport
          chart={chart}
          song={song}
          onClose={() => setSourceOpen(false)}
          onImport={imported}
        />
      )}
      {deleting && (
        <DeleteItemDialog
          target={{ kind: 'chart', id }}
          onClose={() => setDeleting(false)}
          onDeleted={() => router.push('/')}
        />
      )}
    </div>
  );
}

function CountIn({
  bpm,
  draft,
  editable,
  playing,
  onDraft,
  onCommit,
  onToggle,
}: {
  bpm: number | null;
  draft: string;
  editable: boolean;
  playing: boolean;
  onDraft: (value: string) => void;
  onCommit: () => void;
  onToggle: () => void;
}) {
  if (!bpm && !editable) return null;
  const label = `${bpm} BPM`;
  return (
    <div
      className="bpm-float"
      data-playing={playing}
      style={bpm ? ({ '--beat': `${60 / bpm}s` } as CSSProperties) : undefined}
    >
      {bpm ? (
        <button
          type="button"
          className="bpm-trigger"
          aria-pressed={playing}
          aria-label={playing ? `Stop count-in, ${label}` : `Play count-in, ${label}`}
          onClick={onToggle}
        >
          {playing ? <Pause size={12} aria-hidden="true" /> : <Play size={12} aria-hidden="true" />}
          <span>{label}</span>
        </button>
      ) : (
        <input
          aria-label="Tempo"
          className="bpm-input"
          inputMode="numeric"
          value={draft}
          placeholder="Set BPM"
          maxLength={3}
          onChange={(event) => onDraft(event.target.value)}
          onBlur={onCommit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
        />
      )}
    </div>
  );
}

function useCountIn(bpm: number | null, audioRef: RefObject<AudioContext | null>) {
  useEffect(() => {
    if (!bpm) return;
    const audio = audioRef.current;
    if (!audio) return;
    const interval = 60 / bpm;
    let next = audio.currentTime + 0.06;
    let timer = 0;
    let stopped = false;
    const click = (time: number) => {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(1500, time);
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.exponentialRampToValueAtTime(0.4, time + 0.002);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.028);
      osc.connect(gain);
      gain.connect(audio.destination);
      osc.start(time);
      osc.stop(time + 0.04);
    };
    const pump = () => {
      if (stopped) return;
      while (next < audio.currentTime + 0.12) {
        click(next);
        next += interval;
      }
      timer = window.setTimeout(pump, 25);
    };
    void audio.resume().then(pump);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [audioRef, bpm]);
}

function SheetDock({
  view,
  onView,
}: {
  view: 'chart' | 'lyrics';
  onView: (view: 'chart' | 'lyrics') => void;
}) {
  const { blank, openSong, openRecording, opening } = useOpenChart();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const { trimmed, saved, catalog, busy, error } = useSongMatches(query);

  function openSearch() {
    flushSync(() => setOpen(true));
    inputRef.current?.focus();
  }
  useEffect(() => {
    const focus = () => {
      setOpen(true);
    };
    window.addEventListener(FIND_SONG, focus);
    return () => window.removeEventListener(FIND_SONG, focus);
  }, []);
  function closeSearch() {
    setOpen(false);
    setQuery('');
    inputRef.current?.blur();
  }

  return (
    <div className="sheet-dock" data-open={open ? 'true' : 'false'}>
      {trimmed && (
        <div className="search-results dock-results" role="region" aria-label="Song matches">
          {opening && (
            <p className="search-status" role="status">
              <Busy>Preparing lyrics and sections…</Busy>
            </p>
          )}
          {saved.map((song) => (
            <SongHit
              key={song.id}
              song={song}
              onClick={() => {
                closeSearch();
                openSong(song.id);
              }}
            />
          ))}
          {trimmed.length >= 2 && (
            <>
              {busy && (
                <p className="search-status" role="status">
                  <Busy>Searching recordings…</Busy>
                </p>
              )}
              <ErrorMessage>{error}</ErrorMessage>
              {catalog.map((song) => (
                <SongHit
                  key={song.id}
                  disabled={opening}
                  song={song}
                  onClick={() => {
                    void openRecording(song);
                  }}
                />
              ))}
            </>
          )}
          <button
            type="button"
            className="search-hit search-create"
            onClick={() => {
              closeSearch();
              blank(trimmed);
            }}
          >
            {`Create a blank chart for "${trimmed}"`}
          </button>
        </div>
      )}
      <form
        className="dock-search"
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          if (saved[0]) {
            closeSearch();
            openSong(saved[0].id);
          } else if (catalog[0]) {
            void openRecording(catalog[0]);
          } else if (trimmed) {
            closeSearch();
            blank(trimmed);
          }
        }}
      >
        <button
          type="button"
          className="dock-search-toggle"
          aria-label="Search songs"
          aria-expanded={open}
          onClick={openSearch}
        >
          <Search size={18} aria-hidden="true" />
        </button>
        <input
          ref={inputRef}
          type="search"
          aria-label="Search a song to chart"
          placeholder="Search a song to chart..."
          value={query}
          maxLength={160}
          onChange={(event) => setQuery(event.target.value)}
          onFocus={() => setOpen(true)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') closeSearch();
          }}
        />
        <button
          type="button"
          className="dock-close"
          aria-label="Close search"
          onClick={closeSearch}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </form>
      <div className="dock-segment" role="tablist" aria-label="Song view">
        <button
          type="button"
          role="tab"
          aria-selected={view === 'chart'}
          onClick={() => onView('chart')}
        >
          Chart
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={view === 'lyrics'}
          onClick={() => onView('lyrics')}
        >
          Lyrics
        </button>
      </div>
    </div>
  );
}

function LyricsSheet({
  saved,
  raw,
  lines,
  attribution,
  reading,
  onChange,
  onCommit,
  onFind,
}: {
  saved: string;
  raw: string;
  lines: Chart['source']['lines'];
  attribution: string;
  reading: boolean;
  onChange: (value: string) => void;
  onCommit: (value: string) => void;
  onFind?: () => void;
}) {
  const stanzas: { stanza: number; text: string[] }[] = [];
  if (reading && !saved.trim() && !lines.length && !onFind)
    return <p className="sheet-placeholder">No lyrics available.</p>;
  for (const line of lines) {
    const last = stanzas.at(-1);
    if (!last || last.stanza !== line.stanza)
      stanzas.push({ stanza: line.stanza, text: [line.text] });
    else last.text.push(line.text);
  }
  if (reading && (stanzas.length > 0 || saved.trim())) {
    return (
      <div className="lyric-sheet">
        {onFind && (
          <button type="button" className="detect-chip" onClick={onFind}>
            Choose different lyrics
          </button>
        )}
        {stanzas.length > 0 ? (
          stanzas.map((stanza) => (
            <p key={stanza.stanza}>
              {stanza.text.map((text, index) => (
                <span key={`${stanza.stanza}-${index}`}>
                  {text}
                  <br />
                </span>
              ))}
            </p>
          ))
        ) : raw.trim() ? (
          <p className="lyric-raw">{raw}</p>
        ) : (
          <p className="sheet-placeholder">No lyrics yet.</p>
        )}
      </div>
    );
  }
  return (
    <div className="lyric-edit">
      <textarea
        aria-label="Lyrics"
        className="lyric-editor"
        value={raw}
        maxLength={60_000}
        placeholder="Paste lyrics, or find them."
        onChange={(event) => onChange(event.target.value)}
        onBlur={(event) => onCommit(event.target.value)}
      />
      <button type="button" className="detect-chip" onClick={onFind}>
        Find lyrics
      </button>
      {attribution && <p className="lyric-attribution">{attribution}</p>}
    </div>
  );
}
