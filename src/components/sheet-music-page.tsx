'use client';

import { Suspense, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import {
  Check,
  Music,
  Minus,
  Plus,
  RotateCcw,
  Search,
  X,
  SlidersHorizontal,
  FolderInput,
  Copy,
  Share,
  Trash2,
  ChevronDown,
} from 'lucide-react';
import { pluralize } from '@/lib/format';
import { lazyView } from '@/lib/lazy-view';
import { DrumEditor } from './drum-editor';
import { DrumPreview, useLinkedSave, useLinkedTargets } from './sheet-music';
import {
  scoreFolders,
  scoreCopyName,
  scoreName,
  openingBars,
  METRES,
  signatures,
  scoreMeta,
  scoreMatches,
  newDrumSheet,
  linkedSaveMessage,
  sameScore,
  syncLinkedScore,
  type DrumSheet,
} from '@/lib/drums';
import { useScoreList, useScoreLabels } from './score-list';
import { DrumScore } from './drum-stave';
import { CoverWash } from './cover-wash';
import { useDiscardGuard } from './discard-guard';
import { usePreferences } from './preferences';
import { forgetDeleted, moveToDeleted, restoreDeleted } from '@/lib/recently-deleted';
import { removeLibraryScoreIfUnchanged } from '@/lib/score-autosave';
import { uid } from '@/lib/uid';
import { ActionMenu } from './action-menu';
import { PillActionGroup, PillDock, PillHeroButton, PillIconCell } from './pill-dock';
import { PillMenuButton } from './shell';
import { useToast } from './toast';
import { Button, EmptyState, PillSheet, type PillSheetHandle } from './ui';
import { focusInPlace } from './use-visual-viewport';
import { saveScore } from './use-mix';
import { useWorkspace } from './workspace';
import styles from './sheet-music-page.module.css';

const ShareSheet = lazyView(() => import('./share-sheet').then((m) => m.ShareSheet));

const SEARCH_LABEL = 'Search sheet music';

// Only fade unfinished systems while there is more music below the visible sample.
function observeSample(node: HTMLDivElement | null) {
  if (!node) return;
  const update = () =>
    node.toggleAttribute('data-more', node.scrollHeight - node.scrollTop > node.clientHeight + 1);
  const observer = new ResizeObserver(update);
  observer.observe(node);
  if (node.firstElementChild) observer.observe(node.firstElementChild);
  node.addEventListener('scroll', update);
  return () => {
    observer.disconnect();
    node.removeEventListener('scroll', update);
  };
}

/**
 * Sheet Music: every drum score kept on this device, newest first, including the ones written
 * inside charts, so work is always available. Tap a score to preview and edit it.
 */
export function SheetMusicView() {
  const { library, mutate, getLibrary } = useWorkspace();
  const { showToast } = useToast();
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState<DrumSheet | null>(null);
  const [deleting, setDeleting] = useState<DrumSheet | null>(null);
  const confirmation = useRef<PillSheetHandle>(null);
  const [sharing, setSharing] = useState<DrumSheet | null>(null);
  const [previewing, setPreviewing] = useState<DrumSheet | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const emptyNewBtnRef = useRef<HTMLButtonElement>(null);
  const dockNewBtnRef = useRef<HTMLButtonElement>(null);
  // A score's sheet morphs into it, so it must be ready to take over.
  useEffect(() => void ShareSheet.preload(), []);
  const all = library.sheetMusic ?? [];
  const trimmed = query.trim();
  const {
    prefs: { scorePreview, scoreSort, scoreScale },
    setPref,
  } = usePreferences();
  const [folder, setFolder] = useState<string | null>(null);
  const [length, setLength] = useState('');
  const [meter, setMeter] = useState('');
  const [view, setView] = useState(false);
  const [folderEdit, setFolderEdit] = useState<{ score: DrumSheet } | { name: string } | null>(
    null,
  );
  const [deletingFolder, setDeletingFolder] = useState<string | null>(null);
  const [destination, setDestination] = useState('');
  const dialog = useRef<PillSheetHandle>(null);
  const folders = scoreFolders(library);
  const currentFolder = folder && !folders.includes(folder) ? null : folder;
  const moving = folderEdit && 'score' in folderEdit ? folderEdit.score : null;
  const renaming = folderEdit && 'name' in folderEdit ? folderEdit.name : null;
  const discardFolder = useDiscardGuard({
    dirty: !!folderEdit && destination.trim() !== (renaming ?? moving?.folder ?? ''),
    sheet: dialog,
    what: moving ? 'The score will stay where it is.' : 'The folder will keep its name.',
  });
  const duplicate =
    !!renaming && destination.trim() !== renaming && folders.includes(destination.trim());
  const invalidName =
    !!renaming && (!destination.trim() || destination.trim() === renaming || duplicate);
  const deletingCount = deletingFolder ? all.filter((s) => s.folder === deletingFolder).length : 0;
  const folderRail = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const rail = folderRail.current;
    const active = rail?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!rail || !active) return;
    const gap = active.getBoundingClientRect().left - rail.getBoundingClientRect().left;
    if (gap < 0 || gap + active.offsetWidth > rail.clientWidth)
      rail.scrollLeft += gap - (rail.clientWidth - active.offsetWidth) / 2;
  }, [currentFolder]);
  const longest = all.reduce((max, s) => Math.max(max, s.bars.length), 1);
  const previewMax = Math.max(longest, scorePreview === 'Full' ? 0 : scorePreview) + 1;
  const previewValue = scorePreview === 'Full' ? previewMax : scorePreview;
  const previewLabel =
    scorePreview === 'Full' ? 'All' : scorePreview ? pluralize(scorePreview, 'bar') : 'Off';
  const previewSlider = useRef<HTMLInputElement>(null);
  function setPreviewBars(value: number) {
    if (value === 0 || value === previewMax) previewSlider.current?.focus({ preventScroll: true });
    setPref('scorePreview', value === previewMax ? 'Full' : value);
  }
  function preview(sheet: DrumSheet) {
    return scorePreview === 'Full' || scorePreview >= sheet.bars.length
      ? sheet
      : openingBars(sheet, scorePreview);
  }
  const filtered = all.filter(
    (s) =>
      (currentFolder === null || (s.folder ?? '') === currentFolder) &&
      (!meter || signatures(s).some((m) => m === meter)) &&
      (!length || (length === 'short' ? s.bars.length <= 4 : s.bars.length > 4)),
  );
  if (scoreSort === 'Name')
    filtered.sort((a, b) =>
      scoreName(a).localeCompare(scoreName(b), 'en', { numeric: true, sensitivity: 'base' }),
    );
  if (scoreSort === 'Most bars') filtered.sort((a, b) => b.bars.length - a.bars.length);
  const { visible: scores, total, more } = useScoreList(filtered, trimmed);
  function resetFilters() {
    setLength('');
    setMeter('');
    setQuery('');
    setFolder(null);
  }
  function saveFolder() {
    if (!folderEdit || invalidName) return;
    const name = destination.trim();
    const latest = getLibrary();
    if ('score' in folderEdit) {
      const id = folderEdit.score.id;
      const index = latest.sheetMusic?.findIndex((s) => s.id === id) ?? -1;
      if (index < 0) {
        showToast('Score no longer available', { tone: 'notice' });
        return;
      }
      mutate((lib) => {
        const item = lib.sheetMusic![index];
        lib.scoreFolders = scoreFolders(lib);
        if (name) item.folder = name;
        else delete item.folder;
      });
      showToast(name ? 'Score moved to ' + name : 'Score removed from folder');
    } else {
      const names = scoreFolders(latest);
      if (!names.includes(folderEdit.name) || names.includes(name)) {
        showToast('Folders changed elsewhere. Try again.', { tone: 'notice' });
        return;
      }
      mutate((lib) => {
        lib.scoreFolders = names.map((f) => (f === folderEdit.name ? name : f));
        for (const score of lib.sheetMusic ?? [])
          if (score.folder === folderEdit.name) score.folder = name;
      });
      showToast('Folder renamed');
    }
    setFolder(name || null);
    setQuery('');
  }
  function deleteFolder(name: string) {
    if (!scoreFolders(getLibrary()).includes(name)) {
      showToast('Folders changed elsewhere. Try again.', { tone: 'notice' });
      return;
    }
    let id: string | undefined;
    mutate((lib) => {
      id = moveToDeleted(lib, 'folder', name);
    });
    if (!id) return;
    const deletedId = id;
    resetFilters();
    showToast('Folder moved to Recently deleted', {
      action: {
        label: 'Undo',
        onClick: () => {
          mutate((lib) => restoreDeleted(lib, deletedId));
          setFolder(name);
        },
      },
    });
  }
  const labels = useScoreLabels(all);
  const list = useRef<HTMLUListElement>(null);
  const revealSaved = useRef(false);
  useLayoutEffect(() => {
    if (!revealSaved.current || creating || previewing) return;
    revealSaved.current = false;
    const button = list.current?.querySelector<HTMLButtonElement>('[data-latest]');
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: 'nearest' });
  }, [library.sheetMusic, creating, previewing]);

  const newSessionRef = useRef<{ scoreId: string; lastWritten: DrumSheet } | null>(null);
  const editSessionRef = useRef<{
    original: DrumSheet;
    originalIndex: number;
    lastWritten: DrumSheet;
    conflictCopyId?: string;
    changed: boolean;
  } | null>(null);
  const shadowRef = useRef<{ copyId: string; lastWritten: DrumSheet } | null>(null);

  function startNew() {
    newSessionRef.current = null;
    // In its folder from the start, so autosave places it there right away.
    setCreating({ ...newDrumSheet('4/4'), folder: currentFolder || undefined });
  }

  function autosaveNew(sheet: DrumSheet) {
    const session = newSessionRef.current;
    if (!session) {
      const scoreId = creating?.id ?? sheet.id;
      mutate((lib) => {
        saveScore(lib, sheet, scoreId);
      });
      newSessionRef.current = { scoreId, lastWritten: sheet };
      return;
    }
    if (sameScore(sheet, session.lastWritten)) return;
    const live = getLibrary().sheetMusic?.find((item) => item.id === session.scoreId);
    if (live && !sameScore(live, session.lastWritten)) {
      const copyId = uid();
      mutate((lib) => {
        saveScore(lib, sheet, copyId);
      });
      newSessionRef.current = { scoreId: copyId, lastWritten: sheet };
      return;
    }
    mutate((lib) => {
      saveScore(lib, sheet, session.scoreId);
    });
    session.lastWritten = sheet;
  }

  function saveNew(sheet: DrumSheet) {
    autosaveNew(sheet);
    newSessionRef.current = null;
    revealSaved.current = true;
    setLength('');
    setMeter('');
    setQuery('');
    showToast('Score saved');
  }

  function discardNew(emptyOnly: boolean) {
    const session = newSessionRef.current;
    newSessionRef.current = null;
    if (!session) return;
    const restoreEmptyFocus = () => {
      requestAnimationFrame(() => {
        if (!document.activeElement || document.activeElement === document.body) {
          (emptyNewBtnRef.current ?? dockNewBtnRef.current)?.focus({ preventScroll: true });
        }
      });
    };
    if (emptyOnly) {
      mutate((lib) => {
        removeLibraryScoreIfUnchanged(lib, session.scoreId, session.lastWritten);
      });
      restoreEmptyFocus();
      return;
    }
    let deletedId: string | undefined;
    mutate((lib) => {
      const live = lib.sheetMusic?.find((item) => item.id === session.scoreId);
      if (live && sameScore(live, session.lastWritten)) {
        deletedId = moveToDeleted(lib, 'score', session.scoreId);
      }
    });
    restoreEmptyFocus();
    if (!deletedId) return;
    const id = deletedId;
    showToast('Score discarded', {
      action: {
        label: 'Undo',
        onClick: () => {
          revealSaved.current = true;
          mutate((lib) => restoreDeleted(lib, id));
        },
      },
      onExpire: () => {
        mutate((lib) => forgetDeleted(lib, id));
      },
    });
  }

  const linkedTargets = useLinkedTargets();
  const { askLinked, linkedPrompt } = useLinkedSave();

  function startEditSession(original: DrumSheet) {
    const position = (getLibrary().sheetMusic ?? []).findIndex((item) => item.id === original.id);
    editSessionRef.current = {
      original,
      originalIndex: Math.max(position, 0),
      lastWritten: original,
      changed: false,
    };
    shadowRef.current = null;
  }

  function saveShadowCopy(next: DrumSheet) {
    const existing = shadowRef.current;
    const liveCopy = existing && getLibrary().sheetMusic?.find((s) => s.id === existing.copyId);
    const copyId =
      existing && (!liveCopy || sameScore(liveCopy, existing.lastWritten))
        ? existing.copyId
        : uid();
    mutate((lib) => {
      saveScore(lib, next, copyId);
    });
    shadowRef.current = { copyId, lastWritten: next };
  }

  function clearShadowCopy() {
    const shadow = shadowRef.current;
    shadowRef.current = null;
    if (!shadow) return;
    mutate((lib) => {
      removeLibraryScoreIfUnchanged(lib, shadow.copyId, shadow.lastWritten);
    });
  }

  function autosaveEdit(original: DrumSheet, next: DrumSheet) {
    const session =
      editSessionRef.current?.original.id === original.id
        ? editSessionRef.current
        : (editSessionRef.current = {
            original,
            originalIndex: Math.max(
              (getLibrary().sheetMusic ?? []).findIndex((item) => item.id === original.id),
              0,
            ),
            lastWritten: original,
            changed: false,
          });
    if (sameScore(next, session.lastWritten)) return;
    if (session.conflictCopyId) {
      const liveCopy = getLibrary().sheetMusic?.find((s) => s.id === session.conflictCopyId);
      if (liveCopy && !sameScore(liveCopy, session.lastWritten)) session.conflictCopyId = uid();
      mutate((lib) => {
        saveScore(lib, next, session.conflictCopyId);
      });
      session.lastWritten = next;
      session.changed = true;
      return;
    }
    const latest = getLibrary().sheetMusic ?? [];
    const live = latest.find((item) => item.id === original.id);
    if (!live || !sameScore(live, session.lastWritten)) {
      const copyId = uid();
      session.conflictCopyId = copyId;
      mutate((lib) => {
        saveScore(lib, next, copyId);
      });
      session.lastWritten = next;
      session.changed = true;
      return;
    }
    mutate((lib) => {
      syncLinkedScore(lib, original.id, next);
    });
    session.lastWritten = next;
    session.changed = true;
  }

  function saveEdit(original: DrumSheet, next: DrumSheet) {
    const targets = linkedTargets(original.id);
    if (targets.places.length > 0) {
      if (sameScore(next, original)) {
        clearShadowCopy();
        return;
      }
      const charts = new Set(targets.places.map((place) => place.chartId)).size;
      askLinked({
        original,
        next,
        title: `Update linked ${charts === 1 ? 'chart' : 'charts'}?`,
        message: linkedSaveMessage(targets, 'library'),
        copyLabel: 'Make a copy',
        updateLabel: targets.places.length === 1 ? 'Update linked' : 'Update all',
        onCopy: (edited) => {
          clearShadowCopy();
          saveCopy(edited);
        },
        onUpdate: (edited) => {
          clearShadowCopy();
          changeScore(original, edited);
        },
        onPageLeaveSave: saveShadowCopy,
        onCancel: clearShadowCopy,
      });
      return;
    }
    autosaveEdit(original, next);
    const session = editSessionRef.current;
    editSessionRef.current = null;
    if (!session) return;
    if (session.conflictCopyId) {
      revealSaved.current = true;
      setQuery('');
      showToast('Score changed elsewhere. Saved a copy.');
      return;
    }
    if (!session.changed || sameScore(next, original)) return;
    revealSaved.current = true;
    keepInView(next);
    const position = session.originalIndex;
    showToast('Score saved', {
      action: {
        label: 'Undo',
        onClick: () => {
          const current = getLibrary().sheetMusic?.find((item) => item.id === original.id);
          if (!current || !sameScore(current, next)) {
            mutate((lib) => saveScore(lib, original));
            setQuery('');
            showToast('Score changed elsewhere. Restored a copy.');
            return;
          }
          mutate((lib) => {
            syncLinkedScore(lib, original.id, original);
            const saved = (lib.sheetMusic ??= []);
            const idx = saved.findIndex((item) => item.id === original.id);
            const latestFolder = saved[idx]?.folder;
            if (idx !== -1) saved.splice(idx, 1);
            saved.splice(position, 0, { ...structuredClone(original), folder: latestFolder });
          });
          setPreviewing((open) => (open?.id === original.id ? original : open));
        },
      },
    });
  }

  function saveCopy(sheet: DrumSheet) {
    revealSaved.current = true;
    mutate((lib) => saveScore(lib, sheet));
    keepInView(sheet);
    showToast('Copy saved');
  }

  /** Drop only the filters that would hide a score just saved. */
  function keepInView(sheet: DrumSheet) {
    if (meter && !signatures(sheet).some((m) => m === meter)) setMeter('');
    const newLength = sheet.bars.length <= 4 ? 'short' : 'long';
    if (length && length !== newLength) setLength('');
    if (!scoreMatches(sheet, query)) setQuery('');
  }

  function scoreActions(sheet: DrumSheet) {
    function duplicateScore() {
      const scores = getLibrary().sheetMusic ?? [];
      const source = scores.find((item) => item.id === sheet.id);
      if (!source || !sameScore(source, sheet)) {
        showToast('Score changed elsewhere. Try again.', { tone: 'notice' });
        return;
      }
      const copy = { ...source, name: scoreCopyName(source, scores) };
      revealSaved.current = true;
      mutate((lib) => saveScore(lib, copy));
      if (currentFolder !== null) setFolder(copy.folder ?? '');
      if (!scoreMatches(copy, query)) setQuery('');
      showToast('Score duplicated');
    }

    return [
      {
        label: 'Share',
        icon: <Share size={17} aria-hidden="true" />,
        opensSheet: true,
        onClick: () => setSharing(sheet),
      },
      {
        label: 'Move to folder',
        icon: <FolderInput size={17} aria-hidden="true" />,
        opensSheet: true,
        onClick: () => {
          setFolderEdit({ score: sheet });
          setDestination(sheet.folder ?? '');
        },
      },
      {
        label: 'Duplicate score',
        icon: <Copy size={17} aria-hidden="true" />,
        onClick: duplicateScore,
      },
      {
        label: 'Delete score',
        icon: <Trash2 size={17} aria-hidden="true" />,
        destructive: true,
        opensSheet: true,
        onClick: () => setDeleting(sheet),
      },
    ];
  }

  // Only an explicit edit or deletion changes this entry. An edit reaches the chart placements
  // linked to it; a deletion leaves them in place.
  function changeScore(original: DrumSheet, replacement?: DrumSheet) {
    // A BroadcastChannel refresh may have arrived while this editor was open.
    const latest = getLibrary().sheetMusic ?? [];
    const position = latest.findIndex((item) => item.id === original.id);
    if (position < 0 || !sameScore(latest[position], original)) {
      if (replacement) {
        revealSaved.current = true;
        mutate((lib) => saveScore(lib, replacement));
        setQuery('');
        showToast('Score changed elsewhere. Saved a copy.');
      } else showToast('Score changed elsewhere. Nothing deleted.', { tone: 'notice' });
      return;
    }
    if (replacement && sameScore(replacement, original)) return;
    if (replacement) revealSaved.current = true;
    let deletedId: string | undefined;
    mutate((lib) => {
      if (replacement) syncLinkedScore(lib, original.id, replacement);
      else deletedId = moveToDeleted(lib, 'score', original.id);
    });
    if (replacement) keepInView(replacement);
    showToast(replacement ? 'Score saved' : 'Moved to Recently deleted', {
      action: {
        label: 'Undo',
        onClick: () => {
          if (deletedId) {
            const id = deletedId;
            mutate((lib) => restoreDeleted(lib, id));
            return;
          }
          const current = getLibrary().sheetMusic?.find((item) => item.id === original.id);
          // A saved edit sheds recovery ordering metadata. Compare the music
          // and title so this alone cannot look like another tab's revision.
          if (replacement ? !current || !sameScore(current, replacement) : current) {
            mutate((lib) => saveScore(lib, original));
            setQuery('');
            showToast('Score changed elsewhere. Restored a copy.');
            return;
          }
          mutate((lib) => {
            syncLinkedScore(lib, original.id, original);
            const saved = (lib.sheetMusic ??= []);
            const current = saved.findIndex((item) => item.id === original.id);
            const latestFolder = saved[current]?.folder;
            if (current !== -1) saved.splice(current, 1);
            saved.splice(position, 0, { ...structuredClone(original), folder: latestFolder });
          });
          setPreviewing((open) => (open?.id === original.id ? original : open));
        },
      },
    });
  }

  return (
    <div className={`setlists-page ${styles.page}`} data-select-scope>
      <CoverWash songs={[]} fallback={[86, 63, 130]} className={`cover-wash ${styles.wash}`} />
      <header className="setlists-heading">
        <div>
          <h1>Sheet Music</h1>
          <p className="muted">
            {pluralize(all.length, 'score')} ·{' '}
            {folders.length ? pluralize(folders.length, 'folder') : 'stored on this device'}
          </p>
        </div>
      </header>
      {folders.length > 0 && (
        <div className={styles.tools}>
          <div ref={folderRail} className={styles.folders} role="group" aria-label="Score folders">
            {[null, ...folders, ''].map((f) => (
              <button
                key={f === null ? 'all' : 'folder-' + f}
                type="button"
                title={f || undefined}
                aria-pressed={currentFolder === f}
                onClick={() => setFolder(f)}
              >
                {f === null ? 'All' : f || 'Unfiled'}
              </button>
            ))}
          </div>
          {currentFolder && (
            <ActionMenu
              label={`Folder options for ${currentFolder}`}
              triggerClassName={styles.tool}
              groups={[
                {
                  items: [
                    {
                      label: 'Rename folder',
                      onClick: () => {
                        setFolderEdit({ name: currentFolder });
                        setDestination(currentFolder);
                      },
                    },
                    {
                      label: 'Delete folder',
                      destructive: true,
                      onClick: () => setDeletingFolder(currentFolder),
                    },
                  ],
                },
              ]}
            />
          )}
        </div>
      )}
      {all.length > 0 && (
        <>
          <div className={styles.tools}>
            <ActionMenu
              label={`Sort scores: ${scoreSort}`}
              trigger={
                <>
                  {scoreSort}
                  <ChevronDown size={14} />
                </>
              }
              triggerClassName={styles.tool}
              placement="bottom-start"
              groups={[
                {
                  items: (['Latest first', 'Name', 'Most bars'] as const).map((label) => ({
                    label,
                    checked: scoreSort === label,
                    onClick: () => setPref('scoreSort', label),
                  })),
                },
              ]}
            />
            <button className={styles.tool} onClick={() => setView(true)}>
              {scorePreview === 0 ? 'Previews off' : previewLabel + ' · ' + scoreScale + '%'}{' '}
              <ChevronDown size={14} />
            </button>
          </div>
          {(meter || length) && (
            <button
              className={styles.tool}
              onClick={() => {
                setMeter('');
                setLength('');
              }}
            >
              {[meter, length === 'short' ? '1–4 bars' : length ? '5+ bars' : '']
                .filter(Boolean)
                .join(' · ')}{' '}
              <X size={14} /> Clear filters
            </button>
          )}
        </>
      )}
      {scores.length > 0 ? (
        <ul ref={list} className={styles.list} aria-label="Scores">
          {scores.map((sheet, index) => (
            <li key={sheet.id}>
              <button
                type="button"
                data-latest={sheet.id === all[0]?.id || undefined}
                className={styles.row}
                aria-label={labels.label(sheet, index)}
                aria-describedby={scorePreview === 0 ? undefined : labels.description(index)}
                onClick={() => setPreviewing(sheet)}
              >
                <span className={styles.head}>
                  <strong className={styles.name}>{scoreName(sheet)}</strong>{' '}
                  <small className={styles.meta}>{scoreMeta(sheet)}</small>
                </span>
                {sheet.folder && !currentFolder && (
                  <small className={styles.folder}>{sheet.folder}</small>
                )}
                {scorePreview !== 0 && (
                  <span className={styles.score}>
                    <DrumScore
                      sheet={preview(sheet)}
                      musicScale={scoreScale / 100}
                      id={labels.description(index)}
                    />
                  </span>
                )}
              </button>
              <ActionMenu
                label={`Options for ${labels.label(sheet, index)}`}
                className={styles.options}
                triggerClassName={styles.tool}
                groups={[{ items: scoreActions(sheet) }]}
              />
            </li>
          ))}
        </ul>
      ) : currentFolder && !all.some((s) => s.folder === currentFolder) ? (
        <EmptyState title="This folder is empty">
          Choose New to write a score here{all.length ? ', or move one from All' : ''}.
        </EmptyState>
      ) : trimmed || all.length ? (
        <EmptyState
          title="No matching scores"
          action={<Button onClick={resetFilters}>Clear filters</Button>}
        >
          Search by name, folder or metre.
        </EmptyState>
      ) : (
        <EmptyState
          icon={<Music size={24} aria-hidden="true" />}
          title="Your sheet music starts here"
          action={
            <Button ref={emptyNewBtnRef} kind="primary" onClick={startNew}>
              <Plus size={16} aria-hidden="true" /> New score
            </Button>
          }
        >
          Write a groove or fill with New below. Music you add to a chart is kept here too.
        </EmptyState>
      )}
      {more}
      <span className="sr-only" role="status">
        {trimmed ? pluralize(total, 'matching score') : ''}
      </span>
      <PillDock
        anchor={<PillMenuButton />}
        idle={
          <>
            <form
              className="pill-search-form pill-vdiv"
              role="search"
              onSubmit={(event) => {
                event.preventDefault();
                if (scores[0]) setPreviewing(scores[0]);
              }}
            >
              <Search size={17} aria-hidden="true" />
              <input
                ref={searchInputRef}
                type="search"
                value={query}
                maxLength={160}
                placeholder="Search scores…"
                aria-label={SEARCH_LABEL}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
                  event.stopPropagation();
                  setQuery('');
                  searchInputRef.current?.blur();
                }}
              />
              {query && (
                <button
                  type="button"
                  className="pill-icon-cell pill-tight"
                  aria-label="Clear search"
                  onClick={() => {
                    setQuery('');
                    focusInPlace(searchInputRef.current);
                  }}
                >
                  <X size={15} aria-hidden="true" />
                </button>
              )}
            </form>
            <PillIconCell
              label="Filters and previews"
              active={!!(meter || length)}
              onClick={() => setView(true)}
            >
              <SlidersHorizontal size={17} />
            </PillIconCell>
            <PillHeroButton
              ref={dockNewBtnRef}
              squeeze
              icon={<Plus size={15} />}
              aria-label="New score"
              onClick={startNew}
            >
              New
            </PillHeroButton>
          </>
        }
      />
      {view && (
        <PillSheet
          title="Filters and previews"
          sheetRef={dialog}
          onClose={() => setView(false)}
          initialFocus=".pill-sheet-dismiss"
          actions={
            <PillActionGroup>
              {(meter || length || trimmed || currentFolder !== null) && (
                <PillHeroButton
                  kind="secondary"
                  icon={<RotateCcw size={14} />}
                  onClick={resetFilters}
                >
                  Clear filters
                </PillHeroButton>
              )}
              <PillHeroButton icon={<Check size={15} />} onClick={() => dialog.current?.close()}>
                Done
              </PillHeroButton>
            </PillActionGroup>
          }
        >
          <div className={`${styles.settings} sheet-scale-slider`}>
            <label>
              Time signature
              <select value={meter} onChange={(e) => setMeter(e.target.value)}>
                <option value="">All</option>
                {METRES.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
            <label>
              Length
              <select value={length} onChange={(e) => setLength(e.target.value)}>
                <option value="">All</option>
                <option value="short">1–4 bars</option>
                <option value="long">5+ bars</option>
              </select>
            </label>
            {scorePreview !== 0 && scores[0] && (
              <div ref={observeSample} className={styles.sample}>
                <DrumScore sheet={preview(scores[0])} musicScale={scoreScale / 100} />
              </div>
            )}
            {scorePreview !== 0 && (
              <label>
                Size · {scoreScale}%
                <input
                  type="range"
                  min={40}
                  max={120}
                  step={5}
                  value={scoreScale}
                  style={{ '--range-fill': `${((scoreScale - 40) / 80) * 100}%` } as CSSProperties}
                  onChange={(e) => setPref('scoreScale', e.target.valueAsNumber)}
                />
              </label>
            )}
            <div>
              <div className={styles.tools}>
                <label htmlFor="preview-bars">Previews</label>
                <strong>{previewLabel}</strong>
              </div>
              <div className={styles.previewRange}>
                <button
                  className={styles.tool}
                  type="button"
                  aria-label="Fewer preview bars"
                  disabled={!previewValue}
                  onClick={() => setPreviewBars(previewValue - 1)}
                >
                  <Minus size={16} aria-hidden="true" />
                </button>
                <input
                  ref={previewSlider}
                  id="preview-bars"
                  style={
                    { '--range-fill': `${(previewValue / previewMax) * 100}%` } as CSSProperties
                  }
                  type="range"
                  min={0}
                  max={previewMax}
                  step={1}
                  value={previewValue}
                  aria-valuetext={previewLabel}
                  onChange={(e) => setPreviewBars(e.target.valueAsNumber)}
                />
                <button
                  className={styles.tool}
                  type="button"
                  aria-label="More preview bars"
                  disabled={previewValue === previewMax}
                  onClick={() => setPreviewBars(previewValue + 1)}
                >
                  <Plus size={16} aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </PillSheet>
      )}
      {folderEdit && (
        <PillSheet
          title={moving ? 'Move to folder' : 'Rename folder'}
          subtitle={moving ? scoreName(moving) : undefined}
          sheetRef={dialog}
          onBeforeDismiss={discardFolder.onBeforeDismiss}
          onClose={() => setFolderEdit(null)}
          initialFocus="input"
          actions={
            <PillHeroButton
              form="score-folder"
              type="submit"
              icon={moving ? <FolderInput size={14} /> : <Check size={15} />}
              disabled={invalidName}
            >
              {moving ? 'Move' : 'Rename'}
            </PillHeroButton>
          }
        >
          <form
            id="score-folder"
            className={styles.settings}
            onSubmit={(e) => {
              e.preventDefault();
              if (!invalidName) dialog.current?.close({ onAfterClose: saveFolder });
            }}
          >
            <input
              aria-label="Folder name"
              aria-invalid={duplicate || undefined}
              aria-describedby={duplicate ? 'folder-error' : undefined}
              maxLength={80}
              value={destination}
              placeholder="New folder name"
              onChange={(e) => setDestination(e.target.value)}
            />
            {duplicate && (
              <small role="alert" className="error-text" id="folder-error">
                That folder name is already in use.
              </small>
            )}
            {moving && (
              <div className={styles.folders}>
                {['', ...folders].map((f) => (
                  <button
                    type="button"
                    key={f}
                    aria-pressed={destination === f}
                    onClick={() => setDestination(f)}
                  >
                    {f || 'Unfiled'}
                  </button>
                ))}
              </div>
            )}
          </form>
        </PillSheet>
      )}
      {discardFolder.prompt}
      {deletingFolder && (
        <PillSheet
          title="Delete folder?"
          closeLabel="Cancel"
          initialFocus=".pill-sheet-dismiss"
          sheetRef={confirmation}
          onClose={() => setDeletingFolder(null)}
          actions={
            <PillHeroButton
              kind="danger"
              icon={<Trash2 size={14} />}
              onClick={() =>
                confirmation.current?.close({ onAfterClose: () => deleteFolder(deletingFolder) })
              }
            >
              Delete folder
            </PillHeroButton>
          }
        >
          <p className={styles.warning}>
            Move “{deletingFolder}”
            {deletingCount ? ' and its ' + pluralize(deletingCount, 'score') : ''} to Recently
            deleted? You can restore the folder{deletingCount ? ' and its contents' : ''} at any
            time. Chart and setlist copies stay in place.
          </p>
        </PillSheet>
      )}
      {creating && (
        <DrumEditor
          initial={creating}
          mode="new"
          onSave={saveNew}
          onAutosave={autosaveNew}
          onDiscard={discardNew}
          onClose={() => setCreating(null)}
        />
      )}
      {deleting && (
        <PillSheet
          title="Delete score?"
          closeLabel="Cancel"
          initialFocus=".pill-sheet-dismiss"
          sheetRef={confirmation}
          onClose={() => setDeleting(null)}
          actions={
            <PillHeroButton
              kind="danger"
              icon={<Trash2 size={14} />}
              onClick={() =>
                confirmation.current?.close({ onAfterClose: () => changeScore(deleting) })
              }
            >
              Delete score
            </PillHeroButton>
          }
        >
          <p className={styles.warning}>
            Remove “{scoreName(deleting)}” from Sheet Music? Chart and setlist copies stay in place.
            Restore it from Menu → Recently deleted at any time on this device.
          </p>
        </PillSheet>
      )}
      {sharing && (
        <Suspense fallback={null}>
          <ShareSheet target={{ kind: 'score', sheet: sharing }} onClose={() => setSharing(null)} />
        </Suspense>
      )}
      {previewing && (
        <DrumPreview
          sheet={previewing}
          linkedEdit={linkedTargets(previewing.id).places.length > 0}
          onClose={() => setPreviewing(null)}
          onEditStart={() => startEditSession(previewing)}
          onEdit={(sheet) => saveEdit(previewing, sheet)}
          onAutosave={(sheet) => autosaveEdit(previewing, sheet)}
          onPageLeaveSave={saveShadowCopy}
          onCancel={clearShadowCopy}
          libraryActions={scoreActions(previewing)}
          usedIn={linkedTargets(previewing.id).places}
        />
      )}
      {linkedPrompt}
    </div>
  );
}
