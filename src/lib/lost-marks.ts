import type { DrumSheet } from './drums';

type Marks = Pick<DrumSheet, 'expressions' | 'signs' | 'rests' | 'passages' | 'jumps'>;

/** What to say when an edit takes a mark away that nobody asked it to. */
export const LOST_MARKS = 'A repeat or phrase mark no longer fitted.';
/** What to say when an edit breaks up an existing multi-bar rest on its own. */
export const LOST_REST = 'A multi-bar rest was written out.';

/** How many marks a score has of each kind. */
function count({ expressions = [], signs = [], rests = [], passages = [], jumps = [] }: Marks) {
  const counts = new Map<string, number>();
  const linked = signs.filter((s) => s.kind !== 'written').map(() => 'repeat');
  for (const kind of [
    ...expressions.map((e) => e.kind),
    ...linked,
    ...rests.map(() => 'rest'),
    ...passages.map(() => 'passage'),
    ...jumps.map(() => 'jump'),
  ])
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  return counts;
}
/** Whether an edit left fewer marks of any kind. A new one of another kind does not make up for
 * it, as when the feel is written again where a swell went. */
export function losesMarks(before: Marks, after: Marks) {
  const left = count(after);
  return [...count(before)].some(([kind, n]) => (left.get(kind) ?? 0) < n);
}
