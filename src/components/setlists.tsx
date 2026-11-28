'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { Download, ListMusic, Plus, Search, Trash2 } from 'lucide-react';
import { now, uid, type Setlist } from '@/lib/model';
import { createBackup, downloadFile, fileSlug } from '@/lib/storage';
import { useWorkspace } from './workspace';
import { Button, EmptyState, Field, Modal, SurfaceItem } from './ui';
export { SetlistView } from './setlist-detail';

export function SetlistsView() {
  const { library, mutate } = useWorkspace();
  const router = useRouter();
  const [creating, setCreating] = useState(false),
    [name, setName] = useState(''),
    [query, setQuery] = useState(''),
    [deleting, setDeleting] = useState<Setlist | null>(null),
    [notice, setNotice] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const visible = library.setlists.filter((item) =>
    item.name.toLowerCase().includes(query.toLowerCase()),
  );
  function create() {
    const setlist: Setlist = {
      id: uid(),
      name: name.trim() || 'Untitled setlist',
      notes: '',
      updatedAt: now(),
      entries: [],
    };
    mutate((lib) => lib.setlists.unshift(setlist));
    router.push(`/setlists/${setlist.id}`);
  }
  return (
    <div className="page" data-select-scope>
      <div className="page-heading">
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
          <Button
            onClick={() =>
              downloadFile(
                'drumcharter-library.json',
                JSON.stringify(createBackup(library), null, 2),
                'application/json',
              )
            }
          >
            <Download size={16} /> Back up library
          </Button>
          <Button kind="primary" onClick={() => setCreating(true)}>
            <Plus size={17} /> New setlist
          </Button>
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
              Create a setlist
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
            <label className="search-field">
              <Search size={16} />
              <input
                aria-label="Filter setlists"
                placeholder="Filter setlists…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
          </div>
          {visible.length === 0 ? (
            <EmptyState title="No setlists match that filter">Try another name.</EmptyState>
          ) : (
            <ul className="surface-list">
              {visible.map((s) => (
                <li key={s.id} className="surface-row">
                  <SurfaceItem
                    href={`/setlists/${s.id}`}
                    title={s.name}
                    meta={`${s.entries.length} ${s.entries.length === 1 ? 'song' : 'songs'} · Edited ${new Date(s.updatedAt).toLocaleDateString()}`}
                    icon={<ListMusic size={18} aria-hidden="true" />}
                  />
                  <Button
                    kind="ghost"
                    aria-label={`Delete setlist ${s.name}`}
                    onClick={() => setDeleting(s)}
                  >
                    <Trash2 size={15} /> Delete
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {deleting && (
        <Modal title="Delete setlist?" onClose={() => setDeleting(null)}>
          <p>
            Delete <strong>{deleting.name}</strong>? Its songs, charts, and saved versions will stay
            in your library. Download a backup first if you may need the setlist later.
          </p>
          <div className="button-row end">
            <Button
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
            <Button onClick={() => setDeleting(null)}>Cancel</Button>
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
        <Modal title="New setlist" onClose={() => setCreating(false)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              create();
            }}
          >
            <Field label="Setlist name">
              <input
                autoFocus
                required
                maxLength={300}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Friday night / Rehearsal / Sunday…"
              />
            </Field>
            <div className="button-row end">
              <Button onClick={() => setCreating(false)}>Cancel</Button>
              <Button type="submit" kind="primary">
                Create setlist
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
