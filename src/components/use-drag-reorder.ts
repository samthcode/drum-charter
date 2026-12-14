'use client';

import {
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type PointerEventHandler,
  type RefObject,
} from 'react';
import { DUR_MED, MOTION_EASE, prefersReducedMotion } from '@/lib/motion';
import { gapAt, gapTarget } from '@/lib/reorder';

/** A press on a handle that travels further than this is a drag rather than a tap. */
const DRAG_SLOP_PX = 6;

/**
 * Drag-handle reordering for a list, as the setlist running order does it: each row carries
 * `data-<attr>` with its key. Dragging a row's handle picks the gap between two rows that it
 * will slot into (`gapAt`; `dropEdge` draws the line there) and releasing moves it into that
 * gap. A plain tap on the handle runs `onTap` (usually entering Reorder mode, whose arrows call
 * `move`). Rows glide to their new places (FLIP) unless motion is reduced.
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
  onMove: (from: string, to: string) => void;
}) {
  const [gap, setGap] = useState<number | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const dragging = useRef<{ id: string; gap: number | null; y: number; moved: boolean } | null>(
    null,
  );
  const suppressClick = useRef(false);
  const previousTops = useRef<Map<string, number> | null>(null);
  const orderKey = order.join(',');
  const selector = `[data-${attr}]`;

  useLayoutEffect(() => {
    const before = previousTops.current;
    previousTops.current = null;
    if (!before || !listRef.current || prefersReducedMotion()) return;
    for (const row of listRef.current.querySelectorAll<HTMLElement>(selector)) {
      const key = row.dataset[attr];
      const oldTop = key ? before.get(key) : undefined;
      if (oldTop === undefined) continue;
      const dy = oldTop - row.getBoundingClientRect().top;
      if (Math.abs(dy) < 1) continue;
      row.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }], {
        duration: DUR_MED,
        easing: MOTION_EASE,
      });
    }
    // Only a change of order animates; the selector and attr are fixed per list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderKey]);

  function move(from: string, to: string) {
    if (listRef.current && !prefersReducedMotion()) {
      const tops = new Map<string, number>();
      listRef.current.querySelectorAll<HTMLElement>(selector).forEach((row) => {
        const key = row.dataset[attr];
        if (key) tops.set(key, row.getBoundingClientRect().top);
      });
      previousTops.current = tops;
    }
    onMove(from, to);
  }

  function cancel() {
    dragging.current = null;
    setGap(null);
    setDraggingId(null);
  }

  /** Props for a row's drag handle (a button). */
  function handleProps(
    id: string,
    onTap: () => void,
  ): {
    onClick: () => void;
    onPointerDown: PointerEventHandler<HTMLButtonElement>;
    onPointerMove: PointerEventHandler<HTMLButtonElement>;
    onPointerUp: PointerEventHandler<HTMLButtonElement>;
    onPointerCancel: PointerEventHandler<HTMLButtonElement>;
  } {
    return {
      onClick: () => {
        if (suppressClick.current) {
          suppressClick.current = false;
          return;
        }
        onTap();
      },
      onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
        if (!event.isPrimary || event.button !== 0) return;
        suppressClick.current = false;
        dragging.current = { id, gap: null, y: event.clientY, moved: false };
        event.currentTarget.setPointerCapture(event.pointerId);
      },
      onPointerMove: (event: PointerEvent<HTMLButtonElement>) => {
        const current = dragging.current;
        if (!current) return;
        if (Math.abs(event.clientY - current.y) > DRAG_SLOP_PX) {
          current.moved = true;
          setDraggingId(current.id);
        }
        if (!current.moved) return;
        const row = document
          .elementFromPoint(event.clientX, event.clientY)
          ?.closest<HTMLElement>(selector);
        const index = row?.dataset[attr] ? order.indexOf(row.dataset[attr]) : -1;
        // Between rows (or off the list) the last gap stands.
        if (!row || index < 0 || !listRef.current?.contains(row)) return;
        const rect = row.getBoundingClientRect();
        current.gap = Math.max(fixed, gapAt(index, rect.top, rect.height, event.clientY));
        setGap(current.gap);
      },
      onPointerUp: () => {
        const current = dragging.current;
        cancel();
        if (!current) return;
        suppressClick.current = current.moved;
        const to =
          current.moved && current.gap !== null && gapTarget(order, current.id, current.gap);
        if (to) move(current.id, to);
      },
      onPointerCancel: cancel,
    };
  }

  /**
   * Where a row draws the drop line for the gap the dragged row will slot into: above the row
   * below the gap, or below the last row. None while the gap would leave the row where it is.
   */
  function dropEdge(id: string): 'before' | 'after' | undefined {
    if (gap === null || !draggingId || !gapTarget(order, draggingId, gap)) return undefined;
    if (gap < order.length) return id === order[gap] ? 'before' : undefined;
    return id === order[order.length - 1] ? 'after' : undefined;
  }

  return { dropEdge, draggingId, handleProps, move };
}
