/**
 * Colour washes built from album covers: the predominant colours of each cover, blended as
 * soft pools of colour. The maths is pure so it can be tested; `cover-wash.tsx`
 * samples the pixels in the browser.
 */

export type Rgb = readonly [number, number, number];

/** Covers are sampled at this size: enough to find their main colours, cheap to read. */
export const SAMPLE_PX = 32;

function hsl([r, g, b]: Rgb) {
  const red = r / 255;
  const green = g / 255;
  const blue = b / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const light = (max + min) / 2;
  const delta = max - min;
  if (delta === 0) return { h: 0, s: 0, l: light };
  const s = delta / (1 - Math.abs(2 * light - 1));
  let h =
    max === red
      ? ((green - blue) / delta) % 6
      : max === green
        ? (blue - red) / delta + 2
        : (red - green) / delta + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, s, l: light };
}

function rgb(h: number, s: number, l: number): Rgb {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] =
    h < 60
      ? [c, x, 0]
      : h < 120
        ? [x, c, 0]
        : h < 180
          ? [0, c, x]
          : h < 240
            ? [0, x, c]
            : h < 300
              ? [x, 0, c]
              : [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

function distance(a: Rgb, b: Rgb) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

/**
 * The predominant colours of an image's RGBA pixels, most prominent first. Pixels are grouped
 * into coarse colour buckets; vivid buckets count for more than grey ones so a small splash of
 * colour can beat a large flat background, and near-duplicates are skipped.
 */
export function dominantColours(pixels: ArrayLike<number>, max = 3): Rgb[] {
  const buckets = new Map<number, { r: number; g: number; b: number; n: number }>();
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];
    const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.r += r;
      bucket.g += g;
      bucket.b += b;
      bucket.n += 1;
    } else buckets.set(key, { r, g, b, n: 1 });
  }
  const ranked = [...buckets.values()]
    .map(({ r, g, b, n }) => {
      const colour: Rgb = [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
      const { s, l } = hsl(colour);
      // Near-black and near-white say little about a cover; saturation says a lot.
      const tone = l < 0.08 || l > 0.94 ? 0.25 : 1;
      return { colour, score: n * (0.35 + s) * tone };
    })
    .sort((a, b) => b.score - a.score);
  const picked: Rgb[] = [];
  for (const { colour } of ranked) {
    if (picked.length >= max) break;
    if (picked.every((other) => distance(other, colour) > 56)) picked.push(colour);
  }
  return picked;
}

/**
 * A colour tuned to sit behind white text on the dark canvas: lightness capped so pale covers
 * still read as colour, saturation lifted a little so muddy covers do not turn grey.
 */
export function washTone(colour: Rgb): Rgb {
  const { h, s, l } = hsl(colour);
  return rgb(h, Math.min(1, s < 0.08 ? s : s * 1.15 + 0.05), Math.min(0.4, Math.max(0.2, l)));
}

/** A slightly lighter or darker shade of a colour, for covers with only one or two colours. */
function shade(colour: Rgb, amount: number): Rgb {
  const { h, s, l } = hsl(colour);
  return rgb(h, s, Math.min(0.4, Math.max(0.14, l + amount)));
}

/** How well two colours sit together: close neighbours or near-opposites, not a clash. */
export function harmony(a: Rgb, b: Rgb) {
  const one = hsl(a);
  const two = hsl(b);
  // Greys go with anything.
  if (one.s < 0.12 || two.s < 0.12) return 0.8;
  const gap = Math.abs(one.h - two.h) % 360;
  const hue = Math.min(gap, 360 - gap);
  if (hue < 12) return 0.45; // Too alike to read as two colours.
  if (hue <= 60) return 1; // Analogous.
  if (hue >= 150) return 0.9; // Complementary.
  if (hue <= 90) return 0.7;
  return 0.35; // A quarter to a third of the wheel apart: the pairs that clash.
}

/** True for two saturated colours a quarter to a third of the colour wheel apart. */
export function clashes(a: Rgb, b: Rgb) {
  return harmony(a, b) < 0.4;
}

