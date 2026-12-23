'use client';

import { BACKUP_TOO_LARGE, canRestore } from '@/lib/backup';
import { useToast } from './toast';

/** Long enough that most backups are checked before there is anything to say about it. */
const CHECKING_DELAY = 500;

/**
 * Say how a backup went. The file is already the person's own, but it is only called done, and
 * `onSafe` only runs, once it is known to open again.
 */
export function useBackupCheck() {
  const { showToast } = useToast();
  return async (json: string | null, done: string, onSafe?: () => void) => {
    if (json === null) {
      showToast(BACKUP_TOO_LARGE, { tone: 'notice', duration: 7000 });
      return;
    }
    const checking = setTimeout(
      () => showToast('Checking the backup…', { tone: 'notice', duration: 60_000 }),
      CHECKING_DELAY,
    );
    const restorable = await canRestore(json);
    clearTimeout(checking);
    if (restorable) {
      onSafe?.();
      showToast(done);
    } else
      showToast(
        restorable === false
          ? 'Backup downloaded, but something in it cannot be restored. Keep the original on this device.'
          : 'Backup downloaded, but it could not be checked. Try again to be sure.',
        { tone: 'notice', duration: 12_000 },
      );
  };
}
