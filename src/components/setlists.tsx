'use client';

import { useAppRouter as useRouter } from '@/lib/navigation';
import { Suspense, useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { ArrowUpDown, Copy, Download, ListMusic, Pencil, Plus, Trash2 } from 'lucide-react';
import { now, uid, type Setlist } from '@/lib/model-core';
import { downloadProjectBackup } from '@/lib/backup';
import { pluralize } from '@/lib/format';
import { sortCollection } from '@/lib/collection-sort';
import { lazyView } from '@/lib/lazy-view';
import { ActionMenu } from './action-menu';
import { useCollectionSort } from './collection-sort';
import { useToast } from './toast';
import { useWorkspace } from './workspace';
import { EmptyState, Field, ListBadge, PillSheet, SurfaceItem, type PillSheetHandle } from './ui';
import { PillDock, PillHeroButton, PillIconCell, PillSortStrip, sortLongLabel } from './pill-dock';
import { PillMenuButton } from './shell';
import { FIND_SONG } from '@/lib/new-chart-events';
import { PillSearchBar, usePillSearch } from './song-search';

const DeleteItemDialog = lazyView(() => import('./delete-item').then((m) => m.DeleteItemDialog));

export function SetlistsView() {
  const { library, mutate } = useWorkspace();
  const { showToast } = useToast();
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState<Setlist | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deleting, setDeleting] = useState<string | null>(null);
  const [panel, setPanel] = useState<'idle' | 'sort'>('idle');
  const heading = useRef<HTMLHeadingElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const createFormId = useId();
  const renameFormId = useId();
  const renameSheetRef = useRef<PillSheetHandle>(null);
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
      searchInputRef.current?.focus({ preventScroll: true });
    };
    window.addEventListener(FIND_SONG, open);
    return () => window.removeEventListener(FIND_SONG, open);
  }, []);

  function closeCreate() {
    setCreating(false);
    setName('');
  }

  function create() {
    if (!name.trim()) return;
    const setlist: Setlist = {
      id: uid(),
      name: name.trim(),
      notes: '',
      updatedAt: now(),
      entries: [],
    };
    mutate((lib) => lib.setlists.unshift(setlist));
    closeCreate();
    router.push(`/setlists/${setlist.id}`);
  }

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
          <ul className="surface-list">
            {sortedSetlists.map((s) => (
              <li key={s.id} className="surface-row">
                <SurfaceItem
                  href={`/setlists/${s.id}`}
                  title={s.name}
                  meta={`${pluralize(s.entries.length, 'song')} · Edited ${new Date(s.updatedAt).toLocaleDateString()}`}
                  icon={<ListBadge name={s.name} />}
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
                          label: 'Duplicate setlist',
                          icon: <Copy size={16} aria-hidden="true" />,
                          onClick: () => duplicateSetlist(s),
                        },
                        {
                          label: 'Download backup',
                          icon: <Download size={16} aria-hidden="true" />,
                          onClick: () => {
                            downloadProjectBackup(library, s.name, { setlistId: s.id });
                            showToast('Setlist backup downloaded');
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
            <PillHeroButton onClick={() => setCreating(true)}>
              <Plus size={15} aria-hidden="true" />
              New setlist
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
            onDeleted={() => {
              setDeleting(null);
              showToast('Setlist deleted');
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
      {creating && (
        <PillSheet
          title="New setlist"
          subtitle="Give your next gig or rehearsal a running order."
          onClose={closeCreate}
          closeLabel="Cancel"
          initialFocus="input"
          actions={
            <>
              <span className="pill-sheet-context">New setlist</span>
              <PillHeroButton type="submit" form={createFormId} disabled={!name.trim()}>
                Create setlist
              </PillHeroButton>
            </>
          }
        >
          <form
            id={createFormId}
            onSubmit={(e) => {
              e.preventDefault();
              create();
            }}
          >
            <Field label="Setlist name">
              <input
                required
                maxLength={300}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Friday night"
              />
            </Field>
          </form>
        </PillSheet>
      )}
    </div>
  );
}
