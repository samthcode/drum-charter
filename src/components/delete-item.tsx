'use client';

import { Download, Trash2 } from 'lucide-react';
import { deleteChart, deleteSong } from '@/lib/model';
import { chartDisplayNames } from '@/lib/chart-names';
import { createBackup, downloadFile, fileSlug } from '@/lib/storage';
import { useWorkspace } from './workspace';
import { Button, Modal } from './ui';

export type DeleteTarget = { kind: 'chart' | 'song'; id: string };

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
  const removingSong = target.kind === 'song';
  const chart = removingSong ? undefined : library.charts.find((item) => item.id === target.id);
  const chartName = chart ? chartDisplayNames(library.charts).get(chart.id) : '';
  const song = library.songs.find((item) => item.id === (removingSong ? target.id : chart?.songId));
  const charts = new Set(
    library.charts
      .filter((item) => (removingSong ? item.songId === target.id : item.id === target.id))
      .map((item) => item.id),
  );
  const workingCharts = new Set(library.charts.map((item) => item.id));
  const versions = new Set(
    library.versions
      .filter(
        (version) =>
          charts.has(version.chartId) ||
          (removingSong && !workingCharts.has(version.chartId) && version.song.id === target.id),
      )
      .map((version) => version.id),
  );
  const setlists = library.setlists.filter((setlist) =>
    setlist.entries.some(
      (entry) => charts.has(entry.chartId ?? '') || versions.has(entry.versionId),
    ),
  );
  const exists = song && (removingSong || chart);
  const action = removingSong ? 'Remove song' : `Delete ${chartNoun}`;
  return (
    <Modal title={`${action}?`} onClose={onClose} initialFocus="[data-delete-cancel]">
      {exists ? (
        <>
          <p>
            {removingSong ? (
              <>
                Remove <strong>{song.title}</strong> from your library?
              </>
            ) : (
              <>
                Delete <strong>{chartName}</strong> for <strong>{song.title}</strong>?
              </>
            )}
          </p>
          <p className="muted small">
            {removingSong
              ? `This permanently removes the song, all ${charts.size} of its chart variants, and saved versions that are not used by a setlist.`
              : `This permanently removes the working ${chartNoun} and saved versions that are not used by a setlist. The song and its other arrangements stay in your library.`}
          </p>
          {setlists.length > 0 && (
            <p className="callout">
              Saved versions used by {setlists.length}{' '}
              {setlists.length === 1 ? 'setlist' : 'setlists'} will be kept. Setlists will use those
              saved charts after deletion.
            </p>
          )}
          <p className="muted small">
            There is no undo for deletion. Download a {removingSong ? 'library' : 'project'} backup
            first if you may want to restore{' '}
            {removingSong ? 'this song and its charts' : 'this chart'}.
          </p>
          <Button
            onClick={() =>
              downloadFile(
                removingSong ? 'drumcharter-library.json' : `${fileSlug(song.title)}-project.json`,
                JSON.stringify(
                  removingSong ? createBackup(library) : createBackup(library, target.id),
                  null,
                  2,
                ),
                'application/json',
              )
            }
          >
            <Download size={15} />
            Download {removingSong ? 'library' : 'project'} backup
          </Button>
          <div className="button-row end delete-chart-confirm">
            <Button data-delete-cancel onClick={onClose}>
              Cancel
            </Button>
            <Button
              kind="danger"
              onClick={() => {
                mutate((current) => {
                  if (removingSong) deleteSong(current, target.id);
                  else deleteChart(current, target.id);
                });
                onDeleted();
              }}
            >
              <Trash2 size={15} />
              {action}
            </Button>
          </div>
        </>
      ) : (
        <>
          <p>
            This {removingSong ? 'song' : 'chart'} is no longer in your library. It may have been
            deleted in another tab.
          </p>
          <Button onClick={onClose}>Close</Button>
        </>
      )}
    </Modal>
  );
}
