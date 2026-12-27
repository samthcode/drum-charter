import {
  MAX_BACKUP_BYTES,
  buildLocalBackup,
  downloadFile,
  fileSlug,
  selectBackupLibrary,
} from './library-store';
import { emptyLibrary, uid, type Backup, type Library } from './model-core';

function dateStamp(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export const BACKUP_TOO_LARGE = 'Backup exceeds 20 MB. Try a smaller project.';

type BackupScope = { chartIds?: readonly string[]; setlistId?: string };

/** A library that fails its own checks still goes into a file: a damaged copy beats none. */
function backupOf(
  library: Library,
  { chartIds, setlistId }: BackupScope,
  preferences?: Backup['preferences'],
): Backup {
  try {
    return buildLocalBackup(library, chartIds, setlistId, preferences);
  } catch {
    const envelope = buildLocalBackup(emptyLibrary(), undefined, undefined, preferences);
    return { ...envelope, library: selectBackupLibrary(library, chartIds, setlistId) };
  }
}

/**
 * Whether a file just made opens again, by the same rules as Import. In a worker, because a
 * large library takes seconds on a phone. Undefined if the check itself could not run.
 */
export function canRestore(json: string): Promise<boolean | undefined> {
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('../workers/backup-check.worker.ts', import.meta.url));
    } catch {
      resolve(undefined);
      return;
    }
    const finish = (restorable?: boolean) => {
      clearTimeout(timer);
      worker.terminate();
      resolve(restorable);
    };
    const timer = setTimeout(finish, 60_000);
    worker.onerror = () => finish();
    worker.onmessage = (event: MessageEvent<boolean>) => finish(event.data);
    worker.postMessage(json);
  });
}

/** On a full-library overflow, expose independently restorable v1 files.
 * Never divide a score between files. Use real byte counts including the
 * JSON envelope, separators and multi-byte titles. */
export function recoveryFiles(
  library: Library,
  preferences?: Backup['preferences'],
  limit = MAX_BACKUP_BYTES,
) {
  const encoder = new TextEncoder();
  const envelope = buildLocalBackup({ ...emptyLibrary(), sheetMusic: [] });
  const overhead = encoder.encode(JSON.stringify(envelope)).length;
  const scores: string[] = [];
  const oversized: string[] = [];
  let bytes = overhead;
  let part: NonNullable<Library['sheetMusic']> = [];
  const mixesOf = (sheets: typeof part) => {
    const mixes = sheets.flatMap(({ id }) => {
      const mix = library.scoreMixes?.[id];
      return mix ? [[id, mix] as const] : [];
    });
    return mixes.length ? { scoreMixes: Object.fromEntries(mixes) } : {};
  };
  function finish() {
    if (part.length)
      scores.push(
        JSON.stringify({
          ...envelope,
          library: { ...envelope.library, sheetMusic: part, ...mixesOf(part) },
        }),
      );
    part = [];
    bytes = overhead;
  }
  const batch = uid();
  for (const [index, score] of (library.sheetMusic ?? []).entries()) {
    const sheet = { ...score, recovery: { batch, index, sourceId: score.id } };
    const size = encoder.encode(JSON.stringify([sheet, mixesOf([sheet])])).length;
    if (bytes + size + (part.length ? 1 : 0) > limit) finish();
    if (size + overhead > limit) {
      oversized.push(sheet.name || 'Untitled score');
      continue;
    }
    bytes += size + (part.length ? 1 : 0);
    part.push(sheet);
  }
  finish();
  const rest = backupOf({ ...library, sheetMusic: [], scoreMixes: undefined }, {}, preferences);
  const json = JSON.stringify(rest);
  const songs = encoder.encode(json).length <= limit ? json : null;
  return { scores, songs, oversized, date: dateStamp(new Date()) };
}

/** The import limit applies to the actual UTF-8 file, not the JS string length. */
export function backupJson(backup: Backup): string | null {
  const json = JSON.stringify(backup);
  return new TextEncoder().encode(json).byteLength <= MAX_BACKUP_BYTES ? json : null;
}

/** Returns what was saved, for `canRestore`, or null if it was too large to save. */
function saveBackupFile(filename: string, backup: Backup) {
  const json = backupJson(backup);
  if (json === null) return null;
  downloadFile(filename, json, 'application/json');
  return json;
}

/** Download a full library backup with a consistent dated filename. */
export function downloadLibraryBackup(
  library: Library,
  prefix = 'drumcharter-library',
  preferences?: Backup['preferences'],
): string | null {
  const filename = `${prefix}-${dateStamp()}.json`;
  return saveBackupFile(filename, backupOf(library, {}, preferences));
}

/** Download some arrangements, or a setlist, as a project backup with a dated filename. */
export function downloadProjectBackup(
  library: Library,
  name: string,
  scope: BackupScope,
): string | null {
  const filename = `${fileSlug(name)}-project-${dateStamp()}.json`;
  return saveBackupFile(filename, backupOf(library, scope));
}

/**
 * Download edits a page left behind. They may be what the library refused, so a copy that fails
 * the usual checks is still handed over as it is. Returns what was saved, for `canRestore`.
 */
export function downloadLeftBehind(library: Library): string {
  const prefix = 'drumcharter-unsaved-edits';
  try {
    const json = downloadLibraryBackup(structuredClone(library), prefix);
    if (json) return json;
  } catch {
    /* Hand it over unchecked. */
  }
  const json = JSON.stringify({ library });
  downloadFile(`${prefix}-${dateStamp()}.json`, json, 'application/json');
  return json;
}
