'use client';

import { AppLink as Link } from './app-link';
import { useAppRouter as useRouter } from '@/lib/navigation';
import {
  Suspense,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
} from 'react';
import { flushSync } from 'react-dom';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronLeft,
  Copy,
  Download,
  FileText,
  GripVertical,
  Layers,
  MoreHorizontal,
  Pencil,
  Pin,
  Play,
  Plus,
  Printer,
  Search,
  Trash2,
} from 'lucide-react';
import { chartDisplayNames, chartsForSong, songHubHref } from '@/lib/chart-names';
import { downloadProjectBackup } from '@/lib/backup';
import {
  artistLabel,
  bpmLabel,
  compactDuration,
  pluralize,
  totalDurationLabel,
} from '@/lib/format';
import { DUR_MED, MOTION_EASE, prefersReducedMotion } from '@/lib/motion';
import { now, uid, type Setlist } from '@/lib/model-core';
import type { Preferences } from '@/lib/preferences';
import {
  availableSongViews,
  gigHref,
  reorderSetlist,
  resolveSetlistEntry,
  setlistDocument,
  type SongView,
} from '@/lib/setlists';
import { buildRenderDocument, serializeSetlist } from '@/lib/render';
import { downloadFile, fileSlug } from '@/lib/library-store';
import { lazyView } from '@/lib/lazy-view';
import { useWorkspace } from './workspace';
import { usePreferences } from './preferences';
import { useToast } from './toast';
import {
  Button,
  EmptyState,
  ErrorMessage,
  Field,
  ListBadge,
  PillSheet,
  type PillSheetHandle,
} from './ui';
import {
  PillAnchorLink,
  PillChoiceStrip,
  PillDock,
  PillHeroButton,
  PillHeroLink,
  PillIconCell,
} from './pill-dock';
import { NotFoundPage } from './not-found';
import { SongArt } from './song-art';
import { FIND_SONG } from '@/lib/new-chart-events';
import { PillSearchBar, usePillSearch } from './song-search';

const DeleteItemDialog = lazyView(() => import('./delete-item').then((m) => m.DeleteItemDialog));
const ChartDocument = lazyView(() => import('./document').then((m) => m.ChartDocument));
const DocumentColorControl = lazyView(() =>
  import('./document-color-control').then((m) => m.DocumentColorControl),
);
const SetlistSongPicker = lazyView(() =>
  import('./setlist-song-picker').then((m) => m.SetlistSongPicker),
);
const SelectField = lazyView(() => import('./select').then((m) => m.SelectField));

function applyPrintPreferences(
  resolved: NonNullable<ReturnType<typeof resolveSetlistEntry>> | undefined,
  baseDoc: ReturnType<typeof setlistDocument>,
  prefs: Pick<Preferences, 'printPaper' | 'printLyrics' | 'printDensity'>,
) {
  if (!resolved || !baseDoc) return baseDoc;
  const prof = resolved.chart.content.profile;
  const paper = prof.paper === 'A4' ? prefs.printPaper : prof.paper;
  const density = prof.density === 'comfortable' ? prefs.printDensity : prof.density;
  const lyricMode = prof.lyricMode === 'opening' ? prefs.printLyrics : prof.lyricMode;
  if (paper === prof.paper && density === prof.density && lyricMode === prof.lyricMode) {
    return baseDoc;
  }
  const hasSections = resolved.chart.content.sections.some((section) => !section.candidate);
  if (!hasSections) {
    return {
      ...baseDoc,
      profile: { ...baseDoc.profile, paper, density },
    };
  }
  return buildRenderDocument(
    resolved.song,
    {
      ...resolved.chart.content,
      profile: { ...prof, paper, density, lyricMode },
    },
    resolved.chart.source.permitted,
    resolved.chart.source.attribution,
    resolved.chart.source.warnings,
  );
}

