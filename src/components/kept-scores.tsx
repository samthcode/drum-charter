'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { agoLabel } from '@/lib/dates';
import {
  joinedBars,
  musicCopy,
  newDrumSheet,
  placeMusic,
  sameScore,
  saveMusic,
  scoreMeta,
  scoreName,
  scoreRange,
  type DrumSheet,
} from '@/lib/drums';
import {
  dropScoreDraft,
  findScoreDrafts,
  isDraftOf,
  isDraftOutdated,
  listScoreDrafts,
  type ScoreDraft,
} from '@/lib/score-drafts';
import { DrumScore } from './drum-stave';
import { PillHeroButton } from './pill-dock';
import { useToast } from './toast';
import { PillSheet, type PillSheetHandle } from './ui';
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
    mutate((lib) => saveMusic(lib, sheet));
    showToast('Saved to Sheet Music');
  };
}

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
  const [drafts, setDrafts] = useState<ScoreDraft[] | null>(() =>
    when && listScoreDrafts().some((draft) => isDraftOf(draft, sheet)) ? null : [],
  );
  const [restored, setRestored] = useState<RestoredScore | null>(null);
  const [outdated, setOutdated] = useState(false);
  const looking = !drafts;
  useEffect(() => {
    if (!looking) return;
    let cancelled = false;
    findScoreDrafts((draft) => isDraftOf(draft, sheet)).then(
      (found) => !cancelled && setDrafts(found.filter((draft) => !sameScore(draft.sheet, sheet))),
      () => !cancelled && setDrafts([]),
    );
    return () => {
      cancelled = true;
    };
  }, [looking, sheet]);
  if (!drafts) return null;
  if (restored) return children(restored, outdated);
  const [draft] = drafts;
  if (!draft) return children(null, false);
  return (
    <KeptScoreSheet
      key={draft.id}
      draft={draft}
      outdated={isDraftOutdated(draft, sheet)}
      onRestore={() => {
        const changed = isDraftOutdated(draft, sheet);
        setOutdated(changed);
        setRestored(changed ? asNewScore(draft) : overScore(draft, sheet));
      }}
      onDiscard={() => {
        dropScoreDraft(draft.id);
        setDrafts(drafts.slice(1));
      }}
      onSkip={() => setDrafts([])}
    />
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
      subtitle={`${scoreName(draft.sheet)} · ${scoreMeta(draft.sheet)}`}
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

/** Confirm letting go of a draft from the notice, which has nothing beneath to go on to. */
export function DiscardScoreSheet({
  onDiscard,
  onClose,
}: {
  onDiscard: () => void;
  onClose: () => void;
}) {
  const sheet = useRef<PillSheetHandle>(null);
  return (
    <PillSheet
      sheetRef={sheet}
      title="Discard this score?"
      subtitle="It was never saved, and this cannot be undone."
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
