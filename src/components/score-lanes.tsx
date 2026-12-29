'use client';

import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { linkAt, type Range } from '@/lib/drum-clipboard';
import {
  barMeter,
  endingEnd,
  passageAt,
  passesText,
  restAt,
  signSize,
  type DrumSheet,
} from '@/lib/drums';
import { prefersReducedMotion } from '@/lib/motion';
import type { Position } from '@/lib/playback/player';
import { scoreLines, type StaveLine } from '@/lib/score-lines';
import { barsTogether, tapSelection } from '@/lib/score-repeats';
import { computeSystem, DrumSystem, type BarLayout } from './drum-stave';
import { StavePlayhead } from './score-stage';
import { HOLD_MS, HOLD_SLOP, useClaimTouch } from './use-claim-touch';
import { useCrossStick } from './use-cross-stick';
import styles from './score-repeats.module.css';

type System = ReturnType<typeof computeSystem>;
type Bar = { bar: number; endBar: number; from: number; left: number; right: number };
type Line = { stave: StaveLine; layout: System; bars: Bar[] };

/** Wide enough for the reader's smaller stave, which fits more bars on a line. */
const WIDE = 560;
/** How far a pointer goes before it is a drag. */
const SLOP = 5;
/** Dragging this close to the top or bottom of what shows scrolls the score. */
const EDGE = 44;
/** Scrolled this recently, the score is still gliding. */
const GLIDING = 100;
/** How long scrolling by hand holds the music back from scrolling itself. */
const HANDS_OFF = 4000;

function layOut(sheet: DrumSheet, width: number): Line[] {
  return scoreLines(sheet, width, width < WIDE).map((stave) => {
    const meter = barMeter(sheet, stave.ranges[0].bar);
    const layout = computeSystem(sheet.bars, meter, stave, false, false, sheet);
    const bars = layout.parts.map(({ indexBar, endBar, from, lead, layouts, closing }) => {
      const last = layouts.at(-1)!;
      return {
        bar: indexBar,
        endBar,
        from,
        left: Math.max(0, layouts[0].start - lead),
        // The closing barline and its dots stand past the last beat.
        right: Math.min(layout.width + 2, last.start + last.width + (closing ? 14 : 0)),
      };
    });
    return { stave, layout, bars };
  });
}

const Ink = memo(function Ink({ sheet, line }: { sheet: DrumSheet; line: Line }) {
  useCrossStick();
  const { stave, layout } = line;
  return (
    <DrumSystem
      sheet={sheet}
      bars={sheet.bars}
      meter={barMeter(sheet, stave.ranges[0].bar)}
      stave={stave}
      layout={layout}
    />
  );
});

