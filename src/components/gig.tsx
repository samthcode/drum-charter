'use client';

import Link from 'next/link';
import { resolveSetlistEntry, type SongView, type SetlistEntry } from '@/lib/setlists';
import type { Setlist } from '@/lib/model';
import { useWorkspace } from './workspace';
import { EditorView } from './chart-sheet';
import { NotFoundPage } from './not-found';

export type GigContext = {
  setlist: Setlist;
  entry: SetlistEntry;
  index: number;
  requestedView?: SongView;
  archived: boolean;
};

export function GigView({
  setlistId,
  entryId,
  view,
}: {
  setlistId: string;
  entryId: string;
  view?: SongView;
}) {
  const { library } = useWorkspace();
  const setlist = library.setlists.find((item) => item.id === setlistId);
  const index = setlist?.entries.findIndex((entry) => entry.id === entryId) ?? -1;
  const entry = setlist?.entries[index];
  const resolved = entry && resolveSetlistEntry(library, entry);
  if (!setlist || !entry || !resolved)
    return (
      <NotFoundPage
        title="Song unavailable in this setlist"
        action={
          <Link className="button" href={`/setlists/${setlistId}`}>
            Back to setlist
          </Link>
        }
      >
        The running order may have changed. Open the setlist to choose a song.
      </NotFoundPage>
    );
  return (
    <EditorView
      key={entry.id}
      id={resolved.chart.id}
      snapshot={resolved.archived ? resolved : undefined}
      gig={{ setlist, entry, index, requestedView: view, archived: resolved.archived }}
    />
  );
}
