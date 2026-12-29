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
  const local = (el: Element) => {
    const r = el.getBoundingClientRect();
    return {
      left: (r.left - bounds.left) / scale,
      top: (r.top - bounds.top) / scale,
      right: (r.right - bounds.left) / scale,
      bottom: (r.bottom - bounds.top) / scale,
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
  const count = host.querySelector('[aria-label="Count"] [aria-pressed="true"]');
  const target = stave
    ? host.querySelector('[data-highlight]')
    : (note && host.querySelector('[data-note="' + note + '"]')) || count;
  const anchor = target && local(target);
  const maxY = stave ? host.clientHeight - 26 : count ? local(count).top : host.clientHeight;
  const centre = anchor ? (anchor.left + anchor.right) / 2 : host.clientWidth / 2;
  const low = kind === 'count' || (!stave && !note);
  let best = Infinity;
  let chosen = { left: 0, top: 0, mask: false, fold: false };
  for (const fold of [false, true]) {
    if (fold && (kind !== 'note' || popup.childElementCount < 4)) break;
    popup.toggleAttribute('data-fold', fold);
    const w = popup.offsetWidth,
      h = popup.offsetHeight;
    if (w > host.clientWidth) continue;
    const x = low ? centre - w / 2 : stave ? (anchor?.right ?? centre) + 2 : centre + 12;
    // As on the pad, five staff lines span lanes 1.75 to 5.75 of seven.
    const y = low ? 0.75 * maxY - h / 2 : stave ? 0 : (anchor?.top ?? 0) - h + 3;
    const xs = [x, centre - w - 12, 0, host.clientWidth - w];
    const ys = [y, 0, maxY - h];
    if (!stave) {
      for (const gap of [1.25, 2.25, 3.25, 4.25, 5.25, 6.25]) ys.push((gap * maxY) / 7 - h / 2);
    }
    for (const r of [...tools, ...ink]) {
      xs.push(r.left - w - 1, r.right + 1);
      ys.push(r.top - h - 1, r.bottom + 1);
    }
    const candidates = (values: number[], max: number) =>
      new Set(values.map((v) => Math.round(Math.max(0, Math.min(max, v)))));
    const tops = candidates(ys, maxY - h);
    for (const left of candidates(xs, host.clientWidth - w)) {
      for (const top of tops) {
        const lane = ((top + h / 2) * 7) / maxY - 1.75;
        const line = Math.round(lane);
        const crossesLine =
          !stave && line >= 0 && line <= 4 && (Math.abs(lane - line) * maxY) / 7 < 7;
        const distance =
          (crossesLine ? 12 : 0) + Math.abs(x - left) * 0.65 + Math.abs(y - top) + (fold ? 45 : 0);
        if (distance >= best) continue;
        const box = { left, top, right: left + w, bottom: top + h };
        if (tools.some((r) => overlaps(r, box))) continue;
        const hits = ink.reduce((n, r) => n + Number(overlaps(r, box)), 0);
        const cost = distance + hits * 1000 + (anchor && note && overlaps(anchor, box) ? 10000 : 0);
        if (cost < best) {
          best = cost;
          chosen = { left, top, mask: hits > 0, fold };
        }
      }
    }
  }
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

export function PadNotice({ text, tone }: { text: string; tone?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const chip = ref.current!;
    chip.hidden = !text;
    if (!text) return;
    const dismiss = () => {
      chip.hidden = true;
    };
    const area = chip.closest('dialog');
    area?.addEventListener('pointerdown', dismiss);
    const timer = window.setTimeout(dismiss, tone === 'alert' ? 4000 : 2300);
    return () => {
      clearTimeout(timer);
      area?.removeEventListener('pointerdown', dismiss);
    };
  }, [text, tone]);
  return (
    <div ref={ref} role="status" className={styles.statusChip} data-tone={tone}>
      {text}
    </div>
  );
}
