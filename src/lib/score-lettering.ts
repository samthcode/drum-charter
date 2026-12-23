import { boldLetters, italicLetters } from '@/components/edwin-letters';
import type { Box } from './polyrhythm-notation';

/*
 * Words on a score are drawn as outlines, like its symbols, so they need no font on screen and
 * come out the same in print. The size is the em, in the stave's units (ten to a space).
 */

export type Lettering = {
  d: string;
  /** Where the next word starts. */
  advance: number;
  /** The ink, from the start of the baseline. */
  box: Box;
};
export type Face = 'bold' | 'italic';

const FACES = { bold: boldLetters, italic: italicLetters };
const known = new Map<string, Lettering>();
const round = (n: number) => Math.round(n * 100) / 100;

export function lettering(text: string, size: number, face: Face = 'bold'): Lettering {
  const key = `${face}${size}:${text}`;
  const found = known.get(key);
  if (found) return found;
  const scale = size / 1000;
  const letters = FACES[face];
  let d = '';
  let advance = 0;
  const box: [number, number, number, number] = [Infinity, 0, -Infinity, 0];
  for (const char of text) {
    // The schema only stores characters that are here.
    const [width, outline] = letters[char] ?? letters[' '];
    let [x, y] = [0, 0];
    let start = [0, 0];
    for (const [, command, rest] of outline.matchAll(/([mlcz])([^mlcz]*)/g)) {
      if (command === 'z') {
        [x, y] = start;
        d += 'Z';
        continue;
      }
      const steps = rest.match(/-?\d+/g)!.map(Number);
      const points = steps.map((n, i) => n + (i % 2 ? y : x));
      [x, y] = points.slice(-2);
      if (command === 'm') start = [x, y];
      d +=
        command.toUpperCase() +
        points.map((n, i) => round((i % 2 ? 0 : advance) + n * scale)).join(' ');
      // A curve stays inside its control points.
      points.forEach((n, i) => {
        const at = (i % 2 ? 0 : advance) + n * scale;
        const side = i % 2;
        box[side] = Math.min(box[side], at);
        box[side + 2] = Math.max(box[side + 2], at);
      });
    }
    advance += width * scale;
  }
  if (box[0] > box[2]) box[0] = box[2] = 0;
  const made = { d, advance, box };
  if (known.size > 500) known.clear();
  known.set(key, made);
  return made;
}

/** Words broken over as few lines as fit, whole words only. */
export function wrapped(text: string, size: number, room: number) {
  const lines: string[] = [];
  for (const word of text.split(/\s+/)) {
    const longer = lines.length ? `${lines.at(-1)} ${word}` : word;
    if (lines.length && lettering(longer, size).advance <= room) lines.splice(-1, 1, longer);
    else lines.push(word);
  }
  return lines;
}
