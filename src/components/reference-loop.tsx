'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type RefObject,
} from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, Minus, Plus } from 'lucide-react';
import { prefersReducedMotion } from '@/lib/motion';
import {
  describeLoop,
  effectiveSnap,
  formatPointLabel,
  makeLoop,
  MIN_LOOP_SECONDS,
  nextSnapMode,
  nudgeLoopEdge,
  precisionScale,
  resetLoopToSection,
  setLoopEdgeAtTime,
  shiftLoop,
  snapLoopPoint,
  type LoopGrid,
  type LoopSnap,
  type LoopSpec,
} from '@/lib/reference-media/loop';
import type { ReferencePlayer } from '@/lib/reference-media/player';
import { clamp, preciseTime, toMedia } from '@/lib/reference-media/sync';
import styles from './reference-media.module.css';

export type LoopFrames = {
  add: (paint: (time: number, now: number) => boolean | void) => () => void;
  schedule: () => void;
};

export type LoopDragPreview = {
  edge: 'start' | 'end' | 'move';
  loop: LoopSpec;
  zoomed: boolean;
  /** X pixel inside the rail/ruler anchored to `anchorTime` at the instant zoom engages. */
  anchorX: number;
  anchorTime: number;
  pxPerSecond: number;
  callout: string;
};

const DWELL_MS = 280;
const DWELL_RADIUS_PX = 6;
const PULL_DOWN_ZOOM_PX = 22;
const EDGE_PAN_ZONE_PX = 38;
const EDGE_PAN_MAX_PX_PER_SEC = 210;
const SNAP_LABEL: Record<LoopSnap, string> = {
  bars: 'Bars',
  beats: 'Beats',
  free: 'Free',
};

