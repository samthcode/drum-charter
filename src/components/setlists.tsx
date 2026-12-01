'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Copy, Download, ListMusic, Pencil, Plus, Trash2 } from 'lucide-react';
import { now, uid, type Setlist } from '@/lib/model';
import { downloadLibraryBackup, downloadProjectBackup } from '@/lib/backup';
import { pluralize } from '@/lib/format';
import { sortCollection } from '@/lib/collection-sort';
import { ActionMenu } from './action-menu';
import { CollectionSortControl, useCollectionSort } from './collection-sort';
import { DeleteItemDialog } from './delete-item';
import { useToast } from './toast';
import { useVisualViewport } from './use-visual-viewport';
import { useWorkspace } from './workspace';
import { Button, EmptyState, Field, IconButton, ListBadge, Modal, SurfaceItem } from './ui';
import { SongSearch } from './song-search';
export { SetlistView } from './setlist-detail';

export function SetlistsView() {
  const { library, mutate } = useWorkspace();
  const { showToast } = useToast();
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [renaming, setRenaming] = useState<Setlist | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [deleting, setDeleting] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const page = useRef<HTMLDivElement>(null);
  useVisualViewport(page);
  const [order, setOrder] = useCollectionSort('setlists', 'edited-desc');
  const sortedSetlists = sortCollection(library.setlists, order, (setlist) => ({
    name: setlist.name,
    updatedAt: setlist.updatedAt,
  }));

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
    <div ref={page} className="setlists-page" data-select-scope>
      <div className="setlists-heading">
        <div>
          <h1 ref={heading} tabIndex={-1}>
            Setlists
          </h1>
          <p className="muted">
            {pluralize(library.setlists.length, 'setlist')} · stored on this device
          </p>
        </div>
        <div className="button-row">
          {library.setlists.length > 1 && (
            <CollectionSortControl noun="setlists" value={order} onChange={setOrder} />
          )}
          <IconButton
            label="Back up library"
            onClick={() => {
              downloadLibraryBackup(library);
              showToast('Library backup downloaded');
            }}
          >
            <Download size={18} aria-hidden="true" />
          </IconButton>
          {library.setlists.length > 0 && (
            <Button onClick={() => setCreating(true)}>
              <Plus size={16} aria-hidden="true" /> New setlist
            </Button>
          )}
        </div>
      </div>
      {library.setlists.length === 0 ? (
        <EmptyState
          icon={<ListMusic size={24} aria-hidden="true" />}
          title="Build your first set"
          action={
            <Button kind="primary" onClick={() => setCreating(true)}>
              <Plus size={16} aria-hidden="true" />
              New setlist
            </Button>
          }
        >
          Arrange songs in performance order, add transition notes, and export the whole set.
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
      <SongSearch prioritizeSetlists />
      {deleting && (
        <DeleteItemDialog
          target={{ kind: 'setlist', id: deleting }}
          onClose={() => setDeleting(null)}
          onDeleted={() => {
            setDeleting(null);
            showToast('Setlist deleted');
            requestAnimationFrame(() => heading.current?.focus());
          }}
        />
      )}
      {renaming && (
        <Modal title="Rename setlist" onClose={() => setRenaming(null)} initialFocus="input">
          <form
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
              setRenaming(null);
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
            <div className="button-row end">
              <Button onClick={() => setRenaming(null)}>Cancel</Button>
              <Button type="submit" kind="primary" disabled={!renameDraft.trim()}>
                Save
              </Button>
            </div>
          </form>
        </Modal>
      )}
      {creating && (
        <Modal title="New setlist" onClose={closeCreate} initialFocus="input">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              create();
            }}
          >
            <p className="muted">Give your next gig or rehearsal a running order.</p>
            <Field label="Setlist name">
              <input
                required
                maxLength={300}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Friday night"
              />
            </Field>
            <div className="button-row end">
              <Button onClick={closeCreate}>Cancel</Button>
              <Button type="submit" kind="primary" disabled={!name.trim()}>
                Create setlist
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
