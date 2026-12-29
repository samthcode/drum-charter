'use client';

import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { barMeter, beatLengths, type DrumSheet } from '@/lib/drums';
import { prefersReducedMotion } from '@/lib/motion';
import type { Position } from '@/lib/playback/player';
import { scoreLines } from '@/lib/score-lines';
import { computeSystem, staveNotes, type BarLayout } from './drum-stave';
import styles from './score-player.module.css';

type Note = { tick: number; x: number; y: number };
type Line = {
  /** Score ticks this line covers. */
  from: number;
  to: number;
  width: number;
  above: number;
  height: number;
  /** Where a tick of this line is drawn. */
  x: (tick: number) => number;
  notes: Note[];
};

export type Beats = { at: number; layout: BarLayout['parts'][number]['layouts'][number] }[];
/** Where each beat of a score starts, in ticks. */
export function beatStarts(sheet: DrumSheet) {
  const starts: number[][] = [];
  let tick = 0;
  sheet.bars.forEach((_, bar) => {
    starts.push(
      beatLengths(barMeter(sheet, bar)).map((length) => {
        tick += length;
        return tick - length;
      }),
    );
  });
  return (bar: number, beat: number) => starts[bar]?.[beat] ?? starts[bar + 1]?.[0] ?? tick;
}
export const drawnBeats = (
  { parts }: Pick<BarLayout, 'parts'>,
  starts: ReturnType<typeof beatStarts>,
): Beats =>
  parts.flatMap((part) => {
    if (!part.restBars)
      return part.layouts.map((layout, i) => ({
        at: starts(part.indexBar, part.from + i),
        layout,
      }));
    // Spread every bar of a multi-bar rest smoothly across the H-bar's horizontal span.
    const first = part.layouts[0];
    const last = part.layouts.at(-1)!;
    const fromTick = starts(part.indexBar, 0);
    const toTick = starts(part.endBar + 1, 0);
    const span = Math.max(1, toTick - fromTick);
    const left = first.start;
    const width = last.start + last.width - left;
    return [
      {
        at: fromTick,
        layout: {
          ...first,
          start: left,
          width,
          length: span,
          region: undefined,
          place: (tick: number) => Math.max(0, Math.min(1, tick / span)),
        },
      },
    ];
  });
/** Where a tick is drawn on a line made of these beats. */
export function drawnAt(beats: Beats, at: number) {
  const beat = beats.findLast((b) => b.at <= at + 1e-6) ?? beats[0];
  const { layout } = beat;
  const inside = Math.min(layout.length, at - beat.at);
  return layout.region
    ? layout.region.xAt(layout.at + inside)
    : layout.start + layout.width * layout.place(inside);
}

/** Where everything is on a score drawn `width` pixels wide, in ticks from its start. This reads
 * the engraving's own layout, so the playhead can never drift from the notes. */
export function stageLines(
  sheet: DrumSheet,
  width: number,
  {
    large = true,
    scale = 1,
    musicScale = 1,
  }: { large?: boolean; scale?: number; musicScale?: number } = {},
): Line[] {
  const starts = beatStarts(sheet);
  const clamped = Math.max(0.4, Math.min(1.2, musicScale));
  return scoreLines(sheet, width, large, scale, clamped).map((stave) => {
    const meter = barMeter(sheet, stave.ranges[0].bar);
    const system = computeSystem(sheet.bars, meter, stave, false, false, sheet);
    const beats = drawnBeats(system, starts);
    const last = beats.at(-1)!;
    return {
      from: beats[0].at,
      to: last.at + last.layout.length,
      width: system.width + 2,
      above: system.above,
      height: system.height,
      x: (at) => drawnAt(beats, at),
      notes: staveNotes(system as unknown as BarLayout).map((n) => ({
        tick: starts(n.bar, n.beat) + n.tick,
        x: n.x,
        y: n.y,
      })),
    };
  });
}

