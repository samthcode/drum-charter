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
  /** Older drafts of the score, as they were when they were put off to begin this one. */
  over?: PutOff[];
};
type PutOff = Pick<ScoreDraft, 'id' | 'at'>;

const dropped = new Set<(id?: string) => void>();

/** Offers answered with "Not now" since this page opened. */
const putOff: ScoreDraft[] = [];
export const putOffScoreDraft = (draft: ScoreDraft) => void putOff.push(draft);

export function keepScoreDraft(draft: Omit<ScoreDraft, 'at' | 'over'>) {
  const over = putOff
    .filter((old) => old.id !== draft.id && draft.original && isDraftOf(old, draft.original))
    .map(({ id, at }) => ({ id, at }));
  const kept: ScoreDraft = { ...draft, at: new Date().toISOString(), over };
  return keepCopy(PREFIX + draft.id, kept);
}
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
export const holdScoreDraft = (id: string) => hold(PREFIX + id);
/** Mark a draft as offered in this tab. Others can still offer it, but none lets go of it for a
 * newer one while the person has yet to answer here. */
export const holdOffer = (id: string) => hold(OFFER + id);
const OFFER = 'offer:' + PREFIX;

function hold(name: string): () => void {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  void locks()
    ?.request(name, { mode: 'shared' }, () => held)
    .catch(() => {});
  return () => release();
}
/** Missing where the page is not served securely. A draft is then offered wherever it is found. */
const locks = () => navigator.locks as LockManager | undefined;

/** The names held in every tab, or nothing where the browser cannot tell. */
async function heldNames() {
  const all = await locks()
    ?.query()
    .catch(() => undefined);
  return all && new Set(all.held?.map((lock) => lock.name));
}

/**
 * The kept drafts that `fits` picks, newest first, less any still open in some tab or damaged.
 * One that was put off, to write a newer one found with it, goes. Any other was never answered
 * for, so it stays.
 */
export async function findScoreDrafts(fits: (draft: ScoreDraft) => boolean) {
  if (!listScoreDrafts().length) return [];
  const [held, { DrumSheetSchema }] = await Promise.all([heldNames(), import('./drum-schema')]);
  const found: ScoreDraft[] = [];
  // Read now, not before the wait: another tab may have written or dropped one since.
  for (const draft of listScoreDrafts()) {
    const sheet = DrumSheetSchema.safeParse(draft.sheet);
    const original = DrumSheetSchema.optional().safeParse(draft.original);
    if (held?.has(PREFIX + draft.id) || !sheet.success || !original.success) continue;
    const sound = { ...draft, sheet: sheet.data, original: original.data };
    if (!fits(sound)) continue;
    // Carried on with since it was put off, it is dated anew.
    const passed = found.some((newer) =>
      newer.over?.some(({ id, at }) => id === draft.id && at === draft.at),
    );
    if (passed && held && !held.has(OFFER + draft.id)) dropScoreDraft(draft.id);
    else found.push(sound);
  }
  return found;
}

/** Changes left unsaved in a score. `outdated` tells whether it was changed after they were
 * begun, so that they no longer belong over it. */
export type KeptChanges = { draft: ScoreDraft; outdated: (sheet: DrumSheet) => boolean };

/** The newest changes to a score, or the draft of them already on offer, as it is now. */
export async function findChanges(sheet: DrumSheet, offered?: string): Promise<KeptChanges | null> {
  const { DrumSheetSchema } = await import('./drum-schema');
  // Checking a library puts the fields of its notes in the schema's order, and scores are
  // compared as text, so a score as it is now goes through the schema as the draft's do.
  const same = (kept: DrumSheet, now: DrumSheet) => {
    const checked = DrumSheetSchema.safeParse(now);
    return sameScore(kept, checked.success ? checked.data : now);
  };
  const [draft] = await findScoreDrafts(
    (draft) =>
      isDraftOf(draft, sheet) && (offered ? draft.id === offered : !same(draft.sheet, sheet)),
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
  const held = await heldNames();
  for (const { id } of listScoreDrafts())
    if (held?.has(PREFIX + id))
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
