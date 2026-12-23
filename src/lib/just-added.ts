/**
 * Sections Quick input has just added, for the chart that opens next to show and offer to undo.
 * The two are separate pages, so nothing of the first is left when the second appears.
 */
let added: { chartId: string; ids: readonly string[] } | null = null;

export function leaveAdded(chartId: string, ids: readonly string[]) {
  added = { chartId, ids };
}

/** The ids, once. */
export function takeAdded(chartId: string): readonly string[] {
  const ids = added?.chartId === chartId ? added.ids : [];
  added = null;
  return ids;
}
