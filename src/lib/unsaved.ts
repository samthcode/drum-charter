import type { Library } from './model-core';

/** One page's edit: `page` names a page load, `edit` counts up through its changes. */
export type PageEdit = { page: string; edit: number };

/** Edits a page left behind as it went, with the saved revision they were made on. */
export type Unsaved = PageEdit & { revision: number; at: string; library: Library };

const PREFIX = 'drumcharter:unsaved:v1:';

/**
 * A page that is closed or reloaded takes its unfinished IndexedDB transaction with it, so
 * edits not yet saved as it goes are left here too: localStorage is written before the page
 * can go. Each page has its own place, so two closing together keep both. A library too big
 * for it is not kept, and an earlier copy from this page then stays.
 */
export function keepUnsaved(library: Library, from: PageEdit & { revision: number }) {
  const { page, edit, revision } = from;
  const kept: Unsaved = { page, edit, revision, at: new Date().toISOString(), library };
  try {
    localStorage.setItem(PREFIX + page, JSON.stringify(kept));
  } catch {
    /* Storage is full or blocked. */
  }
}

export function dropUnsaved(page: string) {
  try {
    localStorage.removeItem(PREFIX + page);
  } catch {
    /* Nothing was kept where storage is blocked. */
  }
}

/** Every copy left behind, newest first. */
export function listUnsaved(): Unsaved[] {
  try {
    return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)
      .filter((key) => key.startsWith(PREFIX))
      .map((key) => JSON.parse(localStorage.getItem(key)!) as Unsaved)
      .sort((a, b) => b.at.localeCompare(a.at));
  } catch {
    return []; // Storage is blocked.
  }
}
