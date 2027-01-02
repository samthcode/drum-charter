/**
 * Finds mechanical layout faults on whatever is on screen: clipped text, covered, tiny or
 * off-screen controls, sideways scroll, and anything that snaps in one frame. It knows nothing
 * about the design, so a redesign needs no changes here. A working aid, not a CI gate: a finding
 * is a place to look.
 */
import type { Page } from '@playwright/test';

export const AUDIT_VIEWPORTS = [
  [320, 568],
  [360, 780],
  [375, 667],
  [667, 375],
  [900, 700],
  [1280, 800],
] as const;

type Row = Record<number, { x: number; y: number; what: string }>;
type Frame = { at: number; row: Row };
type AuditWindow = Window & { auditFrames: Frame[]; auditFrame: number };

/** Faults in the top sheet, or in the page when no sheet is open. */
export const auditLayout = (page: Page) =>
  page.evaluate(() => {
    const faults: { kind: string; what: string; detail: string }[] = [];
    const sheets = document.querySelectorAll<HTMLElement>('dialog[open]:not([data-covered])');
    const root = [...sheets].at(-1) ?? document.body;
    const name = (el: Element) => {
      const text = el.getAttribute('aria-label') || el.textContent || '';
      return `${el.tagName.toLowerCase()} "${text.trim().replace(/\s+/g, ' ').slice(0, 40)}"`;
    };
    const shown = (el: Element) =>
      el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      !el.closest('[inert]');
    const pinned = (el: Element | null): boolean =>
      !!el &&
      (el.matches('dialog') ||
        /fixed|sticky/.test(getComputedStyle(el).position) ||
        pinned(el.parentElement));
    /** What an element's ancestors leave on show. Width beyond a sideways scroller isn't cut. */
    const visible = (el: Element) => {
      let { left, top, right, bottom } = el.getBoundingClientRect();
      let [cutLeft, cutRight, scrolls] = [-Infinity, Infinity, false];
      for (let up = el.parentElement; up; up = up.parentElement) {
        const style = getComputedStyle(up);
        const box = up.getBoundingClientRect();
        if (/auto|scroll/.test(style.overflowX) && up.scrollWidth > up.clientWidth + 1)
          scrolls = true;
        if (style.overflowX !== 'visible') {
          left = Math.max(left, box.left);
          right = Math.min(right, box.right);
          if (!scrolls) {
            cutLeft = Math.max(cutLeft, box.left);
            cutRight = Math.min(cutRight, box.right);
          }
        }
        if (style.overflowY !== 'visible') {
          top = Math.max(top, box.top);
          bottom = Math.min(bottom, box.bottom);
        }
        if (style.position === 'fixed') break;
      }
      return { left, top, right, bottom, cutLeft, cutRight, scrolls };
    };

    for (const el of [
      document.documentElement,
      ...root.querySelectorAll<HTMLElement>('.pill-sheet-body, main'),
    ])
      if (el.scrollWidth > el.clientWidth + 1)
        faults.push({
          kind: 'sideways',
          what: el.className || el.tagName,
          detail: `${el.scrollWidth - el.clientWidth}px too wide`,
        });

    const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = texts.nextNode(); node; node = texts.nextNode()) {
      const el = node.parentElement!;
      if (!node.nodeValue!.trim() || !shown(el) || el.closest('script, style, option')) continue;
      const own = el.getBoundingClientRect();
      if (own.width <= 2 || own.height <= 2) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const text = range.getBoundingClientRect();
      const style = getComputedStyle(el);
      const view = visible(el);
      if (text.bottom <= 0 || text.top >= innerHeight) continue;
      const clips = style.overflowX !== 'visible';
      const right = clips ? Math.min(view.cutRight, own.right) : view.cutRight;
      const left = clips ? Math.max(view.cutLeft, own.left) : view.cutLeft;
      const lost = Math.max(text.right - right, left - text.left);
      if (lost > 1.5)
        faults.push({
          kind: style.textOverflow === 'ellipsis' ? 'ellipsis' : 'cut text',
          what: name(el),
          detail: `${Math.round(lost)}px`,
        });
    }

    const controls = 'button, a[href], input, select, textarea, [role=slider]';
    for (const el of root.querySelectorAll(controls)) {
      const box = el.getBoundingClientRect();
      if (!shown(el) || box.width < 2 || box.height < 2) continue;
      const view = visible(el);
      if ((box.right > innerWidth + 1 || box.left < -1) && !view.scrolls)
        faults.push({
          kind: 'off-screen',
          what: name(el),
          detail: `x ${Math.round(box.left)} to ${Math.round(box.right)}`,
        });
      const width = view.right - view.left;
      const height = view.bottom - view.top;
      if (width < 4 || height < 4 || view.bottom <= 0 || view.top >= innerHeight) continue;
      const over = [
        [0.5, 0.5],
        [0.15, 0.5],
        [0.85, 0.5],
        [0.5, 0.15],
        [0.5, 0.85],
      ]
        .map(([x, y]) => document.elementFromPoint(view.left + width * x, view.top + height * y))
        .filter((hit): hit is Element => !!hit && !el.contains(hit) && !hit.contains(el))
        .filter((hit) => !hit.closest('label')?.contains(el))
        // Content that can scroll out from under a fixed bar is not covered by it.
        .filter((hit) => pinned(el) || !pinned(hit));
      if (over.length >= 2)
        faults.push({
          kind: 'covered',
          what: name(el),
          detail: `${over.length} of 5 points under ${name(over[0])}`,
        });
      if (Math.min(box.width, box.height) < 24)
        faults.push({
          kind: 'small',
          what: name(el),
          detail: `${Math.round(box.width)}×${Math.round(box.height)}`,
        });
    }
    return faults;
  });

