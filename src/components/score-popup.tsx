import { useLayoutEffect, useRef, type ReactNode } from 'react';
import styles from './drum-editor.module.css';

type Box = { left: number; top: number; right: number; bottom: number };
const overlaps = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** Try the nearest clear gaps first. A mask is a last resort, never a reason to hide another tool. */
function place(
  host: HTMLElement,
  popup: HTMLElement,
  kind: 'note' | 'count' | 'stave',
  note?: string,
) {
  const stave = kind === 'stave';
  const bounds = host.getBoundingClientRect();
  const scale = bounds.width / host.offsetWidth;
  if (!scale) return;
  const layer = host.querySelector<HTMLElement>('[data-pad-layer]');
  const pad = layer?.getBoundingClientRect();
  const count = host.querySelector<HTMLElement>('[aria-label="Count"] [aria-pressed="true"]');
  const local = (el: Element) => {
    const r = el.getBoundingClientRect();
    // A slide or split transforms the entire note layer. Measure relative to
    // that layer so the result is where the head will land, even mid-animation.
    const onPad = pad && layer?.contains(el) && pad.width;
    const origin = onPad ? pad : bounds;
    const unit = onPad && layer ? pad.width / layer.offsetWidth : scale;
    // SVG lines have zero width or height in getBoundingClientRect, even for beams.
    const stroke =
      el instanceof SVGLineElement
        ? (parseFloat(getComputedStyle(el).strokeWidth) * (el.getScreenCTM()?.a ?? 1)) / 2
        : 0;
    return {
      left: (r.left - stroke - origin.left) / unit,
      top: (r.top - stroke - origin.top) / unit,
      right: (r.right + stroke - origin.left) / unit,
      bottom: (r.bottom + stroke - origin.top) / unit,
    };
  };
  const boxes = (selector: string) =>
    Array.from(host.querySelectorAll(selector))
      .filter((el) => !popup.contains(el))
      .map(local)
      .filter((r) => r.right > r.left);
  const ink = boxes(
    stave
      ? '[aria-label="Stave"] svg :is(path, rect, line, polygon, text)'
      : 'svg[data-note], [data-ghost]',
  );
  const tools = boxes(stave ? 'button, [data-layer]' : '[data-axis], [data-popup="count"]');
  // In landscape the palette's badge hangs into the bottom of the stave.
  const badge = stave && host.closest('dialog')?.querySelector('[data-kit-badge]');
  if (badge && badge.getBoundingClientRect().width) tools.push(local(badge));
  const guides = boxes('[data-guide]').map((box) => box.left);
  const target = stave
    ? host.querySelector('[data-highlight]')
    : (note && host.querySelector('[data-note="' + note + '"]')) || count;
  const anchor = target && local(target);
  const range = stave && target?.hasAttribute('data-range') ? anchor : null;
  const edges = range ? [range.left, range.right] : [];
  if (range) {
    ink.push({ ...range, bottom: range.top + 1 }, { ...range, top: range.bottom - 1 });
  }
  const maxY = layer?.offsetHeight ?? host.clientHeight;
  const centre =
    count && target === count
      ? count.offsetLeft + count.offsetWidth / 2
      : anchor
        ? (anchor.left + anchor.right) / 2
        : host.clientWidth / 2;
  const low = kind === 'count' || (!stave && !note);
  // Leave the centres of unwritten notes available too. Prefer an uninterrupted
  // gap between steps. On dense grids a shorter row fits between drum lanes.
  const lane = maxY / 7;
  const onLine = (mid: number) => {
    const line = mid / lane - 1.75;
    return line > -0.5 && line < 4.5 && Math.abs(line - Math.round(line)) * lane < 8;
  };
  const lanes = [1.25, 2.25, 3.25, 4.25, 5.25, 6.25].map((v) => v * lane);
  // Align gaps between buttons with the step guides wherever ordinary targets
  // fit. The same row can straddle several steps on a busy beat.
  const pitch = guides[1] - guides[0];
  const slot = pitch / Math.floor(pitch / 34);
  const aligned = slot >= 34 && slot <= 52;
  popup.style.setProperty('--tool-width', aligned ? slot - 6 + 'px' : '');
  const rowHeight = stave ? 24 : Math.min(24, Math.max(12, Math.floor(lane) - 4));
  let best = Infinity;
  let chosen = { left: 0, top: 0, mask: false, fold: false, height: 30 };
  for (const fold of [false, true]) {
    if (fold && (kind !== 'note' || popup.childElementCount < 3)) break;
    popup.toggleAttribute('data-fold', fold);
    for (const height of [30, rowHeight]) {
      // A short stave often has its only free space above the clef.
      if (stave && best < 1000) break;
      if (stave) popup.style.setProperty('--tool-width', height < 30 ? '26px' : '');
      const w = popup.offsetWidth;
      if (w > host.clientWidth) continue;
      popup.style.setProperty('--action-h', height + 'px');
      const h = popup.offsetHeight;
      const x = low ? centre - w / 2 : stave ? (anchor?.right ?? centre) + 2 : centre + 12;
      // As on the pad, five staff lines span lanes 1.75 to 5.75 of seven.
      const y = low ? 0.75 * maxY - h / 2 : stave ? 0 : (anchor?.top ?? 0) - h + 3;
      const xs = [x, centre - w - 12, 0, host.clientWidth - w];
      const ys = [y, 0, maxY - h];
      // Let a selection outline pass through a gap between actions, never
      // through Fill or a clipboard icon. Measure both sizes of the menu.
      const actions = edges.length
        ? Array.from(popup.querySelectorAll('button'), (button) => ({
            start: button.offsetLeft,
            end: button.offsetLeft + button.offsetWidth,
          }))
        : [];
      for (const edge of edges) {
        xs.push(edge - w - 3);
        for (const action of actions) xs.push(edge - action.start + 3);
      }
      if (!stave) {
        for (const guide of guides) {
          xs.push(guide + 5, guide - w - 5, guide - w / 2);
          if (aligned) xs.push(guide + 3, guide - w - 3, guide - slot + 3, guide + slot + 3);
        }
        for (const y of lanes) ys.push(y - h / 2, y - h / 2 - lane / 2);
      } else {
        // Let the transparent padding hang into the gap beneath the bar actions.
        ys.push(-4);
        if (range) ys.push(range.top + 12 - h / 2, range.bottom - 12 - h / 2);
      }
      for (const r of [...tools, ...ink]) {
        xs.push(r.left - w - 1, r.right + 1);
        ys.push(r.top - h - 1, r.bottom + 1);
      }
      const candidates = (values: number[], max: number, min = 0) =>
        new Set(values.map((v) => Math.round(Math.max(min, Math.min(max, v)))));
      const tops = candidates(ys, maxY - h, stave ? -4 : 0);
      for (const left of candidates(xs, host.clientWidth - w)) {
        if (
          edges.some((edge) =>
            actions.some(({ start, end }) => edge >= left + start - 1 && edge <= left + end + 1),
          )
        )
          continue;
        const overStep = guides.some((v) => {
          if (v < left - 2 || v > left + w + 2) return false;
          // The two columns of a folded menu or a count pair can straddle
          // one guide even when the whole row cannot match the pitch.
          if (!aligned) return !(fold || kind === 'count') || Math.abs(v - left - w / 2) > 1;
          const position = (v - left + 3) / slot;
          return Math.abs(position - Math.round(position)) * slot > 1;
        });
        for (const top of tops) {
          const overLane =
            overStep &&
            lanes.some(
              (v) => v >= top - 1 && v <= top + h + 1 && (!fold || Math.abs(v - top - h / 2) > 1.5),
            );
          // A tap on an empty position must never run a clipboard action,
          // even if avoiding it costs us a mask over an existing note.
          if (overLane) continue;
          const crossesLine =
            !stave && (onLine(top + height / 2) || (fold && onLine(top + h - height / 2)));
          const distance =
            (crossesLine ? 120 : 0) +
            Math.abs(x - left) * 0.65 +
            Math.abs(y - top) +
            (fold ? 40 : 0) +
            (height < 30 ? 25 : 0) +
            (overStep ? 15 : 0);
          if (distance >= best) continue;
          const box = { left, top, right: left + w, bottom: top + h };
          if (tools.some((r) => overlaps(r, box))) continue;
          const face = stave ? { ...box, top: top + h / 2 - 9, bottom: top + h / 2 + 9 } : box;
          const hits = ink.reduce((n, r) => n + Number(overlaps(r, face)), 0);
          const cost =
            distance + hits * 1000 + (anchor && note && overlaps(anchor, box) ? 10000 : 0);
          if (cost < best) {
            best = cost;
            chosen = { left, top, mask: !stave && hits > 0, fold, height };
          }
        }
      }
    }
  }
  // Use the existing pad menu if the stave is full. Reserving space next
  // to the tabs would move a different bar under a tap or a drag.
  if (stave && best >= 1000 && host.querySelector('[aria-label="Stave"]')) return true;
  if (stave) popup.style.setProperty('--tool-width', chosen.height < 30 ? '26px' : '');
  popup.style.setProperty('--action-h', chosen.height + 'px');
  popup.toggleAttribute('data-fold', chosen.fold);
  popup.toggleAttribute('data-mask', chosen.mask);
  popup.style.left = chosen.left + 'px';
  popup.style.top = chosen.top + 'px';

  // When the only safe gap sits on a staff line, interrupt just the line
  // beneath the icons. Keep the selection and the rest of the pad visible.
  if (!stave) {
    const { top, height, fold } = chosen;
    // A short stub beside Fill can look like a minus sign.
    const left = chosen.left < 12 ? 0 : chosen.left;
    const end = chosen.left + popup.offsetWidth;
    const right = host.clientWidth - end < 12 ? host.clientWidth : end;
    const gap = `linear-gradient(to right, black ${left}px, transparent ${left}px ${right}px, black ${right}px)`;
    host.querySelectorAll<HTMLElement>('.' + styles.staff).forEach((line, i) => {
      const dy = (i + 1.75) * lane - top - height / 2;
      const crosses = Math.abs(dy) < 9 || (fold && Math.abs(dy - height - 5) < 9);
      line.style.setProperty(`--${kind}-gap`, crosses ? gap : '');
    });
  }
}

