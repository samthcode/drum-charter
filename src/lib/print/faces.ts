/**
 * The print typefaces, shipped in `public/fonts` (SIL OFL 1.1, licences beside the files) and
 * precached for offline use. Files are the upstream releases, unmodified: Edwin and Petaluma
 * carry Reserved Font Names, so they are never converted or renamed.
 */
export const PRINT_FAMILIES = ['engraved', 'legible', 'handwritten'] as const;
export type PrintFamily = (typeof PRINT_FAMILIES)[number];

export type FaceStyle = { bold: boolean; italic: boolean };

export const PRINT_FACES = {
  'edwin-r': { file: 'Edwin-Roman.otf', family: 'engraved', bold: false, italic: false },
  'edwin-b': { file: 'Edwin-Bold.otf', family: 'engraved', bold: true, italic: false },
  'edwin-i': { file: 'Edwin-Italic.otf', family: 'engraved', bold: false, italic: true },
  'edwin-bi': { file: 'Edwin-BdIta.otf', family: 'engraved', bold: true, italic: true },
  'atk-r': {
    file: 'AtkinsonHyperlegibleNext-Regular.ttf',
    family: 'legible',
    bold: false,
    italic: false,
  },
  'atk-b': {
    file: 'AtkinsonHyperlegibleNext-Bold.ttf',
    family: 'legible',
    bold: true,
    italic: false,
  },
  'atk-i': {
    file: 'AtkinsonHyperlegibleNext-Italic.ttf',
    family: 'legible',
    bold: false,
    italic: true,
  },
  'atk-bi': {
    file: 'AtkinsonHyperlegibleNext-BoldItalic.ttf',
    family: 'legible',
    bold: true,
    italic: true,
  },
  // Petaluma Script has one weight; bold and italic use the same face rather than a synthetic one.
  pet: { file: 'PetalumaScript.otf', family: 'handwritten', bold: false, italic: false },
} as const satisfies Record<
  string,
  { file: string; family: PrintFamily; bold: boolean; italic: boolean }
>;
export type FaceId = keyof typeof PRINT_FACES;

export const FAMILY_NAMES: Record<PrintFamily, string> = {
  engraved: 'Edwin',
  legible: 'Atkinson Hyperlegible Next',
  handwritten: 'Petaluma Script',
};

/** The CSS family the preview draws a face with. Each face gets its own name, so the browser
 * never synthesises a weight or slant the PDF would not have. */
export const faceCss = (face: FaceId) => `dc-print-${face}`;

export function faceFor(family: PrintFamily, { bold, italic }: FaceStyle): FaceId {
  if (family === 'handwritten') return 'pet';
  const prefix = family === 'engraved' ? 'edwin' : 'atk';
  return `${prefix}-${bold ? (italic ? 'bi' : 'b') : italic ? 'i' : 'r'}` as FaceId;
}

export const fontUrl = (face: FaceId) => `/fonts/${PRINT_FACES[face].file}`;
