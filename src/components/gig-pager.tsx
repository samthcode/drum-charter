'use client';

import {
  createContext,
  startTransition,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from 'react';
import {
  DUR_FAST,
  DUR_INSTANT,
  DUR_MED,
  DUR_SLOW,
  MOTION_EASE,
  prefersReducedMotion,
} from '@/lib/motion';
import { dragOffset, isEdgeSwipeStart, pageTurn, swipeDirection } from '@/lib/setlists';

const PublishDock = createContext<(dock: ReactNode) => void>(() => {});

/**
 * Holds the gig dock outside the songs. Each song's reader fills it through `GigDockSlot`, so
 * the dock, its panel and the keyboard focus stay put while the page behind them changes.
 */
export function GigDockHost({ children }: { children: ReactNode }) {
  const [dock, setDock] = useState<ReactNode>(null);
  return (
    <PublishDock value={setDock}>
      {children}
      {dock}
    </PublishDock>
  );
}

/** The dock of the song on stage. A page only passing through (`idle`) leaves it alone. */
export function GigDockSlot({ idle, children }: { idle: boolean; children: ReactNode }) {
  const publish = useContext(PublishDock);
  useLayoutEffect(() => {
    if (!idle) publish(children);
  }, [children, idle, publish]);
  return null;
}

/** Space between two songs as they pass. */
const PAGE_GAP = 24;
/** How far a finger travels before it counts as a sideways drag rather than a scroll or a tap. */
const LOCK_PX = 10;
/** How far songs shift when they change without a finger. */
const STEP_PX = 16;

type Drag = {
  pointerId: number;
  x: number;
  y: number;
  /** Which way it first went sideways, or 0 while it may still be a scroll or a tap. */
  locked: -1 | 0 | 1;
  offset: number;
  samples: { x: number; at: number }[];
};

/** Something under the finger that needs sideways movement itself. */
function movesSideways(target: Element, stage: Element) {
  if (
    target.closest(
      'input, textarea, select, [contenteditable], [role="slider"], [data-reference-stage]',
    )
  )
    return true;
  for (let node: Element | null = target; node && node !== stage; node = node.parentElement) {
    if (node.scrollWidth <= node.clientWidth) continue;
    if (/auto|scroll/.test(getComputedStyle(node).overflowX)) return true;
  }
  return false;
}

/**
 * The songs of a set as pages. The page follows a sideways finger with the next song beside it,
 * and a turned page is the same mounted song that was peeking in, so nothing is ever blank. Only
 * the song on stage is in the page's flow; the other sits over it, inert, until it has gone.
 * Buttons, pedals and the running order cross-fade instead, with a short step sideways.
 */
export function GigPager({
  ids,
  current,
  swipe,
  onTurn,
  renderPage,
}: {
  ids: readonly string[];
  current: string;
  swipe: boolean;
  onTurn: (id: string) => void;
  renderPage: (id: string, standby: boolean) => ReactNode;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const pages = useRef(new Map<string, HTMLElement>());
  const drag = useRef<Drag | null>(null);
  /** Where a finger let the pages go, for the turn that follows it. */
  const released = useRef<number | null>(null);
  const suppressClick = useRef(false);
  const running = useRef<Animation[]>([]);
  // The page's scroll before a song change, which the shorter next song may already have cut.
  const scrolled = useRef(0);
  const [onStage, setOnStage] = useState(current);
  /** The other mounted song: the one peeking in, or the one on its way out. */
  const [standby, setStandby] = useState<string | null>(null);
  if (onStage !== current) {
    setOnStage(current);
    setStandby(onStage);
  }
  const index = ids.indexOf(current);
  const mounted = ids.filter((id) => id === current || id === standby);

  useEffect(() => {
    const read = () => {
      scrolled.current = window.scrollY;
    };
    read();
    window.addEventListener('scroll', read, { passive: true });
    return () => window.removeEventListener('scroll', read);
  }, []);

  const width = () => (stageRef.current?.clientWidth ?? 0) + PAGE_GAP;

  function stopAnimations() {
    for (const animation of running.current) animation.cancel();
    running.current = [];
  }

  const pinTurning = (page: HTMLElement | undefined, y: number) => {
    if (!page) return;
    page.dataset.turning = '';
    page.style.setProperty('--gig-scroll-y', `${y}px`);
  };
  const unpinTurning = (page: HTMLElement | undefined) => {
    if (!page) return;
    delete page.dataset.turning;
    page.style.removeProperty('--gig-scroll-y');
  };

  /** Play both pages to rest, then let go of the one that is no longer needed. */
  function settle(moves: [HTMLElement | undefined, Keyframe[], number][]) {
    stopAnimations();
    const animations = moves.flatMap(([page, keyframes, duration]) =>
      page ? [page.animate(keyframes, { duration, easing: MOTION_EASE, fill: 'forwards' })] : [],
    );
    running.current = animations;
    void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
      if (running.current !== animations) return;
      running.current = [];
      // The song on stage is at rest. The other keeps its last frame until it is unmounted.
      animations[0]?.cancel();
      for (const [page] of moves) unpinTurning(page);
      setStandby(null);
    });
  }

  const previous = useRef(current);
  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = current;
    if (from === current) {
      window.scrollTo({ top: 0, behavior: 'instant' });
      return;
    }
    const incoming = pages.current.get(current);
    const leaving = pages.current.get(from);
    const top = scrolled.current;
    const offset = released.current;
    released.current = null;
    drag.current = null;
    const direction = ids.indexOf(current) > ids.indexOf(from) ? 1 : -1;
    if (incoming) {
      pinTurning(incoming, 0);
      incoming.style.top = '';
      incoming.style.transform = '';
      incoming.style.visibility = '';
    }
    if (leaving) {
      // It leaves from where it was being read, while the new song starts at its top.
      pinTurning(leaving, top);
      leaving.style.top = `${-top}px`;
      leaving.style.transform = '';
      leaving.style.visibility = 'visible';
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
    scrolled.current = 0;
    // A tapped dock button gives up focus, or it would answer a foot pedal sending Space or Enter.
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && !focused.matches(':focus-visible')) focused.blur();
    if (offset !== null) {
      const far = direction * width();
      const at = (x: number) => ({ transform: `translateX(${x}px)` });
      const left = Math.min(1, Math.abs(far + offset) / Math.abs(far));
      const duration = Math.max(DUR_FAST, DUR_SLOW * left);
      settle([
        [incoming, [at(far + offset), at(0)], duration],
        [leaving, [at(offset), at(-far)], duration],
      ]);
      return;
    }
    const step = prefersReducedMotion() ? 0 : direction * STEP_PX;
    settle([
      [
        incoming,
        [
          { opacity: 0, transform: `translateX(${step}px)` },
          { opacity: 1, transform: 'translateX(0)' },
        ],
        step ? DUR_MED : DUR_INSTANT,
      ],
      [
        leaving,
        [
          { opacity: 1, transform: 'translateX(0)' },
          { opacity: 0, transform: `translateX(${-step}px)` },
        ],
        step ? DUR_FAST : DUR_INSTANT,
      ],
    ]);
    // Runs once per song change; everything else it reads is a ref or this render's own order.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);

  // The next song has just mounted beside a finger that is already moving.
  useLayoutEffect(() => {
    if (drag.current?.locked) place(drag.current);
  });

  useEffect(
    () => () => {
      for (const animation of running.current) animation.cancel();
      running.current = [];
    },
    [],
  );

  /** Put both pages where the finger has them. */
  function place(at: Drag) {
    const page = pages.current.get(current);
    if (page) {
      pinTurning(page, scrolled.current);
      page.style.transform = `translate3d(${at.offset}px, 0, 0)`;
    }
    const peek = standby && pages.current.get(standby);
    if (!peek) return;
    const side = ids.indexOf(standby) > index ? 1 : -1;
    pinTurning(peek, 0);
    peek.style.top = `${scrolled.current}px`;
    peek.style.visibility = 'visible';
    peek.style.transform = `translate3d(${at.offset + side * width()}px, 0, 0)`;
  }

  function neighbour(offset: number) {
    return offset ? ids[index + (offset < 0 ? 1 : -1)] : undefined;
  }

  /** The finger let go without turning the page: both go back where they were. */
  function restore(at: Drag) {
    const page = pages.current.get(current);
    const peek = standby ? pages.current.get(standby) : undefined;
    const side = standby && ids.indexOf(standby) > index ? 1 : -1;
    const x = (value: number) => ({ transform: `translateX(${value}px)` });
    pinTurning(page, scrolled.current);
    pinTurning(peek, 0);
    for (const node of [page, peek]) if (node) node.style.transform = '';
    settle([
      [page, [x(at.offset), x(0)], DUR_MED],
      [peek, [x(at.offset + side * width()), x(side * width())], DUR_MED],
    ]);
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    suppressClick.current = false;
    if (drag.current || !swipe || !event.isPrimary || event.pointerType === 'mouse') return;
    if (document.querySelector('dialog[open]')) return;
    // Screen edges belong to the browser's own back and forward swipes.
    if (isEdgeSwipeStart(event.clientX, window.innerWidth)) return;
    if (movesSideways(event.target as Element, event.currentTarget)) return;
    drag.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      locked: 0,
      offset: 0,
      samples: [],
    };
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const at = drag.current;
    if (!at || event.pointerId !== at.pointerId) return;
    const dx = event.clientX - at.x;
    const dy = event.clientY - at.y;
    if (!at.locked) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < LOCK_PX) return;
      // A vertical start is a scroll, and stays one.
      if (Math.abs(dy) >= Math.abs(dx)) {
        drag.current = null;
        return;
      }
      if (prefersReducedMotion()) return;
      at.locked = dx < 0 ? -1 : 1;
      stopAnimations();
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    at.samples = [
      ...at.samples.filter((s) => event.timeStamp - s.at < 100),
      { x: dx, at: event.timeStamp },
    ];
    // Counted from where it locked, so the page never jumps as the finger passes its start.
    const moved = dx - at.locked * LOCK_PX;
    at.offset = dragOffset(moved, Boolean(neighbour(moved)));
    const peek = neighbour(at.offset) ?? null;
    if (peek !== standby) startTransition(() => setStandby(peek));
    place(at);
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    const at = drag.current;
    if (!at || event.pointerId !== at.pointerId) return;
    drag.current = null;
    const dx = event.clientX - at.x;
    if (!at.locked) {
      const target = neighbour(-swipeDirection(dx, event.clientY - at.y));
      if (target) onTurn(target);
      return;
    }
    suppressClick.current = true;
    const [first, last] = [at.samples[0], at.samples[at.samples.length - 1]];
    const velocity = first && last.at > first.at ? (last.x - first.x) / (last.at - first.at) : 0;
    const direction = pageTurn(dx, velocity);
    const target = ids[index + direction];
    if (!direction || !target) return restore(at);
    released.current = at.offset;
    onTurn(target);
  }

  function onPointerCancel(event: PointerEvent<HTMLDivElement>) {
    const at = drag.current;
    if (!at || event.pointerId !== at.pointerId) return;
    drag.current = null;
    if (at.locked) restore(at);
  }

  return (
    <div
      ref={stageRef}
      className="gig-stage"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onClickCapture={(event) => {
        if (!suppressClick.current) return;
        suppressClick.current = false;
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      {mounted.map((id) => {
        const idle = id !== current;
        return (
          <div
            key={id}
            ref={(node) => {
              if (node) pages.current.set(id, node);
              else pages.current.delete(id);
            }}
            className="gig-page"
            data-standby={idle || undefined}
            inert={idle}
            aria-hidden={idle || undefined}
          >
            {renderPage(id, idle)}
          </div>
        );
      })}
    </div>
  );
}
