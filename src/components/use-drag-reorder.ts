'use client';

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from 'react';
import { DUR_MED, MOTION_EASE, prefersReducedMotion } from '@/lib/motion';
import { dragIndex, edgeScrollSpeed, rowShift, type ReorderRow } from '@/lib/reorder';

/** A press on a handle that travels further than this is a drag rather than a tap. */
const DRAG_SLOP_PX = 6;

type Drag = {
  id: string;
  handle: HTMLElement;
  pointerId: number;
  /** Where the press began, in page coordinates, and where the pointer is on screen now. */
  startY: number;
  y: number;
  /** Set once the press has become a drag. */
  lifted?: {
    rows: HTMLElement[];
    /** Resting boxes in page coordinates, so scrolling never moves them. */
    boxes: ReorderRow[];
    from: number;
    to: number;
    frame: number;
    last: number;
    /** The part of a pixel the page has still to scroll, so a slow edge scroll never stalls. */
    carry: number;
  };
};

/**
 * Drag-handle reordering for a list, as the setlist running order does it: each row carries
 * `data-<attr>` with its key. A dragged row follows the pointer while its neighbours move aside
 * to show where it will land, and the page scrolls while it is held near an edge. Releasing
 * drops it there; Escape or a cancelled pointer puts it back. A plain tap on the handle runs
 * `onTap` (usually entering Reorder mode, whose arrows call `move`), and the arrow keys move a
 * focused handle's row. Rows glide to their new places (FLIP) unless motion is reduced.
 */
