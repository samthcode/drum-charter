'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { Music, Plus, Search, X } from 'lucide-react';
import { pluralize } from '@/lib/format';
import { DrumEditor } from './drum-editor';
import { DrumPreview } from './sheet-music';
import {
  scoreName,
  scoreMeta,
  scoreMatches,
  newDrumSheet,
  saveMusic,
  sameScore,
  type DrumSheet,
} from '@/lib/drums';
import { useScoreList, useScoreLabels } from './score-list';
import { DrumScore } from './drum-stave';
import { PillDock, PillHeroButton } from './pill-dock';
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
  const { visible: scores, total, more } = useScoreList(all, trimmed);
  const labels = useScoreLabels(all);
  const firstScore = useRef<HTMLButtonElement>(null);
  const revealSaved = useRef(false);
  useLayoutEffect(() => {
    if (!revealSaved.current || creating || previewing || !firstScore.current) return;
    revealSaved.current = false;
    firstScore.current.focus({ preventScroll: true });
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [library.sheetMusic, creating, previewing]);

  function startNew() {
    setCreating(newDrumSheet('4/4'));
  }

  function saveNew(sheet: DrumSheet) {
    revealSaved.current = true;
    mutate((lib) => saveMusic(lib, sheet));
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
    if (replacement) revealSaved.current = true;
    mutate((lib) => {
      if (replacement) saveMusic(lib, replacement, original.id);
      else lib.sheetMusic = lib.sheetMusic?.filter((item) => item.id !== original.id);
    });
    if (replacement && !scoreMatches(replacement, query)) setQuery('');
    showToast(replacement ? 'Score saved' : 'Score deleted', {
      action: {
        label: 'Undo',
        onClick: () => {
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
            if (current !== -1) saved.splice(current, 1);
            saved.splice(position, 0, structuredClone(original));
          });
          setPreviewing((open) => (open?.id === original.id ? original : open));
        },
      },
    });
  }

  return (
    <div className={`setlists-page ${styles.page}`} data-select-scope>
      <header className="setlists-heading">
        <div>
          <h1>Sheet Music</h1>
          <p className="muted">{pluralize(all.length, 'score')} · stored on this device</p>
        </div>
      </header>
      {scores.length > 0 ? (
        <ul className={styles.list} aria-label="Scores">
          {scores.map((sheet, index) => (
            <li key={sheet.id}>
              <button
                type="button"
                ref={index === 0 ? firstScore : undefined}
                className={styles.row}
                aria-label={labels.label(sheet, index)}
                aria-describedby={labels.description(index)}
                onClick={() => setPreviewing(sheet)}
              >
                <span className={styles.head}>
                  <strong className={styles.name}>{scoreName(sheet)}</strong>{' '}
                  <small className={styles.meta}>{scoreMeta(sheet)}</small>
                </span>
                <span className={styles.score}>
                  <DrumScore sheet={sheet} id={labels.description(index)} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : trimmed ? (
        <EmptyState title="No matching scores">Search by name or metre, such as 6/8.</EmptyState>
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
            <PillHeroButton className="pill-hero-squeeze" aria-label="New score" onClick={startNew}>
              <Plus size={15} aria-hidden="true" />
              <span className="pill-hero-words">New</span>
            </PillHeroButton>
          </>
        }
      />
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
            Removing them later will save the music here again.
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
