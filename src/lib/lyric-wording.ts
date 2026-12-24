import type { PastLine } from './lrclib-source';

/*
 * Lines written as references to the record's lines, so that only what a person typed is spelled
 * out. Positions count letters and digits, the one thing a line's fingerprint promises: spacing,
 * punctuation and case may all have changed since, on either side.
 */

/** `[line, from, to]`: letters `from` up to `to` of a record line, as they are or recased. */
export type Piece = string | [line: number, from: number, to: number, recased?: 'upper' | 'lower'];
/** A whole record line by its index, or the pieces of a line in order. */
export type Wording = number | Piece[];

type Letter = { start: number; end: number; folded: string };

function lettersOf(text: string): Letter[] {
  return Array.from(text.matchAll(/[\p{L}\p{M}\p{N}]/gu), (match) => ({
    start: match.index,
    end: match.index + match[0].length,
    folded: match[0].toLowerCase(),
  }));
}

const foldedText = (letters: readonly Letter[]) => letters.map((letter) => letter.folded).join('');

/** A lyric line whose letters are read once, however many pieces need them. */
export type LetteredLine = { text: string; letters: Letter[] };
export const lettered = (text: string): LetteredLine => ({ text, letters: lettersOf(text) });

export function readPiece(
  { text, letters }: LetteredLine,
  [, from, to, recased]: Exclude<Piece, string>,
): string | null {
  if (from >= to || to > letters.length) return null;
  const piece = text.slice(letters[from].start, letters[to - 1].end);
  return recased === 'upper'
    ? piece.toUpperCase()
    : recased === 'lower'
      ? piece.toLowerCase()
      : piece;
}

/** Words that agree this far, and at least two of them, are the same passage wherever they are. */
const PASSAGE_LETTERS = 10;
const MAX_PASSAGES_TRIED = 50;
/** Shorter words, such as “the”, belong to nobody and may as well be typed. */
const WORD_LETTERS = 4;

/** Whether a word starts (or, one along, ends) at each letter. The end of the line counts too. */
const wordEdges = ({ letters }: LetteredLine) => [
  ...letters.map((letter, at) => !at || letters[at - 1].end !== letter.start),
  true,
];

/**
 * Writes lines against `record`. `past` holds LRCLIB lines the record does not have: a line with
 * any of their words cannot be written down, and comes back as null.
 *
 * `standsFor` gives, for each line around the one being written, the record line it stands for.
 * Its words are looked for there first, and as far as the lines its neighbours stand for, where the
 * rest of a split or a joined line is. Elsewhere in the record, only passages and words of four
 * letters or more are, so no such word of the record is ever written out.
 */
