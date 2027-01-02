'use client';

import { useRef, useState } from 'react';
import { Circle, CircleCheck, RotateCcw, Search, Trash2, X } from 'lucide-react';
import { dateLabel } from '@/lib/dates';
import { scoreMeta, scoreName } from '@/lib/drums';
import { pluralize } from '@/lib/format';
import { type DeletedItem } from '@/lib/model-core';
import { forgetDeleted, restoreDeleted } from '@/lib/recently-deleted';
import { dropAudioOf } from '@/lib/reference-media/media-store';
import { useWorkspace } from './workspace';
import { useToast } from './toast';
import { EmptyState, PillSheet, type PillSheetHandle } from './ui';
import { PillActionGroup, PillDock, PillHeroButton, PillIconCell } from './pill-dock';
import { PillMenuButton } from './shell';
import styles from './recently-deleted.module.css';

function description(item: DeletedItem) {
  switch (item.kind) {
    case 'chart':
      return [item.song.title, 'Arrangement · ' + item.charts[0].content.name];
    case 'song':
      return [item.song.title, 'Song · ' + pluralize(item.charts.length, 'arrangement')];
    case 'folder':
      return [item.name, 'Folder · ' + pluralize(item.scores.length, 'score')];
    case 'score':
      return [scoreName(item.score), 'Score · ' + scoreMeta(item.score)];
    case 'setlist':
      return [item.setlist.name, 'Setlist · ' + pluralize(item.setlist.entries.length, 'song')];
  }
}
export function RecentlyDeleted() {
  const { library, mutate, getLibrary } = useWorkspace();
  const { showToast } = useToast();
  const [query, setQuery] = useState('');
  const [chosen, choose] = useState<string[]>([]);
  const [deleting, setDeleting] = useState(false);
  const modal = useRef<PillSheetHandle>(null);
  const all = library.deleted ?? [];
  const visible = all.filter((item) =>
    description(item).join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  );
  const selected = visible.filter((item) => chosen.includes(item.id));
  const count = selected.length;
  function apply(permanent: boolean) {
    mutate((lib) => {
      for (const item of selected) {
        if (permanent) forgetDeleted(lib, item.id);
        else restoreDeleted(lib, item.id);
      }
    });
    // A song's audio file is kept until nothing of the song is left to restore.
    if (permanent)
      dropAudioOf(
        selected.flatMap((item) => ('song' in item ? [item.song.id] : [])),
        getLibrary(),
      ).catch(() => {});
    choose([]);
    showToast(pluralize(count, 'item') + (permanent ? ' permanently deleted' : ' restored'));
  }
  return (
    <div className="setlists-page">
      <header className="setlists-heading">
        <div>
          <h1>Recently deleted</h1>
          <p className="muted">
            {pluralize(all.length, 'item')} · kept on this device until you delete them forever
          </p>
        </div>
      </header>
      {visible.length > 0 ? (
        <ul className={styles.list}>
          {visible.map((item) => {
            const [title, detail] = description(item);
            const active = chosen.includes(item.id);
            const Icon = active ? CircleCheck : Circle;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    choose(active ? chosen.filter((id) => id !== item.id) : [...chosen, item.id])
                  }
                >
                  <Icon aria-hidden="true" size={20} />
                  <span>
                    <strong>{title}</strong>
                    <small>{detail}</small>
                  </span>
                  <time dateTime={item.deletedAt}>{dateLabel(item.deletedAt)}</time>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState title={all.length ? 'No matching items' : 'Nothing recently deleted'}>
          {all.length
            ? 'Try a different name or type.'
            : 'Deleted songs, arrangements, scores, folders and setlists will appear here.'}
        </EmptyState>
      )}
      <PillDock
        anchor={<PillMenuButton />}
        idle={
          <>
            <div className="pill-search-form pill-vdiv">
              <Search size={17} />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search deleted items…"
                aria-label="Search deleted items"
              />
            </div>
          </>
        }
        modeBar={
          count > 0 ? (
            <>
              <PillIconCell label="Clear selection" onClick={() => choose([])}>
                <X size={18} aria-hidden="true" />
              </PillIconCell>
              <span className={styles.selection}>{count} selected</span>
              <PillActionGroup>
                <PillHeroButton
                  kind="danger"
                  iconOnly
                  aria-label="Delete forever"
                  title="Delete forever"
                  onClick={() => setDeleting(true)}
                >
                  <Trash2 size={15} aria-hidden="true" />
                </PillHeroButton>
                <PillHeroButton icon={<RotateCcw size={14} />} onClick={() => apply(false)}>
                  Restore {count}
                </PillHeroButton>
              </PillActionGroup>
            </>
          ) : undefined
        }
      />
      {deleting && (
        <PillSheet
          sheetRef={modal}
          title="Delete forever?"
          initialFocus=".pill-sheet-dismiss"
          closeLabel="Cancel"
          onClose={() => setDeleting(false)}
          actions={
            <PillHeroButton
              disabled={!count}
              kind="danger"
              icon={<Trash2 size={14} />}
              onClick={() => modal.current?.close({ onAfterClose: () => apply(true) })}
            >
              Delete forever
            </PillHeroButton>
          }
        >
          <p>
            This permanently removes {pluralize(count, 'item')} from this device. You won’t be able
            to restore the selection from Recently deleted.
          </p>
          <ul className={styles.confirmation}>
            {selected.map((item) => (
              <li key={item.id}>{description(item).join(' · ')}</li>
            ))}
          </ul>
        </PillSheet>
      )}
    </div>
  );
}
