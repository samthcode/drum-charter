/**
 * QR codes (ISO/IEC 18004) for links, made on the device: byte mode, versions 1 to 40. The code
 * is as small as the text allows, with the strongest error correction that fits at that size.
 */

export type QrCode = {
  /** Modules along each side, without the quiet zone. */
  size: number;
  /** Row by row, true where dark. */
  dark: readonly boolean[];
};

const LEVELS = ['L', 'M', 'Q', 'H'] as const;
type Level = (typeof LEVELS)[number];
const FORMAT_BITS: Record<Level, number> = { L: 1, M: 0, Q: 3, H: 2 };
/** Error correction codewords in each block, then the number of blocks, by version from 1. */
const CORRECTION: Record<Level, { each: string; blocks: string }> = {
  L: {
    each: '7 10 15 20 26 18 20 24 30 18 20 24 26 30 22 24 28 30 28 28 28 28 30 30 26 28 30 30 30 30 30 30 30 30 30 30 30 30 30 30',
    blocks:
      '1 1 1 1 1 2 2 2 2 4 4 4 4 4 6 6 6 6 7 8 8 9 9 10 12 12 12 13 14 15 16 17 18 19 19 20 21 22 24 25',
  },
  M: {
    each: '10 16 26 18 24 16 18 22 22 26 30 22 22 24 24 28 28 26 26 26 26 28 28 28 28 28 28 28 28 28 28 28 28 28 28 28 28 28 28 28',
    blocks:
      '1 1 1 2 2 4 4 4 5 5 5 8 9 9 10 10 11 13 14 16 17 17 18 20 21 23 25 26 28 29 31 33 35 37 38 40 43 45 47 49',
  },
  Q: {
    each: '13 22 18 26 18 24 18 22 20 24 28 26 24 20 30 24 28 28 26 30 28 30 30 30 30 28 30 30 30 30 30 30 30 30 30 30 30 30 30 30',
    blocks:
      '1 1 2 2 4 4 6 6 8 8 8 10 12 16 12 17 16 18 21 20 23 23 25 27 29 34 34 35 38 40 43 45 48 51 53 56 59 62 65 68',
  },
  H: {
    each: '17 28 22 16 22 28 26 26 24 28 24 28 22 24 24 30 28 28 26 28 30 24 30 30 30 30 30 30 30 30 30 30 30 30 30 30 30 30 30 30',
    blocks:
      '1 1 2 4 4 4 5 6 8 8 11 11 16 16 18 16 19 21 25 25 25 34 30 32 35 37 40 42 45 48 51 54 57 60 63 66 70 74 77 81',
  },
};
const at = (row: string, version: number) => Number(row.split(' ')[version - 1]);

/** Codewords a version holds, for data and correction together. */
function capacity(version: number): number {
  let modules = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const alignments = Math.floor(version / 7) + 2;
    modules -= (25 * alignments - 10) * alignments - 55;
    if (version >= 7) modules -= 36;
  }
  return Math.floor(modules / 8);
}

/** How a version divides at a level: every block has `each` correction codewords. */
export function qrBlocks(version: number, level: Level) {
  const total = capacity(version);
  const each = at(CORRECTION[level].each, version);
  const blocks = at(CORRECTION[level].blocks, version);
  return { total, each, blocks, data: total - each * blocks };
}

const countBits = (version: number) => (version < 10 ? 8 : 16);
const holds = (version: number, level: Level, bytes: number) =>
  4 + countBits(version) + bytes * 8 <= qrBlocks(version, level).data * 8;

/* Reed–Solomon over GF(256) with the QR polynomial. */
export function gfMultiply(a: number, b: number): number {
  let product = 0;
  for (let bit = 7; bit >= 0; bit--) {
    product = (product << 1) ^ ((product >>> 7) * 0x11d);
    product ^= ((b >>> bit) & 1) * a;
  }
  return product;
}
function divisor(degree: number): number[] {
  const result = Array<number>(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMultiply(result[j], root) ^ (result[j + 1] ?? 0);
    }
    root = gfMultiply(root, 2);
  }
  return result;
}
function remainder(data: readonly number[], by: readonly number[]): number[] {
  const result = by.map(() => 0);
  for (const byte of data) {
    const factor = byte ^ result.shift()!;
    result.push(0);
    by.forEach((coefficient, i) => (result[i] ^= gfMultiply(coefficient, factor)));
  }
  return result;
}

