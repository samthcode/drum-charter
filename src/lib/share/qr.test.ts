import { describe, expect, it } from 'vitest';
import {
  dataPlaces,
  formatBits,
  formatPlaces,
  gfMultiply,
  QR_MASKS,
  QR_QUIET,
  qrBlocks,
  qrCode,
  qrPath,
  qrPatterns,
  type QrCode,
} from './qr';

const LEVELS = ['L', 'M', 'Q', 'H'] as const;

/** Reads a clean code as a scanner would, checking everything it can be checked against. */
function scan({ size, dark }: QrCode) {
  const version = (size - 17) / 4;
  const { dark: fixed, reserved } = qrPatterns(version);
  const format = new Set(formatPlaces(size).flatMap((both) => both.map(([x, y]) => y * size + x)));
  reserved.forEach((held, i) => {
    if (held && !format.has(i)) expect(dark[i]).toBe(fixed[i]);
  });
  const formats = [0, 1].map((copy) =>
    formatPlaces(size).reduce((bits, both, i) => {
      const [x, y] = both[copy];
      return bits | (Number(dark[y * size + x]) << i);
    }, 0),
  );
  expect(formats[0]).toBe(formats[1]);
  const [level, mask] = LEVELS.flatMap((l) => QR_MASKS.map((_, m) => [l, m] as const)).find(
    ([l, m]) => formatBits(l, m) === formats[0],
  )!;

  const words: number[] = [];
  let i = 0;
  for (const place of dataPlaces(size, reserved)) {
    const bit = dark[place] !== QR_MASKS[mask](place % size, Math.floor(place / size));
    words[i >>> 3] = ((words[i >>> 3] ?? 0) << 1) | Number(bit);
    i++;
  }
  const { total, each, blocks } = qrBlocks(version, level);
  words.length = total;
  const short = blocks - (total % blocks);
  const length = Math.floor(total / blocks) - each;
  const parts: number[][] = Array.from({ length: blocks }, () => []);
  let next = 0;
  for (let at = 0; at <= length; at++)
    parts.forEach((part, block) => {
      if (at < length || block >= short) part.push(words[next++]);
    });
  const data = parts.flatMap((part) => [...part]);
  for (let at = 0; at < each; at++) parts.forEach((part) => part.push(words[next++]));
  // A codeword is a multiple of the generator, so every root of that gives nothing.
  for (const part of parts)
    for (let power = 0, root = 1; power < each; power++, root = gfMultiply(root, 2))
      expect(part.reduce((sum, byte) => gfMultiply(sum, root) ^ byte, 0)).toBe(0);

  const bits = data.map((byte) => byte.toString(2).padStart(8, '0')).join('');
  expect(bits.slice(0, 4)).toBe('0100');
  const start = 4 + (version < 10 ? 8 : 16);
  const count = parseInt(bits.slice(4, start), 2);
  const bytes = Array.from({ length: count }, (_, n) =>
    parseInt(bits.slice(start + n * 8, start + n * 8 + 8), 2),
  );
  return { text: new TextDecoder().decode(new Uint8Array(bytes)), version, level };
}