export function ScorePopup({
  kind,
  note,
  children,
  open = true,
  overflow = false,
  onOverflow,
  dockedAt,
}: {
  kind: 'count' | 'note' | 'stave';
  note?: string;
  children: ReactNode;
  open?: boolean;
  overflow?: boolean;
  onOverflow?: (crowded: boolean) => void;
  dockedAt?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const host = el?.parentElement;
    if (!open || !host || !el) return;
    // Keep the same focused button as the count switches between the pill and staff.
    if (dockedAt) {
      el.removeAttribute('style');
      el.removeAttribute('data-mask');
      el.style.left = dockedAt;
      return;
    }
    const measure = () => {
      const crowded = !!place(host, el, kind, note);
      if (crowded !== overflow) onOverflow?.(crowded);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => {
      observer.disconnect();
      if (kind !== 'stave')
        host
          .querySelectorAll<HTMLElement>('.' + styles.staff)
          .forEach((line) => line.style.removeProperty(`--${kind}-gap`));
    };
  });
  return (
    <div
      ref={ref}
      className={dockedAt ? styles.countTools : styles.popup}
      data-count-tools={kind === 'count' || undefined}
      data-popup={dockedAt ? undefined : kind}
      inert={!open || overflow}
      aria-hidden={!open || overflow}
    >
      {children}
    </div>
  );
}

