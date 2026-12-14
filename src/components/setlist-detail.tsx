'use client';

import { AppLink as Link } from './app-link';
import { settingsHref } from '@/lib/settings-catalogue';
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
  GripVertical,
  Layers,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Play,
  Plus,
  Printer,
  Search,
  Trash2,
} from 'lucide-react';
import { chartDisplayNames, chartsForSong, songHubHref } from '@/lib/chart-names';
import { BACKUP_TOO_LARGE, downloadProjectBackup } from '@/lib/backup';
import {
  artistLabel,
  bpmLabel,
  compactDuration,
  pluralize,
  totalDurationLabel,
} from '@/lib/format';
import { DUR_MED, MOTION_EASE, prefersReducedMotion } from '@/lib/motion';
import { now, uid, type Setlist } from '@/lib/model-core';
import {
  availableSongViews,
  coverWashSongs,
  gigHref,
  reorderSetlist,
  resolveSetlistEntry,
  setlistCoverSongs,
  type SongView,
} from '@/lib/setlists';
import { lazyView } from '@/lib/lazy-view';
import { useWorkspace } from './workspace';
import { usePreferences } from './preferences';
import { usePinToHome } from './use-pin-to-home';
import { useToast } from './toast';
import { Button, EmptyState, ErrorMessage, Field, PillSheet, type PillSheetHandle } from './ui';
import {
  PillAnchorLink,
  PillChoiceStrip,
  PillDock,
  PillHeroButton,
  PillHeroLink,
  PillIconCell,
} from './pill-dock';
import { NotFoundPage } from './not-found';
import { CoverStack, SongArt } from './song-art';
import { CoverWash } from './cover-wash';
import { FIND_SONG } from '@/lib/new-chart-events';
import { PillSearchBar, usePillSearch } from './song-search';
import { focusInPlace } from './use-visual-viewport';

const DeleteItemDialog = lazyView(() => import('./delete-item').then((m) => m.DeleteItemDialog));
const SetlistSongPicker = lazyView(() =>
  import('./setlist-song-picker').then((m) => m.SetlistSongPicker),
);
const SelectField = lazyView(() => import('./select').then((m) => m.SelectField));

export function SetlistView({ id }: { id: string }) {
  const { library, mutate, saveVersion } = useWorkspace();
  const { prefs } = usePreferences();
  const { showToast } = useToast();
  const router = useRouter();
  const setlist = library.setlists.find((item) => item.id === id);
  const { pinnedId, togglePinned } = usePinToHome();
  const pinnedToHome = pinnedId === id;
  const [adding, setAdding] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [dockPanel, setDockPanel] = useState<'idle' | 'search'>('idle');
  const [options, setOptions] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [notesDraft, setNotesDraft] = useState('');
  const [deletingSetlist, setDeletingSetlist] = useState(false);
  const [organising, setOrganising] = useState(false);
  const [entryOptions, setEntryOptions] = useState<string | null>(null);
  const [entryNoteDraft, setEntryNoteDraft] = useState('');
  const [entryChartDraft, setEntryChartDraft] = useState('');
  const [entryPinnedDraft, setEntryPinnedDraft] = useState<'last' | SongView>('last');
  const [notice, setNotice] = useState('');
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
        focusInPlace(panelSearchRef.current);
      } else {
        focusInPlace(inlineSearchRef.current);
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
          <Link href={settingsHref('backup', 'restore')} className="button button-secondary">
            Import a backup
          </Link>
        }
      >
        Import a library backup to open this setlist here.
      </NotFoundPage>
    );

  const actual = setlist;
  const chartLabels = chartDisplayNames(library.charts);
  const items = actual.entries.map((entry) => ({
    entry,
    resolved: resolveSetlistEntry(library, entry),
  }));
  const missing = items.some((item) => !item.resolved);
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
  ) : undefined;

  return (
    <div className="page setlist-page running-order-page" data-select-scope>
      <CoverWash songs={coverWashSongs(setlistCoverSongs(library, actual, Infinity))} />
      <div className="no-print">
        <div className="running-heading">
          <div className="running-identity">
            <CoverStack songs={setlistCoverSongs(library, actual)} cover />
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
          <h2>{organising ? 'Reordering running order' : 'Running order'}</h2>
        </div>
        <p className="running-notice" role="status">
          {notice}
        </p>
        {missing && (
          <ErrorMessage>
            A saved copy is missing. Restore its backup or remove the entry.
          </ErrorMessage>
        )}
        {items.length ? (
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
                    focusInPlace(panelSearchRef.current);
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
                <PillHeroButton
                  kind="accent"
                  className="pill-hero-squeeze"
                  aria-label="Add songs"
                  onClick={() => setAdding(true)}
                >
                  <Plus size={14} aria-hidden="true" />
                  <span className="pill-hero-words">Add songs</span>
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
                <PillHeroButton
                  className="pill-hero-squeeze"
                  aria-label="Add songs"
                  onClick={() => setAdding(true)}
                >
                  <Plus size={15} aria-hidden="true" />
                  <span className="pill-hero-words">Add songs</span>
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
                router.push(`/setlists/${id}/export`);
              }}
            >
              <Printer size={16} aria-hidden="true" />
              <span>Print / Export</span>
            </button>
            <button
              type="button"
              className="pill-sheet-item"
              onClick={() => {
                setMoreOpen(false);
                togglePinned(id);
              }}
            >
              {pinnedToHome ? (
                <PinOff size={16} aria-hidden="true" />
              ) : (
                <Pin size={16} aria-hidden="true" />
              )}
              <span>{pinnedToHome ? 'Unpin from Home' : 'Pin to Home'}</span>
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
                const downloaded = downloadProjectBackup(library, actual.name, { setlistId: id });
                if (downloaded) showToast('Setlist backup downloaded');
                else showToast(BACKUP_TOO_LARGE, { tone: 'notice', duration: 7000 });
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