describe('QR codes', () => {
  it('read back at every size', () => {
    const versions = new Set<number>();
    const link = `https://drumcharter.example/s#1.${'aB3_-xYz9Q'.repeat(300)}`;
    // The longest text at each version's weakest correction, and one byte more.
    for (let version = 1; version <= 40; version++) {
      const most = Math.floor((qrBlocks(version, 'L').data * 8 - 4 - (version < 10 ? 8 : 16)) / 8);
      for (const length of [most, most + 1]) {
        const text = link.slice(0, length);
        const code = qrCode(text);
        if (length > 2953) {
          expect(code).toBeNull();
          continue;
        }
        const read = scan(code!);
        expect(read.text).toBe(text);
        versions.add(read.version);
      }
    }
    expect(versions.size).toBe(40);
  });

  it('hold what the standard says they can', () => {
    const bytes = (version: number, level: (typeof LEVELS)[number]) =>
      Math.floor((qrBlocks(version, level).data * 8 - 4 - (version < 10 ? 8 : 16)) / 8);
    expect(LEVELS.map((level) => bytes(1, level))).toEqual([17, 14, 11, 7]);
    expect(LEVELS.map((level) => bytes(10, level))).toEqual([271, 213, 151, 119]);
    expect(LEVELS.map((level) => bytes(25, level))).toEqual([1273, 997, 715, 535]);
    expect(LEVELS.map((level) => bytes(40, level))).toEqual([2953, 2331, 1663, 1273]);
  });

  it('correct as many errors as fit without growing', () => {
    expect(scan(qrCode('Hi')!)).toEqual({ text: 'Hi', version: 1, level: 'H' });
    expect(scan(qrCode('a'.repeat(14))!)).toMatchObject({ version: 1, level: 'M' });
    expect(scan(qrCode('Zoë — ♩ = 93')!).text).toBe('Zoë — ♩ = 93');
  });

  it('matches golden ISO/IEC 18004 matrices independently of the encoder helpers', () => {
    const render = (text: string) => {
      const { size, dark } = qrCode(text)!;
      return Array.from({ length: size }, (_, y) =>
        Array.from({ length: size }, (_, x) => (dark[y * size + x] ? '#' : '.')).join(''),
      );
    };
    expect(render('Hi')).toEqual([
      '#######.#...#.#######',
      '#.....#.#..#..#.....#',
      '#.###.#.#...#.#.###.#',
      '#.###.#...#.#.#.###.#',
      '#.###.#...###.#.###.#',
      '#.....#.###...#.....#',
      '#######.#.#.#.#######',
      '........#.#..........',
      '..###.#.###..###..###',
      '...###..#.######....#',
      '#.###.#.#..#.##.####.',
      '..###..##.#.#.###.#..',
      '#####.#..###..#.#.#.#',
      '........##...##..#...',
      '#######..##..###...#.',
      '#.....#.....###..#..#',
      '#.###.#.#.#..###..#..',
      '#.###.#.#..#...#..#..',
      '#.###.#.#..#.##.###..',
      '#.....#......####.#..',
      '#######...#.....####.',
    ]);
    expect(render('https://drumcharter.example/s#1.abc')).toEqual([
      '#######..#.#..#...##..#######',
      '#.....#.###..#...#.#..#.....#',
      '#.###.#..###...#....#.#.###.#',
      '#.###.#...##.#....#.#.#.###.#',
      '#.###.#.#.####..####..#.###.#',
      '#.....#..####.#######.#.....#',
      '#######.#.#.#.#.#.#.#.#######',
      '.................####........',
      '#.#.#.#..###....##..#...#..#.',
      '.##....#.#.###..###.###..#..#',
      '.###.##..#.##.#.#.#.#.###.###',
      '####.....#..###..#..#.#.#..#.',
      '.##..##.#.##..#.##.####..#.##',
      '.#.....#####..#.#....##..#..#',
      '..#...#.###..#......#..###.##',
      '##..##...#.#...#.#...#...#.#.',
      '.#.#..###.#.#...##...###.#.##',
      '....##..##...#..##..###..##.#',
      '#..#..###..##.#.#.....#....##',
      '.#.###..#.##.##.#####..#.#.#.',
      '#.#.#.#.#..##.#####.#####....',
      '........##.##.#....##...#.###',
      '#######...####...#.##.#.##.##',
      '#.....#....##..#.##.#...##..#',
      '#.###.#.#.###....#..#####...#',
      '#.###.#..#.##....###....#.###',
      '#.###.#.####.#...#####.###..#',
      '#.....#....###...##.##.#...#.',
      '#######.##.#..#.#####..##..##',
    ]);
  });

  it('draw every dark module, inside a quiet zone', () => {
    const code = qrCode('https://drumcharter.example/s#1.abc')!;
    const drawn = new Set<string>();
    for (const [, x, y, width] of qrPath(code).matchAll(/M(\d+) (\d+)h(\d+)v1h-\3z/g))
      for (let i = 0; i < Number(width); i++)
        drawn.add(`${Number(x) + i - QR_QUIET},${Number(y) - QR_QUIET}`);
    const dark = code.dark.flatMap((on, i) =>
      on ? [`${i % code.size},${Math.floor(i / code.size)}`] : [],
    );
    expect(drawn).toEqual(new Set(dark));
  });
});
