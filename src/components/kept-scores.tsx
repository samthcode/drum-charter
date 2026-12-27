'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { agoLabel } from '@/lib/dates';
import {
  joinedBars,
  musicCopy,
  newDrumSheet,
  placeMusic,
  scoreMeta,
  scoreTitle,
  scoreRange,
  type DrumSheet,
} from '@/lib/drums';
import {
  dropScoreDraft,
  findChanges,
  holdOffer,
  holdScoreDraft,
  isDraftOf,
  listScoreDrafts,
  putOffScoreDraft,
  type KeptChanges,
  type ScoreDraft,
} from '@/lib/score-drafts';
import { DrumScore } from './drum-stave';
import { PillHeroButton } from './pill-dock';
import { useToast } from './toast';
import { PillSheet, type PillSheetHandle } from './ui';
import { saveScore } from './use-mix';
import { useWorkspaceActions } from './workspace';
import styles from './sheet-music.module.css';

/** What the editor needs to carry on with a kept draft. */
export type RestoredScore = {
  draftId: string;
  initial: DrumSheet;
  dirtyBaseline: DrumSheet;
  initialBar: number;
};

/** A kept draft as a score of its own, to be saved beside any it began from. */
export function asNewScore({ id, sheet, bar }: ScoreDraft): RestoredScore {
  const initial = musicCopy(sheet);
  if (sheet.folder) initial.folder = sheet.folder;
  return { draftId: id, initial, dirtyBaseline: newDrumSheet(sheet.meter), initialBar: bar };
}

/** Carry on with a draft of this score, in this place. */
function overScore({ id, sheet, bar }: ScoreDraft, stored: DrumSheet): RestoredScore {
  const initial = placeMusic(stored, sheet, stored.sourceId);
  if (stored.folder) initial.folder = stored.folder;
  return { draftId: id, initial, dirtyBaseline: stored, initialBar: bar };
}

/** Save a restored draft that has no score to go back over. */
export function useSaveToSheetMusic() {
  const { mutate } = useWorkspaceActions();
  const { showToast } = useToast();
  return (sheet: DrumSheet) => {
    mutate((lib) => saveScore(lib, sheet));
    showToast('Saved to Sheet Music');
  };
}

/** Why a draft that was offered here is no longer this tab's to take or discard. */
export const whyTaken = (id: string) =>
  listScoreDrafts().some((draft) => draft.id === id)
    ? 'This score is open in another tab'
    : 'Already saved or discarded in another tab';

/**
 * Before a score opens, offer the changes to it that were being written when the app last went.
 * A score changed since keeps what it has: the draft then opens as a new one (`outdated`).
 */
export function KeptScoreFirst({
  sheet,
  when,
  children,
}: {
  sheet: DrumSheet;
  /** Whether the score can be changed here. */
  when: boolean;
  children: (restored: RestoredScore | null, outdated: boolean) => ReactNode;
}) {
  const [kept, setKept] = useState<KeptChanges | null | undefined>(() =>
    when && listScoreDrafts().some((draft) => isDraftOf(draft, sheet)) ? undefined : null,
  );
  const [restored, setRestored] = useState<RestoredScore | null>(null);
  const [outdated, setOutdated] = useState(false);
  const [taken, setTaken] = useState<string>();
  const looking = kept === undefined;
  useEffect(() => {
    if (!looking) return;
    let cancelled = false;
    findChanges(sheet).then(
      (found) => !cancelled && setKept(found),
      () => !cancelled && setKept(null),
    );
    return () => {
      cancelled = true;
    };
  }, [looking, sheet]);
  // Held from here, as the editor can take a moment to load.
  const draftId = restored?.draftId;
  useEffect(() => (draftId ? holdScoreDraft(draftId) : undefined), [draftId]);
  const offered = restored ? undefined : kept?.draft.id;
  useEffect(() => (offered ? holdOffer(offered) : undefined), [offered]);
  if (looking) return null;
  if (restored) return children(restored, outdated);
  if (!kept) return children(null, false);
  /** Offer any other changes left in the score, or else open it. */
  async function goOn() {
    const next = await findChanges(sheet);
    setTaken(undefined);
    setKept(next);
  }
  if (taken) return <TakenScoreSheet reason={taken} onClose={goOn} />;
  const { id } = kept.draft;
  /** Another tab offered the same draft may have opened it, or be done with it. */
  async function answer(act: (now: KeptChanges) => unknown) {
    const now = await findChanges(sheet, id);
    if (now) return act(now);
    setTaken(whyTaken(id));
  }
  return (
    <KeptScoreSheet
      key={id}
      draft={kept.draft}
      outdated={kept.outdated(sheet)}
      onRestore={() =>
        answer(({ draft, outdated }) => {
          const changed = outdated(sheet);
          setOutdated(changed);
          setRestored(changed ? asNewScore(draft) : overScore(draft, sheet));
        })
      }
      onDiscard={() =>
        answer(() => {
          dropScoreDraft(id);
          return goOn();
        })
      }
      onSkip={() => {
        putOffScoreDraft(kept.draft);
        setKept(null);
      }}
    />
  );
}

