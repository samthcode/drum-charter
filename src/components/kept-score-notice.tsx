'use client';

import { Suspense, useEffect, useState } from 'react';
import { agoLabel } from '@/lib/dates';
import { scoreName } from '@/lib/drums';
import { lazyView } from '@/lib/lazy-view';
import {
  dropScoreDraft,
  isDraftAlone,
  listScoreDrafts,
  onScoreDraftDropped,
  watchScoreDrafts,
  type ScoreDraft,
} from '@/lib/score-drafts';
import {
  asNewScore,
  DiscardScoreSheet,
  useSaveToSheetMusic,
  type RestoredScore,
} from './kept-scores';
import { Button } from './ui';
import { useWorkspaceActions } from './workspace';

const DrumEditor = lazyView(() => import('./drum-editor').then((m) => m.DrumEditor));

/**
 * A new score that was being written when the app last went, one at a time. Changes to a score
 * already saved are offered when it is next opened instead.
 */
export function KeptScoreNotice({ onLater }: { onLater: () => void }) {
  const { getLibrary } = useWorkspaceActions();
  const save = useSaveToSheetMusic();
  const [drafts, setDrafts] = useState<ScoreDraft[]>([]);
  const [writing, setWriting] = useState<RestoredScore | null>(null);
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    const leaving = new AbortController();
    void watchScoreDrafts((draft) => isDraftAlone(draft, getLibrary()), setDrafts, leaving.signal);
    const stop = onScoreDraftDropped((id) =>
      setDrafts((list) => (id ? list.filter((draft) => draft.id !== id) : [])),
    );
    return () => {
      leaving.abort();
      stop();
    };
  }, [getLibrary]);
  const [draft] = drafts;
  function carryOn() {
    // Another tab may have dealt with it since this one opened.
    if (listScoreDrafts().some(({ id }) => id === draft.id)) setWriting(asNewScore(draft));
    else setDrafts(drafts.slice(1));
  }
  return (
    <>
      {draft && (
        <div className="storage-warning" role="alert">
          <div>
            <strong>A score you were writing was not saved.</strong>
            <p>
              “{scoreName(draft.sheet)}” was still open when DrumCharter closed {agoLabel(draft.at)}
              .
            </p>
          </div>
          <div className="button-row">
            <Button onClick={carryOn}>Continue writing</Button>
            <Button onClick={() => setAsking(true)}>Discard</Button>
            <Button onClick={onLater}>Later</Button>
          </div>
        </div>
      )}
      {asking && draft && (
        <DiscardScoreSheet
          onDiscard={() => dropScoreDraft(draft.id)}
          onClose={() => setAsking(false)}
        />
      )}
      {writing && (
        <Suspense fallback={null}>
          <DrumEditor {...writing} onSave={save} onClose={() => setWriting(null)} />
        </Suspense>
      )}
    </>
  );
}
