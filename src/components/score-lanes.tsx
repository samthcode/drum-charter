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
import { Check } from 'lucide-react';
import { FINE, linkAt, scoreSteps } from '@/lib/drum-clipboard';
import {
  barMeter,
  endingEnd,
  passageAt,
  passesText,
  scoreBeats,
  signSize,
  type DrumSheet,
} from '@/lib/drums';
import { prefersReducedMotion } from '@/lib/motion';
import type { Position } from '@/lib/playback/player';
import { scoreLines, type StaveLine } from '@/lib/score-lines';
import { barsTogether, tapSelection } from '@/lib/score-repeats';
import { stretchOf, type Selection } from '@/lib/score-selection';
import { beatLeft, computeSystem, DrumSystem, type BarLayout } from './drum-stave';
import { StavePlayhead } from './score-stage';
import { useClaimTouch } from './use-claim-touch';
import { useCrossStick } from './use-cross-stick';
import styles from './score-repeats.module.css';

type System = ReturnType<typeof computeSystem>;
type Kind = Selection['kind'];
type Bar = { bar: number; from: number; left: number; right: number; linked: boolean };
type Line = { stave: StaveLine; layout: System; bars: Bar[] };

/** How far the first note of a beat stands from where its room starts. */
const NOTE = 12;
/** Wide enough for the reader's smaller stave, which fits more bars on a line. */
const WIDE = 560;
/** How far a pointer goes before it is a drag. */
const SLOP = 5;
/** Dragging this close to the top or bottom of what shows scrolls the score. */
const EDGE = 44;
/** How long scrolling by hand holds the music back from scrolling itself. */
const HANDS_OFF = 4000;