/** What became of the changes, on the way to the score as it is saved. */
function TakenScoreSheet({ reason, onClose }: { reason: string; onClose: () => void }) {
  return (
    <PillSheet
      title="Nothing was changed"
      closeLabel="Close"
      onBeforeDismiss={() => {
        onClose();
        return false;
      }}
      onClose={onClose}
      actions={<PillHeroButton onClick={onClose}>Open saved score</PillHeroButton>}
    >
      <p className={styles.linkedMessage}>{reason}.</p>
    </PillSheet>
  );
}

/** The bar being written, and the next. */
function barsWritten({ sheet, bar }: ScoreDraft) {
  const last = sheet.bars.length - 1;
  const [from, to] = joinedBars(sheet, Math.min(bar, last), Math.min(bar + 1, last));
  return scoreRange(sheet, from, to + 1);
}

/** Ask what to do with a kept draft. Each answer opens the next sheet in this one's place. */
function KeptScoreSheet({
  draft,
  outdated,
  onRestore,
  onDiscard,
  onSkip,
}: {
  draft: ScoreDraft;
  outdated: boolean;
  onRestore: () => void;
  onDiscard: () => void;
  onSkip: () => void;
}) {
  const [discarding, setDiscarding] = useState(false);
  if (discarding)
    return (
      <PillSheet
        key="discard"
        title="Discard these changes?"
        subtitle="This cannot be undone."
        initialFocus=".pill-sheet-dismiss"
        closeLabel="Cancel"
        onBeforeDismiss={() => {
          setDiscarding(false);
          return false;
        }}
        onClose={() => setDiscarding(false)}
        actions={
          <PillHeroButton kind="danger" onClick={onDiscard}>
            Discard
          </PillHeroButton>
        }
      >
        {null}
      </PillSheet>
    );
  return (
    <PillSheet
      key="offer"
      title="Restore unsaved changes?"
      subtitle={`${scoreTitle(draft.sheet)} · ${scoreMeta(draft.sheet)}`}
      initialFocus=".pill-sheet-dismiss"
      closeLabel="Not now"
      onBeforeDismiss={() => {
        onSkip();
        return false;
      }}
      onClose={onSkip}
      actions={
        <>
          <button
            type="button"
            className="pill-sheet-close-label"
            onClick={() => setDiscarding(true)}
          >
            Discard
          </button>
          <PillHeroButton onClick={onRestore}>
            {outdated ? 'Restore as a copy' : 'Restore'}
          </PillHeroButton>
        </>
      }
    >
      <p className={styles.linkedMessage}>
        DrumCharter closed {agoLabel(draft.at)}, before these changes were saved.
        {outdated && ' The score has changed since, so they open as a new score beside it.'}
      </p>
      <div className={styles.kept}>
        <DrumScore sheet={barsWritten(draft)} musicScale={0.75} />
      </div>
    </PillSheet>
  );
}

/** Confirm letting go of a new score from the notice, which has nothing beneath to go on to. */
export function DiscardScoreSheet({
  draft,
  onDiscard,
  onClose,
}: {
  draft: ScoreDraft;
  onDiscard: () => void;
  onClose: () => void;
}) {
  const sheet = useRef<PillSheetHandle>(null);
  return (
    <PillSheet
      sheetRef={sheet}
      title="Discard this score?"
      subtitle={`“${scoreTitle(draft.sheet)}” was never saved, and this cannot be undone.`}
      initialFocus=".pill-sheet-dismiss"
      closeLabel="Cancel"
      onClose={onClose}
      actions={
        <PillHeroButton
          kind="danger"
          onClick={() => sheet.current?.close({ onAfterClose: onDiscard })}
        >
          Discard
        </PillHeroButton>
      }
    >
      {null}
    </PillSheet>
  );
}
