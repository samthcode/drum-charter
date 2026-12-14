/**
 * Drag reordering slots an item into a gap between rows: gap 0 is above the first row and gap n
 * below the last. The pointer picks the gap above a row while over its top half, and the gap
 * below it while over its bottom half.
 */
export function gapAt(rowIndex: number, rowTop: number, rowHeight: number, y: number): number {
  return rowIndex + (y > rowTop + rowHeight / 2 ? 1 : 0);
}

/**
 * The item whose place `from` takes when it slots into `gap`, the `(from, to)` pair the list
 * moves (`reorderSetlist`, `moveListenProvider`) take. Null for the gaps either side of `from`,
 * which leave it where it is.
 */
export function gapTarget(order: readonly string[], from: string, gap: number): string | null {
  const index = order.indexOf(from);
  if (index < 0 || gap === index || gap === index + 1) return null;
  return order[gap > index ? gap - 1 : gap] ?? null;
}