function layOut(sheet: DrumSheet, width: number): Line[] {
  return scoreLines(sheet, width, width < WIDE).map((stave) => {
    const meter = barMeter(sheet, stave.ranges[0].bar);
    const layout = computeSystem(sheet.bars, meter, stave, false, false, sheet);
    const bars = layout.parts.map(({ indexBar, from, lead, layouts, closing, sign }) => {
      const last = layouts.at(-1)!;
      return {
        bar: indexBar,
        from,
        left: Math.max(0, layouts[0].start - lead),
        // The closing barline and its dots stand past the last beat.
        right: Math.min(layout.width + 2, last.start + last.width + (closing ? 14 : 0)),
        linked: !!sign && sign.kind !== 'written',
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

/** The whole score, to select from. Dragging along the numbers over a line takes bars, along the
 * counts under it beats, and over the notes themselves any run of them. */
export function ScoreLanes({
  sheet,
  selection,
  picking,
  playing,
  player,
  onSelect,
}: {
  sheet: DrumSheet;
  selection: Selection | undefined;
  /** Whether each tap adds to the selection. */
  picking: boolean;
  /** The bar being played. */
  playing: number | undefined;
  player: { running: boolean; position: () => Position | null };
  onSelect: (next: Selection | undefined) => void;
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
  const beats = useMemo(() => scoreBeats(sheet), [sheet]);
  const steps = useMemo(() => scoreSteps(sheet), [sheet]);
  const firstBeat = useMemo(() => {
    const first: number[] = [];
    beats.forEach((b, i) => (first[b.bar] ??= i));
    return first;
  }, [beats]);

  /** What is under a point, on the nearest line to it. */
  function under(x: number, y: number, kind: Kind) {
    const below = rows.current.findIndex((row) => row && y < row.getBoundingClientRect().bottom);
    const n = below < 0 ? lines.length - 1 : below;
    const { layout, bars } = lines[n];
    const box = rows.current[n]!.getBoundingClientRect();
    const at = ((x - box.left) / box.width) * (layout.width + 2);
    const { bar, from } = bars.findLast((b) => b.left <= at) ?? bars[0];
    if (kind === 'bars') return { bar, index: bar };
    const { layouts } = layout.parts.find((p) => p.indexBar === bar)!;
    const beat =
      from +
      Math.max(
        0,
        layouts.findLastIndex((l) => l.start - NOTE <= at),
      );
    const index = firstBeat[bar] + beat;
    if (kind === 'beats') return { bar, index };
    const first = steps.findIndex((s) => s.index === index);
    const inside = steps.filter((s) => s.index === index);
    const step = inside.findLastIndex((s) => (leftOf(layout, s) ?? 0) <= at + 1);
    return { bar, index: first + Math.max(0, step) };
  }

  // ---- Dragging
  const drag = useRef<{
    pointer: number;
    kind: Kind;
    /** Where it began, and the bars it may reach. */
    anchor: number;
    room: readonly [number, number];
    x: number;
    y: number;
    start: { x: number; y: number };
    active: boolean;
    /** Where it last reached. Scrolling carries it on without the page being drawn again. */
    last?: number;
  }>(undefined);
  /** The end of the selection that stays put as the other one moves. */
  const fixed = useRef<{ kind: Kind; from: number }>(undefined);
  // An edit or Undo selects something else, which the next Shift extends from its start. It also
  // ends a drag, whose bars may be gone.
  useEffect(() => {
    fixed.current = undefined;
    drag.current = undefined;
  }, [sheet]);
  function choose(next: Selection) {
    fixed.current = undefined;
    onSelect(next);
  }
  const frame = useRef(0);
  const swallow = useRef(false);
  const touched = useRef(-Infinity);
  useClaimTouch(root, () => !!drag.current?.active);

  /** Bars that repeat others have no beats to take, so a run of beats stops at them. */
  function roomFor(kind: Kind, bar: number): readonly [number, number] {
    let [from, to] = [0, sheet.bars.length - 1];
    if (kind !== 'bars')
      for (let i = 0; i < sheet.bars.length; i++)
        if (linkAt(sheet, i)) {
          if (i < bar) from = i + 1;
          else if (to > i - 1) to = i - 1;
        }
    if (kind === 'bars') return [from, to];
    const all = kind === 'beats' ? beats : steps;
    return [all.findIndex((b) => b.bar === from), all.findLastIndex((b) => b.bar === to)];
  }
  function stretch(kind: Kind, a: number, b: number) {
    const [from, to] =
      kind === 'bars' ? barsTogether(sheet, a, b) : [Math.min(a, b), Math.max(a, b)];
    onSelect({ kind, from, to });
  }
  function follow() {
    const { kind, anchor, room, x, y, last } = drag.current!;
    const to = Math.max(room[0], Math.min(room[1], under(x, y, kind).index));
    if (to === last) return;
    drag.current!.last = to;
    stretch(kind, anchor, to);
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
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    swallow.current = false;
    touched.current = performance.now();
    if (!event.isPrimary || event.button || event.shiftKey || !(event.target instanceof Element))
      return;
    const lane = event.target.closest<HTMLElement>('[data-lane]')?.dataset.lane as Kind | undefined;
    if (!lane) return;
    const { bar } = under(event.clientX, event.clientY, 'bars');
    const kind = linkAt(sheet, bar) ? 'bars' : lane;
    drag.current = {
      pointer: event.pointerId,
      kind,
      anchor: under(event.clientX, event.clientY, kind).index,
      room: roomFor(kind, bar),
      x: event.clientX,
      y: event.clientY,
      start: { x: event.clientX, y: event.clientY },
      active: false,
    };
  }
  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    if (current?.pointer !== event.pointerId) return;
    if (!event.buttons) return end();
    current.x = event.clientX;
    current.y = event.clientY;
    if (!current.active) {
      const [dx, dy] = [current.x - current.start.x, current.y - current.start.y].map(Math.abs);
      // A touch that sets off up or down scrolls the score.
      if (Math.hypot(dx, dy) < SLOP || (event.pointerType === 'touch' && dy > dx)) return;
      current.active = true;
      swallow.current = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      fixed.current = { kind: current.kind, from: current.anchor };
      frame.current = requestAnimationFrame(carry);
    }
    follow();
  }
  function end() {
    cancelAnimationFrame(frame.current);
    drag.current = undefined;
  }

  // ---- Tapping and the keyboard
  function isChosen(kind: Kind, index: number) {
    const start =
      kind === 'steps'
        ? steps[index]?.at / FINE
        : beats[kind === 'bars' ? firstBeat[index] : index]?.start;
    return !!lit && start >= lit.from - 0.01 && start < lit.to - 0.01;
  }
  /** Where Shift extends from: the fixed end, unless the selection has gone from it. */
  function held(kind: 'bars' | 'beats') {
    const end = fixed.current;
    if (end && (end.kind === 'bars') === (kind === 'bars') && isChosen(end.kind, end.from))
      // A drag over the notes began in a beat too.
      return kind === 'beats' && end.kind === 'steps' ? steps[end.from].index : end.from;
    const run = runOf(kind);
    return run?.kind === kind ? run.from : undefined;
  }
  /** The selection to add to. Beats or notes that fill their bars have become those bars, and are
   * still a run of beats. */
  const runOf = (kind: 'bars' | 'beats'): Selection | undefined =>
    kind === 'beats' && selection?.kind === 'bars' && fixed.current && fixed.current.kind !== 'bars'
      ? {
          kind,
          from: firstBeat[selection.from],
          to: beats.findLastIndex((b) => b.bar === selection.to),
        }
      : selection;
  function tap(kind: 'bars' | 'beats', index: number, grow: boolean) {
    const unit = kind === 'bars' ? barsTogether(sheet, index, index) : ([index, index] as const);
    const from = grow ? held(kind) : undefined;
    if (from !== undefined) {
      fixed.current = { kind, from };
      stretch(kind, from, index);
      return;
    }
    const run = runOf(kind);
    const next = tapSelection(run, kind, [...unit], picking);
    fixed.current = next && { kind, from: run && unit[0] <= run.from ? next.to : next.from };
    onSelect(next);
  }
  function onClick(event: MouseEvent<HTMLDivElement>) {
    // The click that ends a drag must not choose anything. Keyboard clicks have no detail.
    if (swallow.current && event.detail) return;
    if (!(event.target instanceof Element)) return;
    const { bar, beat } =
      event.target.closest<HTMLElement>('[data-bar], [data-beat]')?.dataset ?? {};
    if (beat) tap('beats', +beat, event.shiftKey);
    else if (bar) tap('bars', +bar, event.shiftKey);
    else if (event.target.closest('[data-lane]'))
      tap('bars', under(event.clientX, event.clientY, 'bars').bar, event.shiftKey);
  }
  const focusOn = (kind: 'bar' | 'beat', index: number) => {
    const button = root.current!.querySelector<HTMLElement>(`[data-${kind}="${index}"]`);
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: 'nearest' });
  };
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!(event.target instanceof HTMLElement) || event.ctrlKey || event.metaKey || event.altKey)
      return;
    const { bar, beat } = event.target.dataset;
    if (bar === undefined && beat === undefined) return;
    const kind = beat ? 'beats' : 'bars';
    const at = +(beat ?? bar)!;
    if (event.key === 'ArrowDown' && !beat && !linkAt(sheet, at)) focusOn('beat', firstBeat[at]);
    else if (event.key === 'ArrowUp' && beat) focusOn('bar', beats[at].bar);
    else {
      const count = beat ? beats.length : sheet.bars.length;
      const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: count - 1 }[event.key];
      if (to === undefined) return;
      const reach = event.shiftKey && beat ? roomFor(kind, beats[at].bar) : [0, count - 1];
      if (to >= reach[0] && to <= reach[1]) {
        if (event.shiftKey) {
          const from = (isChosen(kind, at) ? held(kind) : undefined) ?? at;
          fixed.current = { kind, from };
          stretch(kind, from, to);
        }
        focusOn(beat ? 'beat' : 'bar', to);
      }
    }
    event.preventDefault();
    event.stopPropagation();
  }

  // ---- What is lit
  const lit = useMemo(() => {
    if (!selection) return;
    const [from, to] = stretchOf(sheet, selection);
    return { from: from / FINE, to: to / FINE, whole: selection.kind === 'bars' };
  }, [sheet, selection]);
  function litOn({ layout, bars }: Line) {
    if (!lit) return;
    let box: { left: number; right: number } | undefined;
    for (const { bar, from, left, right } of bars) {
      const inside = beats.slice(firstBeat[bar] + from).slice(0, partOf(layout, bar).length);
      const [first, last] = [inside[0], inside.at(-1)!];
      const end = last.start + last.length;
      if (lit.to <= first.start + 0.01 || lit.from >= end - 0.01) continue;
      const x = (time: number) => {
        const b = inside.findLast((b) => b.start <= time + 0.01)!;
        return leftOf(layout, { bar, beat: b.beat, tick: time - b.start });
      };
      const a = lit.whole ? left : lit.from <= first.start ? x(first.start)! : x(lit.from)!;
      const b = lit.whole ? right : lit.to >= end - 0.01 ? right - 6 : x(lit.to)!;
      box = { left: box?.left ?? a, right: Math.max(b, a + 12) };
    }
    return box;
  }
  const chosenBars = selection?.kind === 'bars' ? selection : undefined;
  const on = (bar: number) => !!chosenBars && bar >= chosenBars.from && bar <= chosenBars.to;
  /** The one number that Tab comes to, which stays where the selection was once it is cleared. */
  const chosenAt =
    chosenBars?.from ?? (lit && beats.find((b) => b.start + b.length > lit.from)!.bar);
  const [lastAt, setLastAt] = useState(0);
  if (chosenAt !== undefined && chosenAt !== lastAt) setLastAt(chosenAt);
  const stop = chosenAt ?? Math.min(lastAt, sheet.bars.length - 1);

  // ---- Keeping the right line in view
  const reveal = (n: number, block: ScrollLogicalPosition) =>
    rows.current[n]?.scrollIntoView({
      block,
      behavior: prefersReducedMotion() ? 'instant' : 'smooth',
    });
  const lineOf = (bar: number) => lines.findIndex((l) => l.bars.some((b) => b.bar === bar));
  const playingLine = playing === undefined ? -1 : lineOf(playing);
  useEffect(() => {
    if (playingLine >= 0 && performance.now() - touched.current > HANDS_OFF)
      reveal(playingLine, 'center');
  }, [playingLine]);
  // An edit can leave what it changed out of sight, and so can opening the page.
  const selectedLine = lit && lines.length ? lineOf(stop) : -1;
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
      data-picking={picking || undefined}
      role="group"
      aria-label="Score"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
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
        const box = litOn(line);
        return (
          <div
            key={n}
            ref={(el) => {
              rows.current[n] = el;
            }}
            className={styles.line}
          >
            {box && (
              <i
                className={styles.lit}
                data-kind={selection!.kind}
                style={place(box.left, box.right)}
              />
            )}
            <div className={styles.numbers} data-lane="bars">
              {bars.map(({ bar, from, left, right }) => {
                if (from) return null;
                const passage = passageAt(sheet, bar);
                const ending = passage?.endings?.findIndex((e) => e.bar === bar) ?? -1;
                return (
                  <span key={bar} style={place(left, right)}>
                    <button
                      type="button"
                      className={styles.number}
                      data-bar={bar}
                      data-playing={bar === playing || undefined}
                      aria-label={barName(sheet, bar)}
                      aria-pressed={on(bar)}
                      tabIndex={bar === stop ? 0 : -1}
                    >
                      {picking && <i className={styles.tick}>{on(bar) && <Check size={12} />}</i>}
                      {bar + 1}
                    </button>
                    {passage?.start === bar && (
                      <Chip
                        label={`Repeat of bars ${passage.start + 1}–${passage.end + 1}, plays ${passage.plays} times`}
                        onClick={() =>
                          choose({ kind: 'bars', from: passage.start, to: passage.end })
                        }
                      >
                        {passage.plays}×
                      </Chip>
                    )}
                    {ending >= 0 && (
                      <Chip
                        label={`Ending ${passesText(passage!.endings![ending].passes)}`}
                        onClick={() =>
                          choose({ kind: 'bars', from: bar, to: endingEnd(passage!, ending) })
                        }
                      >
                        {passesText(passage!.endings![ending].passes)}
                      </Chip>
                    )}
                  </span>
                );
              })}
            </div>
            <div className={styles.ink} data-lane="steps">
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
            <div className={styles.counts} data-lane="beats">
              {bars.flatMap(({ bar, from, right, linked }) => {
                if (linked) return [];
                const layouts = partOf(layout, bar);
                return layouts.map((_, i) => {
                  const index = firstBeat[bar] + from + i;
                  const left = (beat: number) => leftOf(layout, { bar, beat, tick: 0 })!;
                  const start = left(from + i);
                  const end = i + 1 < layouts.length ? left(from + i + 1) : right - 6;
                  return (
                    <button
                      key={index}
                      type="button"
                      data-beat={index}
                      tabIndex={-1}
                      aria-label={`Bar ${bar + 1}, beat ${from + i + 1}`}
                      aria-pressed={isChosen('beats', index)}
                      style={place(start, end)}
                    >
                      <span style={{ left: `${(NOTE / (end - start)) * 100}%` }}>
                        {from + i + 1}
                      </span>
                    </button>
                  );
                });
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

const partOf = ({ parts }: System, bar: number) => parts.find((p) => p.indexBar === bar)!.layouts;
const leftOf = (layout: System, at: Parameters<typeof beatLeft>[1]) =>
  beatLeft(layout as unknown as BarLayout, at);
function barName(sheet: DrumSheet, bar: number) {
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