/** Do something, and report what snapped. A spring speeds up and slows down; a snap stands alone. */
export async function auditMotion(
  page: Page,
  action: () => Promise<unknown>,
  settle = 600,
  limit = 8,
) {
  await page.evaluate(() => {
    const target = window as unknown as AuditWindow;
    const ids = new WeakMap<Element, number>();
    let next = 1;
    target.auditFrames = [];
    const look = () => {
      const row: Row = {};
      for (const el of document.querySelectorAll(
        'dialog[open], .pill-dock, dialog[open] :is(button, h2, input), main :is(button, h1, h2)',
      )) {
        const box = el.getBoundingClientRect();
        if (!box.width || box.bottom < 0 || box.top > innerHeight) continue;
        if (!el.checkVisibility({ opacityProperty: true })) continue;
        if (!ids.has(el)) ids.set(el, next++);
        const text = (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 30);
        row[ids.get(el)!] = {
          x: box.left,
          y: box.top,
          what: `${el.tagName.toLowerCase()} "${text}"`,
        };
      }
      target.auditFrames.push({ at: performance.now(), row });
      target.auditFrame = requestAnimationFrame(look);
    };
    look();
  });
  await action();
  await page.waitForTimeout(settle);
  return page.evaluate((maxResults) => {
    const target = window as unknown as AuditWindow;
    cancelAnimationFrame(target.auditFrame);
    const frames = target.auditFrames;
    const moved = (index: number, id: number) => {
      const from = frames[index - 1]?.row[id];
      const to = frames[index]?.row[id];
      return from && to ? Math.hypot(to.x - from.x, to.y - from.y) : 0;
    };
    /** Distance per 60 Hz frame, so a spring seen through a slow frame does not look like a snap. */
    const speed = (index: number, id: number) =>
      moved(index, id) / Math.max(1, (frames[index]?.at - frames[index - 1]?.at) / 16.7 || 1);
    const snaps = new Map<number, { what: string; px: number; ms: number }>();
    frames.forEach((frame, index) => {
      for (const id of Object.keys(frame.row).map(Number)) {
        // Require samples on both sides so an element merely entering the viewport mid-spring
        // (no prior position) or still moving when recording ends doesn't look stationary.
        if (!frames[index - 2]?.row[id] || !frames[index + 1]?.row[id]) continue;
        const px = moved(index, id);
        const limit = speed(index, id) / 4;
        const alone = speed(index - 1, id) < limit && speed(index + 1, id) < limit;
        if (px > 6 && alone && px > (snaps.get(id)?.px ?? 0))
          snaps.set(id, {
            what: frame.row[id].what,
            px: Math.round(px),
            ms: Math.round(frame.at - frames[0].at),
          });
      }
    });
    return [...snaps.values()].sort((a, b) => b.px - a.px).slice(0, maxResults);
  }, limit);
}

/** Audit what is open at every viewport, with a screenshot of each. Returns one line per fault. */
export async function auditSurface(page: Page, name: string, folder: string) {
  const found = new Map<string, string[]>();
  for (const [width, height] of AUDIT_VIEWPORTS) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${folder}/${name}-${width}x${height}.png` });
    for (const { kind, what, detail } of await auditLayout(page)) {
      const key = `${kind}: ${what}`;
      found.set(key, [...(found.get(key) ?? []), `${width}×${height} ${detail}`]);
    }
  }
  return [...found].map(([fault, where]) => `${fault} (${where.join(', ')})`);
}
