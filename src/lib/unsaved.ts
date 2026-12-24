import { clearCopies, dropCopy, keepCopyOver, listCopies, SCORE_DRAFTS } from './kept';
import type { Library } from './model-core';

/** One page's edit: `page` names a page load, `edit` counts up through its changes. */
export type PageEdit = { page: string; edit: number };

/** Edits a page left behind as it went, with the saved revision they were made on. */
export type Unsaved = PageEdit & { revision: number; at: string; library: Library };

const PREFIX = 'drumcharter:unsaved:v1:';

/**
 * A page that is closed or reloaded takes its unfinished IndexedDB transaction with it, so
 * edits not yet saved as it goes are left here too. Scores being written make way for them if
 * they must. A library too big even so is not kept, and an earlier copy from this page then stays.
 */
export function keepUnsaved(library: Library, from: PageEdit & { revision: number }) {
  const { page, edit, revision } = from;
  const kept: Unsaved = { page, edit, revision, at: new Date().toISOString(), library };
  keepCopyOver(SCORE_DRAFTS, PREFIX + page, kept);
}

export const dropUnsaved = (page: string) => dropCopy(PREFIX + page);
export const clearUnsaved = () => clearCopies(PREFIX);

/** Every copy left behind, newest first. */
export const listUnsaved = () => listCopies<Unsaved>(PREFIX);
