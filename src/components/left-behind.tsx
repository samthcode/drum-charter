'use client';

import { Suspense, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { downloadLeftBehind } from '@/lib/backup';
import { dayLabel } from '@/lib/dates';
import { lazyView } from '@/lib/lazy-view';
import { hasScoreDrafts } from '@/lib/kept';
import { useAppPathname, usePlayingPath } from '@/lib/navigation';
import { PillHeroButton } from './pill-dock';
import { Button, PillSheet, type PillSheetHandle } from './ui';
import { useBackupCheck } from './use-backup-check';
import { useWorkspaceActions, useWorkspaceReady, useWorkspaceStatus } from './workspace';

const KeptScoreNotice = lazyView(() =>
  import('./kept-score-notice').then((m) => m.KeptScoreNotice),
);

/**
 * Work an earlier page left behind, one kind at a time. It waits out of the way while music is
 * being read or played from: on every play route, in focus view and in Gig view.
 */
export function KeptWork() {
  // A gig is a page of its own, and a score being played covers the page it was opened from.
  const path = useAppPathname();
  const playing = usePlayingPath() !== null || /\/play(\/|$)/.test(path);
  const ready = useWorkspaceReady();
  const { leftBehind } = useWorkspaceStatus();
  // Asked again when the app is next opened.
  const [later, setLater] = useState({ edits: false, scores: false });
  // Read as the app opens: a score kept from here on is still open in front of the person.
  const [scores] = useState(hasScoreDrafts);
  const edits = leftBehind.length > 0 && !later.edits;
  if (!ready || (!edits && (!scores || later.scores))) return null;
  return (
    <div className="kept-work fold" data-away={playing}>
      <div>
        {edits ? (
          <LeftBehindNotice onLater={() => setLater({ ...later, edits: true })} />
        ) : (
          <Suspense fallback={null}>
            <KeptScoreNotice onLater={() => setLater({ ...later, scores: true })} />
          </Suspense>
        )}
      </div>
    </div>
  );
}

/**
 * Edits an earlier page could not save and that no longer fit the library, one set at a time.
 * They stay on the device, and this stays up, until they are let go.
 */
function LeftBehindNotice({ onLater }: { onLater: () => void }) {
  const { leftBehind } = useWorkspaceStatus();
  const { forgetUnsaved } = useWorkspaceActions();
  const { reportBackup } = useBackupCheck();
  const [tried, setTried] = useState<string | null>(null);
  const [downloaded, setDownloaded] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const sheet = useRef<PillSheetHandle>(null);
  const edits = leftBehind[0];
  if (!edits) return null;
  const done = downloaded === edits.page;
  return (
    <>
      <div className="storage-warning" role="alert">
        <div>
          <strong>Some edits from {dayLabel(edits.at)} were not saved.</strong>
          <p>
            {done
              ? 'Import the file in Settings › Backup & storage to add them beside what you have.'
              : 'DrumCharter closed before they were stored, and they could not be put back. Your library is as it was last saved. Download them to keep them.'}
          </p>
        </div>
        <div className="button-row">
          <Button
            onClick={() => {
              setTried(edits.page);
              // Letting them go is only made easy once the file is known to open again.
              void reportBackup(downloadLeftBehind(edits.library), 'Edits downloaded', () =>
                setDownloaded(edits.page),
              );
            }}
          >
            <Download size={16} aria-hidden="true" />
            {tried === edits.page ? 'Download again' : 'Download these edits'}
          </Button>
          <Button onClick={() => (done ? forgetUnsaved(edits.page) : setAsking(true))}>
            {done ? 'Done' : 'Discard'}
          </Button>
          {!done && <Button onClick={onLater}>Later</Button>}
        </div>
      </div>
      {asking && (
        <PillSheet
          sheetRef={sheet}
          title="Discard these edits?"
          subtitle={
            tried === edits.page
              ? 'This cannot be undone.'
              : 'They have not been downloaded, and this cannot be undone.'
          }
          initialFocus=".pill-sheet-dismiss"
          closeLabel="Cancel"
          onClose={() => setAsking(false)}
          actions={
            <PillHeroButton
              kind="danger"
              onClick={() =>
                sheet.current?.close({ onAfterClose: () => forgetUnsaved(edits.page) })
              }
            >
              Discard
            </PillHeroButton>
          }
        >
          {null}
        </PillSheet>
      )}
    </>
  );
}
