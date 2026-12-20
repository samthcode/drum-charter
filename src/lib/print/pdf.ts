import fontkit from '@pdf-lib/fontkit';
import {
  decodePDFRawStream,
  PDFDocument,
  PDFName,
  PDFRawStream,
  rgb,
  type PDFFont,
  type PDFPage,
} from 'pdf-lib';
import { fontUrl, type FaceId } from './faces';
import type { Item, Page } from './display';

/*
 * Writes laid-out pages to a PDF. Loaded on demand (pdf-lib and fontkit are large), and drawn
 * from the same display list as the on-screen preview, so the file matches what was shown.
 * Coordinates are PDF points from the top-left; pdf-lib's origin is bottom-left, hence `flip`.
 */

const fontBytes = new Map<FaceId, Promise<ArrayBuffer>>();

function loadFont(face: FaceId) {
  let bytes = fontBytes.get(face);
  if (!bytes) {
    bytes = fetch(fontUrl(face)).then((response) => {
      if (!response.ok) throw new Error(`Could not load the ${face} typeface.`);
      return response.arrayBuffer();
    });
    // A failed fetch (offline before the fonts were cached) can be retried on the next export.
    bytes.catch(() => fontBytes.delete(face));
    fontBytes.set(face, bytes);
  }
  return bytes;
}

function colour(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

function drawItem(page: PDFPage, item: Item, fonts: Map<FaceId, PDFFont>) {
  const flip = (y: number) => page.getHeight() - y;
  switch (item.kind) {
    case 'text':
      page.drawText(item.text, {
        x: item.x,
        y: flip(item.y),
        size: item.size,
        font: fonts.get(item.face)!,
        color: colour(item.color),
      });
      return;
    case 'rect':
      page.drawRectangle({
        x: item.x,
        y: flip(item.y + item.h),
        width: item.w,
        height: item.h,
        ...(item.fill ? { color: colour(item.fill) } : {}),
        ...(item.stroke
          ? { borderColor: colour(item.stroke), borderWidth: item.width ?? 0.5 }
          : { borderWidth: 0 }),
      });
      return;
    case 'line':
      page.drawLine({
        start: { x: item.x1, y: flip(item.y1) },
        end: { x: item.x2, y: flip(item.y2) },
        thickness: item.width,
        color: colour(item.color),
      });
      return;
    case 'music': {
      const ink = colour(item.color);
      const at = (x: number, y: number) => ({
        x: item.x + item.scale * x,
        y: flip(item.y + item.scale * y),
      });
      for (const shape of item.shapes) {
        switch (shape.kind) {
          case 'path':
            page.drawSvgPath(shape.d, {
              ...at(shape.tx, shape.ty),
              scale: item.scale * shape.s,
              ...(shape.stroke === undefined
                ? { color: ink }
                : { borderColor: ink, borderWidth: shape.stroke }),
            });
            break;
          case 'line':
            page.drawLine({
              start: at(shape.x1, shape.y1),
              end: at(shape.x2, shape.y2),
              thickness: shape.width * item.scale,
              color: ink,
              opacity: shape.opacity,
            });
            break;
          case 'circle':
            page.drawCircle({ ...at(shape.cx, shape.cy), size: shape.r * item.scale, color: ink });
            break;
        }
      }
      return;
    }
  }
}

const CFF = PDFName.of('CIDFontType0C');

/*
 * @pdf-lib/fontkit writes a CFF subset's header offSize from the source table's length, so the
 * byte is garbage. Apple's, FreeType's and PDFium's parsers then reject Edwin and Petaluma and
 * print substitute glyphs. Offsets in the subset are absolute dict operands, so 4 is always valid.
 */
function repairCffHeaders(pdf: PDFDocument) {
  for (const [ref, object] of pdf.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream) || object.dict.get(PDFName.of('Subtype')) !== CFF)
      continue;
    const font = decodePDFRawStream(object).decode();
    if (font[3] >= 1 && font[3] <= 4) continue;
    font[3] = 4;
    pdf.context.assign(ref, pdf.context.flateStream(font, { Subtype: 'CIDFontType0C' }));
  }
}

export type PdfMeta = { title: string; author?: string; subject?: string };

export async function writePdf(pages: readonly Page[], meta: PdfMeta): Promise<Uint8Array> {
  const used = new Set<FaceId>();
  for (const page of pages)
    for (const item of page.items) if (item.kind === 'text') used.add(item.face);
  const faces = [...used];
  const [pdf, ...bytes] = await Promise.all([PDFDocument.create(), ...faces.map(loadFont)]);
  pdf.registerFontkit(fontkit);
  const fonts = new Map<FaceId, PDFFont>();
  // Shaping is off, as in the preview and the layout metrics: the same glyphs, the same widths.
  const features = { liga: false, kern: false, calt: false, clig: false, dlig: false };
  await Promise.all(
    faces.map(async (face, i) => {
      fonts.set(face, await pdf.embedFont(bytes[i], { subset: true, features }));
    }),
  );
  pdf.setTitle(meta.title, { showInWindowTitleBar: true });
  if (meta.author) pdf.setAuthor(meta.author);
  if (meta.subject) pdf.setSubject(meta.subject);
  pdf.setCreator('DrumCharter');
  pdf.setProducer('DrumCharter');
  for (const laid of pages) {
    const page = pdf.addPage([laid.width, laid.height]);
    for (const item of laid.items) drawItem(page, item, fonts);
  }
  // Embeds the font subsets now, so their headers can be repaired before saving.
  await pdf.flush();
  repairCffHeaders(pdf);
  return pdf.save();
}
