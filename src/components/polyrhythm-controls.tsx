import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight } from 'lucide-react';
import { tupletGlyphs } from '@/lib/polyrhythm-notation';
import actions from './chart-actions.module.css';
import { glyph } from './drum-glyphs';
import styles from './polyrhythm-controls.module.css';
import selector from './select.module.css';
import { claimTouches } from './use-claim-touch';
import { useHoldPress } from './use-hold-press';
import { useEdgeScroll } from './use-range-drag';
import { usePopup } from './use-popup';

/** Digits and ratios in the music font, as the score sets them. */
export function Ratio({ text, height }: { text: string; height: number }) {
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

const STEPS = Array.from({ length: 15 }, (_, i) => i + 2);
/** The number of equal steps, a page at a time. */
export function StepCounts({
  value,
  perPage,
  onPick,
}: {
  value: number;
  perPage: number;
  onPick: (steps: number) => void;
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
          onClick={() => onPick(n)}
        >
          <Ratio text={`${n}`} height={14} />
        </button>
      ))}
      <button
        type="button"
        aria-label="More counts"
        title="More counts"
        onClick={() => setShown({ value, page: (page + 1) % pages })}
      >
        <ChevronRight size={17} />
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
  useLayoutEffect(() => attachTrigger(anchor), [anchor, attachTrigger]);
  useLayoutEffect(() => {
    if (container) menu.current?.querySelector('button')?.focus({ preventScroll: true });
  }, [container]);
  useEffect(() => {
    const outside = (event: Event) => {
      if (event.target instanceof Node && menu.current?.contains(event.target)) return;
      // The label closes its own menu when the tap lands.
      if (event.target instanceof Node && anchor.contains(event.target)) return;
      close(false);
    };
    // A tap that opens the menu leaves the focus on its label, so Escape has to reach it from there.
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      close(true);
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', escape, true);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', escape, true);
    };
  });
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

/** The polyrhythms of a score, each a small label on its own number. A tap chooses one, or opens
 * the actions of the one already chosen. */