export function wordingWriter(record: readonly { text: string }[], past: readonly PastLine[] = []) {
  const lines = [...record, ...past].map((line) => {
    const read = lettered(line.text);
    return { ...read, edges: wordEdges(read) };
  });
  const exact = new Map<string, number>();
  const folded = new Map<string, number>();
  const passages = new Map<string, [line: number, from: number][]>();
  const words = new Map<string, [line: number, from: number]>();
  const passageKey = (letters: readonly Letter[], at: number) =>
    foldedText(letters.slice(at, at + PASSAGE_LETTERS));
  lines.forEach(({ text, letters, edges }, line) => {
    if (!exact.has(text)) exact.set(text, line);
    const whole = foldedText(letters);
    // A repeated line needs trying only once.
    if (folded.has(whole)) return;
    folded.set(whole, line);
    if (line < record.length)
      for (let at = 0; at < letters.length; at++) {
        const word = edges[at] ? foldedText(letters.slice(at, edges.indexOf(true, at + 1))) : '';
        if (word.length >= WORD_LETTERS && !words.has(word)) words.set(word, [line, at]);
      }
    for (let at = 0; at + PASSAGE_LETTERS <= letters.length; at++) {
      if (!edges[at]) continue;
      const key = passageKey(letters, at);
      const found = passages.get(key);
      if (!found) passages.set(key, [[line, at]]);
      else if (found.length < MAX_PASSAGES_TRIED) found.push([line, at]);
    }
  });
  const pastText = lines.slice(record.length).map(({ letters }) => foldedText(letters));
  const pastIds = new Map(past.map((line, i) => [line.id, record.length + i]));

  const nearby = (standsFor: readonly (number | undefined)[], at: number) => {
    const own = standsFor[at];
    const before = standsFor.slice(0, at).findLast((line) => line !== undefined);
    const after = standsFor.slice(at + 1).find((line) => line !== undefined);
    const near = own === undefined ? [] : [own];
    if (!record.length) return near;
    const from = before ?? 0;
    const to = after ?? record.length - 1;
    for (let line = Math.min(from, to); line <= Math.max(from, to); line++) near.push(line);
    return near;
  };

  return (
    line: { id: string; text: string },
    standsFor: readonly (number | undefined)[],
    at: number,
  ): Wording | null => {
    const { text } = line;
    const own = standsFor[at];
    if (own !== undefined && record[own].text === text) return own;
    const same = exact.get(text);
    if (same !== undefined && same < record.length) return same;

    const mine = lettered(text);
    const { letters } = mine;
    const edges = wordEdges(mine);
    const whole = foldedText(letters);
    const near = [
      ...new Set([
        ...nearby(standsFor, at),
        ...[folded.get(whole), pastIds.get(line.id)].filter((i) => i !== undefined),
        // Part of a past line, however short, is taken for what is left of it after a split.
        ...(whole.length < WORD_LETTERS
          ? []
          : pastText.flatMap((text, i) => (text.includes(whole) ? record.length + i : []))),
      ]),
    ];

    const pieces: Piece[] = [];
    let typed = 0;
    const type = (end: number) => {
      if (end > typed) pieces.push(text.slice(typed, end));
      typed = Math.max(typed, end);
    };
    /** Write `length` letters as pieces, broken wherever the spacing or the case differs. */
    const refer = (start: number, other: number, from: number, length: number) => {
      const theirs = lines[other];
      const between = (side: LetteredLine, k: number) =>
        side.text.slice(side.letters[k - 1].end, side.letters[k].start);
      for (let k = 0; k < length;) {
        const reads = (to: number, way?: 'lower' | 'upper') =>
          readPiece(theirs, [other, from + k, from + to, way]) ===
          text.slice(letters[start + k].start, letters[start + to - 1].end);
        let ways: (undefined | 'lower' | 'upper')[] = [undefined, 'lower', 'upper'];
        let end = k;
        for (; end < length; end++) {
          if (end > k && between(mine, start + end) !== between(theirs, from + end)) break;
          const written = text.slice(letters[start + end].start, letters[start + end].end);
          const left = ways.filter(
            (way) => readPiece(theirs, [other, from + end, from + end + 1, way]) === written,
          );
          if (!left.length) break;
          ways = left;
        }
        // Recasing a run can differ from recasing its letters. One letter always reads right.
        if (end > k && !ways.some((way) => reads(end, way))) {
          end = k + 1;
          ways = [undefined, 'lower', 'upper'];
        }
        const way = ways.find((way) => end > k && reads(end, way));
        if (end > k && reads(end, way)) {
          type(letters[start + k].start);
          pieces.push(way ? [other, from + k, from + end, way] : [other, from + k, from + end]);
          typed = letters[start + end - 1].end;
        } else end = k + 1; // A letter with no plain upper or lower form is typed as it is.
        k = end;
      }
    };

    for (let start = 0; start < letters.length;) {
      if (!edges[start]) {
        start++;
        continue;
      }
      let best = { line: 0, from: 0, length: 0 };
      const consider = (other: number, from: number, passage: boolean) => {
        const theirs = lines[other];
        let length = 0;
        let words = 0;
        for (
          let k = 0;
          theirs.letters[from + k]?.folded === letters[start + k]?.folded &&
          start + k < letters.length;
          k++
        )
          if (edges[start + k + 1] && theirs.edges[from + k + 1]) {
            length = k + 1;
            words++;
          }
        if (passage && (length < PASSAGE_LETTERS || words < 2)) return;
        if (length > best.length) best = { line: other, from, length };
      };
      const rest = letters.length - start;
      for (const other of near)
        for (let from = 0; from < lines[other].letters.length && best.length < rest; from++)
          if (lines[other].edges[from]) consider(other, from, false);
      if (best.length < rest)
        for (const [other, from] of passages.get(passageKey(letters, start)) ?? [])
          consider(other, from, true);
      if (!best.length) {
        const word = words.get(foldedText(letters.slice(start, edges.indexOf(true, start + 1))));
        if (word) consider(...word, false);
      }
      if (!best.length) {
        start++;
        continue;
      }
      if (best.line >= record.length) return null;
      refer(start, best.line, best.from, best.length);
      start += best.length;
    }
    type(text.length);
    return pieces;
  };
}
