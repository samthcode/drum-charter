/**
 * Two bytes per lyric line: enough to tell which lines a chart was made on and in what order,
 * and far too little to read a word back. Some 65,000 lines share every value.
 *
 * Fingerprints travel in shared charts, so another device must compute the same ones: nothing
 * here may depend on locale, and changing the hash orphans every fingerprint already sent.
 */

/** Wording only: case, punctuation and spacing often change between corrections of one lyric. */
function fingerprintText(text: string): string {
  const plain = text.normalize('NFKC').toLowerCase();
  const words = plain
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  // A line of symbols alone, such as “♪”, is still a line of its own.
  return words || plain.trim();
}

export function lineHash(text: string): number {
  let hash = 2166136261;
  for (const char of fingerprintText(text)) hash = Math.imul(hash ^ char.codePointAt(0)!, 16777619);
  // FNV leaves its last characters in the low bits, so mix before folding 32 bits into 16.
  hash = Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d);
  hash = Math.imul(hash ^ (hash >>> 13), 0x297a2d39);
  return (hash ^ (hash >>> 16)) & 0xffff;
}

export const lineHashes = (lines: readonly { text: string }[]) =>
  lines.map((line) => lineHash(line.text));

/** Big-endian pairs of bytes as unpadded base64url. */
export function encodeHashes(hashes: readonly number[]): string {
  return btoa(hashes.map((hash) => String.fromCharCode(hash >> 8, hash & 0xff)).join(''))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

/** The hashes in an encoded fingerprint, or null when it is not one. */
export function decodeHashes(encoded: string): number[] | null {
  let bytes: string;
  try {
    bytes = atob(encoded.replaceAll('-', '+').replaceAll('_', '/'));
  } catch {
    return null;
  }
  if (bytes.length % 2) return null;
  return Array.from(
    { length: bytes.length / 2 },
    (_, at) => (bytes.charCodeAt(at * 2) << 8) | bytes.charCodeAt(at * 2 + 1),
  );
}

export type LineAlignment = {
  /** Each old line's place among the new lines, in order; null when it has gone. */
  to: (number | null)[];
  /** Whether the old line has the same words in its new place, rather than only the same place. */
  same: boolean[];
};

/** More than any alignment of 800 lines can earn by keeping its matches together. */
const MATCH = 1024;
/** Lines between two matches pair off only in ones and twos, where a rewording is the likely reason. */
const MAX_REWORDED = 2;

/**
 * Line up two fingerprints: the longest common sequence, and of those the one in the fewest
 * pieces, so a chorus that went missing is missing as a block. Where a line or two changed
 * between the same neighbours, the new ones are taken as corrections of the old.
 */
export function alignHashes(before: readonly number[], after: readonly number[]): LineAlignment {
  // The original record needs no search, even if whole passages repeat.
  if (before.length === after.length && before.every((hash, i) => hash === after[i])) {
    return { to: before.map((_, i) => i), same: Array(before.length).fill(true) };
  }

  const width = after.length + 1;
  // best[1] scores the rest of both lists straight after a matched pair (or at the very start).
  const best = [0, 1].map(() => new Int32Array((before.length + 1) * width));
  best[1][before.length * width + after.length] = 1;
  for (let i = before.length - 1; i >= 0; i--)
    for (let j = after.length - 1; j >= 0; j--) {
      const at = i * width + j;
      const skip = Math.max(best[0][at + width], best[0][at + 1]);
      const match = before[i] === after[j] ? MATCH + best[1][at + width + 1] : -1;
      best[0][at] = Math.max(skip, match);
      best[1][at] = Math.max(skip, match + 1);
    }

  const to: (number | null)[] = Array(before.length).fill(null);
  const same: boolean[] = Array(before.length).fill(false);
  let joined = 1;
  let i = 0;
  let j = 0;
  while (i < before.length && j < after.length) {
    const at = i * width + j;
    if (before[i] === after[j] && best[joined][at] === MATCH + joined + best[1][at + width + 1]) {
      to[i] = j;
      same[i] = true;
      i++;
      j++;
      joined = 1;
    } else {
      if (best[0][at + width] >= best[0][at + 1]) i++;
      else j++;
      joined = 0;
    }
  }

  let old = 0;
  let next = 0;
  for (let at = 0; at <= before.length; at++) {
    if (at < before.length && !same[at]) continue;
    const end = at < before.length ? to[at]! : after.length;
    const changed = at - old;
    if (changed <= MAX_REWORDED && changed === end - next)
      for (let k = 0; k < changed; k++) to[old + k] = next + k;
    old = at + 1;
    next = end + 1;
  }
  return { to, same };
}

/** At least this share of both lyrics must be the same lines in the same order. */
export const MIN_MATCH_RATIO = 0.75;
/** Repeats of one line (“la la la”) say little, so this many different lines must agree... */
const MIN_DISTINCT = 3;
/** ...and this share of the different lines in both lyrics. */
const MIN_DISTINCT_RATIO = 0.5;

/**
 * How much of both lyrics is shared, from 0 to 1, and whether that is enough to say they are the
 * same song. A lyric too short to have three different lines must be identical, and one line
 * said over and over is never enough: at two bytes a line, that could be chance.
 */
export function matchStrength(
  before: readonly number[],
  after: readonly number[],
  { same }: LineAlignment,
): { ratio: number; confident: boolean } {
  const matched = before.filter((_, at) => same[at]);
  const total = before.length + after.length;
  const ratio = total ? (2 * matched.length) / total : 0;
  const distinct = new Set(matched).size;
  const possible = new Set(before).size + new Set(after).size;
  const confident =
    ratio === 1
      ? distinct >= 2
      : ratio >= MIN_MATCH_RATIO &&
        distinct >= MIN_DISTINCT &&
        (2 * distinct) / possible >= MIN_DISTINCT_RATIO;
  return { ratio, confident };
}
