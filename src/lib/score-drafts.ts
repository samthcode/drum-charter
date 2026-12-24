import { allSheets, sameScore, type DrumSheet } from './drums';
import { clearCopies, dropCopy, keepCopy, listCopies, SCORE_DRAFTS as PREFIX } from './kept';
import type { Library } from './model-core';

/** A score being written when its page went: `original` is the score it changes, if it is one. */
export type ScoreDraft = {
  id: string;
  at: string;
  sheet: DrumSheet;
  bar: number;
  original?: DrumSheet;
};

const dropped = new Set<(id?: string) => void>();

export const keepScoreDraft = (draft: Omit<ScoreDraft, 'at'>) =>
  keepCopy(PREFIX + draft.id, { ...draft, at: new Date().toISOString() });
export const listScoreDrafts = () => listCopies<ScoreDraft>(PREFIX);

export function dropScoreDraft(id: string) {
  dropCopy(PREFIX + id);
  dropped.forEach((tell) => tell(id));
}
export function clearScoreDrafts() {
  clearCopies(PREFIX);
  dropped.forEach((tell) => tell());
}
/** Hear of each draft let go, or of them all going at once. */
export function onScoreDraftDropped(tell: (id?: string) => void) {
  dropped.add(tell);
  return () => void dropped.delete(tell);
}

/** Mark a draft as open in this tab, so that no other tab offers it. A closed tab lets go. */
export function holdScoreDraft(id: string): () => void {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  void locks()
    ?.request(PREFIX + id, { mode: 'shared' }, () => held)
    .catch(() => {});
  return () => release();
}
/** Missing where the page is not served securely. A draft is then offered wherever it is found. */
const locks = () => navigator.locks as LockManager | undefined;

async function openElsewhere(): Promise<Set<string | undefined>> {
  const held = await locks()
    ?.query()
    .catch(() => undefined);
  return new Set(held?.held?.map((lock) => lock.name));
}

/**
 * The kept drafts that `fits` picks, newest first, less any still open in some tab or damaged.
 * Only the newest draft of a score is ever offered, so any older ones it was picked with go.
 */
export async function findScoreDrafts(fits: (draft: ScoreDraft) => boolean) {
  if (!listScoreDrafts().length) return [];
  const [open, { DrumSheetSchema }] = await Promise.all([openElsewhere(), import('./drum-schema')]);
  const found: ScoreDraft[] = [];
  // Read now, not before the wait: another tab may have written or dropped one since.
  for (const draft of listScoreDrafts()) {
    const sheet = DrumSheetSchema.safeParse(draft.sheet);
    const original = DrumSheetSchema.optional().safeParse(draft.original);
    if (open.has(PREFIX + draft.id) || !sheet.success || !original.success) continue;
    const sound = { ...draft, sheet: sheet.data, original: original.data };
    if (!fits(sound)) continue;
    if (found.some((newer) => newer.original && isDraftOf(sound, newer.original)))
      dropScoreDraft(draft.id);
    else found.push(sound);
  }
  return found;
}

/** Changes left unsaved in a score. `outdated` tells whether it was changed after they were
 * begun, so that they no longer belong over it. */
export type KeptChanges = { draft: ScoreDraft; outdated: (sheet: DrumSheet) => boolean };

export async function findChanges(sheet: DrumSheet): Promise<KeptChanges | null> {
  const { DrumSheetSchema } = await import('./drum-schema');
  // Checking a library puts the fields of its notes in the schema's order, and scores are
  // compared as text, so a score as it is now goes through the schema as the draft's do.
  const same = (kept: DrumSheet, now: DrumSheet) => {
    const checked = DrumSheetSchema.safeParse(now);
    return sameScore(kept, checked.success ? checked.data : now);
  };
  const [draft] = await findScoreDrafts(
    (draft) => isDraftOf(draft, sheet) && !same(draft.sheet, sheet),
  );
  return draft ? { draft, outdated: (now) => !same(draft.original!, now) } : null;
}

/** Tell `show` which kept drafts `fits` picks, and again whenever a tab holding one lets go. A page
 * just reloaded or closed can hold its own for a moment more. */
export async function watchScoreDrafts(
  fits: (draft: ScoreDraft) => boolean,
  show: (drafts: ScoreDraft[]) => void,
  signal: AbortSignal,
) {
  const look = async () => {
    const found = await findScoreDrafts(fits);
    if (!signal.aborted) show(found);
  };
  await look();
  const open = await openElsewhere();
  for (const { id } of listScoreDrafts())
    if (open.has(PREFIX + id))
      void locks()
        ?.request(PREFIX + id, { signal }, () => {})
        // Only once this has let go too, or the draft would still count as open.
        .then(look)
        .catch(() => {});
}

const linkOf = (sheet: DrumSheet) => sheet.sourceId ?? sheet.id;
/** Whether a draft changes this score, here or in another place linked to the same one. */
export const isDraftOf = ({ original }: ScoreDraft, sheet: DrumSheet) =>
  !!original && (original.id === sheet.id || linkOf(original) === linkOf(sheet));

/** Whether nothing is left to open that would offer this draft: a new score, or one since gone. */
export const isDraftAlone = (draft: ScoreDraft, library: Library) =>
  !draft.original ||
  ![
    ...(library.sheetMusic ?? []),
    ...library.charts.flatMap((chart) => allSheets(chart.content)),
  ].some((sheet) => isDraftOf(draft, sheet));