export function PadNotice({
  text,
  event,
  tone,
  onDismiss,
}: {
  text: string;
  event?: { text: string };
  tone?: string;
  onDismiss: (message: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const lastHint = useRef('');
  useLayoutEffect(() => {
    const chip = ref.current!;
    // A copy or warning can temporarily replace a selection hint. When it
    // expires, don't announce the same hint all over again.
    const repeated = !event && lastHint.current === text;
    if (!event) lastHint.current = text;
    // Keep the live region mounted and empty between messages, so assistive
    // technology can observe the text change even on the first notice.
    chip.textContent = repeated ? '' : text;
    if (!chip.textContent) return;
    const dismiss = () => {
      chip.textContent = '';
      if (tone === 'alert') onDismiss('');
    };
    // A pinned video or seek strip can hide the top of the scrolling pad.
    const body = chip.closest('.pill-sheet-body');
    const keepVisible = () => {
      if (!body) return;
      chip.style.translate = '';
      const bounds = body.getBoundingClientRect();
      const rect = chip.getBoundingClientRect();
      const dy = Math.max(bounds.top + 4 - rect.top, Math.min(0, bounds.bottom - 4 - rect.bottom));
      if (dy) chip.style.translate = `0 ${dy}px`;
    };
    keepVisible();
    body?.addEventListener('scroll', keepVisible);
    const area = chip.closest('dialog');
    area?.addEventListener('pointerdown', dismiss);
    const timer = window.setTimeout(dismiss, tone === 'alert' ? 4000 : 2300);
    return () => {
      clearTimeout(timer);
      body?.removeEventListener('scroll', keepVisible);
      area?.removeEventListener('pointerdown', dismiss);
    };
  }, [text, event, tone, onDismiss]);
  return <div ref={ref} role="status" className={styles.statusChip} data-tone={tone} />;
}