export function RhythmLabels({
  rhythms,
  active,
  menuFor,
  onPick,
}: {
  rhythms: {
    rhythm: number;
    text: string;
    /** The beats it covers, in words. */
    span: string;
    x: number;
    y: number;
    /** Whether the score draws its number there already. */
    bracket: boolean;
  }[];
  active?: number;
  menuFor: (rhythm: number) => LayerAction[];
  onPick: (rhythm: number) => void;
}) {
  const [menu, setMenu] = useState<{ rhythm: number; anchor: HTMLElement }>();
  // Undo can switch rhythms under an open menu, which then has nothing to act on.
  if (menu && menu.rhythm !== active) setMenu(undefined);
  const opened = rhythms.find((r) => r.rhythm === menu?.rhythm);
  function open(rhythm: number, anchor: HTMLElement) {
    if (rhythm !== active) onPick(rhythm);
    setMenu({ rhythm, anchor });
  }
  if (!rhythms.length) return;
  return (
    <>
      <div className={styles.labels} role="group" aria-label="Rhythms">
        {rhythms.map((own) => (
          <RhythmLabel
            key={own.rhythm}
            {...own}
            active={own.rhythm === active}
            open={own.rhythm === menu?.rhythm}
            onOpen={(anchor) => open(own.rhythm, anchor)}
            onTap={(anchor) => {
              if (own.rhythm !== active) onPick(own.rhythm);
              else if (menu) setMenu(undefined);
              else open(own.rhythm, anchor);
            }}
          />
        ))}
      </div>
      {menu && opened && (
        <LayerMenu
          anchor={menu.anchor}
          label={`${opened.text} actions`}
          items={menuFor(opened.rhythm)}
          close={(restoreFocus) => {
            setMenu(undefined);
            if (restoreFocus) menu.anchor.focus({ preventScroll: true });
          }}
        />
      )}
    </>
  );
}
function RhythmLabel({
  rhythm,
  text,
  span,
  x,
  y,
  bracket,
  active,
  open,
  onOpen,
  onTap,
}: {
  rhythm: number;
  text: string;
  span: string;
  x: number;
  y: number;
  bracket: boolean;
  active: boolean;
  open: boolean;
  onOpen: (anchor: HTMLElement) => void;
  onTap: (anchor: HTMLElement) => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const { pressing, handlers } = useHoldPress({
    onTrigger: () => button.current && onOpen(button.current),
  });
  return (
    <button
      ref={button}
      type="button"
      data-rhythm={rhythm}
      data-drawn={bracket || undefined}
      data-pressing={pressing || undefined}
      aria-label={`${text.replace(':', ' over ')}, ${span}`}
      aria-pressed={active}
      aria-haspopup="menu"
      aria-expanded={open}
      title={active ? 'Rhythm actions' : 'Write in this rhythm'}
      style={{ left: x, top: y }}
      {...handlers}
      onClick={() => button.current && onTap(button.current)}
    >
      <span>{!bracket && <Ratio text={text} height={12} />}</span>
    </button>
  );
}

/** Half of a grip as drawn, and a little more, in CSS pixels. */
const GRIP = 7;
/** The beats a polyrhythm covers, with a grip at each end to drag over more or fewer. The music
 * stays where it is until the grip is dropped. */
export function CoveredBeats({
  beats,
  ends: [from, to],
  fits,
  onChange,
  onCommit,
}: {
  /** Each beat with its edges, in pixels along the stave. */
  beats: { bar: number; beat: number; flat: number; left: number; right: number }[];
  /** The first and last covered beat among them. */
  ends: readonly [number, number];
  fits: (from: number, to: number) => boolean;
  /** Follows a drag, or nothing once it is dropped or cancelled. */
  onChange: (ends?: readonly [number, number]) => void;
  onCommit: (from: number, to: number) => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => claimTouches(row.current), []);
  const drag = useRef<{ pointer: number; end: 0 | 1; x: number; start: number; moved: boolean }>(
    null,
  );
  // The music may have slid a little past the first grip.
  useEffect(() => {
    row.current!.querySelector('[role="slider"]')!.scrollIntoView({
      block: 'nearest',
      inline: 'nearest',
    });
  }, []);
  const edges = [...beats.map((b) => b.left), beats.at(-1)!.right];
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
  function follow() {
    const held = drag.current;
    if (!held?.moved) return;
    const at = held.x - row.current!.getBoundingClientRect().left;
    const away = (i: number) => Math.abs(edges[i] - at);
    const edge = edges.reduce(
      (best, _, i) => (allowed(held.end, i) && (best < 0 || away(i) < away(best)) ? i : best),
      -1,
    );
    if (edge < 0) return;
    const next = withEnd(held.end, edge);
    if (next[0] !== from || next[1] !== to) onChange(next);
  }
  const edge = useEdgeScroll(() => drag.current?.moved && follow());
  function finish(event: PointerEvent, commit: boolean) {
    const held = drag.current;
    if (held?.pointer !== event.pointerId) return;
    drag.current = null;
    edge.stop();
    if (!commit) onChange();
    else if (held.moved) onCommit(from, to);
    else {
      // The grip reaches over the beats beside it, so a tap there is meant for them.
      const at = held.start - row.current!.getBoundingClientRect().left;
      const beat = edges.findLastIndex((x) => x <= at);
      if (Math.abs(at - edges[held.end ? to + 1 : from]) > GRIP && beats[beat]) choose(beat);
    }
  }
  const name = (i: number) => `Bar ${beats[i].bar + 1}, beat ${beats[i].beat + 1}`;
  return (
    <div ref={row} className={styles.covered} role="group" aria-label="Beats covered">
      {beats.map((beat, i) => (
        <button
          key={beat.flat}
          type="button"
          aria-label={name(i)}
          aria-pressed={i >= from && i <= to}
          data-start={i === from || undefined}
          data-end={i === to || undefined}
          style={{ left: beat.left, width: beat.right - beat.left }}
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
            aria-label={end ? 'Last beat covered' : 'First beat covered'}
            aria-valuemin={1}
            aria-valuemax={beats.length}
            aria-valuenow={at + 1}
            aria-valuetext={name(at)}
            style={{ left: Math.max(GRIP + 2, edges[at + end]) }}
            onKeyDown={(event) => {
              const by = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[event.key];
              if (!by) return;
              event.preventDefault();
              const next = at + end + by;
              if (allowed(end, next)) onCommit(...withEnd(end, next));
            }}
            onPointerDown={(event) => {
              if (!event.isPrimary || event.button !== 0) return;
              event.currentTarget.setPointerCapture(event.pointerId);
              const x = event.clientX;
              const held = { pointer: event.pointerId, end, x, start: x, moved: false };
              drag.current = held;
              edge.start(event.currentTarget.closest('[data-tape-roll]')!, () => held.x);
            }}
            onPointerMove={(event) => {
              const held = drag.current;
              if (held?.pointer !== event.pointerId) return;
              held.x = event.clientX;
              if (Math.abs(held.x - held.start) >= 4) held.moved = true;
              follow();
            }}
            onPointerUp={(event) => finish(event, true)}
            onPointerCancel={(event) => finish(event, false)}
          />
        );
      })}
    </div>
  );
}