/** Data padded to size, split into blocks, corrected, and dealt out a codeword at a time. */
function codewords(bytes: Uint8Array, version: number, level: Level): number[] {
  const { total, each, blocks, data } = qrBlocks(version, level);
  const bits: number[] = [];
  const put = (value: number, length: number) => {
    for (let bit = length - 1; bit >= 0; bit--) bits.push((value >>> bit) & 1);
  };
  put(4, 4);
  put(bytes.length, countBits(version));
  for (const byte of bytes) put(byte, 8);
  put(0, Math.min(4, data * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  for (let pad = 0xec; bits.length < data * 8; pad ^= 0xec ^ 0x11) put(pad, 8);
  const words = Array.from({ length: data }, (_, i) =>
    bits.slice(i * 8, i * 8 + 8).reduce((byte, bit) => byte * 2 + bit, 0),
  );

  // The first blocks are one codeword shorter where they cannot all be the same.
  const short = blocks - (total % blocks);
  const length = Math.floor(total / blocks) - each;
  const by = divisor(each);
  const parts: { data: number[]; correction: number[] }[] = [];
  for (let block = 0, from = 0; block < blocks; block++) {
    const part = words.slice(from, (from += length + Number(block >= short)));
    parts.push({ data: part, correction: remainder(part, by) });
  }
  const dealt: number[] = [];
  for (let i = 0; i <= length; i++)
    for (const part of parts) if (i < part.data.length) dealt.push(part.data[i]);
  for (let i = 0; i < each; i++) for (const part of parts) dealt.push(part.correction[i]);
  return dealt;
}

function alignmentCentres(version: number): number[] {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const last = version * 4 + 10;
  const step = Math.floor((version * 8 + count * 3 + 5) / (count * 4 - 4)) * 2;
  const centres = [6];
  for (let i = 0, centre = last; i < count - 1; i++, centre -= step) centres.splice(1, 0, centre);
  return centres;
}

export const QR_MASKS: readonly ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** The finder, timing, alignment and version patterns, which every code of a version shares. */
export function qrPatterns(version: number) {
  const size = version * 4 + 17;
  const dark = Array<boolean>(size * size).fill(false);
  const reserved = Array<boolean>(size * size).fill(false);
  const set = (x: number, y: number, value: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    dark[y * size + x] = value;
    reserved[y * size + x] = true;
  };
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [
    [3, 3],
    [size - 4, 3],
    [3, size - 4],
  ])
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        set(cx + dx, cy + dy, ring !== 2 && ring !== 4);
      }
  const centres = alignmentCentres(version);
  const last = centres.length - 1;
  centres.forEach((cx, i) =>
    centres.forEach((cy, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++)
          set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }),
  );
  if (version >= 7) {
    let check = version;
    for (let i = 0; i < 12; i++) check = (check << 1) ^ ((check >>> 11) * 0x1f25);
    const bits = (version << 12) | check;
    for (let i = 0; i < 18; i++) {
      const value = ((bits >>> i) & 1) === 1;
      const near = Math.floor(i / 3);
      const far = size - 11 + (i % 3);
      set(far, near, value);
      set(near, far, value);
    }
  }
  // Kept free for the format, which says the level and mask.
  formatPlaces(size).forEach((places) => places.forEach(([x, y]) => set(x, y, false)));
  set(8, size - 8, true);
  return { size, dark, reserved };
}

