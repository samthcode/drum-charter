/**
 * Writes `src/lib/print/font-metrics.json` from the shipped print fonts in `public/fonts`.
 * The export layout measures text with these advances, and the PDF embeds the same files,
 * so line and page breaks come out identical in the preview and the saved PDF.
 *
 * Run after changing a font: `node --import tsx scripts/font-metrics.ts`
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import fontkit from '@pdf-lib/fontkit';
import { PRINT_FACES } from '../src/lib/print/faces';

type Metrics = {
  upm: number;
  ascent: number;
  descent: number;
  cap: number;
  /** Codepoint deltas and advances, interleaved: [Δcp, advance, Δcp, advance, …]. */
  advances: number[];
};

export function faceMetrics(bytes: Uint8Array): Metrics {
  const font = fontkit.create(bytes as Buffer);
  const codepoints = [...new Set(font.characterSet)].sort((a, b) => a - b);
  const advances: number[] = [];
  let previous = 0;
  for (const codepoint of codepoints) {
    const glyph = font.glyphForCodePoint(codepoint);
    if (!glyph.id) continue;
    advances.push(codepoint - previous, Math.round(glyph.advanceWidth));
    previous = codepoint;
  }
  return {
    upm: font.unitsPerEm,
    ascent: font.ascent,
    descent: font.descent,
    cap: font.capHeight,
    advances,
  };
}

export function allMetrics(root: string) {
  const files = [...new Set(Object.values(PRINT_FACES).map((face) => face.file))];
  return Object.fromEntries(
    files.map((file) => [file, faceMetrics(readFileSync(join(root, 'public/fonts', file)))]),
  );
}

if (process.argv[1]?.endsWith('font-metrics.ts')) {
  const root = join(import.meta.dirname, '..');
  writeFileSync(
    join(root, 'src/lib/print/font-metrics.json'),
    JSON.stringify(allMetrics(root)) + '\n',
  );
}
