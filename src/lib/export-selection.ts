import type { Library, Setlist } from './model-core';

/** The export page for songs chosen in Songs, printed like a setlist from their live charts. */
export const SELECTED_SONGS_EXPORT = '/songs/export';

const KEY = 'drumcharter:export-selection:v1';

/** Chart ids only, for this tab: a reload keeps the selection, and nothing is saved for later. */
export function rememberExportSelection(chartIds: readonly string[]) {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify(chartIds));
  } catch {
    /* Without storage the export page says there is nothing to export. */
  }
}

export function readExportSelection(): string[] {
  try {
    const ids: unknown = JSON.parse(window.sessionStorage.getItem(KEY) ?? '[]');
    return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/** A setlist of the chosen charts that is never saved. Charts deleted since are left out. */
export function selectionSetlist(library: Library, chartIds: readonly string[]): Setlist {
  const charts = new Set(library.charts.map((chart) => chart.id));
  return {
    id: 'selection',
    name: 'Songs',
    notes: '',
    updatedAt: '',
    entries: chartIds
      .filter((id) => charts.has(id))
      .map((id) => ({ id, chartId: id, versionId: '', note: '' })),
  };
}