/** The playhead over the one stave the score editor draws. */
export function StavePlayhead({
  sheet,
  view,
  moving,
  position,
}: {
  sheet: DrumSheet;
  view: Pick<BarLayout, 'parts' | 'viewBoxWidth'>;
  moving: boolean;
  position: () => Position | null;
}) {
  const head = useRef<HTMLSpanElement>(null);
  const read = useRef({ sheet, view, position });
  const draw = useRef<() => void>(() => undefined);
  useEffect(() => {
    read.current = { sheet, view, position };
    draw.current();
  });
  useEffect(() => {
    const marker = head.current!;
    const still = prefersReducedMotion();
    let drawn: DrumSheet | undefined;
    let parts: unknown;
    let beats: Beats = [];
    draw.current = () => {
      const { sheet, view, position } = read.current;
      if (sheet !== drawn || view.parts !== parts) {
        drawn = sheet;
        parts = view.parts;
        beats = drawnBeats(view, beatStarts(sheet));
      }
      const at = position();
      const end = beats.at(-1)!.at + beats.at(-1)!.layout.length;
      const shown = at && at.from >= beats[0].at - 1e-6 && at.from < end - 1e-6;
      marker.style.opacity = shown ? '1' : '0';
      if (!shown) return;
      const from = drawnAt(beats, at.from);
      const to = at.to < end - 1e-6 ? drawnAt(beats, at.to) : view.viewBoxWidth - 3;
      const x = still ? from : from + (Math.max(from, to) - from) * at.share;
      marker.style.transform = `translateX(${(x / view.viewBoxWidth) * 100}%)`;
    };
    let frame = 0;
    const tick = () => {
      draw.current();
      if (moving) frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [moving]);
  return <span ref={head} className={styles.staveHead} aria-hidden="true" />;
}

const HALOS = 8;
/** Rings that light the notes being struck. They sit over the engraving, out of its way. */
export function NoteLights({ ref }: { ref: RefObject<HTMLSpanElement | null> }) {
  return (
    <span ref={ref} className={styles.halos} aria-hidden="true">
      {Array.from({ length: HALOS }, (_, i) => (
        <span key={i}>
          <i />
        </span>
      ))}
    </span>
  );
}
export function lightNotes(
  { children }: HTMLElement,
  notes: { x: number; y: number }[],
  size: number,
) {
  const still = prefersReducedMotion();
  notes.slice(0, HALOS).forEach((note, i) => {
    const spot = children[i] as HTMLElement;
    spot.style.width = spot.style.height = `${size}px`;
    spot.style.transform = `translate(${note.x - size / 2}px, ${note.y - size / 2}px)`;
    spot.firstElementChild!.animate(
      still
        ? [{ opacity: 0.5 }, { opacity: 0 }]
        : [
            { opacity: 0.62, transform: 'scale(0.8)' },
            { opacity: 0, transform: 'scale(1.3)' },
          ],
      { duration: 420, easing: 'ease-out' },
    );
  });
}

/** How long scrolling by hand holds the music back from scrolling itself. */
const HANDS_OFF = 4000;

type StaveBox = { left: number; top: number; width: number; scale: number };

/** Measure every rendered stave SVG relative to `root`, pairing each with its layout line. */
function measureStaves(
  root: HTMLElement,
  svgs: readonly SVGSVGElement[],
  lines: readonly Line[],
): StaveBox[] {
  const base = root.getBoundingClientRect();
  return svgs.map((svg, i) => {
    const box = svg.getBoundingClientRect();
    return {
      left: box.left - base.left,
      top: box.top - base.top,
      width: box.width,
      scale: box.width / (lines[i]?.width ?? 1),
    };
  });
}

function lineIndexAt(lines: readonly Line[], at: Position) {
  return lines.findIndex((l) => at.from >= l.from - 1e-6 && at.from < l.to - 1e-6);
}

/** Position the playhead marker on the active stave line and optionally flash struck-note halos.
 * Returns the active line index, or -1 if hidden. */
function drawHead({
  marker,
  halos,
  lines,
  boxes,
  at,
  still,
  opacity,
  state,
  flash,
}: {
  marker: HTMLSpanElement;
  halos: HTMLSpanElement | null;
  lines: readonly Line[];
  boxes: readonly StaveBox[];
  at: Position | null;
  still: boolean;
  opacity: string;
  state: 'countin' | 'playing' | 'paused';
  flash: boolean;
}) {
  const i = at ? lineIndexAt(lines, at) : -1;
  const line = lines[i];
  const box = boxes[i];
  if (!at || !line || !box) {
    marker.style.opacity = '0';
    marker.dataset.state = 'hidden';
    return -1;
  }
  const from = line.x(at.from);
  const to = at.to < line.to - 1e-6 ? line.x(at.to) : line.width - 3;
  // Without motion it steps from note to note.
  const x = still ? from : from + (Math.max(from, to) - from) * at.share;
  marker.style.opacity = opacity;
  marker.dataset.state = state;
  marker.style.height = `${line.height * box.scale}px`;
  marker.style.transform = `translate(${box.left + x * box.scale}px, ${box.top}px)`;
  if (flash && halos) {
    const notes = line.notes
      .filter((n) => Math.abs(n.tick - at.from) < 0.51)
      .map((n) => ({
        x: box.left + n.x * box.scale,
        y: box.top + (n.y + line.above) * box.scale,
      }));
    lightNotes(halos, notes, 26 * box.scale);
  }
  return i;
}

/** Draws the playhead over a full-size score and keeps the line being played in view. */
export function ScoreStage({
  sheet,
  moving,
  shown,
  position,
  children,
}: {
  sheet: DrumSheet;
  /** Whether the music is running. */
  moving: boolean;
  /** Whether there is a place to show, playing or paused. */
  shown: boolean;
  position: () => Position | null;
  /** The score itself, as `DrumScore` draws it large. */
  children: ReactNode;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLSpanElement>(null);
  const halos = useRef<HTMLSpanElement>(null);
  const read = useRef(position);
  const redraw = useRef<(() => void) | null>(null);
  useEffect(() => {
    read.current = position;
    // Paused, the place only changes when something is pressed.
    if (!moving) redraw.current?.();
  });

  useEffect(() => {
    const root = stage.current;
    const marker = head.current;
    const score = root?.firstElementChild;
    if (!shown || !root || !marker || !(score instanceof HTMLElement)) return;
    const body = root.closest<HTMLElement>('.pill-sheet-body');
    const scroller = body ?? document.documentElement;
    /** What shows of the music: a sheet's body, or the page between its bar and its dock. */
    const showing = () => {
      if (body) return body.getBoundingClientRect();
      const top = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0;
      const dock = document.querySelector('.pill-dock-stage')?.getBoundingClientRect().top;
      return { top, height: (dock ?? window.innerHeight) - top };
    };
    const still = prefersReducedMotion();
    let lines: Line[] = [];
    let boxes: StaveBox[] = [];
    let frame = 0;
    let lit = '';
    let lineShown = -1;
    let touched = -Infinity;

    const measure = () => {
      if (!score.clientWidth) return;
      lines = stageLines(sheet, score.clientWidth);
      boxes = measureStaves(root, [...score.querySelectorAll('svg')], lines);
      lit = '';
    };
    const reveal = (i: number) => {
      const box = boxes[i];
      if (!box || performance.now() - touched < HANDS_OFF) return;
      const view = showing();
      const top = root.getBoundingClientRect().top + box.top - view.top;
      const bottomOf = (n: number) => boxes[n].top + lines[n].height * boxes[n].scale;
      const room = view.height;
      // Eyes read ahead of the playhead, so keep the next line in view too where both fit.
      const pair = boxes[i + 1] ? bottomOf(i + 1) - box.top : Infinity;
      const height = pair + 16 <= room ? pair : bottomOf(i) - box.top;
      if (top >= 4 && top + height <= room) return;
      const rest = Math.max(8, Math.min(room * 0.2, (room - height) / 2));
      scroller.scrollTo({
        top: scroller.scrollTop + top - rest,
        behavior: still ? 'auto' : 'smooth',
      });
    };
    const draw = () => {
      const at = read.current();
      const key = at ? `${at.pass}:${at.from}:${at.time < 0.02}` : '';
      const flash = Boolean(at && moving && at.count === undefined && key !== lit);
      const i = drawHead({
        marker,
        halos: halos.current,
        lines,
        boxes,
        at,
        still,
        opacity: at?.count === undefined ? '1' : '0.5',
        state: at?.count !== undefined ? 'countin' : moving ? 'playing' : 'paused',
        flash,
      });
      if (i < 0) return;
      if (at && at.count === undefined) lit = key;
      if (i !== lineShown) {
        lineShown = i;
        reveal(i);
      }
    };
    const tick = () => {
      draw();
      if (moving) frame = requestAnimationFrame(tick);
    };
    measure();
    tick();
    redraw.current = draw;
    const observer = new ResizeObserver(() => {
      measure();
      if (!moving) draw();
    });
    observer.observe(score);
    const byHand = () => {
      touched = performance.now();
    };
    scroller.addEventListener('wheel', byHand, { passive: true });
    scroller.addEventListener('touchmove', byHand, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      redraw.current = null;
      observer.disconnect();
      scroller.removeEventListener('wheel', byHand);
      scroller.removeEventListener('touchmove', byHand);
      marker.style.opacity = '0';
      marker.dataset.state = 'hidden';
    };
  }, [sheet, moving, shown]);

  return (
    <div ref={stage} className={styles.stage}>
      {children}
      <NoteLights ref={halos} />
      <span ref={head} className={styles.playhead} data-state="hidden" aria-hidden="true" />
    </div>
  );
}

/** Vertical viewport rects to keep in view for a playing score, ordered most to least context
 * (section title + score, bar label + score, score alone, active stave line). */
export type ActiveScoreBounds = readonly { top: number; bottom: number }[];

export type ChartScoreHead = {
  /** Paint the playhead at `pos`, or hide it when `null`. */
  paint: (pos: Position | null, status: 'countin' | 'playing' | 'paused') => void;
  /** Viewport bounds of the whole score and the active stave line for `pos`, or null if hidden. */
  bounds: (pos: Position) => ActiveScoreBounds | null;
};

export type ChartPlayheadController = {
  /** True while Play & follow is counting in, playing or paused. */
  active: boolean;
  /** Register an inline score's playhead overlay; returns an unregister callback. */
  register: (sheetId: string, head: ChartScoreHead) => () => void;
  /** Request a single repaint (e.g. after resize or scale change while paused). */
  repaint: () => void;
  /** Viewport bounds of whichever placed score is active at `time`, for Play & follow scrolling. */
  activeBox: (time: number, countIn: boolean) => ActiveScoreBounds | null;
};

/**
 * Playhead and note lights drawn over an inline chart score while Play & follow runs.
 * Lives inside `DrumScore`'s `.scaled` frame (`position: absolute; inset: 0`) so it adds
 * zero layout height and never intercepts taps or scale-handle drags.
 */
export function InlineScorePlayhead({
  sheet,
  scale,
  musicScale,
  controller,
}: {
  sheet: DrumSheet;
  scale: number;
  musicScale: number;
  controller: ChartPlayheadController;
}) {
  const overlay = useRef<HTMLSpanElement>(null);
  const head = useRef<HTMLSpanElement>(null);
  const halos = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const root = overlay.current;
    const marker = head.current;
    if (!root || !marker || !controller.active) return;
    const score = root.closest<HTMLElement>('[role="img"]');
    const scaled = root.parentElement;
    if (!score || !scaled) return;
    const still = prefersReducedMotion();
    let lines: Line[] = [];
    let boxes: StaveBox[] = [];
    let svgs: SVGSVGElement[] = [];
    let dirty = true;
    let lit = '';
    let pendingResize = 0;

    const measure = () => {
      if (!score.clientWidth) {
        lines = [];
        boxes = [];
        svgs = [];
        dirty = false;
        return;
      }
      const nextSvgs = [...scaled.querySelectorAll('svg')];
      const nextLines = stageLines(sheet, score.clientWidth, {
        large: false,
        scale,
        musicScale,
      });
      // DrumScore may not have committed its new line wrap yet after a resize; wait for it.
      if (nextSvgs.length !== nextLines.length) {
        lines = [];
        boxes = [];
        svgs = [];
        return;
      }
      svgs = nextSvgs;
      lines = nextLines;
      boxes = measureStaves(root, svgs, lines);
      dirty = false;
      lit = '';
    };

    const paint: ChartScoreHead['paint'] = (at, status) => {
      if (!at) {
        marker.style.opacity = '0';
        marker.dataset.state = 'hidden';
        lit = '';
        return;
      }
      if (dirty) measure();
      const key = `${at.pass}:${at.from}`;
      const flash = status === 'playing' && at.count === undefined && key !== lit;
      const state = at.count !== undefined ? 'countin' : status;
      const opacity = state === 'countin' ? '0.5' : state === 'paused' ? '0.6' : '1';
      const i = drawHead({
        marker,
        halos: halos.current,
        lines,
        boxes,
        at,
        still,
        opacity,
        state,
        flash,
      });
      if (i >= 0 && at.count === undefined) lit = key;
    };

    const bounds: ChartScoreHead['bounds'] = (at) => {
      if (dirty) measure();
      if (!score.clientWidth || !lines.length) return null;
      const i = lineIndexAt(lines, at);
      const svg = svgs[i];
      if (!svg) return null;
      const scoreRect = score.getBoundingClientRect();
      const lineRect = svg.getBoundingClientRect();
      const frames: { top: number; bottom: number }[] = [];
      const button = score.closest('button');
      if (button && !button.previousElementSibling) {
        const heading = button
          .closest('.timeline-chart-row')
          ?.querySelector<HTMLElement>('.timeline-reading')
          ?.getBoundingClientRect();
        if (heading && heading.height > 0)
          frames.push({ top: Math.min(heading.top, scoreRect.top), bottom: scoreRect.bottom });
      }
      const label = score.previousElementSibling;
      const labelRect = label instanceof HTMLElement ? label.getBoundingClientRect() : null;
      if (labelRect && labelRect.height > 0)
        frames.push({ top: Math.min(labelRect.top, scoreRect.top), bottom: scoreRect.bottom });
      frames.push({ top: scoreRect.top, bottom: scoreRect.bottom });
      frames.push({ top: lineRect.top, bottom: lineRect.bottom });
      return frames;
    };

    const unregister = controller.register(sheet.id, { paint, bounds });
    const observer = new ResizeObserver(() => {
      dirty = true;
      cancelAnimationFrame(pendingResize);
      pendingResize = requestAnimationFrame(() => {
        dirty = true;
        controller.repaint();
      });
    });
    observer.observe(score);
    return () => {
      unregister();
      observer.disconnect();
      cancelAnimationFrame(pendingResize);
      marker.style.opacity = '0';
      marker.dataset.state = 'hidden';
    };
  }, [sheet, scale, musicScale, controller]);

  return (
    <span ref={overlay} className={styles.overlay} data-score-playhead="" aria-hidden="true">
      <NoteLights ref={halos} />
      <span ref={head} className={styles.playhead} data-state="hidden" />
    </span>
  );
}
