/**
 * Splits the More menu's actions across its two pages without dropping any.
 *
 * Items opt into page 1 explicitly: `placement: 'tile'` asks for a quick tile and
 * `placement: 'primary'` for the short single-column list. Only `maxTiles` tiles are
 * shown; later tile requests fall back to the top of the list. Everything else stays
 * in its group on page 2, in its original order.
 */
export type ActionPlacement = 'tile' | 'primary';

export type PlacedAction = { placement?: ActionPlacement };

export type ActionGroup<T extends PlacedAction> = { label: string; items: T[] };

export function partitionChartActions<T extends PlacedAction>(
  groups: ActionGroup<T>[],
  maxTiles: number,
): { tiles: T[]; primary: T[]; groups: ActionGroup<T>[] } {
  const tileRequests: T[] = [];
  const primary: T[] = [];
  const rest: ActionGroup<T>[] = [];
  for (const group of groups) {
    const items: T[] = [];
    for (const item of group.items) {
      if (item.placement === 'tile') tileRequests.push(item);
      else if (item.placement === 'primary') primary.push(item);
      else items.push(item);
    }
    if (items.length > 0) rest.push({ label: group.label, items });
  }
  const tiles = tileRequests.slice(0, Math.max(0, maxTiles));
  return { tiles, primary: [...tileRequests.slice(tiles.length), ...primary], groups: rest };
}
