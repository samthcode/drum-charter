import type { Chart } from './model-core';

/** Undo and redo for one chart, shared by every editor of it, so a cut can be undone from Chart. */
export type ChartHistory = { readonly past: Chart[]; readonly future: Chart[] };

const EMPTY: ChartHistory = { past: [], future: [] };
/** Whole snapshots are kept, so only the charts edited most recently hold theirs. */
const MAX_CHARTS = 4;
const histories = new Map<string, ChartHistory>();
const listeners = new Set<() => void>();
const editors = new Map<string, number>();
/** The chart as its last editor left it. */
const left = new Map<string, Chart>();

export const readHistory = (id: string): ChartHistory => histories.get(id) ?? EMPTY;

export function subscribeHistory(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function writeHistory(id: string, next: ChartHistory) {
  histories.delete(id);
  if (next.past.length || next.future.length) histories.set(id, next);
  if (histories.size > MAX_CHARTS) histories.delete(histories.keys().next().value!);
  for (const listener of listeners) listener();
}

/** What Undo would put back: the view and save time are not edits. */
const state = ({ source, content, originalSource }: Chart) =>
  JSON.stringify([source, content, originalSource]);

/**
 * An editor of this chart opens. A snapshot restores the whole chart, so if anything else changed
 * it while no editor was open (a rename, another tab), its old history goes.
 */
export function openHistory(id: string, chart: Chart | undefined) {
  const count = editors.get(id) ?? 0;
  editors.set(id, count + 1);
  const before = left.get(id);
  left.delete(id);
  if (!count && before && before !== chart && (!chart || state(before) !== state(chart)))
    writeHistory(id, EMPTY);
}

export function closeHistory(id: string, chart: Chart | undefined) {
  const count = (editors.get(id) ?? 1) - 1;
  if (count > 0) {
    editors.set(id, count);
    return;
  }
  editors.delete(id);
  if (chart && histories.has(id)) left.set(id, chart);
  else left.delete(id);
}
