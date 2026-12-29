'use client';

import {
  memo,
  startTransition,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
} from 'react';
import { describeBar, describeScore, type DrumSheet } from '@/lib/drums';
import { prefersReducedMotion, stepSpring } from '@/lib/motion';
import type { Performance } from '@/lib/playback/performance';
import type { Position } from '@/lib/playback/player';
import { DrumSystem } from './drum-stave';
import {
  alongPath,
  pathAt,
  slideTrack,
  type PlayItem,
  type PlayLayout,
  type PlaySpot,
} from './play-layout';
import { lightNotes, NoteLights } from './score-stage';
import styles from './play-view.module.css';
import { useCrossStick } from './use-cross-stick';

/** How long moving the music by hand holds it back from following again. */
const HANDS_OFF = 4000;
const GLIDE = { k: 190, c: 27.6 };
/** A finger must move this far before it is moving the music and not tapping it. */
const SLOP = 7;

/** The items on show, counting on through each time round, and the line being played. */
type Span = { from: number; to: number; now: number };

/** Draws a laid-out score and moves it with the music. Only what is near the screen is drawn. */
export function PlayStage({
  sheet,
  layout,
  moving,
  shown,
  loops,
  cursor,
  position,
  music,
  selection,
  barAction,
  onBar,
  onEmpty,
  covered,
}: {
  sheet: DrumSheet;
  layout: PlayLayout;
  /** Whether the music is running, and whether there is a place to show, playing or paused. */
  moving: boolean;
  shown: boolean;
  /** Whether the end leads back to the start. */
  loops: boolean;
  /** Where the music will start from, among the bars as they are played. */
  cursor: number;
  position: () => Position | null;
  music: () => Performance | null;
  /** The bars chosen to go round, while they are being chosen. */
  selection?: readonly [number, number];
  barAction: string;
  onBar: (spot: PlaySpot) => void;
  /** A tap beside the music. */
  onEmpty: () => void;
  /** Whether controls lie over the music, so even a score that keeps still can be moved. */
  covered: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLSpanElement>(null);
  const lights = useRef<HTMLSpanElement>(null);
  const count = layout.items.length;
  const fixed = layout.still && !covered;
  const [span, setSpan] = useState<Span & { of: PlayLayout }>(() => ({
    of: layout,
    from: 0,
    to: Math.min(count, 6),
    now: 0,
  }));
  // A new layout starts again from its beginning until it has been measured.
  const drawn = span.of === layout ? span : { from: 0, to: Math.min(count, 6), now: 0 };
  const base = Math.floor(drawn.from / count);
  const read = useRef({ position, music, cursor, base });
  const redraw = useRef<(() => void) | null>(null);
  /** Where the view is, kept when the music starts and stops. */
  const view = useRef({
    of: null as PlayLayout | null,
    offset: 0,
    /** How many times round the music has been, each of which lies further along. */
    round: 0,
    /** Moved by hand, so not following. */
    free: false,
    hand: -Infinity,
    /** Pixels a millisecond the last drag was going, and what is left of it since. */
    flick: 0,
    push: 0,
  });
  const drag = useRef<{ id: number; at: number; time: number; moved: boolean } | null>(null);

  useLayoutEffect(() => {
    read.current = { position, music, cursor, base };
    redraw.current?.();
  });

  useEffect(() => {
    const root = host.current!;
    const marker = head.current!;
    const { mode, items, paths, order, total, still, anchor } = layout;
    const slides = mode === 'slide';
    const along = slides ? 'clientWidth' : 'clientHeight';
    const reduced = prefersReducedMotion();
    const circles = loops && !still;
    const rounds = circles && moving;
    const see = view.current;
    let frame = 0;
    let then = 0;
    let before: Position | null = null;
    let lit = '';
    /** What is left of a glide to where the music is. */
    let bias: number | null = null;
    let speed = 0;
    let target = 0;
    let slide: { of: Performance; at: ReturnType<typeof slideTrack> } | null = null;
    let was: Span | null = null;
    const same = see.of === layout;
    if (!same) see.round = 0;
    see.of = layout;
    see.free = false;

    const follow = () => {
      const now = read.current.music();
      if (!now) return null;
      if (slide?.of !== now) {
        const fits =
          now.bars.length === order.length && now.bars.every((b, i) => b.bar === order[i].bar);
        slide = fits ? { of: now, at: slideTrack(layout, now, 30 / now.tempo) } : null;
      }
      return slide?.at ?? null;
    };
    /** The item a place in the layout falls in. */
    const itemAt = (x: number) => {
      let low = 0;
      let high = count;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (items[middle].start <= x) low = middle + 1;
        else high = middle;
      }
      return Math.max(0, low - 1);
    };
    const show = (now: number) => {
      const extent = root[along];
      // Every sign drawn costs a little in each frame, seen or not, and lines wait well apart.
      const pad = slides ? extent * 0.6 : Math.max(220, extent * 0.25);
      const first = see.offset - pad;
      const last = see.offset + extent + pad;
      const virtual = (x: number) => {
        // Pausing leaves the times round on either side where they are.
        const most = circles && shown ? Infinity : see.round;
        const r = Math.max(shown ? 0 : see.round, Math.min(most, Math.floor(x / total)));
        return r * count + itemAt(x - r * total);
      };
      let from = virtual(first);
      // A crescendo or an ending bracket can start well before the bars it is seen over.
      for (let back = 1; back <= 16 && from % count >= back; back++)
        if (items[(from % count) - back].reach > first - Math.floor(from / count) * total) {
          from -= back;
          back = 0;
        }
      const to = virtual(last) + 1;
      if (was?.from === from && was.to === to && was.now === now) return;
      // The next line is drawn a little at a time, well before it is seen, so nothing stutters.
      const seen = was && virtual(see.offset) >= was.from && virtual(see.offset + extent) < was.to;
      was = { from, to, now };
      if (seen) startTransition(() => setSpan({ of: layout, from, to, now }));
      else setSpan({ of: layout, from, to, now });
    };
    const draw = (time: number) => {
      const dt = then ? Math.min(0.05, (time - then) / 1000) : 0;
      then = time;
      const { cursor, base } = read.current;
      const at = shown ? read.current.position() : null;
      const bar = order[Math.min(cursor, order.length - 1)];
      const tick = layout.tickOf(bar.bar);
      const place = at ?? { index: cursor, bar: bar.bar, from: tick, to: tick, share: 0 };
      const p = pathAt(layout, place);
      const path = paths[p];
      if (!path) return;
      if (at && before) {
        if (
          rounds &&
          at.time < before.time - 0.02 &&
          at.index === 0 &&
          before.index === order.length - 1
        )
          see.round++;
      }
      before = at;
      const { round } = see;
      const extent = root[along];
      const steady = at?.count === undefined;
      let x = path.left + alongPath(path, place, reduced);
      let goal: number;
      if (still) goal = -anchor;
      else if (!slides) goal = round * total + items[path.item].start - anchor;
      else if (reduced) {
        const spot = items[at ? Math.max(path.first, Math.min(path.last, place.index)) : cursor];
        goal = round * total + spot.start - anchor;
      } else {
        const lookup = at ? follow() : null;
        const eased = lookup ? lookup.eased(at!.time) : x;
        if (lookup) x = lookup.exact(at!.time);
        goal = round * total + eased - anchor;
      }
      const moved = goal - target;
      target = goal;
      if (see.free) {
        if (moving && time - see.hand > HANDS_OFF && !drag.current && !still) {
          see.free = false;
          bias = see.offset - goal;
          speed = 0;
        } else if (see.push && !drag.current) {
          see.offset += see.push * dt * 1000;
          see.push *= Math.exp(-dt / 0.325);
          if (Math.abs(see.push) < 0.02) see.push = 0;
        }
      } else if (bias === null) bias = same ? see.offset - goal : 0;
      // A line further on, or a jump, is glided to. Sliding along needs no help.
      else if (Math.abs(moved) > (slides ? 60 : 0.5)) bias -= moved;
      if (!see.free) {
        const most = extent * 0.7;
        bias = reduced ? 0 : Math.max(-most, Math.min(most, bias!));
        if (bias) ({ value: bias, velocity: speed } = stepSpring(bias, 0, speed, GLIDE, dt, 0.3));
        see.offset = goal + bias;
      } else {
        const end = rounds ? Infinity : (round + 1) * total - items[count - 1].size;
        const top = shown ? 0 : round * total;
        see.offset = Math.max(top - anchor, Math.min(end - anchor, see.offset));
      }
      show(round * count + path.item);

      const shift = see.offset - base * total;
      track.current!.style.transform = slides
        ? `translate3d(${-shift}px, 0, 0)`
        : `translate3d(0, ${-shift}px, 0)`;
      marker.style.opacity = !at ? '0' : steady ? '1' : '0.5';
      marker.style.height = `${path.height}px`;
      const lap = (round - base) * total;
      marker.style.transform = slides
        ? `translate3d(${x + lap}px, ${path.top}px, 0)`
        : `translate3d(${x}px, ${path.top + lap}px, 0)`;
      if (!at) return;
      const key = `${round}:${at.index}:${at.from}`;
      if (key !== lit && steady) {
        lit = key;
        if (moving)
          lightNotes(
            lights.current!,
            path.notes
              .filter((n) => Math.abs(n.tick - at.from) < 0.51)
              .map((n) => ({
                x: path.left + n.x * layout.scale + (slides ? lap : 0),
                y: path.top + n.y * layout.scale + (slides ? 0 : lap),
              })),
            26 * layout.scale,
          );
      }
    };
    const loop = (time: number) => {
      frame = 0;
      draw(time);
      if (moving || see.push || (!see.free && bias)) frame = requestAnimationFrame(loop);
      else then = 0;
    };
    const wake = () => {
      if (!frame) frame = requestAnimationFrame(loop);
    };
    // Drawn at once, so a new size or a turned screen never shows the music out of place.
    draw(performance.now());
    then = 0;
    wake();
    redraw.current = () => {
      if (moving) return;
      wake();
    };
    const observer = new ResizeObserver(wake);
    observer.observe(root);
    const wheel = (event: WheelEvent) => {
      if (fixed || event.ctrlKey) return;
      event.preventDefault();
      see.free = true;
      see.push = 0;
      see.hand = performance.now();
      see.offset += slides ? event.deltaX || event.deltaY : event.deltaY;
      wake();
    };
    root.addEventListener('wheel', wheel, { passive: false });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      root.removeEventListener('wheel', wheel);
      redraw.current = null;
    };
  }, [layout, moving, shown, loops, count, fixed]);

  // Going to another bar by hand brings it into view, wherever the music had been moved to.
  useEffect(() => {
    view.current.free = false;
    redraw.current?.();
  }, [cursor]);

  const pointAt = (event: PointerEvent) =>
    layout.mode === 'slide' ? event.clientX : event.clientY;
  const slid = useRef(false);
  return (
    <div
      ref={host}
      className={styles.stage}
      data-mode={layout.mode}
      data-still={layout.still || undefined}
      role="group"
      aria-label="Score bars"
      onFocus={(event) => {
        // Going through the bars by keyboard brings each to where the music is read, and holds off
        // following as a drag does. A page that keeps still shows them all.
        const item = event.target.closest<HTMLElement>(`.${styles.item}`);
        if (!item || layout.still || !event.target.matches(':focus-visible')) return;
        const see = view.current;
        const start = layout.mode === 'slide' ? item.offsetLeft : item.offsetTop;
        see.free = true;
        see.push = 0;
        see.hand = performance.now();
        see.offset = start + read.current.base * layout.total - layout.anchor;
        redraw.current?.();
      }}
      onPointerDown={(event) => {
        slid.current = false;
        if (fixed || (event.pointerType === 'mouse' && event.button)) return;
        view.current.push = 0;
        drag.current = {
          id: event.pointerId,
          at: pointAt(event),
          time: event.timeStamp,
          moved: false,
        };
      }}
      onPointerMove={(event) => {
        const held = drag.current;
        if (!held || held.id !== event.pointerId) return;
        const by = pointAt(event) - held.at;
        if (!held.moved && Math.abs(by) < SLOP) return;
        if (!held.moved) event.currentTarget.setPointerCapture(event.pointerId);
        const see = view.current;
        see.free = true;
        see.hand = performance.now();
        see.offset -= by;
        const took = Math.max(1, event.timeStamp - held.time);
        see.push = 0;
        see.flick = -by / took;
        drag.current = { ...held, at: pointAt(event), time: event.timeStamp, moved: true };
        slid.current = true;
        redraw.current?.();
      }}
      onPointerUp={(event) => {
        const held = drag.current;
        drag.current = null;
        if (!held?.moved) return;
        // Lifted while still, it stays where it was put.
        const see = view.current;
        see.push = event.timeStamp - held.time < 60 && !prefersReducedMotion() ? see.flick : 0;
        redraw.current?.();
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
      onClickCapture={(event) => {
        // The end of a drag is not a tap on whatever is under it.
        if (slid.current) event.stopPropagation();
      }}
      onClick={(event) => {
        if (!(event.target as Element).closest('button')) onEmpty();
      }}
    >
      <span className="sr-only" role="img" aria-label={describeScore(sheet)} />
      <div
        className={styles.across}
        style={
          layout.mode === 'slide'
            ? { height: layout.cross }
            : { width: layout.cross, marginInline: 'auto' }
        }
      >
        <div ref={track} className={styles.track}>
          {Array.from({ length: drawn.to - drawn.from }, (_, i) => {
            const v = drawn.from + i;
            const item = layout.items[v % count];
            const lap = Math.floor(v / count);
            return (
              <PlayBars
                key={`${lap}:${item.key}`}
                item={item}
                slides={layout.mode === 'slide'}
                start={item.start + (lap - base) * layout.total}
                past={!layout.still && layout.mode === 'lines' && v < drawn.now}
                chosen={shown || !cursor ? -1 : cursor}
                from={selection?.[0]}
                to={selection?.[1]}
                barAction={barAction}
                onBar={onBar}
              />
            );
          })}
          <NoteLights ref={lights} />
          <span ref={head} className={styles.playhead} aria-hidden="true" />
        </div>
      </div>
    </div>
  );
}

/** A line of music, or one bar of a sliding line, with a button over each bar. */
const PlayBars = memo(function PlayBars({
  item,
  slides,
  start,
  past,
  chosen,
  from = -1,
  to = -1,
  barAction,
  onBar,
}: {
  item: PlayItem;
  slides: boolean;
  start: number;
  past: boolean;
  chosen: number;
  from?: number;
  to?: number;
  barAction: string;
  onBar: (spot: PlaySpot) => void;
}) {
  const label = useId();
  const { sheet } = item.drawing;
  return (
    <div
      className={styles.item}
      data-past={past || undefined}
      style={
        slides
          ? { left: start, width: item.width, height: '100%' }
          : { top: start, width: item.width, height: item.size }
      }
    >
      {item.spots.map((spot, i) => {
        const endBar = spot.endBar ?? spot.bar;
        const lastIndex = spot.lastIndex ?? spot.index;
        const picked = from >= 0 && endBar >= from && spot.bar <= to;
        const again = spot.pass > 1 ? `${spot.pass}×` : '';
        const spanLabel = endBar > spot.bar ? `${spot.bar + 1}–${endBar + 1}` : `${spot.bar + 1}`;
        return (
          <button
            key={spot.index}
            type="button"
            className={styles.spot}
            style={{ left: spot.left, width: spot.width }}
            aria-label={`${barAction} ${endBar > spot.bar ? `bars ${spanLabel}` : `bar ${spanLabel}`}${again && `, time ${spot.pass}`}`}
            aria-describedby={`${label}-${i}`}
            aria-pressed={from >= 0 ? picked : undefined}
            aria-current={(chosen >= spot.index && chosen <= lastIndex) || undefined}
            onClick={() => onBar(spot)}
          >
            <span>
              {spanLabel}
              {again && (slides || !i) && <small> · {again}</small>}
            </span>
            <span hidden id={`${label}-${i}`}>
              {describeBar(sheet, spot.bar)}
            </span>
          </button>
        );
      })}
      <div className={styles.music} style={{ top: item.drop, height: item.height }}>
        <Music drawing={item.drawing} />
      </div>
    </div>
  );
});

/** The notation by itself, as drawing it is most of the work and it never changes. */
const Music = memo(function Music({ drawing }: { drawing: PlayItem['drawing'] }) {
  useCrossStick();
  return <DrumSystem {...drawing} bars={drawing.sheet.bars} />;
});
