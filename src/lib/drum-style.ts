/** How a cross-stick is written: an x, or a circled x. Both stand on the snare's space. */
export const CROSS_STICKS = ['cross', 'circled'] as const;
export type CrossStick = (typeof CROSS_STICKS)[number];

/*
 * One reader's choice of signs, for every score on this device. It is kept here and not in a score,
 * which says what is played, so that the layout, the editor, the PDF and the thumbnails agree.
 * `PreferencesProvider` sets it. A component that remembers a drawing calls `useCrossStick`, and a
 * cache of one keeps the value it was made with.
 */
let current: CrossStick = 'cross';
const listeners = new Set<() => void>();

export const crossStick = () => current;
export function setCrossStick(value: CrossStick) {
  if (value === current) return;
  current = value;
  listeners.forEach((listener) => listener());
}
export function subscribeCrossStick(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
