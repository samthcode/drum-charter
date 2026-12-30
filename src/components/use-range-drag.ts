'use client';

import { useEffect, useRef, type PointerEvent, type RefObject } from 'react';

/** Dragging this close to the end of what scrolls carries it along. */
const EDGE = 34;
/** Scrolls while a pointer is held near either end, and says so each time. */
export function useEdgeScroll(onScroll: () => void) {
  const frame = useRef(0);
  const scrolled = useRef(onScroll);
  useEffect(() => {
    scrolled.current = onScroll;
  });
  const stop = () => {
    cancelAnimationFrame(frame.current);
    frame.current = 0;
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  return {
    /** `x` is where the pointer is across the screen. */
    start(roll: Element, x: () => number) {
      stop();
      const tick = () => {
        const { left, right } = roll.getBoundingClientRect();
        const past = Math.max(0, x() - right + EDGE) - Math.max(0, left + EDGE - x());
        if (past) {
          roll.scrollBy(Math.max(-10, Math.min(10, past / 4)), 0);
          scrolled.current();
        }
        frame.current = requestAnimationFrame(tick);
      };
      tick();
    },
    stop,
  };
}

/** How far a finger strays before a press is a drag. */
const SLOP = 5;

/** A row of handles: a tap chooses one, and a drag selects a run of them. `at` finds the handle
 * under a position across the screen, even when the pointer wanders off the row. It gives the
 * handle's own value, as the row can change while a drag goes on. The row takes the pointer itself,
 * so its buttons only need to handle a click from a keyboard. */
export function useRangeDrag<T>({
  at,
  onTap,
  onRange,
  roll,
}: {
  at: (x: number) => T;
  onTap: (handle: T, event: PointerEvent) => void;
  onRange: (anchor: T, to: T) => void;
  /** What scrolls when a drag comes to the edge of it. */
  roll?: RefObject<HTMLElement | null>;
}) {
  const press = useRef<{
    id: number;
    from: T;
    to: T;
    x: number;
    start: number;
    dragged: boolean;
    ranged: boolean;
  }>(null);
  function follow() {
    const held = press.current;
    if (!held) return;
    const to = at(held.x);
    if (to === held.to) return;
    held.to = to;
    held.ranged = true;
    onRange(held.from, to);
  }
  const edge = useEdgeScroll(follow);
  function end() {
    edge.stop();
    press.current = null;
  }
  return {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      if (!event.isPrimary || event.button !== 0 || press.current) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      const from = at(event.clientX);
      press.current = {
        id: event.pointerId,
        from,
        to: from,
        x: event.clientX,
        start: event.clientX,
        dragged: false,
        ranged: false,
      };
    },
    onPointerMove(event: PointerEvent<HTMLElement>) {
      const held = press.current;
      if (held?.id !== event.pointerId) return;
      held.x = event.clientX;
      if (!held.dragged && Math.abs(held.x - held.start) < SLOP) return;
      if (!held.dragged && roll?.current) edge.start(roll.current, () => held.x);
      held.dragged = true;
      follow();
    },
    onPointerUp(event: PointerEvent<HTMLElement>) {
      const held = press.current;
      if (held?.id !== event.pointerId) return;
      end();
      if (!held.ranged && Math.abs(event.clientX - held.start) < SLOP * 2) onTap(held.from, event);
    },
    onPointerCancel(event: PointerEvent<HTMLElement>) {
      if (press.current?.id !== event.pointerId) return;
      end();
    },
  };
}
