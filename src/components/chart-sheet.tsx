'use client';

import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import { Pause, Pencil, Play, Search, X } from 'lucide-react';
import { analyzeInWorker } from '@/lib/analyze-client';
import {
  contentHash,
  duplicateChart,
  newSection,
  now,
  setSectionCustomTitle,
  sourceAnalysisKey,
  type Chart,
  type LyricSource,
  type Role,
  type Section,
  type Song,
} from '@/lib/model';
import { parseLyrics } from '@/lib/sectioning';
import {
  captureAnalysis,
  hasAnalysisBaseline,
  isUntouchedLyricStart,
  revertToAnalysis,
} from '@/lib/slicing-state';
import { createBackup, downloadFile, fileSlug, safeExternalUrl } from '@/lib/storage';
import {
  HIGHLIGHTS,
  SHEET_ROLES,
  applyBarText,
  applyCue,
  applyNoteText,
  applySheetRole,
  barText,
  blankSheetLine,
  cycleHighlight,
  noteText,
  preferredView,
  resolvedSheetLines,
  sheetDisplayRole,
  sheetLabel,
  showAutoDetect,
} from '@/lib/sheet';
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
  const [editingId, setEditingId] = useState<string | null>(null);
  const [barDraft, setBarDraft] = useState('');
  const [noteDraft, setNoteDraft] = useState('');
  const [customDraft, setCustomDraft] = useState('');
  const [past, setPast] = useState<Chart[]>([]);
  const [future, setFuture] = useState<Chart[]>([]);
  const [sourceOpen, setSourceOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const [field, setField] = useState<null | 'title' | 'artist'>(null);
  const [fieldDraft, setFieldDraft] = useState('');
  const [playing, setPlaying] = useState(false);
  const sourceRaw = chart?.source.raw ?? '';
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
  const ignoreBlur = useRef<string | null>(null);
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

  useEffect(() => {
    if (!editingId || !editing) return;
    document.getElementById(`sheet-line-${editingId}`)?.focus();
  }, [editingId, editing]);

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
  function change(fn: (chart: Chart) => void) {
    editChart(id, (current) => {
      setPast((history) => [...history.slice(-29), structuredClone(current)]);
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
    setEditingId(null);
  }

  function begin(section: Section) {
    if (!editing) return;
    setEditingId(section.id);
    setBarDraft(barText(section));
    setNoteDraft(noteText(section));
    setCustomDraft(section.titleMode === 'custom' ? section.name : '');
    setError('');
  }

  function commitRow(sectionId: string, insert: boolean, bars = barDraft, notes = noteDraft) {
    const created = insert ? blankSheetLine() : null;
    const current = chart!.content.sections.find((section) => section.id === sectionId);
    if (!current) return;
    const same =
      bars.trim() === barText(current) &&
      notes.trim() === noteText(current) &&
      (current.role !== 'custom' ||
        customDraft.trim() === (current.titleMode === 'custom' ? current.name : ''));
    if (!insert && same) return;
    change((currentChart) => {
      const section = currentChart.content.sections.find((item) => item.id === sectionId);
      if (!section) return;
      if (section.cue) applyNoteText(section, notes);
      else {
        applyBarText(section, bars);
        applyNoteText(section, notes);
      }
      if (section.role === 'custom') setSectionCustomTitle(section, customDraft);
      if (created) {
        const index = currentChart.content.sections.findIndex((item) => item.id === sectionId);
        currentChart.content.sections.splice(index + 1, 0, created);
      }
    });
    if (created) {
      setEditingId(created.id);
      setBarDraft('');
      setNoteDraft('');
      setCustomDraft('');
    }
  }

  function insertLine(role?: Role, cue = false) {
    const section = blankSheetLine();
    if (cue) applyCue(section);
    else if (role) applySheetRole(section, role);
    change((currentChart) => {
      if (editingId) {
        const open = currentChart.content.sections.find((item) => item.id === editingId);
        if (open) {
          if (open.cue) applyNoteText(open, noteDraft);
          else {
            applyBarText(open, barDraft);
            applyNoteText(open, noteDraft);
          }
          if (open.role === 'custom') setSectionCustomTitle(open, customDraft);
        }
      }
      currentChart.content.sections.push(section);
    });
    setEditing(true);
    setEditingId(section.id);
    setBarDraft('');
    setNoteDraft('');
    setCustomDraft('');
  }

  function updateOpen(sectionId: string, fn: (section: Section, sections: Section[]) => void) {
    change((currentChart) => {
      const section = currentChart.content.sections.find((item) => item.id === sectionId);
      if (!section) return;
      if (section.cue) applyNoteText(section, noteDraft);
      else {
        applyBarText(section, barDraft);
        applyNoteText(section, noteDraft);
      }
      if (section.role === 'custom') setSectionCustomTitle(section, customDraft);
      fn(section, currentChart.content.sections);
    });
  }

  function removeLine(sectionId: string) {
    const index = lines.findIndex((section) => section.id === sectionId);
    const neighbor = lines[index - 1] ?? lines[index + 1];
    change((currentChart) => {
      currentChart.content.sections = currentChart.content.sections.filter(
        (section) => section.id !== sectionId,
      );
    });
    if (neighbor) begin(neighbor);
    else setEditingId(null);
  }

  function saveLyrics(raw: string) {
    if (raw === chart!.source.raw) return;
    try {
      const parsed = parseLyrics(raw, chart!.source.provider);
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

  function imported(source: LyricSource, asCopy: boolean, instrumental: boolean) {
    setSourceOpen(false);
    if (asCopy) {
      const copy = duplicateChart(chart!, `${chart!.content.name} · lyrics`);
      copy.source = source;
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
    editChart(id, (current) => {
      current.source = source;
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
      setEditingId(null);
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
    setEditingId(null);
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

  const menuItems = [
    { label: 'Undo', onClick: () => undo(), disabled: past.length === 0 },
    { label: 'Redo', onClick: () => undo(true), disabled: future.length === 0 },
    { label: 'Import lyrics', onClick: () => setSourceOpen(true) },
    ...(chart.source.lines.length
      ? [{ label: 'Re-detect from lyrics', onClick: () => void redetect() }]
      : []),
    ...(hasAnalysisBaseline(chart)
      ? [{ label: 'Revert to detected structure', onClick: revert }]
      : []),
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
                setEditingId(null);
              }}
            >
              <Pencil size={16} aria-hidden="true" />
            </button>
            <ChartActions
              chart={chart}
              meter={chart.content.meter}
              onMeterChange={(value) =>
                change((current) => {
                  current.content.meter = value;
                })
              }
              onDuplicate={() => {
                const copy = duplicateChart(chart);
                mutate((lib) => lib.charts.unshift(copy));
                router.push(`/charts/${copy.id}/edit`);
              }}
              onDownload={() =>
                downloadFile(
                  `${fileSlug(song.title)}-project.json`,
                  JSON.stringify(createBackup(library, id), null, 2),
                  'application/json',
                )
              }
              onDelete={() => setDeleting(true)}
              sourceUrl={safeExternalUrl(song.sourceUrl)}
              items={menuItems}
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
            saved={chart.source.raw}
            raw={lyricDraft}
            lines={chart.source.lines}
            attribution={chart.source.attribution}
            reading={!editing}
            onChange={setLyricDraft}
            onCommit={saveLyrics}
            onFind={gig ? undefined : () => setSourceOpen(true)}
          />
        ) : (
          <div className="timeline">
            {detectChip && !gig && (
              <button type="button" className="detect-chip" onClick={() => void redetect()}>
                Auto-detect from lyrics
              </button>
            )}
            {lines.length === 0 && editing && (
              <div className="sheet-empty">
                <p>Add a section, or leave a cue on its own line.</p>
                <RoleChips
                  onRole={(role) => insertLine(role)}
                  onCue={() => insertLine(undefined, true)}
                />
              </div>
            )}
            {lines.length > 0 && (
              <>
                <div className="timeline-head">
                  <span>Section</span>
                  <span>Bars</span>
                  <span>Notes</span>
                </div>
                <div className="timeline-body">
                  <span className="timeline-spine" aria-hidden="true" />
                  <ol className="timeline-rows">
                    {lines.map((section) => (
                      <TimelineRow
                        key={section.id}
                        section={section}
                        sections={lines}
                        editing={editing}
                        active={editingId === section.id && editing}
                        barDraft={barDraft}
                        noteDraft={noteDraft}
                        onBegin={() => begin(section)}
                        onBar={(value) => setBarDraft(value)}
                        onNote={(value) => setNoteDraft(value)}
                        onCommit={(bars, notes, insert) =>
                          commitRow(section.id, insert, bars, notes)
                        }
                        onIgnoreBlur={() => {
                          ignoreBlur.current = section.id;
                        }}
                        consumeIgnore={() => {
                          if (ignoreBlur.current !== section.id) return false;
                          ignoreBlur.current = null;
                          return true;
                        }}
                        onEscape={() => setEditingId(null)}
                        onRemove={() => removeLine(section.id)}
                        onRole={(role) =>
                          updateOpen(section.id, (item) => applySheetRole(item, role))
                        }
                        onCue={() => updateOpen(section.id, (item) => applyCue(item))}
                        onTint={(tint) =>
                          updateOpen(section.id, (item) => {
                            item.highlight = cycleHighlight(item.highlight, tint);
                          })
                        }
                      />
                    ))}
                  </ol>
                </div>
              </>
            )}
            {editing && lines.length > 0 && (
              <button type="button" className="sheet-add" onClick={() => insertLine()}>
                Add a line
              </button>
            )}
          </div>
        )}
      </div>
      <CountIn
        bpm={chart.content.bpm}
        draft={bpmDraft}
        editing={editing}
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

function TimelineRow({
  section,
  sections,
  editing,
  active,
  barDraft,
  noteDraft,
  onBegin,
  onBar,
  onNote,
  onCommit,
  onIgnoreBlur,
  consumeIgnore,
  onEscape,
  onRemove,
  onRole,
  onCue,
  onTint,
}: {
  section: Section;
  sections: Section[];
  editing: boolean;
  active: boolean;
  barDraft: string;
  noteDraft: string;
  onBegin: () => void;
  onBar: (value: string) => void;
  onNote: (value: string) => void;
  onCommit: (bars: string, notes: string, insert: boolean) => void;
  onIgnoreBlur: () => void;
  consumeIgnore: () => boolean;
  onEscape: () => void;
  onRemove: () => void;
  onRole: (role: Role) => void;
  onCue: () => void;
  onTint: (tint: (typeof HIGHLIGHTS)[number]) => void;
}) {
  const role = sheetDisplayRole(section.role);
  const label = sheetLabel(section, sections);
  const cue = Boolean(section.cue);
  const bars = active ? barDraft : barText(section);
  const notes = active ? noteDraft : noteText(section);
  const anchor = role === 'chorus' && !cue ? 'chorus' : undefined;

  function onKey(event: KeyboardEvent<HTMLInputElement>, field: 'bars' | 'notes') {
    if (event.key === 'Enter') {
      event.preventDefault();
      onIgnoreBlur();
      const value = event.currentTarget.value;
      onCommit(field === 'bars' ? value : barDraft, field === 'notes' ? value : noteDraft, true);
    } else if (event.key === 'Escape') {
      onIgnoreBlur();
      onEscape();
    } else if (
      event.key === 'Backspace' &&
      (cue ? noteDraft === '' : barDraft === '' && noteDraft === '') &&
      !event.metaKey &&
      !event.ctrlKey
    ) {
      event.preventDefault();
      onIgnoreBlur();
      onRemove();
    }
  }

  function onBlur(event: FocusEvent<HTMLInputElement>, field: 'bars' | 'notes') {
    if (consumeIgnore()) return;
    const value = event.target.value;
    if (field === 'bars') onBar(value);
    else onNote(value);
    onCommit(field === 'bars' ? value : barDraft, field === 'notes' ? value : noteDraft, false);
  }

  return (
    <li
      className="timeline-row"
      data-role={cue ? undefined : role}
      data-cue={cue ? 'true' : undefined}
      data-anchor={anchor}
      data-highlight={section.highlight || undefined}
    >
      <span
        className="timeline-node"
        data-kind={cue ? 'cue' : anchor === 'chorus' ? 'chorus' : 'section'}
        aria-hidden="true"
      />
      <div className="timeline-main">
        {cue ? (
          active ? (
            <input
              id={`sheet-line-${section.id}`}
              className="timeline-cue-input"
              aria-label="Cue"
              value={noteDraft}
              placeholder="Cue"
              maxLength={400}
              onChange={(event) => onNote(event.target.value)}
              onBlur={(event) => onBlur(event, 'notes')}
              onKeyDown={(event) => onKey(event, 'notes')}
            />
          ) : (
            <button type="button" className="timeline-cue" onClick={onBegin}>
              {notes || 'Cue'}
            </button>
          )
        ) : (
          <>
            {editing ? (
              <button
                type="button"
                className="timeline-section"
                aria-label={label ? `${label} section` : 'Section'}
                onClick={onBegin}
              >
                {label}
              </button>
            ) : (
              <span className="timeline-section">{label}</span>
            )}
            {active ? (
              <input
                id={`sheet-line-${section.id}`}
                className="timeline-bars-input"
                aria-label="Bars"
                value={barDraft}
                inputMode="text"
                maxLength={400}
                onChange={(event) => onBar(event.target.value)}
                onBlur={(event) => onBlur(event, 'bars')}
                onKeyDown={(event) => onKey(event, 'bars')}
              />
            ) : (
              <button type="button" className="timeline-bars" onClick={onBegin}>
                {bars}
              </button>
            )}
            {active ? (
              <input
                className="timeline-notes-input"
                aria-label="Notes"
                value={noteDraft}
                maxLength={10000}
                onChange={(event) => onNote(event.target.value)}
                onBlur={(event) => onBlur(event, 'notes')}
                onKeyDown={(event) => onKey(event, 'notes')}
              />
            ) : (
              <button type="button" className="timeline-notes" onClick={onBegin}>
                {notes}
              </button>
            )}
          </>
        )}
      </div>
      {active && (
        <div className="sheet-edit">
          <RoleChips onRole={onRole} onCue={onCue} />
          <div className="sheet-chips" role="group" aria-label="Line options">
            {HIGHLIGHTS.map((tint) => (
              <button
                key={tint}
                type="button"
                data-tint={tint}
                aria-pressed={section.highlight === tint}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onTint(tint)}
              >
                {tint[0].toUpperCase() + tint.slice(1)}
              </button>
            ))}
            <button
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={onRemove}
            >
              Remove line
            </button>
          </div>
        </div>
      )}
    </li>
  );
}

function RoleChips({ onRole, onCue }: { onRole: (role: Role) => void; onCue: () => void }) {
  return (
    <div className="sheet-chips" role="group" aria-label="Section types">
      {SHEET_ROLES.map(([role, label]) => (
        <button
          key={role}
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onRole(role)}
        >
          {label}
        </button>
      ))}
      <button type="button" onMouseDown={(event) => event.preventDefault()} onClick={onCue}>
        Cue
      </button>
    </div>
  );
}

function CountIn({
  bpm,
  draft,
  editing,
  playing,
  onDraft,
  onCommit,
  onToggle,
}: {
  bpm: number | null;
  draft: string;
  editing: boolean;
  playing: boolean;
  onDraft: (value: string) => void;
  onCommit: () => void;
  onToggle: () => void;
}) {
  const label = bpm ? `${bpm} BPM` : 'BPM';
  return (
    <div
      className="bpm-float"
      data-playing={playing ? 'true' : 'false'}
      style={bpm ? ({ '--beat': `${60 / bpm}s` } as CSSProperties) : undefined}
    >
      <button
        type="button"
        className="bpm-trigger"
        aria-pressed={playing}
        aria-label={playing ? `Stop count-in, ${label}` : `Play count-in, ${label}`}
        onClick={onToggle}
      >
        {playing ? <Pause size={12} aria-hidden="true" /> : <Play size={12} aria-hidden="true" />}
        {!editing && <span>{label}</span>}
      </button>
      {editing && (
        <input
          aria-label="Tempo"
          className="bpm-input"
          inputMode="numeric"
          value={draft}
          placeholder="BPM"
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
  const { blank, openSong, openRecording } = useOpenChart();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const { trimmed, saved, catalog, busy, error } = useSongMatches(query);

  function openSearch() {
    setOpen(true);
    requestAnimationFrame(() => inputRef.current?.focus());
  }
  function closeSearch() {
    setOpen(false);
    setQuery('');
    inputRef.current?.blur();
  }

  return (
    <div className="sheet-dock" data-open={open ? 'true' : 'false'}>
      {trimmed && (
        <div className="search-results dock-results" role="region" aria-label="Song matches">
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
                  song={song}
                  onClick={() => {
                    closeSearch();
                    openRecording(song);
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
            closeSearch();
            openRecording(catalog[0]);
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
