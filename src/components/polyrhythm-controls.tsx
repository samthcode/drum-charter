import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import type { BeatPlace } from '@/lib/drums';
import { tupletGlyphs } from '@/lib/polyrhythm-notation';
import type { PlacedLabel } from '@/lib/stave-labels';
import actions from './chart-actions.module.css';
import type { BarLayout, StaveNote } from './drum-stave';
import { glyph } from './drum-glyphs';
import styles from './polyrhythm-controls.module.css';
import selector from './select.module.css';
import { useHoldPress } from './use-hold-press';
import { usePopup } from './use-popup';

/** Digits and ratios in the music font, as the score sets them. */
function Ratio({ text, height }: { text: string; height: number }) {
  const { width, glyphs } = tupletGlyphs(text, 0);
  return (
    <svg
      width={(width * height) / 13}
      height={height}
      viewBox={`${-width / 2} -12.5 ${width} 13`}
      fill="currentColor"
      aria-hidden="true"
    >
      {glyphs.map(({ symbol, x }, i) => (
        <g key={i}>{glyph(symbol, x, 0, 0.87)}</g>
      ))}
    </svg>
  );
}
/** How wide a label's text is set, in CSS pixels at its usual size. */
export const labelWidth = (text: string) =>
  text === 'Beats' ? 39 : (tupletGlyphs(text, 0).width * 11) / 13 + 12;
export const LABEL_HEIGHT = 17;

const STEPS = Array.from({ length: 15 }, (_, i) => i + 2);
/** The number of equal steps, a page at a time. */
export function StepCounts({
  value,
  perPage,
  onPick,
  selectedRef,
}: {
  value: number;
  perPage: number;
  onPick: (steps: number) => void;
  selectedRef: (node: HTMLButtonElement | null) => void;
}) {
  const own = Math.floor((value - STEPS[0]) / perPage);
  const [shown, setShown] = useState<{ value: number; page?: number }>({ value });
  // A new count, from here, undo or another layer, brings its own page.
  if (shown.value !== value) setShown({ value });
  const pages = Math.ceil(STEPS.length / perPage);
  const page = Math.min(shown.page ?? own, pages - 1);
  return (
    <>
      {STEPS.slice(page * perPage, (page + 1) * perPage).map((n) => (
        <button
          key={n}
          type="button"
          aria-label={`${n} equal steps`}
          title={`${n} equal steps`}
          aria-pressed={n === value}
          ref={n === value ? selectedRef : undefined}
          onClick={() => onPick(n)}
        >
          <Ratio text={`${n}`} height={14} />
        </button>
      ))}
      <button
        type="button"
        className={styles.more}
        aria-label="More counts"
        title="More counts"
        onClick={() => setShown({ value, page: (page + 1) % pages })}
      >
        <i />
        <i />
        <i />
      </button>
    </>
  );
}

