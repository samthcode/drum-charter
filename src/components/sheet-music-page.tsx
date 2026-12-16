'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { Music, Plus, Search, X, SlidersHorizontal, FolderInput, ChevronDown } from 'lucide-react';
import { pluralize } from '@/lib/format';
import { DrumEditor } from './drum-editor';
import { DrumPreview } from './sheet-music';
import {
  scoreName,
  scoreRange,
  METRES,
  scoreMeta,
  scoreMatches,
  newDrumSheet,
  saveMusic,
  sameScore,
  type DrumSheet,
} from '@/lib/drums';
import { useScoreList, useScoreLabels } from './score-list';
import { DrumScore } from './drum-stave';
import { CoverWash } from './cover-wash';
import { usePreferences } from './preferences';
import { moveToDeleted, restoreDeleted } from '@/lib/recently-deleted';
import { ActionMenu } from './action-menu';
import { PillDock, PillHeroButton, PillIconCell } from './pill-dock';
import { PillMenuButton } from './shell';
import { useToast } from './toast';
import { Button, EmptyState, PillSheet, type PillSheetHandle } from './ui';
import { useWorkspace } from './workspace';
import styles from './sheet-music-page.module.css';

const SEARCH_LABEL = 'Search sheet music';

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
  const [previewing, setPreviewing] = useState<DrumSheet | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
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
  const [moving, setMoving] = useState<DrumSheet | null>(null);
  const [destination, setDestination] = useState('');
  const dialog = useRef<PillSheetHandle>(null);
  const folders = [...new Set(all.flatMap((s) => (s.folder ? [s.folder] : [])))].sort((a, b) =>
    a.localeCompare(b),
  );
  const currentFolder = folder && !folders.includes(folder) ? null : folder;
  const filtered = all.filter(
    (s) =>
      (currentFolder === null || (s.folder ?? '') === currentFolder) &&
      (!meter || (s.meters ?? [s.meter]).some((m) => m === meter)) &&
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
  function move(sheet: DrumSheet) {
    setMoving(sheet);
    setDestination(sheet.folder ?? '');
  }
  function saveFolder() {
    if (!moving) return;
    const name = destination.trim();
    mutate((lib) => {
      const item = lib.sheetMusic?.find((s) => s.id === moving.id);
      if (!item) return;
      if (name) item.folder = name;
      else delete item.folder;
    });
    setFolder(name || null);
    setQuery('');
    showToast(name ? 'Score moved to ' + name : 'Score removed from folder');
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

  function startNew() {
    setCreating(newDrumSheet('4/4'));
  }

  function saveNew(sheet: DrumSheet) {
    revealSaved.current = true;
    mutate((lib) => saveMusic(lib, { ...sheet, folder: currentFolder || undefined }));
    setLength('');
    setMeter('');
    setQuery('');
    showToast('Score saved');
  }

  // Only an explicit library edit or deletion changes this entry. Neither touches chart copies.
  function changeScore(original: DrumSheet, replacement?: DrumSheet) {
    // A BroadcastChannel refresh may have arrived while this editor was open.
    const latest = getLibrary().sheetMusic ?? [];
    const position = latest.findIndex((item) => item.id === original.id);
    if (position < 0 || !sameScore(latest[position], original)) {
      if (replacement) {
        revealSaved.current = true;
        mutate((lib) => saveMusic(lib, replacement));
        setQuery('');
        showToast('Score changed elsewhere. Saved a copy.');
      } else showToast('Score changed elsewhere. Nothing deleted.', { tone: 'notice' });
      return;
    }
    if (replacement && sameScore(replacement, original)) return;
    if (replacement) {
      revealSaved.current = true;
      if (meter && !(replacement.meters ?? [replacement.meter]).some((m) => m === meter))
        setMeter('');
      const newLength = replacement.bars.length <= 4 ? 'short' : 'long';
      if (length && length !== newLength) setLength('');
    }
    let deletedId: string | undefined;
    mutate((lib) => {
      if (replacement) saveMusic(lib, replacement, original.id);
      else deletedId = moveToDeleted(lib, 'score', original.id);
    });
    if (replacement && !scoreMatches(replacement, query)) setQuery('');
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
            mutate((lib) => saveMusic(lib, original));
            setQuery('');
            showToast('Score changed elsewhere. Restored a copy.');
            return;
          }
          mutate((lib) => {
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
      {all.length > 0 && (
        <>
          {folders.length > 0 && (
            <div className={styles.folders} role="group" aria-label="Score folders">
              {[null, ...folders, ''].map((f) => (
                <button
                  key={f === null ? 'all' : 'folder-' + f}
                  type="button"
                  aria-pressed={currentFolder === f}
                  onClick={() => setFolder(f)}
                >
                  {f === null ? 'All' : f || 'Unfiled'}
                </button>
              ))}
            </div>
          )}
          <div className={styles.tools}>
            <ActionMenu
              label="Sort scores"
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
              {scorePreview === 'Off' ? 'Previews off' : scorePreview + ' · ' + scoreScale + '%'}{' '}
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
                aria-describedby={scorePreview === 'Off' ? undefined : labels.description(index)}
                onClick={() => setPreviewing(sheet)}
              >
                <span className={styles.head}>
                  <strong className={styles.name}>{scoreName(sheet)}</strong>{' '}
                  <small className={styles.meta}>{scoreMeta(sheet)}</small>
                </span>
                {sheet.folder && !currentFolder && (
                  <small className={styles.folder}>{sheet.folder}</small>
                )}
                {scorePreview !== 'Off' && (
                  <span className={styles.score}>
                    <DrumScore
                      sheet={scorePreview === 'One bar' ? scoreRange(sheet, 0, 1) : sheet}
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
                groups={[
                  {
                    items: [
                      {
                        label: 'Move to folder',
                        icon: <FolderInput size={16} />,
                        onClick: () => move(sheet),
                      },
                      {
                        label: 'Delete score',
                        destructive: true,
                        onClick: () => setDeleting(sheet),
                      },
                    ],
                  },
                ]}
              />
            </li>
          ))}
        </ul>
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
            <Button kind="primary" onClick={startNew}>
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
                  if (event.key !== 'Escape') return;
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
                    searchInputRef.current?.focus();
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
            <PillHeroButton className="pill-hero-squeeze" aria-label="New score" onClick={startNew}>
              <Plus size={15} aria-hidden="true" />
              <span className="pill-hero-words">New</span>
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
            <>
              <button className={styles.tool} onClick={resetFilters}>
                Clear filters
              </button>
              <PillHeroButton onClick={() => dialog.current?.close()}>Done</PillHeroButton>
            </>
          }
        >
          <div className={styles.settings}>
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
            <label>
              Previews
              <select
                value={scorePreview}
                onChange={(e) => setPref('scorePreview', e.target.value as typeof scorePreview)}
              >
                {['Full', 'One bar', 'Off'].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </label>
            {scorePreview !== 'Off' && (
              <label>
                Size · {scoreScale}%
                <input
                  type="range"
                  min={40}
                  max={120}
                  step={5}
                  value={scoreScale}
                  onChange={(e) => setPref('scoreScale', e.target.valueAsNumber)}
                />
              </label>
            )}
            {scorePreview !== 'Off' && scores[0] && (
              <DrumScore sheet={scoreRange(scores[0], 0, 1)} musicScale={scoreScale / 100} />
            )}
          </div>
        </PillSheet>
      )}
      {moving && (
        <PillSheet
          title="Move to folder"
          subtitle={scoreName(moving)}
          sheetRef={dialog}
          onClose={() => setMoving(null)}
          initialFocus="input"
          actions={
            <PillHeroButton form="move-score" type="submit">
              Move
            </PillHeroButton>
          }
        >
          <form
            id="move-score"
            className={styles.settings}
            onSubmit={(e) => {
              e.preventDefault();
              dialog.current?.close({ onAfterClose: saveFolder });
            }}
          >
            <input
              aria-label="Folder name"
              maxLength={80}
              value={destination}
              placeholder="New folder name"
              onChange={(e) => setDestination(e.target.value)}
            />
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
          </form>
        </PillSheet>
      )}
      {creating && (
        <DrumEditor initial={creating} onSave={saveNew} onClose={() => setCreating(null)} />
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
      {previewing && (
        <DrumPreview
          sheet={previewing}
          onClose={() => setPreviewing(null)}
          onEdit={(sheet) => changeScore(previewing, sheet)}
          onDelete={() => setDeleting(previewing)}
        />
      )}
    </div>
  );
}