/** Where each of the 15 format bits stands, lowest first: twice over. */
export function formatPlaces(size: number): [number, number][][] {
  return Array.from({ length: 15 }, (_, i) => [
    i < 6 ? [8, i] : i === 6 ? [8, 7] : i === 7 ? [8, 8] : i === 8 ? [7, 8] : [14 - i, 8],
    i < 8 ? [size - 1 - i, 8] : [8, size - 15 + i],
  ]);
}
export function formatBits(level: Level, mask: number): number {
  const data = (FORMAT_BITS[level] << 3) | mask;
  let check = data;
  for (let i = 0; i < 10; i++) check = (check << 1) ^ ((check >>> 9) * 0x537);
  return ((data << 10) | check) ^ 0x5412;
}

/** Every free module in the order codewords fill them: up and down pairs of columns. */
export function* dataPlaces(size: number, reserved: readonly boolean[]) {
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let i = 0; i < size; i++)
      for (const x of [right, right - 1]) {
        const up = ((right + 1) & 2) === 0;
        const y = up ? size - 1 - i : i;
        if (!reserved[y * size + x]) yield y * size + x;
      }
  }
}

/** How hard a pattern is to read: long runs, blocks, false finders and an uneven balance. */
function penalty(dark: readonly boolean[], size: number): number {
  let score = 0;
  let count = 0;
  const line = (cell: (i: number) => boolean) => {
    let run = 0;
    let bits = 0;
    for (let i = 0; i < size; i++) {
      run = i && cell(i) === cell(i - 1) ? run + 1 : 1;
      if (run === 5) score += 3;
      else if (run > 5) score++;
      bits = ((bits << 1) | Number(cell(i))) & 0x7ff;
      if (i >= 10 && (bits === 0b10111010000 || bits === 0b00001011101)) score += 40;
    }
  };
  for (let a = 0; a < size; a++) {
    line((i) => dark[a * size + i]);
    line((i) => dark[i * size + a]);
    for (let b = 0; b < size; b++) {
      const cell = dark[a * size + b];
      count += Number(cell);
      if (
        a &&
        b &&
        cell === dark[a * size + b - 1] &&
        cell === dark[(a - 1) * size + b] &&
        cell === dark[(a - 1) * size + b - 1]
      )
        score += 3;
    }
  }
  return score + Math.floor(Math.abs((count * 100) / (size * size) - 50) / 5) * 10;
}

/** Null when the text is too long for any QR code. */
export function qrCode(text: string): QrCode | null {
  const bytes = new TextEncoder().encode(text);
  let version = 1;
  while (version <= 40 && !holds(version, 'L', bytes.length)) version++;
  if (version > 40) return null;
  const level = LEVELS.findLast((candidate) => holds(version, candidate, bytes.length))!;

  const { size, dark, reserved } = qrPatterns(version);
  const words = codewords(bytes, version, level);
  const places = [...dataPlaces(size, reserved)];
  let best: { score: number; dark: boolean[] } | null = null;
  QR_MASKS.forEach((mask, number) => {
    const masked = [...dark];
    places.forEach((place, i) => {
      const bit = (((words[i >>> 3] ?? 0) >>> (7 - (i & 7))) & 1) === 1;
      masked[place] = bit !== mask(place % size, Math.floor(place / size));
    });
    const bits = formatBits(level, number);
    formatPlaces(size).forEach((both, i) => {
      for (const [x, y] of both) masked[y * size + x] = ((bits >>> i) & 1) === 1;
    });
    const score = penalty(masked, size);
    if (!best || score < best.score) best = { score, dark: masked };
  });
  return { size, dark: best!.dark };
}

/** Light modules that must surround a code. */
export const QR_QUIET = 4;

/** The dark modules as one SVG path, in a box of `size + 2 * QR_QUIET` units. */
export function qrPath({ size, dark }: QrCode): string {
  let path = '';
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      if (!dark[y * size + x]) continue;
      let end = x + 1;
      while (end < size && dark[y * size + end]) end++;
      path += `M${x + QR_QUIET} ${y + QR_QUIET}h${end - x}v1h${x - end}z`;
      x = end;
    }
  return path;
}
