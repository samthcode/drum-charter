import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { decodePDFRawStream, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Item } from './display';
import { PRINT_FACES, type FaceId } from './faces';
import { writePdf } from './pdf';

afterEach(() => vi.unstubAllGlobals());

describe('writePdf', () => {
  it('embeds CFF typefaces that PDF readers can open', async () => {
    vi.stubGlobal(
      'fetch',
      async (url: string) => new Response(await readFile(join('public', url))),
    );
    const faces = (Object.keys(PRINT_FACES) as FaceId[]).filter((face) =>
      PRINT_FACES[face].file.endsWith('.otf'),
    );
    const items: Item[] = faces.map((face, i) => ({
      kind: 'text',
      x: 40,
      y: 60 + i * 30,
      text: 'Verse 2 · 4/4 groove',
      face,
      size: 14,
      color: '#000000',
    }));
    const bytes = await writePdf([{ width: 595, height: 842, items, hits: [] }], { title: 'Test' });

    const pdf = await PDFDocument.load(bytes);
    const headers = pdf.context
      .enumerateIndirectObjects()
      .filter(
        ([, object]) =>
          object instanceof PDFRawStream &&
          object.dict.get(PDFName.of('Subtype')) === PDFName.of('CIDFontType0C'),
      )
      .map(([, object]) =>
        decodePDFRawStream(object as PDFRawStream)
          .decode()
          .slice(0, 4),
      );
    expect(headers).toHaveLength(faces.length);
    // CFF header: major 1, header size 4, and an offset size of 1 to 4 bytes.
    for (const [major, , size, offSize] of headers) {
      expect([major, size]).toEqual([1, 4]);
      expect(offSize).toBeGreaterThanOrEqual(1);
      expect(offSize).toBeLessThanOrEqual(4);
    }
  });
});