export type LayerAction = {
  label: string;
  value?: string;
  disabled?: boolean;
  destructive?: boolean;
  onClick: () => void;
};
/** A layer's actions, beside its label. */
function LayerMenu({
  anchor,
  label,
  items,
  close,
}: {
  anchor: HTMLElement;
  label: string;
  items: LayerAction[];
  close: (restoreFocus: boolean) => void;
}) {
  const { container, attachTrigger, refs, floatingStyles } = usePopup(216, 'bottom-start', {
    offsetPx: 6,
  });
  const menu = useRef<HTMLDivElement>(null);
  const closeRef = useRef(close);
  const blankPressRef = useRef<{ id: number; x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    closeRef.current = close;
  }, [close]);
  useLayoutEffect(() => attachTrigger(anchor), [anchor, attachTrigger]);
  useLayoutEffect(() => {
    if (container) menu.current?.querySelector('button')?.focus({ preventScroll: true });
  }, [container]);
  useEffect(() => {
    const INTERACTIVE =
      'button, a, input, select, textarea, label, [role="button"], [role="menuitem"], [role="slider"]';
    const isOutside = (target: EventTarget | null): target is Element =>
      target instanceof Element && !menu.current?.contains(target) && !anchor.contains(target);
    const onPointerDown = (event: globalThis.PointerEvent) => {
      if (!event.isPrimary || !isOutside(event.target)) {
        blankPressRef.current = null;
        return;
      }
      // Drawing on the BeatPad or any drag/scrub control closes the floating menu at once
      // without intercepting the gesture, so it never obscures the stave while writing.
      if (event.target.closest('[data-sheet-gesture]')) {
        blankPressRef.current = null;
        closeRef.current(false);
        return;
      }
      if (event.target.closest(INTERACTIVE)) {
        blankPressRef.current = null;
        return;
      }
      blankPressRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
    };
    const onPointerMove = (event: globalThis.PointerEvent) => {
      const start = blankPressRef.current;
      if (!start || start.id !== event.pointerId) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) >= 10) {
        blankPressRef.current = null;
        closeRef.current(false);
      }
    };
    const onPointerUp = (event: globalThis.PointerEvent) => {
      const start = blankPressRef.current;
      blankPressRef.current = null;
      if (!start || start.id !== event.pointerId) return;
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) >= 10) return;
      if (!isOutside(event.target) || event.target.closest(INTERACTIVE)) return;
      closeRef.current(false);
    };
    const onPointerCancel = () => {
      blankPressRef.current = null;
    };
    const outside = (event: Event) => {
      blankPressRef.current = null;
      if (!isOutside(event.target)) return;
      closeRef.current(false);
    };
    // A tap that opens the menu leaves the focus on its label, so Escape has to reach it from there.
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closeRef.current(true);
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerCancel, true);
    window.addEventListener('click', outside, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      blankPressRef.current = null;
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      window.removeEventListener('pointercancel', onPointerCancel, true);
      window.removeEventListener('click', outside, true);
      window.removeEventListener('keydown', escape, true);
    };
  }, [anchor]);
  function onKeyDown(event: KeyboardEvent) {
    const buttons = [...(menu.current?.querySelectorAll('button') ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const to = {
      ArrowDown: (at + 1) % buttons.length,
      ArrowUp: (at - 1 + buttons.length) % buttons.length,
      Home: 0,
      End: buttons.length - 1,
    }[event.key];
    if (to !== undefined) buttons[to].focus({ preventScroll: true });
    else if (event.key === 'Tab') close(true);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
  return (
    container &&
    createPortal(
      <div
        ref={(node) => {
          menu.current = node;
          refs.setFloating(node);
        }}
        role="menu"
        tabIndex={-1}
        aria-label={label}
        style={floatingStyles}
        className={`${selector.content} ${actions.panel} ${styles.menu}`}
        onKeyDown={onKeyDown}
      >
        {items.map((item) => (
          <button
            key={item.label}
            type="button"
            role="menuitem"
            tabIndex={-1}
            aria-disabled={item.disabled || undefined}
            className={`${selector.item} ${actions.item} ${item.destructive ? actions.destructive : ''}`}
            onClick={() => {
              if (item.disabled) return;
              close(true);
              item.onClick();
            }}
          >
            <span>{item.label}</span>
            {item.value && <span className={actions.value}>{item.value}</span>}
          </button>
        ))}
      </div>,
      container,
    )
  );
}

export type StaveLayer = {
  /** A polyrhythm's place in the score, or -1 for the beats' own hits. */
  layer: number;
  text: string;
  /** The beats it covers, in words. */
  span?: string;
  box: PlacedLabel;
};
// How far outside a label or notehead a tap still counts, in CSS pixels.
const LABEL_REACH = 13;
const NOTE_REACH = 24;

/** Wraps the bar's stave with a small label for each layer. A tap goes to the nearest label or
 * note. A label switches to its layer, or opens the actions of the layer already chosen. */
export function StaveLayers({
  view,
  layers,
  notes,
  active,
  menuFor,
  onPick,
  onNote,
  onElsewhere,
  children,
}: {
  view: Pick<BarLayout, 'viewBoxWidth' | 'above' | 'viewBoxHeight'>;
  layers: StaveLayer[];
  notes: StaveNote[];
  active: number;
  menuFor: (layer: number) => LayerAction[];
  onPick: (layer: number) => void;
  onNote: (note: StaveNote, layer: number) => void;
  /** A tap that is near neither, at this distance across the screen. */
  onElsewhere?: (x: number) => void;
  children: ReactNode;
}) {
  const stave = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<number, HTMLButtonElement>());
  const [menu, setMenu] = useState<{ layer: number; anchor: HTMLElement }>();
  const [pressed, setPressed] = useState<number>();
  // The hold's timer keeps the handlers of the render it started in, so it reads this instead.
  const press = useRef<{ layer?: number; wasOpen: boolean }>({ wasOpen: false });
  const { pressing, handlers } = useHoldPress({
    onTrigger: () => press.current.layer !== undefined && open(press.current.layer),
  });
  // Undo can switch layers under an open menu, which then has nothing to act on.
  if (menu && menu.layer !== active) setMenu(undefined);
  const opened = layers.find((l) => l.layer === menu?.layer);

  function open(layer: number) {
    if (layer !== active) onPick(layer);
    const anchor = buttons.current.get(layer);
    setMenu(anchor && { layer, anchor });
  }
  function tap(layer: number, close = false) {
    if (layer !== active) onPick(layer);
    else if (close) setMenu(undefined);
    else open(layer);
  }
  function under(event: MouseEvent) {
    const rect = stave.current!.getBoundingClientRect();
    const scale = rect.width / view.viewBoxWidth;
    const x = (event.clientX - rect.left) / scale;
    const y = (event.clientY - rect.top) / scale - view.above;
    const label = layers
      .map(({ layer, box: { left, top, width, height } }) => ({
        layer,
        away: Math.hypot(
          Math.max(left - x, 0, x - left - width),
          Math.max(top - y, 0, y - top - height),
        ),
      }))
      .sort((a, b) => a.away - b.away)[0];
    const note = notes
      .map((note) => ({ note, away: Math.max(0, Math.hypot(note.x - x, note.y - y) - 6) }))
      .sort((a, b) => a.away - b.away)[0];
    if (label && label.away * scale < LABEL_REACH && label.away <= (note?.away ?? Infinity))
      return { layer: label.layer };
    if (note && note.away * scale < NOTE_REACH) return { note: note.note };
    return {};
  }
  // Clicks in the menu bubble to its React parent, so it stays outside the stave.
  return (
    <>
      <div
        ref={stave}
        className={styles.stave}
        onPointerDown={(event) => {
          const { layer } = under(event);
          setPressed(layer);
          press.current = { layer, wasOpen: layer !== undefined && menu?.layer === layer };
          if (layer !== undefined) handlers.onPointerDown(event);
        }}
        onPointerMove={handlers.onPointerMove}
        onPointerUp={handlers.onPointerUp}
        onPointerCancel={handlers.onPointerCancel}
        onPointerLeave={handlers.onPointerLeave}
        onContextMenu={(event) => {
          // Labels take touches from beyond their edges, so where they meet the nearer one wins.
          // A menu key gives the focused label no such position of its own.
          const target = (event.target as Element).closest<HTMLElement>('[data-layer]');
          const layer = under(event).layer ?? (target ? Number(target.dataset.layer) : undefined);
          if (layer === undefined) return;
          event.preventDefault();
          handlers.onPointerCancel();
          open(layer);
        }}
        onClickCapture={(event) => {
          // A keyboard has no position, so its click goes to the focused label itself.
          if (!event.detail || !(event.target instanceof Node)) return;
          if (!stave.current!.contains(event.target)) return;
          const { layer, note } = under(event);
          if (layer === undefined && !note) {
            onElsewhere?.(event.clientX);
            return;
          }
          event.stopPropagation();
          if (layer !== undefined) tap(layer, press.current.wasOpen);
          else if (note)
            onNote(note, note.players.has(active) ? active : note.players.keys().next().value!);
        }}
      >
        {children}
        {layers.length > 0 && (
          <div className={styles.labels} role="group" aria-label="Rhythms">
            {layers.map(({ layer, text, span, box }) => (
              <button
                key={layer}
                ref={(node) => {
                  if (node) buttons.current.set(layer, node);
                  else buttons.current.delete(layer);
                }}
                type="button"
                data-layer={layer}
                data-side={box.top + box.height / 2 < 20 ? 'above' : 'below'}
                data-pressing={(pressing && pressed === layer) || undefined}
                aria-label={[text.replace(':', ' over '), span].filter(Boolean).join(', ')}
                aria-pressed={layer === active}
                aria-haspopup="menu"
                aria-expanded={menu?.layer === layer}
                title="Hold for actions"
                style={{
                  left: `${(box.left / view.viewBoxWidth) * 100}%`,
                  top: `${((box.top + view.above) / view.viewBoxHeight) * 100}%`,
                  width: `${(box.width / view.viewBoxWidth) * 100}%`,
                  height: `${(box.height / view.viewBoxHeight) * 100}%`,
                }}
                onClick={() => tap(layer)}
              >
                {text === 'Beats' ? text : <Ratio text={text} height={11} />}
              </button>
            ))}
          </div>
        )}
      </div>
      {menu && opened && (
        <LayerMenu
          anchor={menu.anchor}
          label={`${opened.text} actions`}
          items={menuFor(opened.layer)}
          close={(restoreFocus) => {
            setMenu(undefined);
            if (restoreFocus) menu.anchor.focus({ preventScroll: true });
          }}
        />
      )}
    </>
  );
}

/** Zooms the stave, the beats under it and their grips as one when choosing the beats covered
 * brings other bars into view, so the beats on show before and after stay in line. */
export function useWindowZoom(
  view: Pick<BarLayout, 'boxes' | 'viewBoxWidth' | 'viewBoxHeight' | 'above'>,
  beats: BeatPlace[],
  covering: boolean,
) {
  const stage = useRef<HTMLDivElement>(null);
  const last = useRef<{
    covering: boolean;
    edges: Map<number, number>;
    staff: number;
    row: number;
    button: number;
  }>(undefined);
  useLayoutEffect(() => {
    const el = stage.current;
    const stave = el?.children[0] as HTMLElement | undefined;
    const button = el?.querySelector<HTMLElement>(':scope > button');
    const row = el?.querySelector<HTMLElement>(':scope > [role="group"]:not([hidden])');
    const before = last.current;
    last.current = undefined;
    if (!el || !stave || !button || !row) return;
    // Offsets leave out any zoom still running.
    const { offsetLeft: left, offsetTop: top } = el;
    const unit = stave.offsetWidth / view.viewBoxWidth;
    const now = {
      covering,
      edges: new Map(
        view.boxes.flatMap((box, i) => [
          [beats[i].start, left + box.left * unit],
          [beats[i].start + beats[i].length - 1, left + (box.left + box.width) * unit],
        ]),
      ),
      // The music is vertically centred in a fixed-height drag target.
      staff: top + (stave.offsetHeight - view.viewBoxHeight * unit) / 2 + view.above * unit,
      row: top + row.offsetTop,
      button: left + button.offsetLeft,
    };
    last.current = now;
    if (!before || !(covering || before.covering)) return;
    if ([...now.edges.keys()].join() === [...before.edges.keys()].join()) return;
    const shared = [...now.edges.keys()].filter((time) => before.edges.has(time));
    if (!shared.length || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const [a, b] = [shared[0], shared.at(-1)!];
    const scale =
      (before.edges.get(b)! - before.edges.get(a)!) / (now.edges.get(b)! - now.edges.get(a)!);
    const x = before.edges.get(a)! - left - scale * (now.edges.get(a)! - left);
    const y = before.staff - top - scale * (now.staff - top);
    const timing = { duration: 320, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' };
    const slide = (dx: number, dy: number) => ({
      transform: [`translate(${dx}px, ${dy}px)`, 'none'],
    });
    stave.animate(
      {
        transform: [`translate(${x}px, ${y}px) scale(${scale})`, 'none'],
        transformOrigin: ['0 0', '0 0'],
      },
      timing,
    );
    button.animate(slide(before.button - now.button, before.row - now.row), timing);
    row.animate(slide(0, before.row - now.row), timing);
    for (const child of row.children as HTMLCollectionOf<HTMLElement>) {
      const { left, width } = child.style;
      const share = (value: string) => (scale * parseFloat(value) * row.offsetWidth) / 100;
      child.animate(
        {
          left: [`${x + share(left)}px`, left],
          ...(width && { width: [`${share(width)}px`, width] }),
        },
        timing,
      );
    }
  });
  return stage;
}

/** Half of a grip as drawn, and a little more, in CSS pixels. */
const GRIP = 7;
/** The beats a polyrhythm covers, with a grip at each end to drag over more or fewer. */
export function CoveredBeats({
  layout,
  beats,
  ends: [from, to],
  fits,
  onChange,
  onCommit,
}: {
  layout: BarLayout;
  /** The beats on show, one for each box in the layout. */
  beats: BeatPlace[];
  /** The first and last covered beat among them. */
  ends: readonly [number, number];
  fits: (from: number, to: number) => boolean;
  /** Follows a drag, or nothing once it is dropped or cancelled. */
  onChange: (ends?: readonly [number, number]) => void;
  onCommit: (from: number, to: number) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  // The music moves as the span changes, so a drag measures against where it stood at the start.
  const drag = useRef<{
    pointer: number;
    end: 0 | 1;
    edges: number[];
    x: number;
    moved: boolean;
  } | null>(null);
  const { boxes, viewBoxWidth } = layout;
  const last = boxes.at(-1)!;
  // The gap before each beat, then the end of the last, as shares of the row.
  const edges = [...boxes.map((b) => b.left), last.left + last.width].map((x) => x / viewBoxWidth);
  const withEnd = (end: 0 | 1, edge: number): [number, number] =>
    end ? [from, edge - 1] : [edge, to];
  const allowed = (end: 0 | 1, edge: number) => {
    const [a, b] = withEnd(end, edge);
    return a >= 0 && b < beats.length && a <= b && fits(a, b);
  };
  /** A tap moves the nearer end to this beat. */
  function choose(i: number) {
    const end = i > to || (i >= from && to - i < i - from) ? 1 : 0;
    if (allowed(end, end ? i + 1 : i)) onCommit(...withEnd(end, end ? i + 1 : i));
  }
  function onPointerMove(event: PointerEvent) {
    const held = drag.current;
    if (held?.pointer !== event.pointerId) return;
    if (!held.moved && Math.abs(event.clientX - held.x) < 4) return;
    held.moved = true;
    const away = (i: number) => Math.abs(held.edges[i] - event.clientX);
    const edge = held.edges.reduce(
      (best, _, i) => (allowed(held.end, i) && (best < 0 || away(i) < away(best)) ? i : best),
      -1,
    );
    if (edge < 0) return;
    const next = withEnd(held.end, edge);
    if (next[0] !== from || next[1] !== to) onChange(next);
  }
  function finish(event: PointerEvent, commit: boolean) {
    const held = drag.current;
    if (held?.pointer !== event.pointerId) return;
    drag.current = null;
    if (!commit) onChange();
    else if (held.moved) onCommit(from, to);
    else {
      // The grip reaches over the beats beside it, so a tap there is meant for them.
      const grip = held.edges[held.end ? to + 1 : from];
      const beat = held.edges.findLastIndex((x) => x <= held.x);
      if (Math.abs(held.x - grip) > GRIP && beat >= 0 && beat < beats.length) choose(beat);
    }
  }
  const name = (i: number) => `Bar ${beats[i].bar + 1}, beat ${beats[i].beat + 1}`;
  return (
    <div ref={row} className={styles.covered} role="group" aria-label="Beats covered">
      {beats.map((beat, i) => (
        <button
          key={beat.start}
          type="button"
          aria-label={name(i)}
          aria-pressed={i >= from && i <= to}
          data-start={i === from || undefined}
          data-end={i === to || undefined}
          style={{
            left: `${edges[i] * 100}%`,
            width: `${(boxes[i].width / viewBoxWidth) * 100}%`,
          }}
          onClick={() => choose(i)}
        >
          {beat.beat + 1}
        </button>
      ))}
      {([0, 1] as const).map((end) => {
        const at = end ? to : from;
        return (
          <span
            key={end}
            role="slider"
            tabIndex={0}
            className={styles.grip}
            data-first={(!end && !from) || undefined}
            aria-label={end ? 'Last beat covered' : 'First beat covered'}
            aria-valuemin={1}
            aria-valuemax={beats.length}
            aria-valuenow={at + 1}
            aria-valuetext={name(at)}
            style={{
              left: `${end ? edges[to] * 100 + (boxes[to].width / viewBoxWidth) * 100 : edges[from] * 100}%`,
            }}
            onKeyDown={(event) => {
              const by = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
              if (!by) return;
              event.preventDefault();
              const edge = at + end + by;
              if (allowed(end, edge)) onCommit(...withEnd(end, edge));
            }}
            onPointerDown={(event) => {
              if (!event.isPrimary || event.button !== 0) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              const { left, width } = row.current!.getBoundingClientRect();
              drag.current = {
                pointer: event.pointerId,
                end,
                edges: edges.map((x) => left + x * width),
                x: event.clientX,
                moved: false,
              };
            }}
            onPointerMove={onPointerMove}
            onPointerUp={(event) => finish(event, true)}
            onPointerCancel={(event) => finish(event, false)}
          />
        );
      })}
    </div>
  );
}
