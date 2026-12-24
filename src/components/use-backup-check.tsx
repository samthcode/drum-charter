'use client';

import { useState } from 'react';
import { BACKUP_TOO_LARGE, canRestore } from '@/lib/backup';
import { useToast } from './toast';

/** Long enough that most backups are checked before there is anything to say about it. */
const CHECKING_DELAY = 500;

/**
 * Say how a backup went. The file is already the person's own, but it is only called done, and
 * `onSafe` only runs, once it is known to open again. Toasts wait behind an open sheet, so a
 * sheet that offers a backup shows `outcome` itself.
 */
export function useBackupCheck() {
  const { showToast } = useToast();
  const [message, setMessage] = useState('');

  async function reportBackup(json: string | null, done: string, onSafe?: () => void) {
    const say = (text: string, duration?: number) => {
      setMessage(text);
      showToast(text, duration ? { tone: 'notice', duration } : undefined);
    };
    setMessage('');
    if (json === null) return say(BACKUP_TOO_LARGE, 7000);
    const checking = setTimeout(() => say('Checking the backup…', 60_000), CHECKING_DELAY);
    const restorable = await canRestore(json);
    clearTimeout(checking);
    if (restorable) {
      onSafe?.();
      say(done);
    } else if (restorable === false)
      say(
        'Backup downloaded, but something in it cannot be restored. Keep the original on this device.',
        12_000,
      );
    else say('Backup downloaded, but it could not be checked. Try again to be sure.', 12_000);
  }

  // The live region stays mounted so each outcome is announced.
  const outcome = <div role="status">{message && <p className="callout">{message}</p>}</div>;
  return { reportBackup, outcome, message };
}
