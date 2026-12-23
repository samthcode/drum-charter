'use client';

import { useRef, useState } from 'react';
import { Download, Trash2 } from 'lucide-react';
import { moveToDeleted, undoDelete } from '@/lib/recently-deleted';
import { chartDisplayNames } from '@/lib/chart-names';
import { useRecoveryFiles } from './recovery-files';
import { BACKUP_TOO_LARGE, downloadLibraryBackup, downloadProjectBackup } from '@/lib/backup';
import { pluralize } from '@/lib/format';
import type { Library } from '@/lib/model-core';
import { useWorkspace } from './workspace';
import { useBackupCheck } from './use-backup-check';
import { PillSheet, type PillSheetHandle } from './ui';
import { PillHeroButton, PillIconCell } from './pill-dock';

export type DeleteTarget =
  { kind: 'chart' | 'song' | 'setlist'; id: string } | { kind: 'songs'; ids: readonly string[] };

export function DeleteItemDialog({
  target,
  onClose,
  onDeleted,
}: {
  target: DeleteTarget;
  onClose: () => void;
  /** `undo` puts everything back exactly as it was; offer it in the message that follows. */
  onDeleted: (undo: () => void) => void;
}) {
  const { library: live, mutate } = useWorkspace();
  /** Held from the tap, so the sheet still says what it deleted as it closes. */
  const [deletedFrom, setDeletedFrom] = useState<Library | null>(null);
  const library = deletedFrom ?? live;
  const recovery = useRecoveryFiles();
  const reportBackup = useBackupCheck();
  const [tooLarge, setTooLarge] = useState(false);
  const ids = target.kind === 'songs' ? target.ids : [target.id];
  const kind = target.kind === 'songs' ? 'song' : target.kind;
  const songs = library.songs.filter((item) => kind === 'song' && ids.includes(item.id));
  const setlist = library.setlists.find((item) => kind === 'setlist' && item.id === ids[0]);
  const chart = library.charts.find((item) => kind === 'chart' && item.id === ids[0]);
  const chartName = chart && chartDisplayNames(library.charts).get(chart.id);
  const chartSong = chart && library.songs.find((item) => item.id === chart.songId);
  const charts = new Set(
    library.charts
      .filter((item) => (kind === 'song' ? ids.includes(item.songId) : item === chart))
      .map((item) => item.id),
  );
  const workingCharts = new Set(library.charts.map((item) => item.id));
  const versions = new Set(
    library.versions
      .filter(
        (version) =>
          charts.has(version.chartId) ||
          (kind === 'song' && !workingCharts.has(version.chartId) && ids.includes(version.song.id)),
      )
      .map((version) => version.id),
  );
  const setlists = library.setlists.filter((item) =>
    item.entries.some((entry) => charts.has(entry.chartId ?? '') || versions.has(entry.versionId)),
  );
  const exists = Boolean(setlist || songs.length || chartSong);
  const several = songs.length > 1;
  const action =
    kind === 'setlist'
      ? 'Delete setlist'
      : kind === 'chart'
        ? 'Delete arrangement'
        : several
          ? `Delete ${songs.length} songs`
          : 'Delete song';

  const sheetRef = useRef<PillSheetHandle>(null);

  return (
    <PillSheet
      sheetRef={sheetRef}
      title={`${action}?`}
      onClose={onClose}
      closeLabel="Cancel"
      initialFocus=".pill-sheet-dismiss"
      actions={
        exists ? (
          <>
            <PillIconCell
              label={`Download ${kind === 'song' ? 'library' : 'project'} backup`}
              divided
              onClick={() => {
                const downloaded = setlist
                  ? downloadProjectBackup(library, setlist.name, { setlistId: setlist.id })
                  : chart
                    ? downloadProjectBackup(library, chartSong!.title, { chartIds: [chart.id] })
                    : downloadLibraryBackup(library);
                if (!downloaded && kind === 'song') return recovery.offer(library);
                setTooLarge(!downloaded);
                if (downloaded) void reportBackup(downloaded, 'Backup downloaded');
              }}
            >
              <Download size={16} aria-hidden="true" />
            </PillIconCell>

            <PillHeroButton
              kind="danger"
              onClick={() => {
                const path = window.location.pathname;
                const deletingCurrentPage =
                  (setlist && path.includes(`/setlists/${setlist.id}`)) ||
                  (chart && path.includes(`/charts/${chart.id}`));
                setDeletedFrom(library);
                let deleted: string[] = [];
                let keptMusic: string[] = [];
                mutate((current) => {
                  const scores = new Set(current.sheetMusic?.map((score) => score.id));
                  deleted = ids.flatMap((id) => moveToDeleted(current, kind, id) ?? []);
                  keptMusic = (current.sheetMusic ?? [])
                    .map((score) => score.id)
                    .filter((id) => !scores.has(id));
                });
                const done = () =>
                  onDeleted(() => mutate((current) => undoDelete(current, deleted, keptMusic)));
                if (deletingCurrentPage) done();
                else sheetRef.current?.close({ bump: false, onAfterClose: done });
              }}
            >
              <Trash2 size={15} aria-hidden="true" />
              {several ? 'Delete' : action}
            </PillHeroButton>
          </>
        ) : undefined
      }
    >
      {exists ? (
        <>
          <p>
            {setlist ? (
              <>
                Delete <strong>{setlist.name}</strong>?
              </>
            ) : chart ? (
              <>
                Delete <strong>{chartName}</strong> for <strong>{chartSong!.title}</strong>?
              </>
            ) : several ? (
              <>
                Delete <strong>{listed(songs.map((song) => song.title))}</strong> from your library?
              </>
            ) : (
              <>
                Delete <strong>{songs[0].title}</strong> from your library?
              </>
            )}
          </p>
          <p className="muted small">
            {setlist
              ? 'This deletes only the setlist. Its songs stay in your library.'
              : chart
                ? 'The arrangement moves to Recently deleted. The song and its other arrangements stay in your library.'
                : several
                  ? `The songs and their ${pluralize(charts.size, 'arrangement')} move to Recently deleted.`
                  : charts.size === 1
                    ? 'The song and its arrangement move to Recently deleted.'
                    : `The song and all ${charts.size} of its arrangements move to Recently deleted.`}
          </p>
          {setlists.length > 0 && (
            <p className="callout">
              Used in {pluralize(setlists.length, 'setlist')}.{' '}
              {setlists.length === 1 ? 'It keeps' : 'They keep'} playing from the last saved copy.
            </p>
          )}
          {tooLarge && (
            <p role="alert" className="callout">
              {BACKUP_TOO_LARGE}
            </p>
          )}
          <p className="muted small">
            Restore from Menu → Recently deleted at any time on this device.
          </p>
        </>
      ) : (
        <p>
          This {kind === 'chart' ? 'arrangement' : kind} is no longer in your library. It may have
          been deleted in another tab.
        </p>
      )}
      {recovery.dialog}
    </PillSheet>
  );
}

/** "A, B and 4 more". */
function listed(names: readonly string[]) {
  const shown = names.slice(0, names.length > 3 ? 2 : names.length - 1);
  const rest = names.length > 3 ? `${names.length - 2} more` : names[names.length - 1];
  return `${shown.join(', ')} and ${rest}`;
}
