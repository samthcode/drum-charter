'use client';

import { useState } from 'react';
import { Download } from 'lucide-react';
import { recoveryFiles } from '@/lib/backup';
import { downloadFile } from '@/lib/library-store';
import { type Backup, type Library } from '@/lib/model-core';
import { Button, PillSheet } from './ui';
import { useBackupCheck } from './use-backup-check';

/** One part, with its own outcome: a good part must not hide a warning about another. */
function RecoveryFile({ name, json, label }: { name: string; json: string; label: string }) {
  const { reportBackup, outcome } = useBackupCheck();
  return (
    <>
      <Button
        onClick={() => {
          downloadFile(name, json, 'application/json');
          void reportBackup(json, `${label} downloaded`);
        }}
      >
        <Download size={16} aria-hidden="true" /> {label}
      </Button>
      {outcome}
    </>
  );
}

/** Offer explicit downloads because mobile browsers can block a burst of files. */
export function useRecoveryFiles() {
  const [files, setFiles] = useState<ReturnType<typeof recoveryFiles> | null>(null);
  function offer(library: Library, preferences?: Backup['preferences']) {
    setFiles(recoveryFiles(library, preferences));
  }
  const dialog = files && (
    <PillSheet
      title="Back up in parts"
      subtitle="The library exceeds 20 MB. Download each file, then import them one at a time to restore."
      initialFocus=".pill-sheet-dismiss"
      onClose={() => setFiles(null)}
      actions={<span className="pill-sheet-context">20 MB per file</span>}
    >
      {files.oversized.length > 0 && (
        <p role="alert">
          These scores exceed 20 MB each and are missing from the files below. Keep the originals on
          this device. {files.oversized.join(', ')}
        </p>
      )}
      <div className="settings-backup-actions">
        {files.scores.map((json, i) => (
          <RecoveryFile
            key={i}
            name={`drumcharter-music-${files.date}-${i + 1}.json`}
            json={json}
            label={`Sheet Music${files.scores.length > 1 ? ` · ${i + 1} of ${files.scores.length}` : ''}`}
          />
        ))}
        {files.songs ? (
          <RecoveryFile
            name={`drumcharter-songs-${files.date}.json`}
            json={files.songs}
            label="Songs and setlists"
          />
        ) : (
          <p>
            Songs, setlists and Recently deleted together exceed 20 MB. Back up live projects
            separately from each project’s menu.
          </p>
        )}
      </div>
    </PillSheet>
  );
  return { offer, dialog };
}
