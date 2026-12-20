import metrics from './font-metrics.json';
import { PRINT_FACES, faceFor, type FaceId } from './faces';

type FaceMetrics = {
  upm: number;
  ascent: number;
  descent: number;
  cap: number;
  advances: Map<number, number>;
};

const decoded = new Map<FaceId, FaceMetrics>();

function face(id: FaceId): FaceMetrics {
  let found = decoded.get(id);
  if (found) return found;
  const raw = (
    metrics as Record<
      string,
      { upm: number; ascent: number; descent: number; cap: number; advances: number[] }
    >
  )[PRINT_FACES[id].file];
  const advances = new Map<number, number>();
  let codepoint = 0;
  for (let i = 0; i < raw.advances.length; i += 2) {
    codepoint += raw.advances[i];
    advances.set(codepoint, raw.advances[i + 1]);
  }
  found = { ...raw, advances };
  decoded.set(id, found);
  return found;
}

/** Ascent (positive) and descent (negative) as a fraction of the font size. */
export function faceExtent(id: FaceId) {
  const f = face(id);
  return { ascent: f.ascent / f.upm, descent: f.descent / f.upm, cap: f.cap / f.upm };
}

export const hasGlyph = (id: FaceId, codepoint: number) => face(id).advances.has(codepoint);

/** A face that can draw this character: the chosen face, then the other families in the same
 * style. A character no shipped face covers stays with the chosen face (drawn as a box). */
function coveringFace(id: FaceId, codepoint: number): FaceId {
  if (hasGlyph(id, codepoint)) return id;
  const { bold, italic } = PRINT_FACES[id];
  for (const family of ['legible', 'engraved'] as const) {
    const fallback = faceFor(family, { bold, italic });
    if (hasGlyph(fallback, codepoint)) return fallback;
  }
  return id;
}

/** Characters that never print: soft hyphens and zero-width joiners. */
const INVISIBLE = /[\u00ad\u200b-\u200d\u2060\ufeff]/g;
/** Line separators inside one run become spaces; the layout breaks lines itself. */
const WHITESPACE = /[\t\n\r\u2028\u2029]/g;

export function cleanText(text: string) {
  return text.replace(INVISIBLE, '').replace(WHITESPACE, ' ');
}

export type Segment = { text: string; face: FaceId };

/** Split text into runs that each one face can draw. */
export function segments(text: string, id: FaceId): Segment[] {
  const out: Segment[] = [];
  for (const char of cleanText(text)) {
    const chosen = coveringFace(id, char.codePointAt(0)!);
    const last = out.at(-1);
    if (last && last.face === chosen) last.text += char;
    else out.push({ text: char, face: chosen });
  }
  return out;
}

function advanceOf(id: FaceId, codepoint: number) {
  const f = face(id);
  // A missing glyph draws as .notdef; half an em is a fair stand-in for its width.
  return (f.advances.get(codepoint) ?? f.upm / 2) / f.upm;
}

/** Width in points of text set in a face at a size, glyph advances only (no kerning or
 * ligatures, matching the PDF writer and the preview's `font-kerning: none`). */
export function measure(text: string, id: FaceId, size: number): number {
  let width = 0;
  for (const segment of segments(text, id)) {
    for (const char of segment.text) width += advanceOf(segment.face, char.codePointAt(0)!);
  }
  return width * size;
}