function formatTickTime(seconds: number, subSecond: boolean): string {
  if (subSecond) return preciseTime(seconds, 1);
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/**
 * Draggable A/B loop brackets and dimming veils rendered directly on the whole-song Rail.
 * Fast drags snap coarsely to sections/bars; pausing while holding (or pulling slightly down)
 * seamlessly engages the Precision Bar Loupe anchored directly beneath the pointer.
 */
export function LoopRailOverlay({
  railRef,
  length,
  offset,
  loop,
  preview,
  grid,
  snap,
  editable,
  part = 'both',
  onPreview,
  onCommit,
}: {
  railRef: RefObject<HTMLDivElement | null>;
  length: number;
  offset: number;
  loop: LoopSpec | null;
  preview: LoopDragPreview | null;
  grid: LoopGrid;
  snap: LoopSnap;
  editable: boolean;
  part?: 'track' | 'handles' | 'both';
  onPreview: (next: LoopDragPreview | null) => void;
  onCommit: (next: LoopSpec) => void;
}) {
  const shown = preview?.loop ?? loop;
  const media = shown && length > 0 ? toMedia(shown, offset, length) : null;
  const [railWidth, setRailWidth] = useState(320);

  useEffect(() => {
    const el = railRef.current;
    if (!el) return;
    const update = () => setRailWidth(el.clientWidth || 320);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [railRef]);

  const dragRef = useRef<{
    pointerId: number;
    edge: 'start' | 'end';
    startY: number;
    lastX: number;
    dwellOriginX: number;
    zoomed: boolean;
    anchorX: number;
    anchorTime: number;
    pxPerSecond: number;
    baseLoop: LoopSpec;
    latestLoop: LoopSpec;
    dwellTimer: ReturnType<typeof setTimeout> | null;
    panFrame: number;
    lastPanAt: number;
  } | null>(null);

  const gridRef = useRef(grid);
  const snapRef = useRef(snap);
  const onPreviewRef = useRef(onPreview);
  const onCommitRef = useRef(onCommit);
  useLayoutEffect(() => {
    gridRef.current = grid;
    snapRef.current = snap;
    onPreviewRef.current = onPreview;
    onCommitRef.current = onCommit;
  });

  const stopTimers = useCallback(() => {
    const held = dragRef.current;
    if (!held) return;
    if (held.dwellTimer !== null) {
      clearTimeout(held.dwellTimer);
      held.dwellTimer = null;
    }
    if (held.panFrame) {
      cancelAnimationFrame(held.panFrame);
      held.panFrame = 0;
    }
  }, []);

  useEffect(() => () => stopTimers(), [stopTimers]);

  const computeEdgeLoop = useCallback(
    (
      base: LoopSpec,
      edge: 'start' | 'end',
      rawMedia: number,
      mode: 'coarse' | LoopSnap,
      boxWidth: number,
    ): { loop: LoopSpec; pointMedia: number; callout: string } | null => {
      const g = gridRef.current;
      const curMedia = toMedia(base, g.offset, g.duration);
      if (!curMedia) return null;
      const minMedia = edge === 'end' ? Math.min(g.duration, curMedia.start + MIN_LOOP_SECONDS) : 0;
      const maxMedia =
        edge === 'start' ? Math.max(0, curMedia.end - MIN_LOOP_SECONDS) : g.duration || rawMedia;
      const magnet = mode === 'coarse' && boxWidth > 0 ? (14 / boxWidth) * g.duration : undefined;
      const snapped = snapLoopPoint(g, rawMedia, mode, {
        edge,
        minMedia,
        maxMedia,
        coarseMagnetSeconds: magnet,
      });
      const next =
        edge === 'start'
          ? makeLoop(g, snapped.mediaTime, curMedia.end, {
              from: snapped.anchor,
              to: base.bounds?.to,
            })
          : makeLoop(g, curMedia.start, snapped.mediaTime, {
              from: base.bounds?.from,
              to: snapped.anchor,
            });
      if (!next) return null;
      return {
        loop: next,
        pointMedia: snapped.mediaTime,
        callout: formatPointLabel(snapped.mediaTime, g, edge),
      };
    },
    [],
  );

  const engageZoom = useCallback(() => {
    const held = dragRef.current;
    const box = railRef.current?.getBoundingClientRect();
    if (!held || held.zoomed || !box) return;
    if (held.dwellTimer !== null) {
      clearTimeout(held.dwellTimer);
      held.dwellTimer = null;
    }
    const g = gridRef.current;
    const curMedia = toMedia(held.latestLoop, g.offset, g.duration);
    if (!curMedia) return;
    const edgeTime = held.edge === 'start' ? curMedia.start : curMedia.end;
    held.zoomed = true;
    held.anchorX = clamp(held.lastX - box.left, 16, Math.max(16, box.width - 16));
    held.anchorTime = edgeTime;
    held.pxPerSecond = precisionScale(g, edgeTime, box.width);
    held.lastPanAt = performance.now();

    onPreviewRef.current({
      edge: held.edge,
      loop: held.latestLoop,
      zoomed: true,
      anchorX: held.anchorX,
      anchorTime: held.anchorTime,
      pxPerSecond: held.pxPerSecond,
      callout: formatPointLabel(edgeTime, g, held.edge),
    });

    // Edge-pan loop while zoomed so the user can fine-pick beyond the initial window seamlessly.
    const tickPan = (now: number) => {
      const active = dragRef.current;
      const curBox = railRef.current?.getBoundingClientRect();
      if (!active || !active.zoomed || !curBox) return;
      const dt = Math.min(0.05, Math.max(0, (now - active.lastPanAt) / 1000));
      active.lastPanAt = now;
      const localX = active.lastX - curBox.left;
      let panPxPerSec = 0;
      if (localX < EDGE_PAN_ZONE_PX) {
        const ratio = clamp((EDGE_PAN_ZONE_PX - localX) / EDGE_PAN_ZONE_PX, 0, 1);
        panPxPerSec = -ratio * ratio * EDGE_PAN_MAX_PX_PER_SEC;
      } else if (curBox.width - localX < EDGE_PAN_ZONE_PX) {
        const ratio = clamp((EDGE_PAN_ZONE_PX - (curBox.width - localX)) / EDGE_PAN_ZONE_PX, 0, 1);
        panPxPerSec = ratio * ratio * EDGE_PAN_MAX_PX_PER_SEC;
      }
      if (panPxPerSec !== 0 && dt > 0) {
        const deltaTime = (panPxPerSec * dt) / active.pxPerSecond;
        const maxDur = gridRef.current.duration || 1;
        active.anchorTime = clamp(active.anchorTime + deltaTime, 0, maxDur);
        const rawTime = active.anchorTime + (localX - active.anchorX) / active.pxPerSecond;
        const res = computeEdgeLoop(
          active.baseLoop,
          active.edge,
          rawTime,
          effectiveSnap(snapRef.current, gridRef.current),
          curBox.width,
        );
        if (res) {
          active.latestLoop = res.loop;
          onPreviewRef.current({
            edge: active.edge,
            loop: res.loop,
            zoomed: true,
            anchorX: active.anchorX,
            anchorTime: active.anchorTime,
            pxPerSecond: active.pxPerSecond,
            callout: res.callout,
          });
        }
      }
      active.panFrame = requestAnimationFrame(tickPan);
    };
    held.panFrame = requestAnimationFrame(tickPan);
  }, [computeEdgeLoop, railRef]);

  if (!media || !shown) return null;

  const startPct = clamp((media.start / length) * 100, 0, 100);
  const endPct = clamp((media.end / length) * 100, startPct, 100);
  // Keep both 24px interactive slider boxes strictly on-screen and non-overlapping even on tiny 1-bar loops.
  const startPx = (startPct / 100) * railWidth;
  const endPx = (endPct / 100) * railWidth;
  const boxW = 24;
  let startBoxLeft = clamp(startPx - boxW / 2, 0, Math.max(0, railWidth - boxW * 2));
  let endBoxLeft = clamp(endPx - boxW / 2, boxW, Math.max(boxW, railWidth - boxW));
  if (endBoxLeft < startBoxLeft + boxW) {
    const mid = (startPx + endPx) / 2;
    startBoxLeft = clamp(mid - boxW, 0, Math.max(0, railWidth - boxW * 2));
    endBoxLeft = startBoxLeft + boxW;
  }
  const tight = endPx - startPx < boxW * 2 + 4;

  function startDrag(edge: 'start' | 'end', event: PointerEvent<HTMLSpanElement>) {
    if (!editable || !loop || event.button !== 0 || dragRef.current) return;
    event.stopPropagation();
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus({ preventScroll: true });
    const box = railRef.current?.getBoundingClientRect();
    const curMedia = toMedia(loop, offset, length);
    if (!box || !curMedia) return;
    const edgeTime = edge === 'start' ? curMedia.start : curMedia.end;
    const anchorX = clamp(event.clientX - box.left, 16, Math.max(16, box.width - 16));
    const held = {
      pointerId: event.pointerId,
      edge,
      startY: event.clientY,
      lastX: event.clientX,
      dwellOriginX: event.clientX,
      zoomed: false,
      anchorX,
      anchorTime: edgeTime,
      pxPerSecond: precisionScale(grid, edgeTime, box.width),
      baseLoop: loop,
      latestLoop: loop,
      dwellTimer: setTimeout(() => engageZoom(), DWELL_MS),
      panFrame: 0,
      lastPanAt: performance.now(),
    };
    dragRef.current = held;
    onPreview({
      edge,
      loop,
      zoomed: false,
      anchorX,
      anchorTime: edgeTime,
      pxPerSecond: held.pxPerSecond,
      callout: formatPointLabel(edgeTime, grid, edge),
    });
  }

  function moveDrag(event: PointerEvent<HTMLSpanElement>) {
    const held = dragRef.current;
    const box = railRef.current?.getBoundingClientRect();
    if (!held || held.pointerId !== event.pointerId || !box) return;
    event.stopPropagation();
    held.lastX = event.clientX;
    const dy = event.clientY - held.startY;
    if (!held.zoomed) {
      if (dy >= PULL_DOWN_ZOOM_PX) {
        engageZoom();
      } else if (Math.abs(event.clientX - held.dwellOriginX) > DWELL_RADIUS_PX) {
        held.dwellOriginX = event.clientX;
        if (held.dwellTimer !== null) clearTimeout(held.dwellTimer);
        held.dwellTimer = setTimeout(() => engageZoom(), DWELL_MS);
      }
    }
    const localX = event.clientX - box.left;
    const rawTime = held.zoomed
      ? held.anchorTime + (localX - held.anchorX) / held.pxPerSecond
      : clamp(localX / Math.max(1, box.width), 0, 1) * length;
    const mode = held.zoomed ? effectiveSnap(snap, grid) : 'coarse';
    const res = computeEdgeLoop(held.baseLoop, held.edge, rawTime, mode, box.width);
    if (!res) return;
    held.latestLoop = res.loop;
    onPreview({
      edge: held.edge,
      loop: res.loop,
      zoomed: held.zoomed,
      anchorX: held.anchorX,
      anchorTime: held.anchorTime,
      pxPerSecond: held.pxPerSecond,
      callout: res.callout,
    });
  }

  function finishDrag(event: PointerEvent<HTMLSpanElement>, commit: boolean) {
    const held = dragRef.current;
    if (!held || held.pointerId !== event.pointerId) return;
    event.stopPropagation();
    stopTimers();
    const finalLoop = held.latestLoop;
    dragRef.current = null;
    onPreview(null);
    if (commit) onCommit(finalLoop);
  }

  function onHandleKeyDown(edge: 'start' | 'end', event: KeyboardEvent<HTMLSpanElement>) {
    if (!loop || event.metaKey || event.ctrlKey || event.altKey) return;
    event.stopPropagation();
    const curMedia = toMedia(loop, offset, length);
    if (!curMedia) return;
    let next: LoopSpec | null = null;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
      next = nudgeLoopEdge(loop, edge, -1, grid, effectiveSnap(snap, grid), event.shiftKey);
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
      next = nudgeLoopEdge(loop, edge, 1, grid, effectiveSnap(snap, grid), event.shiftKey);
    } else if (event.key === 'PageDown' || event.key === 'PageUp') {
      const dir = event.key === 'PageUp' ? 1 : -1;
      const target = edge === 'start' ? curMedia.start : curMedia.end;
      const seam =
        dir < 0
          ? grid.coarseBoundaries.findLast((b) => b.mediaTime < target - 0.05)
          : grid.coarseBoundaries.find((b) => b.mediaTime > target + 0.05);
      if (seam) {
        next =
          edge === 'start'
            ? makeLoop(
                grid,
                Math.min(seam.mediaTime, curMedia.end - MIN_LOOP_SECONDS),
                curMedia.end,
                {
                  from: seam.anchor,
                  to: loop.bounds?.to,
                },
              )
            : makeLoop(
                grid,
                curMedia.start,
                Math.max(seam.mediaTime, curMedia.start + MIN_LOOP_SECONDS),
                {
                  from: loop.bounds?.from,
                  to: seam.endAnchor ?? seam.anchor,
                },
              );
      }
    } else if (event.key === 'Home' && edge === 'start') {
      next = makeLoop(grid, 0, curMedia.end, { to: loop.bounds?.to });
    } else if (event.key === 'End' && edge === 'end') {
      next = makeLoop(grid, curMedia.start, length, { from: loop.bounds?.from });
    } else {
      return;
    }
    event.preventDefault();
    if (next) onCommit(next);
  }

  return (
    <>
      {part !== 'handles' && (
        <>
          {startPct > 0.05 && (
            <span
              className={styles.loopVeil}
              style={{ left: 0, width: `${startPct}%` }}
              aria-hidden="true"
            />
          )}
          {endPct < 99.95 && (
            <span
              className={styles.loopVeil}
              style={{ left: `${endPct}%`, width: `${100 - endPct}%` }}
              aria-hidden="true"
            />
          )}
          <span
            className={styles.loopWindow}
            style={{ left: `${startPct}%`, width: `${Math.max(0.4, endPct - startPct)}%` }}
            aria-hidden="true"
          />
        </>
      )}
      {editable && part !== 'track' && (
        <>
          <span
            role="slider"
            tabIndex={0}
            className={styles.loopHandle}
            data-edge="start"
            data-tight={tight || undefined}
            data-dragging={preview?.edge === 'start' || undefined}
            aria-label="Start of loop"
            aria-valuemin={0}
            aria-valuemax={Math.round(length)}
            aria-valuenow={Math.round(media.start)}
            aria-valuetext={formatPointLabel(media.start, grid, 'start')}
            style={{ left: `${startBoxLeft.toFixed(1)}px` }}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => startDrag('start', event)}
            onPointerMove={moveDrag}
            onPointerUp={(event) => finishDrag(event, true)}
            onPointerCancel={(event) => finishDrag(event, false)}
            onKeyDown={(event) => onHandleKeyDown('start', event)}
          />
          <span
            role="slider"
            tabIndex={0}
            className={styles.loopHandle}
            data-edge="end"
            data-tight={tight || undefined}
            data-dragging={preview?.edge === 'end' || undefined}
            aria-label="End of loop"
            aria-valuemin={0}
            aria-valuemax={Math.round(length)}
            aria-valuenow={Math.round(media.end)}
            aria-valuetext={formatPointLabel(media.end, grid, 'end')}
            style={{ left: `${endBoxLeft.toFixed(1)}px` }}
            onMouseDown={(event) => event.stopPropagation()}
            onPointerDown={(event) => startDrag('end', event)}
            onPointerMove={moveDrag}
            onPointerUp={(event) => finishDrag(event, true)}
            onPointerCancel={(event) => finishDrag(event, false)}
            onKeyDown={(event) => onHandleKeyDown('end', event)}
          />
        </>
      )}
    </>
  );
}

