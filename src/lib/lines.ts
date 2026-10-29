import { uid, type LyricLine } from './model';

/** Preserve IDs for unchanged lines, not for arbitrary textarea row positions.
 * A removed/replaced lyric loses its old cue selection instead of silently moving it.
 */
export function reconcileLines(previous: LyricLine[], text: string): LyricLine[] {
  const values = text === '' ? [] : text.replace(/\r\n?/g, '\n').split('\n');
  if (values.length > 800 || values.some((l) => l.length > 5000))
    throw new Error('Use at most 800 lines, each shorter than 5,000 characters.');
  const width = values.length + 1;
  const table = new Uint16Array((previous.length + 1) * width);
  for (let i = previous.length - 1; i >= 0; i--)
    for (let j = values.length - 1; j >= 0; j--) {
      table[i * width + j] =
        previous[i].text === values[j]
          ? table[(i + 1) * width + j + 1] + 1
          : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  const retained = new Map<number, LyricLine>();
  let i = 0,
    j = 0;
  while (i < previous.length && j < values.length) {
    if (previous[i].text === values[j]) {
      retained.set(j, previous[i]);
      i++;
      j++;
    } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) i++;
    else j++;
  }
  return values.map((line, index) =>
    retained.has(index)
      ? { ...retained.get(index)! }
      : { id: uid(), text: line, stanza: 0, time: null },
  );
}
