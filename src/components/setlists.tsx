'use client';

import { Suspense, useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import {
  ArrowUpDown,
  Copy,
  Download,
  ListMusic,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Trash2,
} from 'lucide-react';
import { now, uid, type Setlist } from '@/lib/model-core';
import { downloadProjectBackup } from '@/lib/backup';
import { dayLabel } from '@/lib/dates';
import { pluralize } from '@/lib/format';
import { sortCollection } from '@/lib/collection-sort';
import { lazyView } from '@/lib/lazy-view';
import { ActionMenu } from './action-menu';
import { useCollectionSort } from './collection-sort';
import { useToast } from './toast';
import { useBackupCheck } from './use-backup-check';
import { usePinToHome } from './use-pin-to-home';
import { useWorkspace } from './workspace';
import { useDiscardGuard } from './discard-guard';
import { EmptyState, Field, PillSheet, SurfaceItem, type PillSheetHandle } from './ui';
import { NewSetlistSheet } from './new-setlist-sheet';
import { CoverStack } from './song-art';
import { CoverWash } from './cover-wash';
import { setlistCoverSongs, setlistsWashSongs } from '@/lib/setlists';
import { PillDock, PillHeroButton, PillIconCell, PillSortStrip, sortLongLabel } from './pill-dock';
import { PillMenuButton } from './shell';
import { FIND_SONG } from '@/lib/new-chart-events';
import { PillSearchBar, usePillSearch } from './song-search';
import { focusInPlace } from './use-visual-viewport';

const DeleteItemDialog = lazyView(() => import('./delete-item').then((m) => m.DeleteItemDialog));

export function SetlistsView() {
  const { library, mutate } = useWorkspace();
  const { showToast } = useToast();
  const { reportBackup } = useBackupCheck();
  const { pinnedId, togglePinned } = usePinToHome();
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<Setlist | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deleting, setDeleting] = useState<string | null>(null);
  const [panel, setPanel] = useState<'idle' | 'sort'>('idle');
  const heading = useRef<HTMLHeadingElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const renameFormId = useId();
  const renameSheetRef = useRef<PillSheetHandle>(null);
  const discardRename = useDiscardGuard({
    dirty: Boolean(renaming) && renameDraft.trim() !== renaming?.name,
    sheet: renameSheetRef,
    what: 'The new name will be lost.',
  });
  const [order, setOrder] = useCollectionSort('setlists', 'edited-desc');
  const sortedSetlists = sortCollection(library.setlists, order, (setlist) => ({
    name: setlist.name,
    updatedAt: setlist.updatedAt,
  }));
  const search = usePillSearch({
    prioritizeSetlists: true,
    active: panel === 'idle',
  });

  useEffect(() => {
    const open = () => {
      flushSync(() => setPanel('idle'));
      focusInPlace(searchInputRef.current);
    };
    window.addEventListener(FIND_SONG, open);
    return () => window.removeEventListener(FIND_SONG, open);
  }, []);

  function duplicateSetlist(source: Setlist) {
    const copy: Setlist = {
      id: uid(),
      name: `${source.name} copy`.slice(0, 300),
      notes: source.notes,
      updatedAt: now(),
      entries: source.entries.map((entry) => ({ ...entry, id: uid() })),
    };
    mutate((lib) => lib.setlists.unshift(copy));
    showToast(`Copied "${source.name}"`);
  }

  return (
    <div className="setlists-page" data-select-scope>
      <CoverWash songs={setlistsWashSongs(library, sortedSetlists)} />
      <header className="setlists-heading">
        <div>
          <h1 ref={heading} tabIndex={-1}>
            Setlists
          </h1>
          <p className="muted">
            {pluralize(library.setlists.length, 'setlist')} · stored on this device
          </p>
        </div>
      </header>
      {library.setlists.length === 0 ? (
        <EmptyState icon={<ListMusic size={24} aria-hidden="true" />} title="Build your first set">
          Arrange songs in performance order, add transition notes, and export the whole set. Use
          New setlist below to start.
        </EmptyState>
      ) : (
        <section aria-labelledby="saved-setlists">
          <div className="section-head">
            <h2 id="saved-setlists">
              Saved setlists <span>{library.setlists.length}</span>
            </h2>
          </div>
          <ul className="surface-list setlist-cover-list">
            {sortedSetlists.map((s) => (
              <li key={s.id} className="surface-row">
                <SurfaceItem
                  href={`/setlists/${s.id}`}
                  title={s.name}
                  // Non-breaking spaces keep the count and the date whole when the line wraps,
                  // and carry the separator down with the date.
                  meta={`${s.id === pinnedId ? 'Pinned ·\u00a0' : ''}${pluralize(s.entries.length, 'song').replace(' ', '\u00a0')} ·\u00a0Edited\u00a0${dayLabel(s.updatedAt).replace(' ', '\u00a0')}`}
                  icon={<CoverStack songs={setlistCoverSongs(library, s)} />}
                  chip={
                    s.id === pinnedId ? (
                      <Pin className="setlist-pinned-mark" size={15} aria-hidden="true" />
                    ) : undefined
                  }
                />
                <ActionMenu
                  label={`Manage ${s.name}`}
                  groups={[
                    {
                      items: [
                        {
                          label: 'Rename',
                          icon: <Pencil size={16} aria-hidden="true" />,
                          onClick: () => {
                            setRenameDraft(s.name);
                            setRenaming(s);
                          },
                        },
                        {
                          label: s.id === pinnedId ? 'Unpin from Home' : 'Pin to Home',
                          icon:
                            s.id === pinnedId ? (
                              <PinOff size={16} aria-hidden="true" />
                            ) : (
                              <Pin size={16} aria-hidden="true" />
                            ),
                          onClick: () => togglePinned(s.id),
                        },
                        {
                          label: 'Duplicate setlist',
                          icon: <Copy size={16} aria-hidden="true" />,
                          onClick: () => duplicateSetlist(s),
                        },
                        {
                          label: 'Download backup',
                          icon: <Download size={16} aria-hidden="true" />,
                          onClick: () => {
                            void reportBackup(
                              downloadProjectBackup(library, s.name, {
                                setlistId: s.id,
                              }),
                              'Setlist backup downloaded',
                            );
                          },
                        },
                        {
                          label: 'Delete setlist',
                          icon: <Trash2 size={16} aria-hidden="true" />,
                          destructive: true,
                          onClick: () => setDeleting(s.id),
                        },
                      ],
                    },
                  ]}
                />
              </li>
            ))}
          </ul>
        </section>
      )}
      <PillDock
        above={search.results}
        anchor={<PillMenuButton />}
        activePanel={panel}
        onClosePanel={() => setPanel('idle')}
        backLabel="Close sort"
        idle={
          <>
            <PillSearchBar
              search={search}
              inputRef={searchInputRef}
              divided={library.setlists.length > 1}
              onEscape={() => {
                search.clear();
                searchInputRef.current?.blur();
              }}
            />
            {library.setlists.length > 1 && (
              <PillIconCell
                label={`Sort setlists: ${sortLongLabel(order)}`}
                divided={false}
                tight
                onClick={() => setPanel('sort')}
              >
                <ArrowUpDown size={16} aria-hidden="true" />
              </PillIconCell>
            )}
            <PillHeroButton
              className="pill-hero-squeeze"
              aria-label="New setlist"
              onClick={() => setCreating(true)}
            >
              <Plus size={15} aria-hidden="true" />
              <span className="pill-hero-words">New setlist</span>
            </PillHeroButton>
          </>
        }
        panels={[
          {
            id: 'sort',
            content: (
              <PillSortStrip
                noun="setlists"
                value={order}
                onChange={setOrder}
                onDone={() => setPanel('idle')}
              />
            ),
          },
        ]}
      />
      {deleting && (
        <Suspense fallback={null}>
          <DeleteItemDialog
            target={{ kind: 'setlist', id: deleting }}
            onClose={() => setDeleting(null)}
            onDeleted={(undo) => {
              setDeleting(null);
              showToast('Moved to Recently deleted', { action: { label: 'Undo', onClick: undo } });
              requestAnimationFrame(() => heading.current?.focus());
            }}
          />
        </Suspense>
      )}
      {renaming && (
        <PillSheet
          sheetRef={renameSheetRef}
          title="Rename setlist"
          onClose={() => setRenaming(null)}
          onBeforeDismiss={discardRename.onBeforeDismiss}
          closeLabel="Cancel"
          initialFocus="input"
          actions={
            <>
              <span className="pill-sheet-context">{renaming.name}</span>
              <PillHeroButton type="submit" form={renameFormId} disabled={!renameDraft.trim()}>
                Save
              </PillHeroButton>
            </>
          }
        >
          <form
            id={renameFormId}
            onSubmit={(e) => {
              e.preventDefault();
              const next = renameDraft.trim();
              if (!next) return;
              mutate((lib) => {
                const target = lib.setlists.find((item) => item.id === renaming.id);
                if (target) {
                  target.name = next;
                  target.updatedAt = now();
                }
              });
              renameSheetRef.current?.close({ bump: true });
              showToast('Setlist renamed');
            }}
          >
            <Field label="Setlist name">
              <input
                required
                maxLength={300}
                value={renameDraft}
                onFocus={(event) => event.currentTarget.select()}
                onChange={(e) => setRenameDraft(e.target.value)}
              />
            </Field>
          </form>
        </PillSheet>
      )}
      {discardRename.prompt}
      {creating && <NewSetlistSheet onClose={() => setCreating(false)} />}
    </div>
  );
}
