'use client';

import { useRef, useState } from 'react';
import { Download, Trash2 } from 'lucide-react';
import { deleteChart, deleteSetlist, deleteSong } from '@/lib/model-core';
import { chartDisplayNames } from '@/lib/chart-names';
import { useRecoveryFiles } from './recovery-files';
import { BACKUP_TOO_LARGE, downloadLibraryBackup, downloadProjectBackup } from '@/lib/backup';
import { pluralize } from '@/lib/format';
import { useWorkspace } from './workspace';
import { useToast } from './toast';
import { PillSheet, type PillSheetHandle } from './ui';
import { PillHeroButton, PillIconCell } from './pill-dock';

export type DeleteTarget = { kind: 'chart' | 'song' | 'setlist'; id: string };

export function DeleteItemDialog({
  target,
  onClose,
  onDeleted,
  chartNoun = 'chart',
}: {
  target: DeleteTarget;
  onClose: () => void;
  onDeleted: () => void;
  chartNoun?: 'chart' | 'arrangement';
}) {
  const { library, mutate } = useWorkspace();
  const recovery = useRecoveryFiles();
  const { showToast } = useToast();
  const [tooLarge, setTooLarge] = useState(false);
  const removingSong = target.kind === 'song';
  const removingSetlist = target.kind === 'setlist';
  const setlist = removingSetlist
    ? library.setlists.find((item) => item.id === target.id)
    : undefined;
  const chart =
    target.kind === 'chart' ? library.charts.find((item) => item.id === target.id) : undefined;
  const chartName = chart ? chartDisplayNames(library.charts).get(chart.id) : '';
  const song = removingSetlist
    ? undefined
    : library.songs.find((item) => item.id === (removingSong ? target.id : chart?.songId));
  const charts = new Set(
    removingSetlist
      ? []
      : library.charts
          .filter((item) => (removingSong ? item.songId === target.id : item.id === target.id))
          .map((item) => item.id),
  );
  const workingCharts = new Set(library.charts.map((item) => item.id));
  const versions = new Set(
    removingSetlist
      ? []
      : library.versions
          .filter(
            (version) =>
              charts.has(version.chartId) ||
              (removingSong &&
                !workingCharts.has(version.chartId) &&
                version.song.id === target.id),
          )
          .map((version) => version.id),
  );
  const setlists = removingSetlist
    ? []
    : library.setlists.filter((item) =>
        item.entries.some(
          (entry) => charts.has(entry.chartId ?? '') || versions.has(entry.versionId),
        ),
      );
  const exists = removingSetlist ? Boolean(setlist) : Boolean(song && (removingSong || chart));
  const action = removingSetlist
    ? 'Delete setlist'
    : removingSong
      ? 'Remove song'
      : `Delete ${chartNoun}`;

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
              label={`Download ${removingSong ? 'library' : 'project'} backup`}
              divided
              onClick={() => {
                const downloaded = removingSong
                  ? downloadLibraryBackup(library)
                  : removingSetlist
                    ? downloadProjectBackup(library, setlist!.name, { setlistId: setlist!.id })
                    : downloadProjectBackup(library, song!.title, { chartId: target.id });
                if (!downloaded && removingSong) return recovery.offer(library);
                setTooLarge(!downloaded);
                if (downloaded) showToast('Backup downloaded');
              }}
            >
              <Download size={16} aria-hidden="true" />
            </PillIconCell>
            <span className="pill-sheet-context">Cannot be undone</span>
            <PillHeroButton
              kind="danger"
              onClick={() => {
                const deletingCurrentPage =
                  typeof window !== 'undefined' &&
                  ((removingSetlist &&
                    window.location.pathname.includes(`/setlists/${target.id}`)) ||
                    (!removingSetlist &&
                      !removingSong &&
                      window.location.pathname.includes(`/charts/${target.id}`)));
                mutate((current) => {
                  if (removingSetlist) deleteSetlist(current, target.id);
                  else if (removingSong) deleteSong(current, target.id);
                  else deleteChart(current, target.id);
                });
                if (deletingCurrentPage) {
                  onDeleted();
                } else {
                  sheetRef.current?.close({ bump: false, onAfterClose: onDeleted });
                }
              }}
            >
              <Trash2 size={15} aria-hidden="true" />
              {action}
            </PillHeroButton>
          </>
        ) : undefined
      }
    >
      {exists ? (
        <>
          <p>
            {removingSetlist ? (
              <>
                Delete <strong>{setlist!.name}</strong>?
              </>
            ) : removingSong ? (
              <>
                Remove <strong>{song!.title}</strong> from your library?
              </>
            ) : (
              <>
                Delete <strong>{chartName}</strong> for <strong>{song!.title}</strong>?
              </>
            )}
          </p>
          <p className="muted small">
            {removingSetlist
              ? 'This removes only the setlist. Your songs and charts stay in your library.'
              : removingSong
                ? `This permanently removes the song, all ${pluralize(charts.size, 'chart variant')}, and saved versions that are not used by a setlist.`
                : `This permanently removes the working ${chartNoun} and saved versions that are not used by a setlist. The song and its other arrangements stay in your library.`}
          </p>
          {setlists.length > 0 && (
            <p className="callout">
              Saved versions used by {pluralize(setlists.length, 'setlist')} will be kept. Setlists
              will use those saved charts after deletion.
            </p>
          )}
          {tooLarge && (
            <p role="alert" className="callout">
              {BACKUP_TOO_LARGE}
            </p>
          )}
          <p className="muted small">
            There is no undo for deletion. Download a {removingSong ? 'library' : 'project'} backup
            first if you may want to restore{' '}
            {removingSetlist
              ? 'this setlist'
              : removingSong
                ? 'this song and its charts'
                : 'this chart'}
            .
          </p>
        </>
      ) : (
        <p>
          This {removingSetlist ? 'setlist' : removingSong ? 'song' : 'chart'} is no longer in your
          library. It may have been deleted in another tab.
        </p>
      )}
      {recovery.dialog}
    </PillSheet>
  );
}
