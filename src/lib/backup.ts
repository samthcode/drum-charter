import { buildLocalBackup, downloadFile, fileSlug } from './library-store';
import type { Backup, Library } from './model-core';

function dateStamp(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

/** Download a full library backup with a consistent dated filename. */
export function downloadLibraryBackup(
  library: Library,
  prefix = 'drumcharter-library',
  preferences?: Backup['preferences'],
): string {
  const filename = `${prefix}-${dateStamp()}.json`;
  downloadFile(
    filename,
    JSON.stringify(buildLocalBackup(library, undefined, undefined, preferences), null, 2),
    'application/json',
  );
  return filename;
}

/** Download a single chart or setlist project backup with a consistent dated filename. */
export function downloadProjectBackup(
  library: Library,
  name: string,
  scope: { chartId?: string; setlistId?: string },
): string {
  const filename = `${fileSlug(name)}-project-${dateStamp()}.json`;
  downloadFile(
    filename,
    JSON.stringify(buildLocalBackup(library, scope.chartId, scope.setlistId), null, 2),
    'application/json',
  );
  return filename;
}
