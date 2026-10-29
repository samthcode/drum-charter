import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

/** Inspect the generated PDF itself, not just its HTML preview or file signature. */
export async function pdfGeometry(bytes: Uint8Array) {
  const document = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: true }).promise;
  try {
    const pages = [];
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const bounds = content.items.flatMap((item) => {
        if (!('str' in item) || !item.str.trim()) return [];
        const height = Math.hypot(item.transform[2], item.transform[3]);
        const font = content.styles[item.fontName];
        const baseline = viewport.height - item.transform[5];
        return [
          {
            left: item.transform[4],
            right: item.transform[4] + item.width,
            top: baseline - height * (font.ascent ?? 0.8),
            bottom: baseline - height * (font.descent ?? -0.2),
            text: item.str,
          },
        ];
      });
      pages.push({
        number,
        width: viewport.width,
        height: viewport.height,
        left: Math.min(...bounds.map((b) => b.left)),
        right: viewport.width - Math.max(...bounds.map((b) => b.right)),
        top: Math.min(...bounds.map((b) => b.top)),
        bottom: viewport.height - Math.max(...bounds.map((b) => b.bottom)),
        text: bounds
          .map((b) => b.text)
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim(),
      });
    }
    return pages;
  } finally {
    await document.destroy();
  }
}
