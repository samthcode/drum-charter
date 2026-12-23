/**
 * Work left on the device by a page that may be closed before it can be saved. localStorage is
 * written before a page can go, where an IndexedDB transaction may not finish. Each kind has its
 * own prefix, and each piece its own place, so two tabs closing together keep both.
 */
export function keepCopy(key: string, copy: { at: string }) {
  try {
    localStorage.setItem(key, JSON.stringify(copy));
    return true;
  } catch {
    return false; // Storage is full or blocked. An earlier copy in the same place stays.
  }
}

export function dropCopy(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* Nothing was kept where storage is blocked. */
  }
}

function keysOf(prefix: string): string[] {
  try {
    return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).filter(
      (key) => key.startsWith(prefix),
    );
  } catch {
    return []; // Storage is blocked.
  }
}

/** Every copy of one kind, newest first. One that cannot be read never hides the others. */
export function listCopies<Copy extends { at: string }>(prefix: string): Copy[] {
  return keysOf(prefix)
    .flatMap((key) => {
      try {
        const copy = JSON.parse(localStorage.getItem(key)!) as Copy | null;
        return typeof copy?.at === 'string' ? [copy] : [];
      } catch {
        return [];
      }
    })
    .sort((a, b) => b.at.localeCompare(a.at));
}

/** Let go of every copy of one kind, readable or not. */
export function clearCopies(prefix: string) {
  keysOf(prefix).forEach(dropCopy);
}

export const SCORE_DRAFTS = 'drumcharter:score-draft:v1:';
/** Asked by every page, so it lives apart from the drafts' own module, which knows about music. */
export const hasScoreDrafts = () => keysOf(SCORE_DRAFTS).length > 0;
