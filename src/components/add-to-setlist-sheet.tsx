'use client';

import { useId, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { pluralize } from '@/lib/format';
import { now, uid, type Setlist } from '@/lib/model-core';
import { useAppRouter as useRouter } from '@/lib/navigation';
import {
  addChartsToSetlist,
  MAX_SETLISTS,
  MAX_SETLIST_SONGS,
  setlistCoverSongs,
} from '@/lib/setlists';
import { useDiscardGuard } from './discard-guard';
import { PillHeroButton, SUCCESS_CLOSE_MS, useSuccessFlash } from './pill-dock';
import { CoverStack } from './song-art';
import { useToast } from './toast';
import { Field, PillSheet, type PillSheetHandle } from './ui';
import { useWorkspace } from './workspace';
import styles from './songs.module.css';

/** Put chosen arrangements at the end of a setlist, or start a new one with them. */
export function AddToSetlistSheet({
  chartIds,
  onAdded,
  onClose,
}: {
  /** In running order. */
  chartIds: readonly string[];
  onAdded: () => void;
  onClose: () => void;
}) {
  const { library: live, mutate } = useWorkspace();
  // As it was on opening, so the sheet holds still while it closes on what it just added.
  const [library] = useState(live);
  const { showToast } = useToast();
  const router = useRouter();
  const formId = useId();
  const sheetRef = useRef<PillSheetHandle>(null);
  const createFlash = useSuccessFlash(0);
  const [name, setName] = useState('');
  const discard = useDiscardGuard({
    dirty: !createFlash.succeeded && Boolean(name.trim()),
    sheet: sheetRef,
    what: 'The new setlist’s name will be lost.',
  });
  const songs = pluralize(chartIds.length, 'song');
  const setlists = [...library.setlists].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const atLimit = library.setlists.length >= MAX_SETLISTS;
  const missingFrom = (setlist: Setlist) => {
    const present = new Set(setlist.entries.map((entry) => entry.chartId));
    return chartIds.filter((id) => !present.has(id));
  };

  /** Why a setlist can't take them all, or how many it has. */
  function note(missing: number, room: number) {
    if (!missing) return chartIds.length === 1 ? 'Already in' : 'All already in';
    if (missing > room) return room > 0 ? `Room for ${room} more` : 'Full';
    return missing < chartIds.length ? `${chartIds.length - missing} already in` : '';
  }

  function finish(message: string, action: { label: string; onClick: () => void }) {
    sheetRef.current?.close({
      bump: true,
      onAfterClose: () => {
        onAdded();
        showToast(message, { action });
      },
    });
  }

  function create() {
    const clean = name.trim();
    if (!clean || atLimit || createFlash.succeeded) return;
    const setlist: Setlist = { id: uid(), name: clean, notes: '', updatedAt: now(), entries: [] };
    let added = 0;
    mutate((lib) => {
      lib.setlists.unshift(structuredClone(setlist));
      added = addChartsToSetlist(lib, setlist.id, chartIds);
    });
    createFlash.trigger();
    sheetRef.current?.close({
      bump: true,
      flashDelayMs: SUCCESS_CLOSE_MS,
      onAfterClose: () => {
        onAdded();
        showToast(`${clean} made with ${pluralize(added, 'song')}`, {
          action: { label: 'Open', onClick: () => router.push(`/setlists/${setlist.id}`) },
        });
      },
    });
  }

  function addTo(setlist: Setlist) {
    const before = new Set(setlist.entries.map((entry) => entry.id));
    let entries: string[] = [];
    let versions: string[] = [];
    mutate((lib) => {
      addChartsToSetlist(lib, setlist.id, missingFrom(setlist));
      const stored = lib.setlists.find((item) => item.id === setlist.id);
      const added = stored?.entries.filter((entry) => !before.has(entry.id)) ?? [];
      entries = added.map((entry) => entry.id);
      versions = added.map((entry) => entry.versionId);
    });
    finish(`${pluralize(entries.length, 'song')} added to ${setlist.name}`, {
      label: 'Undo',
      onClick: () =>
        mutate((lib) => {
          const stored = lib.setlists.find((item) => item.id === setlist.id);
          if (!stored) return;
          stored.entries = stored.entries.filter((entry) => !entries.includes(entry.id));
          stored.updatedAt = setlist.updatedAt;
          lib.versions = lib.versions.filter((version) => !versions.includes(version.id));
        }),
    });
  }

  return (
    <>
      <PillSheet
        sheetRef={sheetRef}
        title={`Add ${songs} to a setlist`}
        onClose={onClose}
        onBeforeDismiss={discard.onBeforeDismiss}
        closeLabel="Cancel"
        initialFocus={setlists.length ? '.pill-sheet-dismiss' : 'input'}
        actions={
          <>
            <span className="pill-sheet-context">{name.trim() ? 'New setlist' : songs}</span>
            <PillHeroButton
              type="submit"
              form={formId}
              icon={<Plus size={15} />}
              succeeded={createFlash.succeeded}
              successLabel="Created"
              disabled={!name.trim() || atLimit}
            >
              Create setlist
            </PillHeroButton>
          </>
        }
      >
        <form
          id={formId}
          onSubmit={(event) => {
            event.preventDefault();
            create();
          }}
        >
          <Field
            label="New setlist"
            hint={
              atLimit
                ? `You have ${MAX_SETLISTS} setlists, the most there can be.`
                : chartIds.length > MAX_SETLIST_SONGS
                  ? `A setlist holds ${MAX_SETLIST_SONGS} songs, so the first ${MAX_SETLIST_SONGS} go in.`
                  : undefined
            }
          >
            <input
              value={name}
              maxLength={300}
              disabled={atLimit}
              placeholder="Friday night"
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
        </form>
        {setlists.length > 0 && (
          <section className={styles.setlists}>
            <h3>Your setlists</h3>
            <ul className="surface-list" aria-label="Your setlists">
              {setlists.map((setlist) => {
                const missing = missingFrom(setlist).length;
                const room = MAX_SETLIST_SONGS - setlist.entries.length;
                return (
                  <li key={setlist.id}>
                    <button
                      type="button"
                      className="search-hit"
                      disabled={!missing || missing > room}
                      onClick={() => addTo(setlist)}
                    >
                      <CoverStack songs={setlistCoverSongs(library, setlist)} />
                      <span className="surface-copy">
                        <strong>{setlist.name}</strong>
                        <small>
                          {[pluralize(setlist.entries.length, 'song'), note(missing, room)]
                            .filter(Boolean)
                            .join(' · ')}
                        </small>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </PillSheet>
      {discard.prompt}
    </>
  );
}
