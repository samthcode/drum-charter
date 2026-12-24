export type ReorderRow = { top: number; height: number };

/**
 * Where a dragged row will land: its new index in the list. `rows` are the resting boxes in
 * order, and `top` is where the dragged row's top edge is now. A neighbour gives way once the
 * dragged row's leading edge passes its middle, so rows of any height swap as they meet.
 * The first `fixed` rows never give way.
 */
export function dragIndex(rows: readonly ReorderRow[], from: number, top: number, fixed = 0) {
  const bottom = top + rows[from].height;
  let to = from;
  while (to + 1 < rows.length && bottom > rows[to + 1].top + rows[to + 1].height / 2) to++;
  if (to > from) return to;
  while (to - 1 >= fixed && top < rows[to - 1].top + rows[to - 1].height / 2) to--;
  return to;
}

/** How far row `index` moves aside while the row `from` is held over the place of row `to`. */
export function rowShift(rows: readonly ReorderRow[], index: number, from: number, to: number) {
  // The space the dragged row leaves behind: its height, plus any gap to the next row.
  const next = rows[from + 1];
  const previous = rows[from - 1];
  const gap = next
    ? next.top - rows[from].top - rows[from].height
    : previous
      ? rows[from].top - previous.top - previous.height
      : 0;
  const space = rows[from].height + gap;
  if (index > from && index <= to) return -space;
  if (index < from && index >= to) return space;
  return 0;
}

/**
 * Scroll speed in px per second for a pointer near the edge of the visible band: nothing in
 * the middle, rising to `max` at the edge itself and beyond it.
 */
export function edgeScrollSpeed(y: number, top: number, bottom: number, zone = 72, max = 900) {
  const reach = Math.min(zone, (bottom - top) / 3);
  if (reach <= 0) return 0;
  const ramp = (depth: number) => Math.min(1, depth / reach) ** 1.6 * max;
  if (y < top + reach) return -ramp(top + reach - y);
  if (y > bottom - reach) return ramp(y - (bottom - reach));
  return 0;
}
