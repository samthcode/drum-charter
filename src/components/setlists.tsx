'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Download, ListMusic, Plus, Trash2 } from 'lucide-react';
import { now, uid, type Setlist } from '@/lib/model';
import { createBackup, downloadFile, fileSlug } from '@/lib/storage';
import { sortCollection } from '@/lib/collection-sort';
import { CollectionSortControl, useCollectionSort } from './collection-sort';
import { useWorkspace } from './workspace';
import { Button, EmptyState, Field, IconButton, Modal, SurfaceItem } from './ui';
import { SongSearch } from './song-search';
export { SetlistView } from './setlist-detail';

export function SetlistsView() {
  const { library, mutate } = useWorkspace();
  const router = useRouter();
  const [creating, setCreating] = useState(false),
    [name, setName] = useState(''),
    [deleting, setDeleting] = useState<Setlist | null>(null),
    [notice, setNotice] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const [order, setOrder] = useCollectionSort('setlists', 'edited-desc');
  const sortedSetlists = sortCollection(library.setlists, order, (setlist) => ({
    name: setlist.name,
    updatedAt: setlist.updatedAt,
  }));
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
    router.push(`/setlists/${setlist.id}`);
  }
  return (
    <div className="setlists-page" data-select-scope>
      <div className="setlists-heading">
        <div>
          <h1 ref={heading} tabIndex={-1}>
            Setlists
          </h1>
          <p className="muted">
            {library.setlists.length} {library.setlists.length === 1 ? 'setlist' : 'setlists'} ·
            stored on this device
          </p>
        </div>
        <div className="button-row">
          <IconButton
            label="Back up library"
            onClick={() =>
              downloadFile(
                'drumcharter-library.json',
                JSON.stringify(createBackup(library), null, 2),
                'application/json',
              )
            }
          >
            <Download size={18} />
          </IconButton>
          {library.setlists.length > 0 && (
            <Button onClick={() => setCreating(true)}>
              <Plus size={17} /> New setlist
            </Button>
          )}
        </div>
      </div>
      {notice && (
        <p role="status" className="notice">
          {notice}
        </p>
      )}
      {library.setlists.length === 0 ? (
        <EmptyState
          icon={<ListMusic size={30} />}
          title="Build your first set"
          action={
            <Button kind="primary" onClick={() => setCreating(true)}>
              <Plus size={16} />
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
            {library.setlists.length > 1 && (
              <CollectionSortControl noun="setlists" value={order} onChange={setOrder} />
            )}
          </div>
          <ul className="surface-list">
            {sortedSetlists.map((s) => (
              <li key={s.id} className="surface-row">
                <SurfaceItem
                  href={`/setlists/${s.id}`}
                  title={s.name}
                  meta={`${s.entries.length} ${s.entries.length === 1 ? 'song' : 'songs'} · Edited ${new Date(s.updatedAt).toLocaleDateString()}`}
                  icon={
                    <span className="surface-badge" aria-hidden="true">
                      <ListMusic size={18} />
                    </span>
                  }
                />
                <IconButton label={`Delete setlist ${s.name}`} onClick={() => setDeleting(s)}>
                  <Trash2 size={16} />
                </IconButton>
              </li>
            ))}
          </ul>
        </section>
      )}
      <SongSearch prioritizeSetlists />
      {deleting && (
        <Modal
          title="Delete setlist?"
          className="setlist-delete-dialog"
          initialFocus="[data-delete-cancel]"
          onClose={() => setDeleting(null)}
        >
          <p>
            Delete <strong>{deleting.name}</strong>?
          </p>
          <p className="muted">Its songs, charts, and saved versions will stay in your library.</p>
          <Button
            kind="ghost"
            className="setlist-delete-backup"
            onClick={() =>
              downloadFile(
                `${fileSlug(deleting.name)}-project.json`,
                JSON.stringify(createBackup(library, undefined, deleting.id), null, 2),
                'application/json',
              )
            }
          >
            <Download size={15} /> Download setlist backup
          </Button>
          <div className="button-row end">
            <Button data-delete-cancel onClick={() => setDeleting(null)}>
              Cancel
            </Button>
            <Button
              kind="danger"
              onClick={() => {
                mutate((lib) => {
                  lib.setlists = lib.setlists.filter((item) => item.id !== deleting.id);
                });
                setDeleting(null);
                setNotice('Setlist deleted. Songs, charts, and saved versions were kept.');
                requestAnimationFrame(() => heading.current?.focus());
              }}
            >
              Delete setlist
            </Button>
          </div>
        </Modal>
      )}
      {creating && (
        <Modal title="New setlist" onClose={() => setCreating(false)} initialFocus="input">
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
              <Button onClick={() => setCreating(false)}>Cancel</Button>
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
