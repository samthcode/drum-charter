'use client';

import { AppLink as Link } from './app-link';
import { settingsHref } from '@/lib/settings-catalogue';
import { useAppRouter as useRouter } from '@/lib/navigation';
import { Suspense, useEffect, useId, useRef, useState } from 'react';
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
  Share,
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
import { now, uid, type Setlist } from '@/lib/model-core';
import {
  addChartsToSetlist,
  availableSongViews,
  coverWashSongs,
  gigHref,
  removeSetlistEntry,
  reorderSetlist,
  resolveSetlistEntry,
  restoreSetlistEntry,
  setlistCoverSongs,
  type RemovedEntry,
  type SongView,
} from '@/lib/setlists';
import { checkSetlist } from '@/lib/pre-gig';
import { lazyView } from '@/lib/lazy-view';
import { useWorkspace } from './workspace';
import { usePreferences } from './preferences';
import { useDragReorder } from './use-drag-reorder';
import { usePinToHome } from './use-pin-to-home';
import { useToast } from './toast';
import { useBackupCheck } from './use-backup-check';
import { useDiscardGuard } from './discard-guard';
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
const ShareSheet = lazyView(() => import('./share-sheet').then((m) => m.ShareSheet));
const PreGigSheet = lazyView(() => import('./pre-gig-sheet').then((m) => m.PreGigSheet));
const SelectField = lazyView(() => import('./select').then((m) => m.SelectField));

