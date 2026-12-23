'use client';

import { useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { downloadLeftBehind } from '@/lib/backup';
import { dayLabel } from '@/lib/dates';
import { PillHeroButton } from './pill-dock';
import { Button, PillSheet, type PillSheetHandle } from './ui';
import { useWorkspaceActions, useWorkspaceStatus } from './workspace';

/**
 * Edits an earlier page could not save and that no longer fit the library, one set at a time.
 * They stay on the device, and this stays up, until they are let go.
 */
export function LeftBehindNotice() {
  const { leftBehind } = useWorkspaceStatus();
  const { forgetUnsaved } = useWorkspaceActions();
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
              downloadLeftBehind(edits.library);
              setDownloaded(edits.page);
            }}
          >
            <Download size={16} aria-hidden="true" />
            {done ? 'Download again' : 'Download these edits'}
          </Button>
          <Button onClick={() => (done ? forgetUnsaved(edits.page) : setAsking(true))}>
            {done ? 'Done' : 'Discard'}
          </Button>
        </div>
      </div>
      {asking && (
        <PillSheet
          sheetRef={sheet}
          title="Discard these edits?"
          subtitle="They have not been downloaded, and this cannot be undone."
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