export function useDragReorder({
  listRef,
  attr,
  order,
  fixed = 0,
  onMove,
}: {
  listRef: RefObject<HTMLElement | null>;
  /** The dataset key rows carry, e.g. `entry` for `data-entry`. */
  attr: string;
  /** The current keys in order; rows animate when it changes after a move. */
  order: readonly string[];
  /** Leading rows that never move, so nothing slots in above them (Settings' default service). */
  fixed?: number;
  /** Move `from` to the place `to` holds now. */
  onMove: (from: string, to: string) => void;
}) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const drag = useRef<Drag | null>(null);
  const suppressClick = useRef(false);
  const glideFrom = useRef<{ tops: Map<string, number>; held?: string } | null>(null);
  const refocus = useRef<HTMLElement | null>(null);
  const orderKey = order.join(',');

  const rowsNow = () => [
    ...(listRef.current?.querySelectorAll<HTMLElement>(`[data-${attr}]`) ?? []),
  ];

  /** Remember where every row is on screen, so `glide` can play them home from there. */
  function remember(held?: string) {
    glideFrom.current = {
      tops: new Map(
        rowsNow().map((row) => [row.dataset[attr] ?? '', row.getBoundingClientRect().top]),
      ),
      held,
    };
  }

  /** Hand the rows back to the page's own layout, gliding from where they were. */
  function glide() {
    const before = glideFrom.current;
    glideFrom.current = null;
    delete listRef.current?.dataset.reordering;
    const rows = rowsNow();
    for (const row of rows) row.style.transform = '';
    if (!before || prefersReducedMotion()) return;
    for (const row of rows) {
      const key = row.dataset[attr] ?? '';
      const oldTop = before.tops.get(key);
      if (oldTop === undefined) continue;
      const dy = oldTop - row.getBoundingClientRect().top;
      if (Math.abs(dy) < 1) continue;
      const animation = row.animate(
        [{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }],
        { duration: DUR_MED, easing: MOTION_EASE },
      );
      if (key !== before.held) continue;
      // The row just let go stays above the others until it is home.
      row.dataset.settling = 'true';
      const settled = () => delete row.dataset.settling;
      animation.finished.then(settled, settled);
    }
  }

  function end() {
    const current = drag.current;
    drag.current = null;
    setDraggingId(null);
    if (current?.lifted) cancelAnimationFrame(current.lifted.frame);
    if (current?.handle.hasPointerCapture(current.pointerId))
      current.handle.releasePointerCapture(current.pointerId);
    return current;
  }

  /** Put the dragged row back where it came from. */
  function cancel() {
    const current = end();
    if (!current?.lifted) return;
    // The release after an Escape would otherwise count as a tap on the handle.
    suppressClick.current = true;
    remember(current.id);
    glide();
  }

  const cancelRef = useRef(cancel);
  const glideRef = useRef(glide);
  useLayoutEffect(() => {
    cancelRef.current = cancel;
    glideRef.current = glide;
  });

  useLayoutEffect(() => {
    // The list changed under the pointer (another tab, say): its rows are no longer these.
    if (drag.current) cancelRef.current();
    else if (glideFrom.current) glideRef.current();
    const focus = refocus.current;
    refocus.current = null;
    if (focus?.isConnected) {
      focus.focus({ preventScroll: true });
      focus.scrollIntoView({ block: 'nearest' });
    }
  }, [orderKey]);

  useEffect(() => {
    if (!draggingId) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      cancelRef.current();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [draggingId]);

  useEffect(
    () => () => {
      if (drag.current?.lifted) cancelAnimationFrame(drag.current.lifted.frame);
      drag.current = null;
    },
    [],
  );

  function move(from: string, to: string) {
    remember();
    onMove(from, to);
  }

  /** The visible band the pointer scrolls at the edges of: the window less the dock. */
  function band() {
    const dock = document.querySelector('.pill-dock-stage .pill-dock')?.getBoundingClientRect();
    return { top: 0, bottom: dock?.height ? dock.top : window.innerHeight };
  }

  function lift(current: Drag) {
    const rows = rowsNow();
    const from = order.indexOf(current.id);
    if (from < 0 || rows.length !== order.length) return;
    // Caught while still gliding home from the last move: measure where the rows rest.
    for (const row of rows) for (const animation of row.getAnimations()) animation.cancel();
    current.lifted = {
      rows,
      from,
      to: from,
      frame: 0,
      last: 0,
      carry: 0,
      boxes: rows.map((row) => {
        const { top, height } = row.getBoundingClientRect();
        return { top: top + window.scrollY, height };
      }),
    };
    if (listRef.current) listRef.current.dataset.reordering = 'true';
    setDraggingId(current.id);
    // One loop reads the pointer and the scroll together, so the row stays under a still finger
    // while the page moves beneath it.
    const tick = (now: number) => {
      const lifted = current.lifted;
      if (drag.current !== current || !lifted) return;
      const dt = lifted.last ? Math.min(0.05, (now - lifted.last) / 1000) : 0;
      lifted.last = now;
      const { top, bottom } = band();
      const speed = edgeScrollSpeed(current.y, top, bottom);
      lifted.carry = speed ? lifted.carry + speed * dt : 0;
      const step = Math.trunc(lifted.carry);
      if (step) window.scrollBy({ top: step, behavior: 'instant' });
      lifted.carry -= step;
      place(current);
      lifted.frame = requestAnimationFrame(tick);
    };
    current.lifted.frame = requestAnimationFrame(tick);
  }

  function place(current: Drag) {
    const lifted = current.lifted;
    if (!lifted) return;
    const { boxes, rows, from } = lifted;
    const last = boxes[boxes.length - 1];
    const box = boxes[from];
    // Held inside the list, below any fixed rows.
    const least = boxes[fixed].top - box.top;
    const most = last.top + last.height - box.height - box.top;
    const dy = Math.max(least, Math.min(most, current.y + window.scrollY - current.startY));
    rows[from].style.transform = `translateY(${dy}px)`;
    const to = dragIndex(boxes, from, box.top + dy, fixed);
    if (to === lifted.to) return;
    lifted.to = to;
    rows.forEach((row, index) => {
      if (index === from) return;
      const shift = rowShift(boxes, index, from, to);
      row.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  }

  /** Props for a row's drag handle (a button). */
  function handleProps(id: string, onTap: () => void) {
    return {
      onClick: (event: MouseEvent<HTMLButtonElement>) => {
        // The click that ends a drag is not a tap. A keyboard press (no detail) always is.
        if (suppressClick.current && event.detail) {
          suppressClick.current = false;
          return;
        }
        onTap();
      },
      onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => {
        const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
        if (!step || event.altKey || event.ctrlKey || event.metaKey || drag.current) return;
        event.preventDefault();
        const to = order.indexOf(id) + step;
        if (to < fixed || to >= order.length) return;
        refocus.current = event.currentTarget;
        move(id, order[to]);
      },
      onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
        if (!event.isPrimary || event.button !== 0) return;
        suppressClick.current = false;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          id,
          handle: event.currentTarget,
          pointerId: event.pointerId,
          startY: event.clientY + window.scrollY,
          y: event.clientY,
        };
      },
      onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
        const current = drag.current;
        if (!current || event.pointerId !== current.pointerId) return;
        current.y = event.clientY;
        if (
          !current.lifted &&
          Math.abs(event.clientY + window.scrollY - current.startY) > DRAG_SLOP_PX
        )
          lift(current);
      },
      onPointerUp: (event: PointerEvent<HTMLButtonElement>) => {
        const current = drag.current;
        if (!current || event.pointerId !== current.pointerId) return;
        current.y = event.clientY;
        place(current);
        const lifted = current.lifted;
        end();
        if (!lifted) return;
        suppressClick.current = true;
        remember(current.id);
        if (lifted.to !== lifted.from) onMove(current.id, order[lifted.to]);
        else glide();
        // A move that changed nothing never re-renders the list: put the rows back anyway.
        requestAnimationFrame(() => {
          if (glideFrom.current) glideRef.current();
        });
      },
      onPointerCancel: cancel,
    };
  }

  return { draggingId, handleProps, move };
}
