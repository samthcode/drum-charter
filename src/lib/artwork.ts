/** Only Apple's artwork CDN is trusted for cover images (https, no custom port). */
export function appleArtwork(value: string | undefined) {
  try {
    const url = new URL(value ?? '');
    return url.protocol === 'https:' && url.hostname.endsWith('.mzstatic.com') && !url.port
      ? url.href
      : '';
  } catch {
    return '';
  }
}

/** Swap Apple's size segment (`…/100x100bb.jpg`) for a larger square; other URLs stay as they are. */
export function artworkAtSize(url: string, px: number) {
  return url.replace(/\/\d+x\d+(bb|cc|sr)?\.(jpg|jpeg|png|webp)$/i, `/${px}x${px}$1.$2`);
}

/** URLs to try in order: a sharper cover first when asked for, then the stored thumbnail. */
export function artworkCandidates(value: string | undefined, coverPx?: number): string[] {
  const original = appleArtwork(value);
  if (!original) return [];
  return [...new Set([coverPx ? artworkAtSize(original, coverPx) : original, original])];
}