export function SetlistView({ id }: { id: string }) {
  const { library, mutate, saveVersion } = useWorkspace();
  const { prefs } = usePreferences();
  const { showToast } = useToast();
  const router = useRouter();
  const setlist = library.setlists.find((item) => item.id === id);
  const [adding, setAdding] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [dockPanel, setDockPanel] = useState<'idle' | 'search'>('idle');
  const [options, setOptions] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [notesDraft, setNotesDraft] = useState('');
  const [deletingSetlist, setDeletingSetlist] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [organising, setOrganising] = useState(false);
  const [entryOptions, setEntryOptions] = useState<string | null>(null);
  const [entryNoteDraft, setEntryNoteDraft] = useState('');
  const [entryChartDraft, setEntryChartDraft] = useState('');
  const [entryPinnedDraft, setEntryPinnedDraft] = useState<'last' | SongView>('last');
  const [notice, setNotice] = useState('');
  const [fallback, setFallback] = useState('');
  const [monochromeOverride, setMonochromeOverride] = useState<boolean | null>(null);
  const monochrome = monochromeOverride ?? prefs.printMonochrome;
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const dragging = useRef<{ id: string; target: string; y: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const listRef = useRef<HTMLOListElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const previousTops = useRef<Map<string, number> | null>(null);
  const inlineSearchRef = useRef<HTMLInputElement>(null);
  const panelSearchRef = useRef<HTMLInputElement>(null);
  const search = usePillSearch({ prioritizeSetlists: true });
  const detailsFormId = useId();
  const detailsSheetRef = useRef<PillSheetHandle>(null);
  const hasEntries = (setlist?.entries.length ?? 0) > 0;

  useEffect(() => {
    const focusSearch = () => {
      if (hasEntries) {
        flushSync(() => setDockPanel('search'));
        panelSearchRef.current?.focus({ preventScroll: true });
      } else {
        inlineSearchRef.current?.focus({ preventScroll: true });
      }
    };
    window.addEventListener(FIND_SONG, focusSearch);
    return () => window.removeEventListener(FIND_SONG, focusSearch);
  }, [hasEntries]);
  const entryFormId = useId();

  const entryOrderKey = setlist?.entries.map((entry) => entry.id).join(',') ?? '';

  // Smooth FLIP reorder transition whenever running order changes.
  useLayoutEffect(() => {
    const before = previousTops.current;
    previousTops.current = null;
    if (!before || !listRef.current || prefersReducedMotion()) return;
    const rows = Array.from(listRef.current.querySelectorAll<HTMLElement>('[data-entry]'));
    const deltas = rows
      .map((row) => {
        const key = row.dataset.entry;
        const oldTop = key ? before.get(key) : undefined;
        if (oldTop === undefined) return null;
        const dy = oldTop - row.getBoundingClientRect().top;
        return Math.abs(dy) >= 1 ? { row, dy } : null;
      })
      .filter((item): item is { row: HTMLElement; dy: number } => item !== null);
    for (const { row, dy } of deltas) {
      row.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }], {
        duration: DUR_MED,
        easing: MOTION_EASE,
      });
    }
  }, [entryOrderKey]);

  if (!setlist)
    return (
      <NotFoundPage
        title="Setlist not found on this device"
        action={
          <Link href="/settings" className="button button-secondary">
            Import a backup
          </Link>
        }
      >
        Import a library backup to open this setlist here.
      </NotFoundPage>
    );

  const actual = setlist;
  const chartLabels = chartDisplayNames(library.charts);
  const items = actual.entries.map((entry) => {
    const resolved = resolveSetlistEntry(library, entry);
    return {
      entry,
      resolved,
      document: applyPrintPreferences(resolved, setlistDocument(library, entry), prefs),
    };
  });
  const missing = items.some((item) => !item.document);
  const totalTime = totalDurationLabel(items.map((item) => item.resolved?.song.duration));
  const selected = actual.entries.find((entry) => entry.id === entryOptions);
  const selectedChart = selected && resolveSetlistEntry(library, selected);
  const selectedSongCharts = selectedChart
    ? chartsForSong(library.charts, selectedChart.song.id)
    : [];
  const draftChart =
    (entryChartDraft && library.charts.find((chart) => chart.id === entryChartDraft)) ||
    selectedChart?.chart;
  const draftAvailable = draftChart
    ? availableSongViews(draftChart)
    : { chart: true, lyrics: false };

  function captureRowPositions() {
    if (!listRef.current || prefersReducedMotion()) return;
    const tops = new Map<string, number>();
    listRef.current.querySelectorAll<HTMLElement>('[data-entry]').forEach((row) => {
      if (row.dataset.entry) tops.set(row.dataset.entry, row.getBoundingClientRect().top);
    });
    previousTops.current = tops;
  }

  function edit(fn: (target: Setlist) => void) {
    mutate((lib) => {
      const target = lib.setlists.find((item) => item.id === id);
      if (target) {
        fn(target);
        target.updatedAt = now();
      }
    });
  }

  function move(from: string, to: string) {
    captureRowPositions();
    edit((set) => reorderSetlist(set, from, to));
    const title = items.find((item) => item.entry.id === from)?.resolved?.song.title ?? 'Song';
    setNotice(`${title} moved in the running order.`);
  }

  function dragMove(event: PointerEvent<HTMLButtonElement>) {
    const current = dragging.current;
    if (!current) return;
    if (Math.abs(event.clientY - current.y) > 6) {
      current.moved = true;
      setDraggingId(current.id);
    }
    if (!current.moved) return;
    const row = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>('[data-entry]');
    if (row?.dataset.entry) {
      current.target = row.dataset.entry;
      setDropTarget(current.target);
    }
  }

  function finishDrag() {
    const current = dragging.current;
    dragging.current = null;
    setDropTarget(null);
    setDraggingId(null);
    if (!current) return;
    suppressClick.current = current.moved;
    if (current.moved && current.id !== current.target) move(current.id, current.target);
  }

  function add(chartIds: string[]) {
    if (!chartIds.length) return;
    if (actual.entries.length + chartIds.length > 300) {
      setNotice('A setlist can contain up to 300 songs.');
      return;
    }
    const entries = chartIds.flatMap((chartId) => {
      const version = saveVersion(chartId);
      return version ? [{ id: uid(), chartId, versionId: version.id, note: '' }] : [];
    });
    edit((set) => set.entries.push(...entries));
    setAdding(false);
    setNotice(
      `${pluralize(entries.length, 'song')} added. Changes to these arrangements stay in sync.`,
    );
    showToast(`${pluralize(entries.length, 'song')} added`);
  }

  function openSetlistOptions() {
    setMoreOpen(false);
    setNameDraft(actual.name);
    setNotesDraft(actual.notes);
    setOptions(true);
  }

  function openEntryOptions(entryId: string) {
    const entry = actual.entries.find((item) => item.id === entryId);
    if (!entry) return;
    const resolved = resolveSetlistEntry(library, entry);
    setEntryNoteDraft(entry.note);
    setEntryChartDraft(resolved && !resolved.archived ? resolved.chart.id : '');
    setEntryPinnedDraft(entry.pinnedView ?? 'last');
    setEntryOptions(entryId);
  }

  function duplicateCurrentSetlist() {
    setMoreOpen(false);
    const copy: Setlist = {
      id: uid(),
      name: `${actual.name} copy`.slice(0, 300),
      notes: actual.notes,
      updatedAt: now(),
      entries: actual.entries.map((entry) => ({ ...entry, id: uid() })),
    };
    mutate((lib) => lib.setlists.unshift(copy));
    showToast(`Copied "${actual.name}"`);
    router.push(`/setlists/${copy.id}`);
  }

  const exportText = (markdown: boolean) =>
    serializeSetlist(
      actual.name,
      actual.notes,
      items.flatMap(({ entry, document }) => (document ? [{ note: entry.note, document }] : [])),
      markdown,
    );

  async function copyExport(markdown: boolean) {
    const text = exportText(markdown);
    try {
      await navigator.clipboard.writeText(text);
      setNotice('Setlist copied.');
      showToast('Setlist copied');
    } catch {
      setFallback(text);
      setNotice('Select and copy the text below.');
    }
  }

  const existingChartIds = new Set(
    items
      .map(({ resolved }) => resolved?.chart.id)
      .filter((value): value is string => Boolean(value)),
  );

  const modeBar = organising ? (
    <>
      <span className="pill-mode-hint">Drag handles or use arrows to reorder</span>
      <PillHeroButton onClick={() => setOrganising(false)}>
        <Check size={15} aria-hidden="true" />
        Done
      </PillHeroButton>
    </>
  ) : previewing ? (
    <>
      <button
        type="button"
        className="pill-anchor pill-vdiv"
        aria-label="Back to songs"
        title="Back to songs"
        onClick={() => {
          setPreviewing(false);
          setFallback('');
        }}
      >
        <ChevronLeft size={20} aria-hidden="true" />
      </button>
      <span className="pill-mode-hint">Print / Export</span>
      <PillHeroButton disabled={missing || !items.length} onClick={() => window.print()}>
        <Printer size={15} aria-hidden="true" />
        Print / PDF
      </PillHeroButton>
    </>
  ) : undefined;

  return (
    <div className="page setlist-page running-order-page" data-select-scope>
      <div className="no-print">
        <div className="running-heading">
          <div className="running-identity">
            <ListBadge name={actual.name} big />
            <div>
              <h1 ref={headingRef} tabIndex={-1}>
                {actual.name}
              </h1>
              <p className="muted">
                {pluralize(actual.entries.length, 'song')}
                {totalTime ? ` · ${totalTime}` : ''}
              </p>
            </div>
          </div>
        </div>
        {actual.notes && <p className="running-notes">{actual.notes}</p>}
        <div className="running-actions">
          <h2>
            {previewing
              ? 'Print / Export'
              : organising
                ? 'Reordering running order'
                : 'Running order'}
          </h2>
        </div>
        <p className="running-notice" role="status">
          {notice}
        </p>
        {missing && (
          <ErrorMessage>
            A saved copy is missing. Restore its backup or remove the entry.
          </ErrorMessage>
        )}
        {!previewing &&
          (items.length ? (
            <ol ref={listRef} className="running-entries" aria-label="Running order">
              {items.map(({ entry, resolved }, index) => {
                const dur = compactDuration(resolved?.song.duration);
                const metaParts = resolved
                  ? [
                      artistLabel(resolved.song.artist),
                      resolved.archived ? 'Saved copy' : resolved.chart.content.name,
                      resolved.chart.content.bpm ? bpmLabel(resolved.chart.content.bpm) : '',
                      dur ?? '',
                    ].filter(Boolean)
                  : [];
                return (
                  <li
                    key={entry.id}
                    className="running-entry"
                    data-entry={entry.id}
                    data-drop={dropTarget === entry.id}
                    data-dragging={draggingId === entry.id || undefined}
                  >
                    <button
                      type="button"
                      className="running-grip"
                      aria-label={`Reorder ${resolved?.song.title ?? 'song'}`}
                      onClick={() => {
                        if (suppressClick.current) {
                          suppressClick.current = false;
                          return;
                        }
                        setOrganising(true);
                      }}
                      onPointerDown={(event) => {
                        if (!event.isPrimary || event.button !== 0) return;
                        suppressClick.current = false;
                        dragging.current = {
                          id: entry.id,
                          target: entry.id,
                          y: event.clientY,
                          moved: false,
                        };
                        event.currentTarget.setPointerCapture(event.pointerId);
                      }}
                      onPointerMove={dragMove}
                      onPointerUp={finishDrag}
                      onPointerCancel={() => {
                        dragging.current = null;
                        setDropTarget(null);
                        setDraggingId(null);
                      }}
                    >
                      <span className="running-position" aria-hidden="true">
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <GripVertical size={12} aria-hidden="true" />
                    </button>
                    {resolved ? (
                      <Link
                        className="running-song"
                        href={gigHref(id, entry.id, undefined, prefs.gigStartFocus)}
                      >
                        <SongArt song={resolved.song} />
                        <span>
                          <strong>{resolved.song.title}</strong>
                          <small>
                            {metaParts.join(' · ')}
                            {entry.pinnedView && (
                              <>
                                {metaParts.length > 0 ? ' · ' : ''}
                                <span className="running-view-pin">
                                  <Pin size={10} aria-hidden="true" />
                                  <span>{entry.pinnedView === 'lyrics' ? 'Lyrics' : 'Chart'}</span>
                                  <span className="sr-only"> pinned</span>
                                </span>
                              </>
                            )}
                          </small>
                          {entry.note && <small className="running-transition">{entry.note}</small>}
                        </span>
                      </Link>
                    ) : (
                      <span className="running-song">Missing song</span>
                    )}
                    {!organising && resolved && !resolved.archived && (
                      <Link
                        className="icon-button running-edit"
                        href={`/charts/${resolved.chart.id}/edit`}
                        aria-label={`Edit chart for ${resolved.song.title}`}
                        title="Edit chart"
                      >
                        <Pencil size={16} aria-hidden="true" />
                      </Link>
                    )}
                    {organising ? (
                      <div className="running-moves">
                        <button
                          type="button"
                          aria-label={`Move song ${index + 1} up`}
                          disabled={index === 0}
                          onClick={() => move(entry.id, actual.entries[index - 1].id)}
                        >
                          <ArrowUp size={16} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          aria-label={`Move song ${index + 1} down`}
                          disabled={index === items.length - 1}
                          onClick={() => move(entry.id, actual.entries[index + 1].id)}
                        >
                          <ArrowDown size={16} aria-hidden="true" />
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="running-more"
                        aria-label={`Options for song ${index + 1}`}
                        onClick={() => openEntryOptions(entry.id)}
                      >
                        <MoreHorizontal size={18} aria-hidden="true" />
                      </button>
                    )}
                  </li>
                );
              })}
            </ol>
          ) : (
            <EmptyState
              title="Choose your opening song"
              action={
                <Button kind="primary" onClick={() => setAdding(true)}>
                  <Plus size={16} aria-hidden="true" />
                  Add songs
                </Button>
              }
            >
              Add a song or lyrics-only arrangement from your library.
            </EmptyState>
          ))}
        {previewing && (
          <div className="button-row export-setlist-actions">
            <Suspense fallback={null}>
              <DocumentColorControl monochrome={monochrome} onChange={setMonochromeOverride} />
            </Suspense>
            <Button
              disabled={missing || !items.length}
              onClick={() => {
                downloadFile(
                  `${fileSlug(actual.name)}.md`,
                  exportText(true),
                  'text/markdown;charset=utf-8',
                );
                showToast('Markdown downloaded');
              }}
            >
              <Download size={16} aria-hidden="true" />
              Markdown
            </Button>
            <Button
              disabled={missing || !items.length}
              onClick={() => {
                downloadFile(`${fileSlug(actual.name)}.txt`, exportText(false));
                showToast('Plain text downloaded');
              }}
            >
              <FileText size={16} aria-hidden="true" />
              Plain text
            </Button>
            <Button disabled={missing || !items.length} onClick={() => void copyExport(true)}>
              <Copy size={16} aria-hidden="true" />
              Copy Markdown
            </Button>
            <p className="small muted">
              Printing follows the latest working arrangements. Saved copies are used if an
              arrangement is unavailable.
            </p>
          </div>
        )}
        {fallback && (
          <Field label="Copy setlist text manually">
            <textarea readOnly value={fallback} rows={8} />
          </Field>
        )}
        <PillDock
          className="pill-setlist-dock"
          activePanel={items.length > 0 ? dockPanel : 'idle'}
          onClosePanel={() => {
            search.clear();
            panelSearchRef.current?.blur();
            setDockPanel('idle');
          }}
          above={items.length === 0 || dockPanel === 'search' ? search.results : undefined}
          anchor={
            <PillAnchorLink href="/setlists" label="Back to Setlists">
              <ChevronLeft size={20} aria-hidden="true" />
            </PillAnchorLink>
          }
          modeBar={modeBar}
          idle={
            items.length > 0 ? (
              <>
                <PillIconCell
                  label="Search songs"
                  divided
                  tight
                  onClick={() => {
                    flushSync(() => setDockPanel('search'));
                    panelSearchRef.current?.focus({ preventScroll: true });
                  }}
                >
                  <Search size={16} aria-hidden="true" />
                </PillIconCell>
                <PillIconCell
                  label="Setlist options"
                  divided
                  tight
                  aria-haspopup="dialog"
                  aria-expanded={moreOpen}
                  onClick={() => setMoreOpen(true)}
                >
                  <MoreHorizontal size={18} aria-hidden="true" />
                </PillIconCell>
                <span className="pill-spacer" aria-hidden="true" />
                <PillHeroButton kind="accent" onClick={() => setAdding(true)}>
                  <Plus size={14} aria-hidden="true" />
                  Add songs
                </PillHeroButton>
                <PillHeroLink
                  href={gigHref(id, actual.entries[0].id, undefined, prefs.gigStartFocus)}
                >
                  <Play size={14} aria-hidden="true" />
                  Start set
                </PillHeroLink>
              </>
            ) : (
              <>
                <PillSearchBar
                  search={search}
                  inputRef={inlineSearchRef}
                  divided
                  onEscape={() => {
                    search.clear();
                    inlineSearchRef.current?.blur();
                  }}
                />
                <PillIconCell
                  label="Setlist options"
                  divided
                  tight
                  aria-haspopup="dialog"
                  aria-expanded={moreOpen}
                  onClick={() => setMoreOpen(true)}
                >
                  <MoreHorizontal size={18} aria-hidden="true" />
                </PillIconCell>
                <PillHeroButton onClick={() => setAdding(true)}>
                  <Plus size={15} aria-hidden="true" />
                  Add songs
                </PillHeroButton>
              </>
            )
          }
          panels={
            items.length > 0
              ? [
                  {
                    id: 'search',
                    content: (
                      <PillSearchBar
                        search={search}
                        inputRef={panelSearchRef}
                        onEscape={() => {
                          search.clear();
                          panelSearchRef.current?.blur();
                          setDockPanel('idle');
                        }}
                      />
                    ),
                  },
                ]
              : []
          }
        />
      </div>
      {previewing && (
        <div className="setlist-print">
          <section className={`chart-paper paper-${prefs.printPaper.toLowerCase()} setlist-cover`}>
            <header className="paper-header">
              <p className="eyebrow">DRUMCHARTER SETLIST</p>
              <h1>{actual.name}</h1>
            </header>
            <p className="paper-notes">{actual.notes}</p>
            <ol>
              {items.map(({ entry, resolved }) => (
                <li key={entry.id}>
                  <strong>{resolved?.song.title ?? 'Missing song'}</strong>
                  <span>
                    {resolved
                      ? `${artistLabel(resolved.song.artist)} · ${resolved.chart.content.name}`
                      : 'Missing song'}
                  </span>
                  {entry.note && <p>{entry.note}</p>}
                </li>
              ))}
            </ol>
          </section>
          <Suspense fallback={null}>
            {items.map(
              ({ entry, document }, index) =>
                document && (
                  <div className="setlist-song" key={entry.id}>
                    <ChartDocument
                      document={document}
                      monochrome={monochrome}
                      transitionNote={
                        entry.note ? `Song ${index + 1} · Transition: ${entry.note}` : undefined
                      }
                    />
                  </div>
                ),
            )}
          </Suspense>
        </div>
      )}
      <style media="print">{`@page { size: ${prefs.printPaper}; margin: 0; }`}</style>
      {moreOpen && (
        <PillSheet
          title={actual.name}
          subtitle={`${pluralize(actual.entries.length, 'song')}${totalTime ? ` · ${totalTime}` : ''}`}
          ariaLabel="Setlist options"
          onClose={() => setMoreOpen(false)}
          initialFocus=".pill-sheet-item"
        >
          <div className="pill-sheet-list">
            {actual.entries.length > 0 && (
              <button
                type="button"
                className="pill-sheet-item"
                onClick={() => {
                  setMoreOpen(false);
                  setOrganising(true);
                }}
              >
                <ArrowUpDown size={16} aria-hidden="true" />
                <span>Reorder running order</span>
              </button>
            )}
            <button
              type="button"
              className="pill-sheet-item"
              onClick={() => {
                setMoreOpen(false);
                setPreviewing(true);
              }}
            >
              <Printer size={16} aria-hidden="true" />
              <span>Print / Export</span>
            </button>
            <button type="button" className="pill-sheet-item" onClick={openSetlistOptions}>
              <Pencil size={16} aria-hidden="true" />
              <span>Edit name &amp; notes</span>
            </button>
            <button type="button" className="pill-sheet-item" onClick={duplicateCurrentSetlist}>
              <Copy size={16} aria-hidden="true" />
              <span>Duplicate setlist</span>
            </button>
            <button
              type="button"
              className="pill-sheet-item"
              onClick={() => {
                setMoreOpen(false);
                downloadProjectBackup(library, actual.name, { setlistId: id });
                showToast('Setlist backup downloaded');
              }}
            >
              <Download size={16} aria-hidden="true" />
              <span>Download setlist backup</span>
            </button>
            <button
              type="button"
              className="pill-sheet-item destructive"
              onClick={() => {
                setMoreOpen(false);
                setDeletingSetlist(true);
              }}
            >
              <Trash2 size={16} aria-hidden="true" />
              <span>Delete setlist</span>
            </button>
          </div>
        </PillSheet>
      )}
      {adding && (
        <Suspense fallback={null}>
          <SetlistSongPicker
            remaining={Math.max(0, 300 - actual.entries.length)}
            existingChartIds={existingChartIds}
            onAdd={add}
            onClose={() => setAdding(false)}
          />
        </Suspense>
      )}
      {options && (
        <PillSheet
          sheetRef={detailsSheetRef}
          title="Setlist details"
          onClose={() => setOptions(false)}
          closeLabel="Cancel"
          initialFocus="input"
          actions={
            <>
              <span className="pill-sheet-context">Name &amp; notes</span>
              <PillHeroButton type="submit" form={detailsFormId} disabled={!nameDraft.trim()}>
                Save
              </PillHeroButton>
            </>
          }
        >
          <form
            id={detailsFormId}
            onSubmit={(event) => {
              event.preventDefault();
              const nextName = nameDraft.trim();
              if (!nextName) return;
              edit((set) => {
                set.name = nextName;
                set.notes = notesDraft.trim();
              });
              detailsSheetRef.current?.close({ bump: true });
              showToast('Setlist updated');
            }}
          >
            <Field label="Setlist name">
              <input
                required
                maxLength={300}
                value={nameDraft}
                onChange={(event) => setNameDraft(event.target.value)}
              />
            </Field>
            <Field label="Set notes">
              <textarea
                maxLength={10000}
                rows={3}
                value={notesDraft}
                onChange={(event) => setNotesDraft(event.target.value)}
              />
            </Field>
          </form>
        </PillSheet>
      )}
      {deletingSetlist && (
        <Suspense fallback={null}>
          <DeleteItemDialog
            target={{ kind: 'setlist', id }}
            onClose={() => setDeletingSetlist(false)}
            onDeleted={() => {
              setDeletingSetlist(false);
              showToast('Setlist deleted');
              router.push('/setlists');
            }}
          />
        </Suspense>
      )}
      {selected && (
        <PillSheet
          title={selectedChart ? selectedChart.song.title : 'Song options'}
          onClose={() => setEntryOptions(null)}
          closeLabel="Cancel"
          actions={
            <>
              {selectedChart && (
                <Link
                  className="pill-icon-cell pill-vdiv"
                  href={songHubHref(selectedChart.song.id, selectedChart.chart.id)}
                  aria-label="Song page"
                  title="Song page"
                >
                  <Layers size={16} aria-hidden="true" />
                </Link>
              )}
              <PillIconCell
                label="Remove from setlist"
                divided
                className="pill-sheet-item-danger"
                onClick={() => {
                  edit((set) => {
                    set.entries = set.entries.filter((item) => item.id !== selected.id);
                  });
                  setEntryOptions(null);
                  setNotice('Song removed from this setlist.');
                  showToast('Removed from setlist');
                  requestAnimationFrame(() => headingRef.current?.focus());
                }}
              >
                <Trash2 size={16} aria-hidden="true" />
              </PillIconCell>
              <span className="pill-sheet-context">Entry</span>
              <PillHeroButton type="submit" form={entryFormId}>
                Save
              </PillHeroButton>
            </>
          }
        >
          <form
            id={entryFormId}
            onSubmit={(event) => {
              event.preventDefault();
              const switched =
                entryChartDraft &&
                selectedChart &&
                !selectedChart.archived &&
                entryChartDraft !== selectedChart.chart.id;
              const nextPinned =
                entryPinnedDraft === 'last' || !draftAvailable[entryPinnedDraft]
                  ? undefined
                  : entryPinnedDraft;
              const pinChanged = nextPinned !== selected.pinnedView;
              const nextVersion = switched ? saveVersion(entryChartDraft) : null;
              edit((set) => {
                const entry = set.entries.find((item) => item.id === selected.id);
                if (!entry) return;
                entry.note = entryNoteDraft.trim();
                if (nextPinned) entry.pinnedView = nextPinned;
                else delete entry.pinnedView;
                if (switched && nextVersion) {
                  entry.chartId = entryChartDraft;
                  entry.versionId = nextVersion.id;
                }
              });
              setEntryOptions(null);
              showToast(
                switched
                  ? 'Arrangement & notes updated'
                  : pinChanged
                    ? nextPinned
                      ? `Pinned ${nextPinned} for this setlist`
                      : 'View pin cleared'
                    : 'Transition note saved',
              );
            }}
          >
            {selectedSongCharts.length > 1 && selectedChart && !selectedChart.archived && (
              <Suspense fallback={null}>
                <SelectField
                  label="Arrangement"
                  value={entryChartDraft}
                  options={selectedSongCharts.map((chart) => ({
                    value: chart.id,
                    label: chartLabels.get(chart.id) ?? chart.content.name,
                  }))}
                  onChange={setEntryChartDraft}
                />
              </Suspense>
            )}
            {draftChart &&
              ((draftAvailable.chart && draftAvailable.lyrics) || Boolean(selected.pinnedView)) && (
                <div className="field entry-view-field">
                  <span className="field-label">Opening view</span>
                  <div className="entry-view-strip">
                    <PillChoiceStrip
                      ariaLabel="Opening view"
                      value={entryPinnedDraft}
                      showCheck={false}
                      options={[
                        { value: 'last', label: 'Last opened' },
                        { value: 'chart', label: 'Chart', disabled: !draftAvailable.chart },
                        { value: 'lyrics', label: 'Lyrics', disabled: !draftAvailable.lyrics },
                      ]}
                      onSelect={setEntryPinnedDraft}
                    />
                  </div>
                  <span className="field-hint">
                    {entryPinnedDraft === 'last'
                      ? selected.lastView
                        ? `Currently opens as ${selected.lastView} in this setlist.`
                        : 'Remembers the view last opened in this setlist.'
                      : `Always opens as ${entryPinnedDraft} in this setlist.`}
                  </span>
                </div>
              )}
            <Field label="Transition notes">
              <textarea
                maxLength={5000}
                rows={3}
                value={entryNoteDraft}
                placeholder="Count-in, segue, tempo handoff…"
                onChange={(event) => setEntryNoteDraft(event.target.value)}
              />
            </Field>
          </form>
        </PillSheet>
      )}
    </div>
  );
}