/**
 * Slim editorial Loop Strip positioned below the stage controls whenever a loop is active.
 * Gives instant live A/B marking, sequential loop-window walking (`‹`/`›`), musical range readout,
 * and one-tap access to the zoomed Precision Bar Picker — identically across Audio and Video.
 */
export function LoopStrip({
  player,
  loop,
  preview,
  grid,
  snap,
  precisionOpen,
  onTogglePrecision,
  onCommit,
  refineButtonRef,
}: {
  player: ReferencePlayer;
  loop: LoopSpec;
  preview: LoopDragPreview | null;
  grid: LoopGrid;
  snap: LoopSnap;
  precisionOpen: boolean;
  onTogglePrecision: () => void;
  onCommit: (next: LoopSpec) => void;
  refineButtonRef?: RefObject<HTMLButtonElement | null>;
}) {
  const shown = preview?.loop ?? loop;
  const meta = describeLoop(shown, grid);
  const activeSnap = effectiveSnap(snap, grid);

  const canShiftBack = (() => {
    const prev = shiftLoop(shown, -1, grid);
    return (
      prev !== null &&
      (Math.abs(prev.start - shown.start) > 0.02 || Math.abs(prev.end - shown.end) > 0.02)
    );
  })();
  const canShiftForward = (() => {
    const next = shiftLoop(shown, 1, grid);
    return (
      next !== null &&
      (Math.abs(next.start - shown.start) > 0.02 || Math.abs(next.end - shown.end) > 0.02)
    );
  })();

  return (
    <div className={styles.loopStrip} role="group" aria-label="Loop controls" data-loop-strip>
      <button
        type="button"
        className={styles.loopEdgeBtn}
        aria-label="Set loop start here"
        title="Set loop start at playhead ([)"
        onClick={() => {
          const next = setLoopEdgeAtTime(
            loop,
            'start',
            player.time(performance.now()),
            grid,
            activeSnap,
          );
          if (next) onCommit(next);
        }}
      >
        A
      </button>
      <button
        type="button"
        className={styles.loopStepBtn}
        aria-label="Shift loop earlier"
        title="Previous loop span"
        disabled={!canShiftBack}
        onClick={() => {
          const next = shiftLoop(loop, -1, grid);
          if (next) onCommit(next);
        }}
      >
        <ChevronLeft size={14} aria-hidden="true" />
      </button>
      <button
        ref={refineButtonRef}
        type="button"
        className={styles.loopRangeBtn}
        aria-label={`Refine loop range: ${meta.ariaLabel}`}
        aria-expanded={precisionOpen}
        data-open={precisionOpen || undefined}
        onClick={onTogglePrecision}
      >
        <span className={styles.loopRangeLabel}>{meta.label}</span>
        <span className={styles.loopRangeLen}>{meta.lengthLabel}</span>
        <ChevronDown size={13} className={styles.loopChevron} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={styles.loopStepBtn}
        aria-label="Shift loop later"
        title="Next loop span"
        disabled={!canShiftForward}
        onClick={() => {
          const next = shiftLoop(loop, 1, grid);
          if (next) onCommit(next);
        }}
      >
        <ChevronRight size={14} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={styles.loopEdgeBtn}
        aria-label="Set loop end here"
        title="Set loop end at playhead (])"
        onClick={() => {
          const next = setLoopEdgeAtTime(
            loop,
            'end',
            player.time(performance.now()),
            grid,
            activeSnap,
          );
          if (next) onCommit(next);
        }}
      >
        B
      </button>
    </div>
  );
}

