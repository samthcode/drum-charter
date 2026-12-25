'use client';

import { Suspense, useEffect, useState } from 'react';
import { agoLabel } from '@/lib/dates';
import { scoreTitle } from '@/lib/drums';
import { lazyView } from '@/lib/lazy-view';
import {
  dropScoreDraft,
  findScoreDrafts,
  holdOffer,
  holdScoreDraft,
  isDraftAlone,
  onScoreDraftDropped,
  watchScoreDrafts,
  type ScoreDraft,
} from '@/lib/score-drafts';
import {
  asNewScore,
  DiscardScoreSheet,
  useSaveToSheetMusic,
  whyTaken,
  type RestoredScore,
} from './kept-scores';
import { useToast } from './toast';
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
  const [asking, setAsking] = useState<ScoreDraft | null>(null);
  const [looks, setLooks] = useState(0);
  const { showToast } = useToast();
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
  }, [getLibrary, looks]);
  const [draft] = drafts;
  // Held from here, as the editor can take a moment to load.
  const writingId = writing?.draftId;
  useEffect(() => (writingId ? holdScoreDraft(writingId) : undefined), [writingId]);
  const offered = (asking ?? draft)?.id;
  useEffect(() => (offered ? holdOffer(offered) : undefined), [offered]);
  /** Another tab showing the same notice may have opened the score, or be done with it. */
  async function answer(id: string, act: (now: ScoreDraft) => void) {
    const [now] = await findScoreDrafts((found) => found.id === id);
    if (now) return act(now);
    showToast(whyTaken(id), { tone: 'notice' });
    setLooks((n) => n + 1);
  }
  return (
    <>
      {draft && (
        <div className="storage-warning" role="alert">
          <div>
            <strong>A score you were writing was not saved.</strong>
            <p>
              “{scoreTitle(draft.sheet)}” was still open when DrumCharter closed{' '}
              {agoLabel(draft.at)}.
            </p>
          </div>
          <div className="button-row">
            <Button onClick={() => answer(draft.id, (now) => setWriting(asNewScore(now)))}>
              Continue writing
            </Button>
            <Button onClick={() => answer(draft.id, setAsking)}>Discard</Button>
            <Button onClick={onLater}>Later</Button>
          </div>
        </div>
      )}
      {asking && (
        // The notice can move on to another score while this waits for an answer.
        <DiscardScoreSheet
          draft={asking}
          onDiscard={() => answer(asking.id, () => dropScoreDraft(asking.id))}
          onClose={() => setAsking(null)}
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