export function SetlistView({ id }: { id: string }) {
  const { library, mutate, saveVersion } = useWorkspace();
  const { prefs } = usePreferences();
  const { showToast } = useToast();
  const { reportBackup } = useBackupCheck();
  const router = useRouter();
  const setlist = library.setlists.find((item) => item.id === id);
  const { pinnedId, togglePinned } = usePinToHome();
  const pinnedToHome = pinnedId === id;
  const [adding, setAdding] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [dockPanel, setDockPanel] = useState<'idle' | 'search'>('idle');
  const [sharing, setSharing] = useState(false);
  const [options, setOptions] = useState(false);
  const [checking, setChecking] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [notesDraft, setNotesDraft] = useState('');
  const [deletingSetlist, setDeletingSetlist] = useState(false);
  function openOptions() {
    // Share and Delete setlist morph out of this sheet, so they must be ready to take over.
    void ShareSheet.preload();
    void DeleteItemDialog.preload();
    setMoreOpen(true);
  }
  const [organising, setOrganising] = useState(false);
  const [entryOptions, setEntryOptions] = useState<string | null>(null);
  const [entryNoteDraft, setEntryNoteDraft] = useState('');
  const [entryChartDraft, setEntryChartDraft] = useState('');
  const [entryPinnedDraft, setEntryPinnedDraft] = useState<'last' | SongView>('last');
  const [notice, setNotice] = useState('');
  const listRef = useRef<HTMLOListElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const inlineSearchRef = useRef<HTMLInputElement>(null);
  const panelSearchRef = useRef<HTMLInputElement>(null);
  const search = usePillSearch({ prioritizeSetlists: true });
  const detailsFormId = useId();
  const detailsSheetRef = useRef<PillSheetHandle>(null);
  const entrySheetRef = useRef<PillSheetHandle>(null);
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

  const reorder = useDragReorder({
    listRef,
    attr: 'entry',
    order: setlist?.entries.map((entry) => entry.id) ?? [],
    onMove: (from, to) => {
      edit((set) => reorderSetlist(set, from, to));
      const entries = setlist?.entries ?? [];
      const entry = entries.find((item) => item.id === from);
      const title = (entry && resolveSetlistEntry(library, entry)?.song.title) ?? 'Song';
      const position = entries.findIndex((item) => item.id === to) + 1;
      setNotice(`${title} moved to ${position} of ${entries.length}.`);
    },
  });

  const discardDetails = useDiscardGuard({
    dirty:
      options &&
      (nameDraft.trim() !== setlist?.name || notesDraft.trim() !== setlist?.notes.trim()),
    sheet: detailsSheetRef,
    what: 'Your changes to the name and notes will be lost.',
  });
  const openedEntry = setlist?.entries.find((entry) => entry.id === entryOptions);
  const discardEntry = useDiscardGuard({
    dirty: Boolean(openedEntry) && entryNoteDraft.trim() !== openedEntry?.note.trim(),
    sheet: entrySheetRef,
    what: 'Your transition notes will be lost.',
  });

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
  const checks = checkSetlist(library, actual);
  // An arrangement is worth naming only when the song has more than one.
  const arrangementCounts = new Map<string, number>();
  for (const { songId } of library.charts)
    arrangementCounts.set(songId, (arrangementCounts.get(songId) ?? 0) + 1);
  const totalTime = totalDurationLabel(items.map((item) => item.resolved?.song.duration));
  const selected = openedEntry;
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

  function edit(fn: (target: Setlist) => void) {
    mutate((lib) => {
      const target = lib.setlists.find((item) => item.id === id);
      if (target) {
        fn(target);
        target.updatedAt = now();
      }
    });
  }

  function add(chartIds: string[]) {
    let added = 0;
    mutate((lib) => {
      added = addChartsToSetlist(lib, id, chartIds);
    });
    setAdding(false);
    if (added) showToast(`${pluralize(added, 'song')} added`);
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
      <>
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
          {!organising && items.length > 0 && (
            <Button
              kind="ghost"
              className="running-check"
              aria-haspopup="dialog"
              aria-expanded={checking}
              onPointerDown={() => void PreGigSheet.preload()}
              onClick={() => setChecking(true)}
            >
              {checks.length ? (
                `${checks.length} to check`
              ) : (
                <>
                  <Check size={14} aria-hidden="true" />
                  Ready to play
                </>
              )}
            </Button>
          )}
        </div>
        <p className="sr-only" role="status">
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
                    resolved.archived
                      ? 'Saved copy'
                      : (arrangementCounts.get(resolved.song.id) ?? 0) > 1
                        ? (chartLabels.get(resolved.chart.id) ?? resolved.chart.content.name)
                        : '',
                    // One part, so the tempo and time wrap together.
                    [bpmLabel(resolved.chart.content, ''), dur ?? ''].filter(Boolean).join(' · '),
                  ].filter(Boolean)
                : [];
              return (
                <li
                  key={entry.id}
                  className="running-entry"
                  data-entry={entry.id}
                  data-dragging={reorder.draggingId === entry.id || undefined}
                >
                  <button
                    type="button"
                    className="running-grip"
                    aria-label={`Reorder ${resolved?.song.title ?? 'song'}, ${String(index + 1).padStart(2, '0')}`}
                    {...reorder.handleProps(entry.id, () => setOrganising(true))}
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
                          <span className="running-meta">
                            {metaParts.map((part, position) => (
                              <span key={position}>{part}</span>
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
                        onClick={() => reorder.move(entry.id, actual.entries[index - 1].id)}
                      >
                        <ArrowUp size={16} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Move song ${index + 1} down`}
                        disabled={index === items.length - 1}
                        onClick={() => reorder.move(entry.id, actual.entries[index + 1].id)}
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
                  onClick={openOptions}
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
                  onClick={openOptions}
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
      </>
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
            {actual.entries.length > 0 && (
              <button
                type="button"
                className="pill-sheet-item"
                onClick={() => {
                  setMoreOpen(false);
                  setSharing(true);
                }}
              >
                <Share size={16} aria-hidden="true" />
                <span>Share</span>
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
                void reportBackup(
                  downloadProjectBackup(library, actual.name, { setlistId: id }),
                  'Setlist backup downloaded',
                );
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
      {sharing && (
        <Suspense fallback={null}>
          <ShareSheet target={{ kind: 'setlist', id }} onClose={() => setSharing(false)} />
        </Suspense>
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
      {checking && (
        <Suspense fallback={null}>
          <PreGigSheet
            setlist={actual}
            checks={checks}
            startHref={
              actual.entries[0] && gigHref(id, actual.entries[0].id, undefined, prefs.gigStartFocus)
            }
            onClose={() => setChecking(false)}
          />
        </Suspense>
      )}
      {options && (
        <PillSheet
          sheetRef={detailsSheetRef}
          title="Setlist details"
          onClose={() => setOptions(false)}
          onBeforeDismiss={discardDetails.onBeforeDismiss}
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
      {discardDetails.prompt}
      {deletingSetlist && (
        <Suspense fallback={null}>
          <DeleteItemDialog
            target={{ kind: 'setlist', id }}
            onClose={() => setDeletingSetlist(false)}
            onDeleted={(undo) => {
              setDeletingSetlist(false);
              showToast('Moved to Recently deleted', { action: { label: 'Undo', onClick: undo } });
              router.push('/setlists');
            }}
          />
        </Suspense>
      )}
      {selected && (
        <PillSheet
          sheetRef={entrySheetRef}
          title={selectedChart ? selectedChart.song.title : 'Song options'}
          onClose={() => setEntryOptions(null)}
          onBeforeDismiss={discardEntry.onBeforeDismiss}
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
                  const title = selectedChart?.song.title ?? 'Song';
                  let removed: RemovedEntry | undefined;
                  mutate((lib) => {
                    removed = removeSetlistEntry(lib, id, selected.id);
                  });
                  setEntryOptions(null);
                  showToast(`Removed ${title}`, {
                    action: {
                      label: 'Undo',
                      onClick: () =>
                        mutate((lib) => {
                          if (removed) restoreSetlistEntry(lib, removed);
                        }),
                    },
                  });
                  requestAnimationFrame(() => headingRef.current?.focus());
                }}
              >
                <Trash2 size={16} aria-hidden="true" />
              </PillIconCell>
              <span className="pill-sheet-context">
                Song {actual.entries.indexOf(selected) + 1} of {actual.entries.length}
              </span>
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
      {discardEntry.prompt}
    </div>
  );
}
