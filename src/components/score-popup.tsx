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
    return {
      left: (r.left - origin.left) / unit,
      top: (r.top - origin.top) / unit,
      right: (r.right - origin.left) / unit,
      bottom: (r.bottom - origin.top) / unit,
    };
  };
  const boxes = (selector: string) =>
    Array.from(host.querySelectorAll(selector))
      .filter((el) => !popup.contains(el))
      .map(local)
      .filter((r) => r.right > r.left);
  const ink = boxes(
    stave
      ? '[aria-label="Stave"] svg path, [aria-label="Stave"] svg rect'
      : 'svg[data-note], [data-ghost]',
  );
  const tools = boxes(stave ? 'button, [data-layer]' : '[data-axis], [data-popup="count"]');
  const guides = boxes('[data-guide]').map((box) => box.left);
  const target = stave
    ? host.querySelector('[data-highlight]')
    : (note && host.querySelector('[data-note="' + note + '"]')) || count;
  const anchor = target && local(target);
  const maxY = stave ? host.clientHeight - 26 : (layer?.offsetHeight ?? host.clientHeight);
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
  const lanes = [1.25, 2.25, 3.25, 4.25, 5.25, 6.25].map((v) => v * lane);
  // Align gaps between buttons with the step guides wherever ordinary targets
  // fit. The same row can straddle several steps on a busy beat.
  const pitch = guides[1] - guides[0];
  const slot = pitch / Math.floor(pitch / 34);
  const aligned = slot >= 34 && slot <= 46;
  popup.style.setProperty('--tool-width', aligned ? slot - 6 + 'px' : '');
  const rowHeight = Math.min(30, Math.max(16, Math.floor(lane) - 5));
  let best = Infinity;
  let chosen = { left: 0, top: 0, mask: false, fold: false, height: 30 };
  for (const fold of [false, true]) {
    if (fold && (kind !== 'note' || popup.childElementCount < 4)) break;
    popup.toggleAttribute('data-fold', fold);
    const w = popup.offsetWidth;
    if (w > host.clientWidth) continue;
    for (const height of stave || rowHeight === 30 || fold ? [30] : [30, rowHeight]) {
      popup.style.setProperty('--action-h', height + 'px');
      const h = popup.offsetHeight;
      const x = low ? centre - w / 2 : stave ? (anchor?.right ?? centre) + 2 : centre + 12;
      // As on the pad, five staff lines span lanes 1.75 to 5.75 of seven.
      const y = low ? 0.75 * maxY - h / 2 : stave ? 0 : (anchor?.top ?? 0) - h + 3;
      const xs = [x, centre - w - 12, 0, host.clientWidth - w];
      const ys = [y, 0, maxY - h];
      if (!stave) {
        for (const guide of guides) {
          xs.push(guide + 5, guide - w - 5, guide - w / 2);
          if (aligned) xs.push(guide + 3, guide - w - 3, guide - slot + 3, guide + slot + 3);
        }
        for (const y of lanes) ys.push(y - h / 2, y - h / 2 - lane / 2);
      } else {
        // Let the transparent padding hang into the gap beneath the bar actions.
        ys.push(-6);
      }
      for (const r of [...tools, ...ink]) {
        xs.push(r.left - w - 1, r.right + 1);
        ys.push(r.top - h - 1, r.bottom + 1);
      }
      const candidates = (values: number[], max: number, min = 0) =>
        new Set(values.map((v) => Math.round(Math.max(min, Math.min(max, v)))));
      const tops = candidates(ys, maxY - h, stave ? -6 : 0);
      for (const left of candidates(xs, host.clientWidth - w)) {
        const overStep = guides.some((v) => {
          if (v < left - 2 || v > left + w + 2) return false;
          if (!aligned) return true;
          const position = (v - left + 3) / slot;
          return Math.abs(position - Math.round(position)) * slot > 1;
        });
        for (const top of tops) {
          const overLane = overStep && lanes.some((v) => v >= top - 1 && v <= top + h + 1);
          const line = (top + h / 2) / lane - 1.75;
          const crossesLine =
            !stave && line > -0.5 && line < 4.5 && Math.abs(line - Math.round(line)) * lane < 8;
          const distance =
            (crossesLine ? 35 : 0) +
            Math.abs(x - left) * 0.65 +
            Math.abs(y - top) +
            (fold ? 40 : 0) +
            (height < 30 ? 25 : 0) +
            (overStep ? 15 : 0) +
            (overLane ? 500 : 0);
          if (distance >= best) continue;
          const box = { left, top, right: left + w, bottom: top + h };
          if (tools.some((r) => overlaps(r, box))) continue;
          const face = stave ? { ...box, top: top + 6, bottom: top + h - 6 } : box;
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
  popup.style.setProperty('--action-h', chosen.height + 'px');
  popup.toggleAttribute('data-fold', chosen.fold);
  popup.toggleAttribute('data-mask', chosen.mask);
  popup.style.left = chosen.left + 'px';
  popup.style.top = chosen.top + 'px';
}

export function ScorePopup({
  kind,
  note,
  children,
  open = true,
}: {
  kind: 'count' | 'note' | 'stave';
  note?: string;
  children: ReactNode;
  open?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const host = el?.parentElement;
    if (!open || !host || !el) return;
    const measure = () => place(host, el, kind, note);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  });
  return (
    <div ref={ref} className={styles.popup} data-popup={kind} inert={!open} aria-hidden={!open}>
      {children}
    </div>
  );
}

export function PadNotice({
  text,
  tone,
  onDismiss,
}: {
  text: string;
  tone?: string;
  onDismiss: (message: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const chip = ref.current!;
    chip.hidden = !text;
    if (!text) return;
    const dismiss = () => {
      chip.hidden = true;
      if (tone === 'alert') onDismiss('');
    };
    const area = chip.closest('dialog');
    area?.addEventListener('pointerdown', dismiss);
    const timer = window.setTimeout(dismiss, tone === 'alert' ? 4000 : 2300);
    return () => {
      clearTimeout(timer);
      area?.removeEventListener('pointerdown', dismiss);
    };
  }, [text, tone, onDismiss]);
  return (
    <div ref={ref} role="status" className={styles.statusChip} data-tone={tone}>
      {text}
    </div>
  );
}
