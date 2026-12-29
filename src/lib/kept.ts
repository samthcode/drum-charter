/**
 * Work left on the device by a page that may be closed before it can be saved. localStorage is
 * written before a page can go, where an IndexedDB transaction may not finish. Each kind has its
 * own prefix, and each piece its own place, so two tabs closing together keep both.
 */
export const keepCopy = (key: string, copy: { at: string }) => write(key, JSON.stringify(copy));

function write(key: string, text: string) {
  try {
    localStorage.setItem(key, text);
    return true;
  } catch {
    return false; // Storage is full or blocked. An earlier copy in the same place stays.
  }
}

/**
 * Keep a copy that matters more than another kind does. If there is no room, those of the other
 * kind make way for it, oldest first. If it does not fit even then, they all stay.
 */
export function keepCopyOver(lesser: string, key: string, copy: { at: string }) {
  const text = JSON.stringify(copy);
  if (write(key, text)) return true;
  const moved: { key: string; text: string }[] = [];
  for (const old of textsOf(lesser).sort((a, b) => a.at.localeCompare(b.at))) {
    moved.push(old);
    dropCopy(old.key);
    if (write(key, text)) return true;
  }
  moved.forEach((old) => write(old.key, old.text));
  return false;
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

/** Each copy of one kind as it is written. One that cannot be read has no `at`, so is the oldest. */
const textsOf = (prefix: string) =>
  keysOf(prefix).map((key) => {
    const text = localStorage.getItem(key)!;
    return { key, text, at: read(text)?.at ?? '' };
  });

function read<Copy extends { at: string }>(text: string | null): Copy | undefined {
  try {
    const copy = JSON.parse(text!) as Copy | null;
    return typeof copy?.at === 'string' ? copy : undefined;
  } catch {
    return undefined;
  }
}

/** Every copy of one kind, newest first. One that cannot be read never hides the others. */
export const listCopies = <Copy extends { at: string }>(prefix: string): Copy[] =>
  keysOf(prefix)
    .flatMap((key) => read<Copy>(localStorage.getItem(key)) ?? [])
    .sort((a, b) => b.at.localeCompare(a.at));

/** Let go of every copy of one kind, readable or not. */
export function clearCopies(prefix: string) {
  keysOf(prefix).forEach(dropCopy);
}

export const DISMISSED_TIMING = 'drumcharter:timing-dismissed:v1:';
export const SCORE_DRAFTS = 'drumcharter:score-draft:v1:';
/** Asked by every page, so it lives apart from the drafts' own module, which knows about music. */
export const hasScoreDrafts = () => keysOf(SCORE_DRAFTS).length > 0;