/**
 * At most three colours for a wash, chosen to sit well together. Candidates are each cover's
 * colours in prominence order (every cover's main colour, then every second colour, and so on).
 * The first is always kept; of the sets it can lead, the one that best balances harmony against
 * prominence wins, so a clashing accent loses to a quieter colour that suits the rest. Covers with fewer colours
 * get shades of their own so the wash still has depth. Returned lead colour first.
 *
 * `suit` is the lead colour of a wash already behind this one (Home's pinned card sits on the
 * Latest wash). Then colours that clash with `suit` are left out, nothing is forced to lead and
 * every colour is also scored against `suit`, so the card's colours sit well with the page's.
 * When every colour clashes, the wash takes `suit` itself.
 */
export function washColours(palettes: readonly (readonly Rgb[])[], suit?: Rgb): Rgb[] {
  const depth = Math.max(0, ...palettes.map((palette) => palette.length));
  const candidates: Rgb[] = [];
  for (let index = 0; index < depth; index++) {
    for (const palette of palettes) {
      const colour = palette[index];
      if (colour && candidates.every((other) => distance(other, colour) > 24)) {
        candidates.push(colour);
      }
    }
  }
  // Judged as toned, since toning lifts saturation: a muted colour can pass as grey, then clash.
  const pool = candidates.filter((colour) => !suit || !clashes(washTone(colour), suit)).slice(0, 9);
  // `suit` is a wash colour already, so it is not toned again.
  if (pool.length === 0) return suit ? withShades([suit], suit) : [];
  const prominence = (index: number) => 1 / (1 + index * 0.35);
  let best: number[] = [0];
  let bestScore = -Infinity;
  const consider = (set: number[]) => {
    let pairs = 0;
    let fit = 0;
    for (let a = 0; a < set.length; a++) {
      for (let b = a + 1; b < set.length; b++) {
        fit += harmony(pool[set[a]], pool[set[b]]);
        pairs += 1;
      }
      if (suit) {
        fit += harmony(pool[set[a]], suit);
        pairs += 1;
      }
    }
    const weight = set.reduce((sum, index) => sum + prominence(index), 0) / set.length;
    // More colours win ties: a single colour only when nothing else suits it.
    const score = (pairs ? fit / pairs : 0.6) * 0.65 + weight * 0.35 + set.length * 0.02;
    if (score > bestScore) {
      bestScore = score;
      best = set;
    }
  };
  // The lead cover's main colour leads, and the others are chosen to suit it, unless the wash
  // must suit another: then any colour may lead, though prominence still favours the main one.
  for (let a = 0; a < (suit ? pool.length : 1); a++) {
    consider([a]);
    for (let b = a + 1; b < pool.length; b++) {
      consider([a, b]);
      for (let c = b + 1; c < pool.length; c++) consider([a, b, c]);
    }
  }
  return withShades(
    best.map((index) => washTone(pool[index])),
    suit,
  );
}

/**
 * Pads one or two wash colours to three with shades of their own. Rounding can tip a shade
 * into a clash with `suit`; that one repeats its accepted base colour instead.
 */
function withShades(toned: Rgb[], suit?: Rgb): Rgb[] {
  const colours = toned.slice();
  for (let step = 0; colours.length < 3; step++) {
    const base = toned[step % toned.length];
    const shaded = shade(base, step % 2 ? -0.1 : 0.08);
    colours.push(suit && clashes(shaded, suit) ? base : shaded);
  }
  return colours;
}

export interface WashPool {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
}

/**
 * Three soft pools of colour in a 100 × 100 box, one per wash colour: the lead colour high on
 * one side, the second lower on the other, the third low across the middle. The page blurs
 * them into one another over a faint base of the lead colour. `seed` mirrors the layout on some
 * pages so they do not all lean the same way, and stays the same between visits.
 */
export function washPools(seed = 0): WashPool[] {
  const pools: WashPool[] = [
    { cx: 22, cy: 32, rx: 42, ry: 34 },
    { cx: 80, cy: 44, rx: 40, ry: 30 },
    { cx: 44, cy: 78, rx: 52, ry: 26 },
  ];
  return seed % 2 ? pools.map((pool) => ({ ...pool, cx: 100 - pool.cx })) : pools;
}

/** A stable small number from a string, for wave phases. */
export function washSeed(text: string) {
  let hash = 0;
  for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) % 997;
  return hash;
}

export function cssColour([r, g, b]: Rgb) {
  return `rgb(${r} ${g} ${b})`;
}
