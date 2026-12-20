import type { FaceId } from './faces';
import type { Element } from './look';

/**
 * A laid-out page as a display list, in PDF points from the top-left corner. The preview draws
 * these items as SVG and the PDF writer draws the very same items, so the two match exactly.
 */

/** Notation in staff units (ten per staff space), placed by its `music` item. */
export type Shape =
  | { kind: 'path'; d: string; tx: number; ty: number; s: number; stroke?: number }
  | {
      kind: 'line';
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      width: number;
      opacity?: number;
    }
  | { kind: 'circle'; cx: number; cy: number; r: number };

export type Item =
  /** `y` is the text baseline. */
  | { kind: 'text'; x: number; y: number; text: string; face: FaceId; size: number; color: string }
  | {
      kind: 'rect';
      x: number;
      y: number;
      w: number;
      h: number;
      fill?: string;
      stroke?: string;
      width?: number;
    }
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number; color: string; width: number }
  | { kind: 'music'; x: number; y: number; scale: number; color: string; shapes: Shape[] };

/** A tappable region: which element it is and, for section content, which section. */
export type Hit = {
  el: Element;
  x: number;
  y: number;
  w: number;
  h: number;
  section?: { id: string; name: string };
};

/** A draggable rail-column boundary in page points (Rail layout only). */
export type RailGuide = {
  colLeft: number;
  colWidth: number;
  /** Visual centre of the gutter between rail and notes. */
  x: number;
  /** Half the gutter width, so dragging maps back to `railWidth` accurately. */
  gapHalf: number;
  y1: number;
  y2: number;
};

export type Page = {
  width: number;
  height: number;
  items: Item[];
  hits: Hit[];
  guides?: RailGuide[];
};

export function moveItem(item: Item, dx: number, dy: number): Item {
  switch (item.kind) {
    case 'line':
      return { ...item, x1: item.x1 + dx, x2: item.x2 + dx, y1: item.y1 + dy, y2: item.y2 + dy };
    default:
      return { ...item, x: item.x + dx, y: item.y + dy };
  }
}

/** The vertical extent of an item, used to split a block between pages. */
export function itemTop(item: Item): number {
  switch (item.kind) {
    case 'text':
      return item.y - item.size * 0.8;
    case 'line':
      return Math.min(item.y1, item.y2);
    default:
      return item.y;
  }
}

/** Conservative visual bottom of an item, so split pages never let a line protrude past margins. */
export function itemBottom(item: Item): number {
  switch (item.kind) {
    case 'text':
      return item.y + item.size * 0.25;
    case 'rect':
      return item.y + item.h;
    case 'line':
      return Math.max(item.y1, item.y2);
    default:
      return item.y;
  }
}

/** The region a tap at (x, y) means: the nearest within `reach` (fingers are wider than a line
 * of type), and among regions it's inside, the smallest (the most specific); else the page. */
export function hitAt(hits: readonly Hit[], x: number, y: number, reach: number): Hit | undefined {
  let best: { hit: Hit; distance: number; area: number } | undefined;
  for (const hit of hits) {
    if (hit.el === 'page') continue;
    const dx = Math.max(hit.x - x, 0, x - (hit.x + hit.w));
    const dy = Math.max(hit.y - y, 0, y - (hit.y + hit.h));
    const distance = Math.hypot(dx, dy);
    const area = hit.w * hit.h;
    if (distance > reach) continue;
    if (!best || distance < best.distance || (distance === best.distance && area < best.area))
      best = { hit, distance, area };
  }
  return best?.hit ?? hits.find((hit) => hit.el === 'page');
}