/**
 * Shared Zoomed Bar / Time Precision Track.
 * - During a Rail handle dwell/pull-down: opens transiently as a lightweight Bar Loupe anchored
 *   1-to-1 to the pointer so the user can pick exact individual bars on both Audio and Video.
 * - When pinned open from the Loop Strip: also enables direct bar tapping, handle dragging,
 *   body sliding, ruler panning, A/B +/- stepping, snap toggling (Bars / Beats / Free), and
 *   whole-section reset.
 */
export function LoopPrecisionPanel({
  player,
  frames,
  loop,
  preview,
  grid,
  snap,
  pinned,
  onSnapChange,
  onPreview,
  onCommit,
  onClose,
  onOff,
}: {
  player: ReferencePlayer;
  frames: LoopFrames;
  loop: LoopSpec | null;
  preview: LoopDragPreview | null;
  grid: LoopGrid;
  snap: LoopSnap;
  pinned: boolean;
  onSnapChange: (next: LoopSnap) => void;
  onPreview: (next: LoopDragPreview | null) => void;
  onCommit: (next: LoopSpec) => void;
  onClose: () => void;
  /** Optional clear-loop action shown in compact popover hosts such as the Score Editor. */
  onOff?: () => void;
}) {
  const open = Boolean(preview?.zoomed) || (pinned && loop !== null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const sizeRef = useRef({ width: 0, height: 0, ratio: 1 });
  const viewRef = useRef<{ center: number; pxPerSecond: number; initialized: boolean }>({
    center: 0,
    pxPerSecond: 32,
    initialized: false,
  });
  const [hoverHandle, setHoverHandle] = useState(false);

  const shownLoop = preview?.loop ?? loop;
  const activeSnap = effectiveSnap(snap, grid);
  const meta = shownLoop ? describeLoop(shownLoop, grid) : null;
  const canCycleSnap = grid.hasBars || grid.hasBeats;

  // Keep refs fresh for the 60fps canvas painter and wheel handler without tearing down observers.
  const drawDataRef = useRef({
    shownLoop,
    preview,
    grid,
    snap: activeSnap,
    pinned,
  });
  useLayoutEffect(() => {
    drawDataRef.current = { shownLoop, preview, grid, snap: activeSnap, pinned };
    frames.schedule();
  }, [activeSnap, frames, grid, pinned, preview, shownLoop]);

  // Center the pinned ruler on the active loop when first opened, or bring a shifted loop back in view.
  const prevPinned = useRef(false);
  useLayoutEffect(() => {
    if (!pinned || !shownLoop || preview) {
      prevPinned.current = pinned;
      return;
    }
    const media = toMedia(shownLoop, grid.offset, grid.duration);
    const width = hostRef.current?.clientWidth || 360;
    if (!media) {
      prevPinned.current = pinned;
      return;
    }
    const mid = (media.start + media.end) / 2;
    const span = Math.max(0.25, media.end - media.start);
    if (!prevPinned.current || !viewRef.current.initialized) {
      const nextScale = precisionScale(grid, mid, width, span);
      const halfSpan = width / (2 * nextScale);
      // Avoid wasting half the ruler on empty negative time before 0:00 while leaving a 28px gutter for the A tab.
      const minCenter = Math.max(0, halfSpan - 28 / nextScale);
      const maxCenter =
        grid.duration > 0
          ? Math.max(minCenter, grid.duration - halfSpan + 28 / nextScale)
          : Infinity;
      viewRef.current = {
        center: clamp(mid, minCenter, maxCenter),
        pxPerSecond: nextScale,
        initialized: true,
      };
    } else {
      const halfSpan = width / (2 * viewRef.current.pxPerSecond);
      const viewStart = viewRef.current.center - halfSpan;
      const viewEnd = viewRef.current.center + halfSpan;
      if (media.end < viewStart + 0.25 || media.start > viewEnd - 0.25) {
        viewRef.current.center = mid;
      }
    }
    prevPinned.current = pinned;
  }, [grid, pinned, preview, shownLoop]);

  // Non-passive wheel listener so trackpad scrolling pans the pinned bar ruler cleanly without console warnings.
  useEffect(() => {
    if (!pinned || !open) return;
    const host = hostRef.current;
    if (!host) return;
    const onWheel = (event: WheelEvent) => {
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
      if (!delta) return;
      event.preventDefault();
      viewRef.current.center = clamp(
        viewRef.current.center + delta / viewRef.current.pxPerSecond,
        0,
        drawDataRef.current.grid.duration || 1,
      );
      frames.schedule();
    };
    host.addEventListener('wheel', onWheel, { passive: false });
    return () => host.removeEventListener('wheel', onWheel);
  }, [frames, open, pinned]);

  // Local drag state when directly manipulating the pinned precision ruler.
  const rulerDragRef = useRef<{
    pointerId: number;
    kind: 'start' | 'end' | 'pan';
    startX: number;
    lastX: number;
    startCenter: number;
    startLoopStart: number;
    startLoopEnd: number;
    baseLoop: LoopSpec;
    latestLoop: LoopSpec;
    moved: boolean;
    panFrame: number;
    lastPanAt: number;
  } | null>(null);

  const stopRulerPan = useCallback(() => {
    const held = rulerDragRef.current;
    if (held?.panFrame) {
      cancelAnimationFrame(held.panFrame);
      held.panFrame = 0;
    }
  }, []);
  useEffect(() => () => stopRulerPan(), [stopRulerPan]);

  // Canvas 60fps renderer.
  useLayoutEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const root = getComputedStyle(document.documentElement);
    const token = (name: string) => root.getPropertyValue(name).trim();
    const ink = token('--text') || '#f4f4f6';
    const muted = token('--muted') || '#b3b3b3';
    const ground = token('--canvas') || '#08080c';
    const accent = token('--role-chorus') || '#c084fc';
    const roleColour = (role: string) =>
      token(`--role-${role}`) || (role === 're-intro' ? token('--role-intro') : '') || muted;

    const paint = (time: number) => {
      const { width, height, ratio } = sizeRef.current;
      if (!width || !height) return;
      const {
        shownLoop: activeLoop,
        preview: activePreview,
        grid: g,
        snap: curSnap,
      } = drawDataRef.current;
      const media = activeLoop ? toMedia(activeLoop, g.offset, g.duration) : null;

      // Determine camera: 1-to-1 pointer-locked during Rail dwell-to-zoom, else pinned viewRef.
      let pxPerSec: number;
      let xOf: (t: number) => number;
      let timeAtX: (px: number) => number;
      if (activePreview?.zoomed) {
        pxPerSec = activePreview.pxPerSecond;
        const { anchorX, anchorTime } = activePreview;
        xOf = (t) => anchorX + (t - anchorTime) * pxPerSec;
        timeAtX = (px) => anchorTime + (px - anchorX) / pxPerSec;
      } else {
        if (!viewRef.current.initialized && media) {
          const mid = (media.start + media.end) / 2;
          viewRef.current = {
            center: mid,
            pxPerSecond: precisionScale(g, mid, width),
            initialized: true,
          };
        }
        pxPerSec = viewRef.current.pxPerSecond;
        const center = viewRef.current.center;
        const half = width / 2;
        xOf = (t) => half + (t - center) * pxPerSec;
        timeAtX = (px) => center + (px - half) / pxPerSec;
      }

      const maxDur = g.duration || Infinity;
      const fromTime = Math.max(0, timeAtX(0));
      const toTime = Math.min(maxDur, timeAtX(width));

      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, width, height);

      // 1. Draw charted bars / sections if present.
      if (g.bars.length > 0) {
        const visibleBars = g.bars.filter((b) => b.mediaEnd > fromTime && b.mediaStart < toTime);
        const drawnSections = new Set<string>();

        for (const bar of visibleBars) {
          const left = xOf(bar.mediaStart);
          const right = xOf(bar.mediaEnd);
          const barW = right - left;
          const col = roleColour(bar.role);
          const insideLoop =
            media !== null &&
            bar.mediaStart >= media.start - 0.04 &&
            bar.mediaEnd <= media.end + 0.04;

          // Subtle role tint per bar cell.
          ctx.fillStyle = col;
          ctx.globalAlpha = insideLoop ? 0.17 : 0.07;
          ctx.fillRect(left, 0, barW, height);

          // Beat sub-ticks (and subtle beat numbers in Beats mode when space permits).
          if (bar.beatTimes.length > 1) {
            const beatPx = barW / bar.beatTimes.length;
            if (beatPx >= 6) {
              for (let i = 1; i < bar.beatTimes.length; i++) {
                const bx = xOf(bar.beatTimes[i]);
                ctx.fillStyle = ink;
                ctx.globalAlpha = curSnap === 'beats' ? 0.52 : 0.22;
                const tickH = curSnap === 'beats' ? 11 : 6;
                ctx.fillRect(Math.round(bx) - 0.5, height - tickH, 1, tickH);
                if (curSnap === 'beats' && beatPx >= 15) {
                  ctx.font = '500 8.5px Inter, ui-sans-serif, system-ui, sans-serif';
                  ctx.textAlign = 'center';
                  ctx.textBaseline = 'bottom';
                  ctx.fillStyle = muted;
                  ctx.globalAlpha = insideLoop ? 0.78 : 0.4;
                  ctx.fillText(String(i + 1), bx + beatPx / 2, height - 3);
                }
              }
            }
          }

          // Vertical bar divider line.
          ctx.fillStyle = bar.isSectionStart ? col : ink;
          ctx.globalAlpha = bar.isSectionStart ? 0.8 : 0.24;
          ctx.fillRect(
            Math.round(left) - 0.5,
            bar.isSectionStart ? 0 : 18,
            1,
            bar.isSectionStart ? height : height - 18,
          );

          // Bar number centred inside bar cell when wide enough.
          if (bar.bar !== null && barW >= 18) {
            ctx.font = insideLoop
              ? '650 11px Inter, ui-sans-serif, system-ui, sans-serif'
              : '500 11px Inter, ui-sans-serif, system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = insideLoop ? ink : muted;
            ctx.globalAlpha = insideLoop ? 0.95 : 0.65;
            ctx.fillText(String(bar.bar), left + barW / 2, height * 0.62);
          }

          // Sticky section label at the top edge of the visible portion of each section.
          if (!drawnSections.has(bar.sectionId)) {
            drawnSections.add(bar.sectionId);
            const sec = g.sections.find((s) => s.id === bar.sectionId);
            const secLeft = sec ? xOf(sec.start) : left;
            const secRight = sec ? xOf(sec.end) : right;
            const labelX = Math.max(6, secLeft + 6);
            ctx.font = '650 10px Inter, ui-sans-serif, system-ui, sans-serif';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            const labelW = ctx.measureText(bar.sectionLabel).width;
            if (labelX + Math.min(labelW, 28) < secRight - 4) {
              ctx.save();
              ctx.beginPath();
              ctx.rect(
                Math.max(0, secLeft),
                0,
                Math.max(0, secRight - Math.max(0, secLeft) - 4),
                18,
              );
              ctx.clip();
              ctx.fillStyle = col;
              ctx.globalAlpha = 0.92;
              ctx.fillText(bar.sectionLabel, labelX, 5);
              ctx.restore();
            }
          }
        }

        // Draw closing divider after the very last bar.
        const lastBar = visibleBars.at(-1);
        if (lastBar) {
          const endX = xOf(lastBar.mediaEnd);
          ctx.fillStyle = ink;
          ctx.globalAlpha = 0.3;
          ctx.fillRect(Math.round(endX) - 0.5, 0, 1, height);
        }
      } else {
        // 2. Unsectioned audio/video: crisp time ruler with 1s major ticks & 0.25s minor ticks.
        const secStep = pxPerSec < 20 ? 5 : pxPerSec < 36 ? 2 : 1;
        const firstSec = Math.floor(fromTime / secStep) * secStep;
        ctx.font = '600 10px Inter, ui-sans-serif, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        for (let s = firstSec; s <= toTime + secStep; s += secStep) {
          if (s < 0 || s > maxDur) continue;
          const sx = xOf(s);
          ctx.fillStyle = ink;
          ctx.globalAlpha = 0.35;
          ctx.fillRect(Math.round(sx) - 0.5, height - 14, 1, 14);
          ctx.globalAlpha = 0.72;
          ctx.fillStyle = muted;
          ctx.fillText(formatTickTime(s, false), sx, 7);
          // Minor quarter-step ticks.
          const minor = secStep / 4;
          for (let m = 1; m < 4; m++) {
            const mt = s + m * minor;
            if (mt > maxDur) break;
            const mx = xOf(mt);
            ctx.fillStyle = ink;
            ctx.globalAlpha = 0.16;
            ctx.fillRect(Math.round(mx) - 0.5, height - 7, 1, 7);
          }
        }
        // Subtle audio-detected beat ticks if available.
        if (g.beatBoundaries.length > 0) {
          ctx.fillStyle = accent;
          ctx.globalAlpha = 0.4;
          for (const b of g.beatBoundaries) {
            if (b.mediaTime < fromTime || b.mediaTime > toTime) continue;
            ctx.fillRect(Math.round(xOf(b.mediaTime)) - 0.5, height - 10, 1, 10);
          }
        }
      }

      // 3. Out-of-bounds recording shading before 0 or past duration (drawn beneath A/B tabs).
      const zeroX = xOf(0);
      if (zeroX > 0) {
        ctx.fillStyle = ground;
        ctx.globalAlpha = 0.85;
        ctx.fillRect(0, 0, zeroX, height);
      }
      if (Number.isFinite(maxDur)) {
        const endX = xOf(maxDur);
        if (endX < width) {
          ctx.fillStyle = ground;
          ctx.globalAlpha = 0.85;
          ctx.fillRect(endX, 0, width - endX, height);
        }
      }

      // 4. Dim non-loop regions and frame active [A, B] span with crisp brackets.
      if (media) {
        const aX = xOf(media.start);
        const bX = xOf(media.end);
        ctx.fillStyle = ground;
        ctx.globalAlpha = 0.56;
        if (aX > 0) ctx.fillRect(0, 0, Math.min(width, aX), height);
        if (bX < width) ctx.fillRect(Math.max(0, bX), 0, width - Math.max(0, bX), height);

        // Top & bottom loop rails connecting A to B.
        const spanL = clamp(aX, 0, width);
        const spanR = clamp(bX, 0, width);
        if (spanR > spanL) {
          ctx.fillStyle = ink;
          ctx.globalAlpha = 0.85;
          ctx.fillRect(spanL, 0, spanR - spanL, 2);
          ctx.fillRect(spanL, height - 2, spanR - spanL, 2);
        }

        // Crisp A and B bracket edges + outside bookend grip pills (never obscuring bar numbers).
        for (const [edge, ex, label] of [
          ['start', aX, 'A'],
          ['end', bX, 'B'],
        ] as const) {
          if (ex < -20 || ex > width + 20) continue;
          const active = activePreview?.edge === edge;
          ctx.fillStyle = active ? accent : ink;
          ctx.globalAlpha = 1;
          ctx.fillRect(Math.round(ex) - 1, 0, 2, height);
          const pillW = 16;
          const pillH = 16;
          const outsideX = edge === 'start' ? ex - pillW - 2 : ex + 2;
          const pillX = clamp(outsideX, 2, Math.max(2, width - pillW - 2));
          const pillY = Math.round(height * 0.62 - pillH / 2);
          ctx.beginPath();
          ctx.roundRect(pillX, pillY, pillW, pillH, 4);
          ctx.fill();
          ctx.fillStyle = ground;
          ctx.font = '700 10px Inter, ui-sans-serif, system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, pillX + pillW / 2, pillY + pillH / 2 + 0.5);
        }
      }

      // 5. Live moving playback needle.
      if (time >= fromTime && time <= toTime) {
        const nx = xOf(time);
        ctx.fillStyle = ink;
        ctx.globalAlpha = 0.9;
        ctx.fillRect(Math.round(nx * ratio) / ratio - 0.75, 0, 1.5, height);
      }
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.globalAlpha = 1;
    };

    const observer = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = canvas;
      const ratio = Math.min(3, window.devicePixelRatio || 1);
      sizeRef.current = { width, height, ratio };
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      paint(player.time(performance.now()));
    });
    observer.observe(canvas);
    const remove = frames.add(paint);
    return () => {
      observer.disconnect();
      remove();
    };
  }, [frames, open, player]);

  // When pinned open inside a scrollable landscape YouTube column, bring the precision ruler into view.
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (pinned && open) {
      panelRef.current?.scrollIntoView({
        block: 'nearest',
        behavior: prefersReducedMotion() ? 'instant' : 'smooth',
      });
    }
  }, [open, pinned]);

  if (!open || !shownLoop) return null;

  const isLoupe = Boolean(preview?.zoomed);
  const canResetSection = Boolean(meta && meta.exactSectionId === null && grid.sections.length > 0);

  function rulerEdgeAt(localX: number, boxWidth: number): 'start' | 'end' | null {
    if (!loop) return null;
    const media = toMedia(loop, grid.offset, grid.duration);
    if (!media) return null;
    const { center, pxPerSecond } = viewRef.current;
    const half = boxWidth / 2;
    const aX = half + (media.start - center) * pxPerSecond;
    const bX = half + (media.end - center) * pxPerSecond;
    // Match the vertical bracket and its outside A/B bookend tab while keeping the interior free for panning.
    const onA = localX >= aX - 24 && localX <= aX + 8;
    const onB = localX >= bX - 8 && localX <= bX + 24;
    if (onA && onB) return Math.abs(localX - aX) <= Math.abs(localX - bX) ? 'start' : 'end';
    if (onA) return 'start';
    if (onB) return 'end';
    return null;
  }

  function applyRulerEdge(
    held: NonNullable<typeof rulerDragRef.current>,
    localX: number,
    boxWidth: number,
  ) {
    if (held.kind === 'pan') return;
    const g = drawDataRef.current.grid;
    const curSnap = drawDataRef.current.snap;
    const { center, pxPerSecond } = viewRef.current;
    const rawTarget = center + (localX - boxWidth / 2) / pxPerSecond;
    const minMedia =
      held.kind === 'end' ? Math.min(g.duration, held.startLoopStart + MIN_LOOP_SECONDS) : 0;
    const maxMedia =
      held.kind === 'start'
        ? Math.max(0, held.startLoopEnd - MIN_LOOP_SECONDS)
        : g.duration || rawTarget;
    const snapped = snapLoopPoint(g, rawTarget, curSnap, {
      edge: held.kind,
      minMedia,
      maxMedia,
    });
    const next =
      held.kind === 'start'
        ? makeLoop(g, snapped.mediaTime, held.startLoopEnd, {
            from: snapped.anchor,
            to: held.baseLoop.bounds?.to,
          })
        : makeLoop(g, held.startLoopStart, snapped.mediaTime, {
            from: held.baseLoop.bounds?.from,
            to: snapped.anchor,
          });
    if (next) {
      held.latestLoop = next;
      onPreview({
        edge: held.kind,
        loop: next,
        zoomed: false,
        anchorX: clamp(localX, 16, Math.max(16, boxWidth - 16)),
        anchorTime: snapped.mediaTime,
        pxPerSecond,
        callout: formatPointLabel(snapped.mediaTime, g, held.kind),
      });
    }
  }

  // Direct pointer interaction on the pinned Precision Ruler:
  // - Dragging A or B handle/tab adjusts that loop edge (with smooth edge auto-panning)
  // - Dragging anywhere else (inside OR outside the loop) pans the timeline freely
  // - Tapping a bar or beat moves the nearer edge A or B directly there.
  function onRulerPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!pinned || !loop || event.button !== 0 || rulerDragRef.current) return;
    const box = event.currentTarget.getBoundingClientRect();
    const media = toMedia(loop, grid.offset, grid.duration);
    if (!media) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const localX = event.clientX - box.left;
    const edge = rulerEdgeAt(localX, box.width);
    const kind: 'start' | 'end' | 'pan' = edge ?? 'pan';

    const held = {
      pointerId: event.pointerId,
      kind,
      startX: event.clientX,
      lastX: event.clientX,
      startCenter: viewRef.current.center,
      startLoopStart: media.start,
      startLoopEnd: media.end,
      baseLoop: loop,
      latestLoop: loop,
      moved: false,
      panFrame: 0,
      lastPanAt: performance.now(),
    };
    rulerDragRef.current = held;

    if (kind !== 'pan') {
      const tickEdgePan = (now: number) => {
        const active = rulerDragRef.current;
        const curBox = hostRef.current?.getBoundingClientRect();
        if (!active || active.kind === 'pan' || !curBox) return;
        const dt = Math.min(0.05, Math.max(0, (now - active.lastPanAt) / 1000));
        active.lastPanAt = now;
        const lx = active.lastX - curBox.left;
        let panPxPerSec = 0;
        if (lx < EDGE_PAN_ZONE_PX) {
          const r = clamp((EDGE_PAN_ZONE_PX - lx) / EDGE_PAN_ZONE_PX, 0, 1);
          panPxPerSec = -r * r * EDGE_PAN_MAX_PX_PER_SEC;
        } else if (curBox.width - lx < EDGE_PAN_ZONE_PX) {
          const r = clamp((EDGE_PAN_ZONE_PX - (curBox.width - lx)) / EDGE_PAN_ZONE_PX, 0, 1);
          panPxPerSec = r * r * EDGE_PAN_MAX_PX_PER_SEC;
        }
        if (panPxPerSec !== 0 && dt > 0) {
          const maxDur = drawDataRef.current.grid.duration || 1;
          viewRef.current.center = clamp(
            viewRef.current.center + (panPxPerSec * dt) / viewRef.current.pxPerSecond,
            0,
            maxDur,
          );
          active.moved = true;
          applyRulerEdge(active, lx, curBox.width);
          frames.schedule();
        }
        active.panFrame = requestAnimationFrame(tickEdgePan);
      };
      held.panFrame = requestAnimationFrame(tickEdgePan);
    }
  }

  function onRulerPointerMove(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const held = rulerDragRef.current;
    if (!held) {
      if (pinned && event.pointerType === 'mouse' && event.buttons === 0) {
        const over = rulerEdgeAt(event.clientX - box.left, box.width) !== null;
        if (over !== hoverHandle) setHoverHandle(over);
      }
      return;
    }
    if (held.pointerId !== event.pointerId) return;
    held.lastX = event.clientX;
    const dx = event.clientX - held.startX;
    if (!held.moved && Math.abs(dx) < 4) return;
    held.moved = true;

    const { pxPerSecond } = viewRef.current;
    if (held.kind === 'pan') {
      const deltaTime = dx / pxPerSecond;
      viewRef.current.center = clamp(held.startCenter - deltaTime, 0, grid.duration || 1);
      frames.schedule();
      return;
    }
    applyRulerEdge(held, event.clientX - box.left, box.width);
  }

  function onRulerPointerUp(event: PointerEvent<HTMLDivElement>, commit: boolean) {
    const held = rulerDragRef.current;
    if (!held || held.pointerId !== event.pointerId) return;
    stopRulerPan();
    rulerDragRef.current = null;
    onPreview(null);
    if (!commit) return;

    if (held.moved) {
      if (held.kind !== 'pan') onCommit(held.latestLoop);
      return;
    }

    // Tap directly on a bar (or time point) moves the nearer edge A or B cleanly to that bar!
    const box = event.currentTarget.getBoundingClientRect();
    const localX = event.clientX - box.left;
    const { center, pxPerSecond } = viewRef.current;
    const tappedTime = clamp(
      center + (localX - box.width / 2) / pxPerSecond,
      0,
      grid.duration || 1,
    );
    const media = toMedia(held.baseLoop, grid.offset, grid.duration);
    if (!media) return;
    const mid = (media.start + media.end) / 2;
    const edge: 'start' | 'end' = tappedTime <= mid ? 'start' : 'end';

    // If charting bars exist and snap is bars, tapping a bar includes that bar cleanly.
    if (activeSnap === 'bars' && grid.bars.length > 0) {
      const bar = grid.bars.find((b) => tappedTime >= b.mediaStart && tappedTime <= b.mediaEnd);
      if (bar) {
        const next =
          edge === 'start'
            ? makeLoop(grid, Math.min(bar.mediaStart, media.end - MIN_LOOP_SECONDS), media.end, {
                from:
                  bar.bar !== null
                    ? { kind: 'bar', sectionId: bar.sectionId, bar: bar.bar }
                    : { kind: 'section-start', sectionId: bar.sectionId },
                to: held.baseLoop.bounds?.to,
              })
            : makeLoop(grid, media.start, Math.max(bar.mediaEnd, media.start + MIN_LOOP_SECONDS), {
                from: held.baseLoop.bounds?.from,
                to:
                  bar.bar !== null
                    ? { kind: 'bar', sectionId: bar.sectionId, bar: bar.bar + 1 }
                    : { kind: 'section-end', sectionId: bar.sectionId },
              });
        if (next) onCommit(next);
        return;
      }
    }

    const snapped = snapLoopPoint(grid, tappedTime, activeSnap, {
      edge,
      minMedia: edge === 'end' ? Math.min(grid.duration, media.start + MIN_LOOP_SECONDS) : 0,
      maxMedia: edge === 'start' ? Math.max(0, media.end - MIN_LOOP_SECONDS) : grid.duration || 1,
    });
    const next =
      edge === 'start'
        ? makeLoop(grid, snapped.mediaTime, media.end, {
            from: snapped.anchor,
            to: held.baseLoop.bounds?.to,
          })
        : makeLoop(grid, media.start, snapped.mediaTime, {
            from: held.baseLoop.bounds?.from,
            to: snapped.anchor,
          });
    if (next) onCommit(next);
  }

  return (
    <div
      ref={panelRef}
      className={styles.loopPrecision}
      data-loupe={isLoupe || undefined}
      data-placement={isLoupe ? 'top' : 'bottom'}
      data-reduced={prefersReducedMotion() || undefined}
      data-loop-precision
    >
      <div
        ref={hostRef}
        className={styles.loopRuler}
        data-interactive={pinned && !isLoupe ? 'true' : undefined}
        data-handle-hover={hoverHandle || undefined}
        onMouseDown={(e) => {
          if (pinned) e.preventDefault();
        }}
        onPointerDown={onRulerPointerDown}
        onPointerMove={onRulerPointerMove}
        onPointerUp={(e) => onRulerPointerUp(e, true)}
        onPointerCancel={(e) => onRulerPointerUp(e, false)}
        onPointerLeave={() => {
          if (hoverHandle) setHoverHandle(false);
        }}
      >
        <canvas ref={canvasRef} className={styles.canvas} aria-hidden="true" />
        {preview && (
          <span
            className={styles.loopCallout}
            style={{ '--callout-x': `${Math.round(preview.anchorX)}px` } as CSSProperties}
            aria-live="polite"
          >
            {preview.callout}
            {meta ? ` · ${meta.lengthLabel}` : ''}
          </span>
        )}
      </div>
      {pinned && loop && (
        <div
          className={styles.loopPrecisionBar}
          role="group"
          aria-label="Fine loop adjustments"
          data-dimmed={isLoupe || undefined}
        >
          <span className={styles.loopStepper} role="group" aria-label="Adjust loop start">
            <button
              type="button"
              aria-label="Move loop start earlier"
              onClick={() => {
                const next = nudgeLoopEdge(loop, 'start', -1, grid, activeSnap);
                if (next) onCommit(next);
              }}
            >
              <Minus size={12} aria-hidden="true" />
            </button>
            <span className={styles.loopStepperTag} aria-hidden="true">
              A
            </span>
            <button
              type="button"
              aria-label="Move loop start later"
              onClick={() => {
                const next = nudgeLoopEdge(loop, 'start', 1, grid, activeSnap);
                if (next) onCommit(next);
              }}
            >
              <Plus size={12} aria-hidden="true" />
            </button>
          </span>

          {canCycleSnap && (
            <button
              type="button"
              className={styles.loopSnapBtn}
              aria-label={`Snap to ${SNAP_LABEL[activeSnap].toLowerCase()}`}
              title="Change loop snap (Bars / Beats / Free)"
              onClick={() => onSnapChange(nextSnapMode(activeSnap, grid))}
            >
              {SNAP_LABEL[activeSnap]}
            </button>
          )}

          {grid.sections.length > 0 && (
            <button
              type="button"
              className={`${styles.loopSnapBtn} ${styles.loopFullBtn}`}
              aria-label="Reset loop to full section"
              disabled={!canResetSection}
              onClick={() => {
                const next = resetLoopToSection(loop, player.time(performance.now()), grid);
                if (next) onCommit(next);
              }}
            >
              Section
            </button>
          )}

          <span className={styles.loopStepper} role="group" aria-label="Adjust loop end">
            <button
              type="button"
              aria-label="Move loop end earlier"
              onClick={() => {
                const next = nudgeLoopEdge(loop, 'end', -1, grid, activeSnap);
                if (next) onCommit(next);
              }}
            >
              <Minus size={12} aria-hidden="true" />
            </button>
            <span className={styles.loopStepperTag} aria-hidden="true">
              B
            </span>
            <button
              type="button"
              aria-label="Move loop end later"
              onClick={() => {
                const next = nudgeLoopEdge(loop, 'end', 1, grid, activeSnap);
                if (next) onCommit(next);
              }}
            >
              <Plus size={12} aria-hidden="true" />
            </button>
          </span>

          {onOff && (
            <button
              type="button"
              className={styles.loopSnapBtn}
              aria-label="Turn loop off"
              onClick={onOff}
            >
              Off
            </button>
          )}

          <button
            type="button"
            className={styles.loopDoneBtn}
            aria-label="Close precision loop ruler"
            onClick={onClose}
          >
            Done
          </button>
        </div>
      )}
    </div>
  );
}