/** The whole score, to select bars from by tapping them or dragging over them. */
export function ScoreLanes({
  sheet,
  selected,
  picking,
  playing,
  player,
  onSelect,
}: {
  sheet: DrumSheet;
  selected: Range | undefined;
  /** Whether each tap adds to the selection. */
  picking: boolean;
  /** The bar being played. */
  playing: number | undefined;
  player: { running: boolean; position: () => Position | null };
  onSelect: (next: Range | undefined) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const rows = useRef<(HTMLDivElement | null)[]>([]);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const element = root.current!;
    const measure = () => {
      // The sheet's width changes as it opens and closes, which must not lay the score out again.
      if (element.closest('[data-morphing="true"], [data-closing="true"]') && width) return;
      setWidth(element.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [width]);
  const lines = useMemo(() => (width ? layOut(sheet, width) : []), [sheet, width]);
  /** The bar under a point, on the nearest line to it. */
  function under(x: number, y: number) {
    const below = rows.current.findIndex((row) => row && y < row.getBoundingClientRect().bottom);
    const n = below < 0 ? lines.length - 1 : below;
    const { layout, bars } = lines[n];
    const box = rows.current[n]!.getBoundingClientRect();
    const at = ((x - box.left) / box.width) * (layout.width + 2);
    return (bars.findLast((b) => b.left <= at) ?? bars[0]).bar;
  }

  // ---- Dragging
  const drag = useRef<{
    pointer: number;
    /** The bar it began in. */
    anchor: number;
    x: number;
    y: number;
    start: { x: number; y: number };
    /** Whether a touch has rested long enough to select in any direction. */
    held: boolean;
    /** Whether it stopped the score as that was still gliding, which asks for nothing else. */
    caught: boolean;
    active: boolean;
    /** Where it last reached. Scrolling carries it on without the page being drawn again. */
    last?: number;
  }>(undefined);
  /** What a finger is holding, until it moves or lifts. */
  const [pressed, setPressed] = useState<Range>();
  const holdTimer = useRef(0);
  /** The end of the selection that stays put as the other one moves. */
  const fixed = useRef<number>(undefined);
  // An edit or Undo selects something else, which the next Shift extends from its start. It also
  // ends a drag, whose bars may be gone.
  useEffect(() => {
    fixed.current = undefined;
    drag.current = undefined;
  }, [sheet]);
  function choose(next: Range) {
    fixed.current = undefined;
    onSelect(next);
  }
  const frame = useRef(0);
  const swallow = useRef(false);
  const touched = useRef(-Infinity);
  const scrolled = useRef(-Infinity);
  useEffect(() => {
    const element = root.current!.closest('.pill-sheet-body')!;
    const onScroll = () => (scrolled.current = performance.now());
    element.addEventListener('scroll', onScroll, { passive: true });
    return () => element.removeEventListener('scroll', onScroll);
  }, []);
  useClaimTouch(root, () => !!drag.current?.active || !!drag.current?.held);

  function follow() {
    const { anchor, x, y, last } = drag.current!;
    const to = under(x, y);
    if (to === last) return;
    drag.current!.last = to;
    onSelect(barsTogether(sheet, anchor, to));
  }
  const scroller = () => root.current!.closest<HTMLElement>('.pill-sheet-body')!;
  function carry() {
    if (!drag.current?.active) return;
    const { top, bottom } = scroller().getBoundingClientRect();
    const { y, start } = drag.current;
    // A drag that began near an edge and goes sideways is not asking for more of the score.
    const past =
      Math.max(0, y - Math.max(bottom - EDGE, start.y + EDGE / 2)) -
      Math.max(0, Math.min(top + EDGE, start.y - EDGE / 2) - y);
    if (past) {
      scroller().scrollTop += Math.max(-9, Math.min(9, past / 4));
      follow();
    }
    frame.current = requestAnimationFrame(carry);
  }
  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      clearTimeout(holdTimer.current);
    },
    [],
  );
  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    swallow.current = false;
    touched.current = performance.now();
    if (!event.isPrimary || event.button || event.shiftKey || !(event.target instanceof Element))
      return;
    if (!event.target.closest('[data-lane]')) return;
    end();
    const anchor = under(event.clientX, event.clientY);
    drag.current = {
      pointer: event.pointerId,
      anchor,
      x: event.clientX,
      y: event.clientY,
      start: { x: event.clientX, y: event.clientY },
      held: false,
      caught: performance.now() - scrolled.current < GLIDING,
      active: false,
    };
    // The buttons for a whole repeat or an ending are only for tapping.
    if (event.pointerType === 'touch' && !event.target.closest('button:not([data-bar])'))
      holdTimer.current = window.setTimeout(() => {
        if (!drag.current) return;
        drag.current.held = true;
        setPressed(barsTogether(sheet, anchor, anchor));
      }, HOLD_MS);
  }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (current?.pointer !== event.pointerId) return;
    if (!event.buttons) return end();
    current.x = event.clientX;
    current.y = event.clientY;
    if (!current.active) {
      const [dx, dy] = [current.x - current.start.x, current.y - current.start.y].map(Math.abs);
      const distance = Math.hypot(dx, dy);
      if (distance < SLOP) return;
      // A touch that sets off up or down without holding first scrolls the score.
      if (event.pointerType === 'touch' && !current.held && dy > dx) {
        if (distance > HOLD_SLOP) clearTimeout(holdTimer.current);
        return;
      }
      // A finger that rests wanders a little, which must not turn its tap into a drag.
      if (current.held && under(current.x, current.y) === current.anchor) return;
      clearTimeout(holdTimer.current);
      setPressed(undefined);
      current.active = true;
      swallow.current = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      fixed.current = current.anchor;
      frame.current = requestAnimationFrame(carry);
    }
    follow();
  }
  function end() {
    cancelAnimationFrame(frame.current);
    clearTimeout(holdTimer.current);
    setPressed(undefined);
    drag.current = undefined;
  }
  function onPointerEnd(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (current && current.pointer !== event.pointerId) return;
    end();
    if (event.type !== 'pointerup' || !current?.held || current.active) return;
    // Lifted where it was held, which not every browser follows with a click.
    swallow.current = true;
    if (!current.caught) tap(current.anchor, false);
  }

  // ---- Tapping and the keyboard
  const on = (bar: number) => !!selected && bar >= selected[0] && bar <= selected[1];
  /** Where Shift extends from: the fixed end, unless the selection has gone from it. */
  const held = () =>
    fixed.current !== undefined && on(fixed.current) ? fixed.current : selected?.[0];
  function extend(from: number, to: number) {
    fixed.current = from;
    onSelect(barsTogether(sheet, from, to));
  }
  function tap(bar: number, grow: boolean) {
    const from = grow ? held() : undefined;
    if (from !== undefined) return extend(from, bar);
    const unit = barsTogether(sheet, bar, bar);
    const next = tapSelection(selected, unit, picking);
    fixed.current = next?.[selected && unit[0] <= selected[0] ? 1 : 0];
    onSelect(next);
  }
  function onClick(event: MouseEvent<HTMLDivElement>) {
    // The click that ends a drag must not choose anything. Keyboard clicks have no detail.
    if (swallow.current && event.detail) return;
    if (!(event.target instanceof Element)) return;
    const bar = event.target.closest<HTMLElement>('[data-bar]')?.dataset.bar;
    if (bar) tap(+bar, event.shiftKey);
    else if (event.target.closest('[data-lane]'))
      tap(under(event.clientX, event.clientY), event.shiftKey);
  }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!(event.target instanceof HTMLElement) || event.ctrlKey || event.metaKey || event.altKey)
      return;
    if (event.target.dataset.bar === undefined) return;
    const at = +event.target.dataset.bar;
    const allBars = lines.flatMap((l) => l.bars.filter((b) => !b.from));
    const idx = allBars.findIndex((b) => b.bar === at);
    if (idx < 0) return;
    const target = {
      ArrowLeft: allBars[idx - 1]?.bar,
      ArrowRight: allBars[idx + 1]?.bar,
      Home: allBars[0]?.bar,
      End: allBars.at(-1)?.bar,
    }[event.key];
    if (target === undefined) return;
    if (event.shiftKey) extend((on(at) ? held() : undefined) ?? at, target);
    const button = root.current!.querySelector<HTMLElement>(`[data-bar="${target}"]`);
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: 'nearest' });
    event.preventDefault();
    event.stopPropagation();
  }

  // ---- What is lit
  function boxOver({ bars }: Line, lit: (bar: number) => boolean) {
    const inside = bars.filter(({ bar, endBar }) => {
      for (let i = bar; i <= endBar; i++) if (lit(i)) return true;
      return false;
    });
    return inside.length ? { left: inside[0].left, right: inside.at(-1)!.right } : undefined;
  }
  /** The one number that Tab comes to, which stays where the selection was once it is cleared. */
  const chosenAt = selected?.[0];
  const [lastAt, setLastAt] = useState(0);
  if (chosenAt !== undefined && chosenAt !== lastAt) setLastAt(chosenAt);
  const stopBar = chosenAt ?? Math.min(lastAt, sheet.bars.length - 1);
  const stop = restAt(sheet, stopBar)?.bar ?? stopBar;

  // ---- Keeping the right line in view
  const reveal = (n: number, block: ScrollLogicalPosition) =>
    rows.current[n]?.scrollIntoView({
      block,
      behavior: prefersReducedMotion() ? 'instant' : 'smooth',
    });
  const lineOf = (bar: number) =>
    lines.findIndex((l) => l.bars.some((b) => bar >= b.bar && bar <= b.endBar));
  const playingLine = playing === undefined ? -1 : lineOf(playing);
  useEffect(() => {
    if (playingLine >= 0 && performance.now() - touched.current > HANDS_OFF)
      reveal(playingLine, 'center');
  }, [playingLine]);
  // An edit can leave what it changed out of sight, and so can opening the page.
  const selectedLine = selected && lines.length ? lineOf(stop) : -1;
  const seen = useRef<DrumSheet>(undefined);
  useEffect(() => {
    if (selectedLine < 0 || seen.current === sheet) return;
    let frame = 0;
    const show = () => {
      // The sheet cannot scroll until it has opened.
      if (root.current!.closest('[data-morphing="true"]')) frame = requestAnimationFrame(show);
      else {
        // The page opens with bars on both sides of its own, or at its top.
        if (seen.current) reveal(selectedLine, 'nearest');
        else if (selectedLine) reveal(selectedLine, 'center');
        seen.current = sheet;
      }
    };
    show();
    return () => cancelAnimationFrame(frame);
  }, [sheet, selectedLine]);

  return (
    <div
      ref={root}
      className={styles.lanes}
      // Dragging down over bars is never a pull on the sheet, which would close it.
      data-sheet-gesture=""
      data-picking={picking || undefined}
      role="group"
      aria-label="Score"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onContextMenu={(event) => {
        if (drag.current) event.preventDefault();
      }}
      onWheel={() => (touched.current = performance.now())}
      onClick={onClick}
      onKeyDown={onKeyDown}
    >
      {lines.map((line, n) => {
        const { layout, bars } = line;
        const across = layout.width + 2;
        const place = (left: number, right: number) => ({
          left: `${(left / across) * 100}%`,
          width: `${((right - left) / across) * 100}%`,
        });
        const box = boxOver(line, on);
        const hold = pressed && boxOver(line, (bar) => bar >= pressed[0] && bar <= pressed[1]);
        return (
          <div
            key={n}
            ref={(el) => {
              rows.current[n] = el;
            }}
            className={styles.line}
          >
            {box && <i className={styles.lit} style={place(box.left, box.right)} />}
            {hold && <i className={styles.held} style={place(hold.left, hold.right)} />}
            <div className={styles.numbers} data-lane>
              {bars.map(({ bar, endBar, from, left, right }) => {
                if (from) return null;
                const passage = passageAt(sheet, bar);
                const ending = passage?.endings?.findIndex((e) => e.bar === bar) ?? -1;
                const isPlaying = playing !== undefined && playing >= bar && playing <= endBar;
                return (
                  <span key={bar} style={place(left, right)}>
                    <button
                      type="button"
                      className={styles.number}
                      data-bar={bar}
                      data-playing={isPlaying || undefined}
                      aria-label={barName(sheet, bar)}
                      aria-pressed={on(bar)}
                      tabIndex={bar === stop ? 0 : -1}
                    >
                      <span>{endBar > bar ? `${bar + 1}–${endBar + 1}` : bar + 1}</span>
                    </button>
                    {passage?.start === bar && (
                      <Chip
                        label={`Repeat of bars ${passage.start + 1}–${passage.end + 1}, plays ${passage.plays} times`}
                        onClick={() => choose([passage.start, passage.end])}
                      >
                        {passage.plays}×
                      </Chip>
                    )}
                    {ending >= 0 && (
                      <Chip
                        label={`Ending ${passesText(passage!.endings![ending].passes)}`}
                        onClick={() => choose([bar, endingEnd(passage!, ending)])}
                      >
                        {passesText(passage!.endings![ending].passes)}
                      </Chip>
                    )}
                  </span>
                );
              })}
            </div>
            <div className={styles.ink} data-lane>
              <Ink sheet={sheet} line={line} />
              {n === playingLine && (
                <StavePlayhead
                  sheet={sheet}
                  view={{ parts: layout.parts as BarLayout['parts'], viewBoxWidth: across }}
                  moving={player.running}
                  position={player.position}
                />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function barName(sheet: DrumSheet, bar: number) {
  const rest = restAt(sheet, bar);
  if (rest && rest.bar === bar)
    return `Bars ${rest.bar + 1}–${rest.bar + rest.bars}, ${rest.bars}-bar rest`;
  const sign = linkAt(sheet, bar);
  if (!sign) return `Bar ${bar + 1}`;
  const { from, to } = { from: sign.bar - signSize(sign) + 1, to: sign.bar };
  return `Bar ${bar + 1}, repeats ${from === to ? `bar ${to}` : `bars ${from}–${to}`}`;
}

function Chip({
  label,
  children,
  onClick,
}: {
  label: string;
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={styles.chip}
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
    >
      <span>{children}</span>
    </button>
  );
}
