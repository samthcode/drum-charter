'use client';

import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import {
  AudioLines,
  Columns3,
  Check,
  ChevronLeft,
  ExternalLink,
  Gauge,
  Lock,
  LockOpen,
  Pause,
  Pencil,
  Play,
  Repeat,
  RotateCcw,
  RotateCw,
  Scissors,
  SkipBack,
  SlidersHorizontal,
  Undo2,
  X,
  ZoomIn,
} from 'lucide-react';
import { createPortal } from 'react-dom';
import { DEFAULT_SKIP_SECONDS } from '@/lib/preferences-core';
import { durationLabel } from '@/lib/format';
import { sectionBars } from '@/lib/bar-count';
import type { Chart, Role } from '@/lib/model-core';
import { prefersReducedMotion } from '@/lib/motion';
import { formatElapsed, type FollowTimeline, type Tempo } from '@/lib/play-follow';
import { sectionTimings } from '@/lib/section-tempo';
import type { Analysis } from '@/lib/reference-media/analysis';
import {
  buildLoopGrid,
  defaultLoopAt,
  effectiveSnap,
  formatPointLabel,
  makeLoop,
  MIN_LOOP_SECONDS,
  resolveLoop,
  sectionLoop,
  setLoopEdgeAtTime,
  snapLoopPoint,
  type LoopGrid,
  type LoopSnap,
  type LoopSpec,
} from '@/lib/reference-media/loop';
import { peakPyramid } from '@/lib/reference-media/peaks';
import type { ReferencePlayer } from '@/lib/reference-media/player';
import {
  mostHere,
  HEIGHTS,
  nextHeight,
  readStage,
  settle,
  writeStage,
  type StageLook,
} from '@/lib/reference-media/stage';
import {
  beatGrid,
  clamp,
  MAX_OFFSET,
  mediaSections,
  nextRate,
  placeText,
  preciseTime,
  RATES,
  sectionAt,
  tidyOffset,
  toMedia,
  type BeatGrid,
  type MediaSection,
} from '@/lib/reference-media/sync';
import {
  findNearestSeam,
  planTapSplit,
  seamDeltaForTime,
  seamPreviewTime,
  waveformSeams,
  type WaveformSeam,
} from '@/lib/reference-media/tap-split';
import {
  drawTape,
  PIXELS_PER_SECOND,
  tapeMiddle,
  ZOOMS,
  type DragLoopEdgePreview,
  type DragSeamPreview,
  type TapeColours,
} from '@/lib/reference-media/tape';
import { youTubeWatchUrl } from '@/lib/reference-media/youtube';
import { createYouTubeEngine } from '@/lib/reference-media/youtube-engine';
import {
  LoopPrecisionPanel,
  LoopRailOverlay,
  LoopStrip,
  type LoopDragPreview,
} from './reference-loop';
import { ReferenceTimeSheet } from './reference-time-sheet';
import { usePlayerState, type ReferenceMedia, type ReferenceSession } from './use-reference-media';
import { usePreferences } from './preferences';
import styles from './reference-media.module.css';

type Paint = (time: number, now: number) => boolean | void;

/**
 * One loop for everything on the stage that moves. It runs while the recording does (or while a
 * painter asks for another frame) and writes to the page directly, never through React.
 */
function useFrames(player: ReferencePlayer) {
  const painters = useRef(new Set<Paint>());
  const frame = useRef(0);
  const schedule = useCallback(() => {
    if (frame.current) return;
    const loop = (now: number) => {
      player.tick(performance.now());
      const time = player.time(now);
      let more = player.running();
      for (const paint of painters.current) if (paint(time, now)) more = true;
      frame.current = more ? requestAnimationFrame(loop) : 0;
    };
    frame.current = requestAnimationFrame(loop);
  }, [player]);
  useEffect(() => {
    const unsubscribe = player.subscribe(schedule);
    schedule();
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [player, schedule]);
  const add = useCallback(
    (paint: Paint) => {
      painters.current.add(paint);
      schedule();
      return () => {
        painters.current.delete(paint);
      };
    },
    [schedule],
  );
  return useMemo(() => ({ add, schedule }), [add, schedule]);
}
type Frames = ReturnType<typeof useFrames>;

/** A press that moves less than this is a tap. */
const TAP = 4;

/**
 * Keep a drag from selecting words on the page, which in Safari the next drag would carry off
 * instead. What is pressed still takes the keyboard.
 */
function selectNothing(event: MouseEvent<HTMLElement>) {
  event.preventDefault();
  (event.currentTarget.closest<HTMLElement>('[role="slider"]') ?? event.currentTarget).focus({
    preventScroll: true,
  });
}

/** Slide like the shelf's text size control, or tap to cycle through the same stops. */
function SpeedScrub({ player, rate }: { player: ReferencePlayer; rate: number }) {
  const drag = useRef<{
    id: number;
    x: number;
    y: number;
    start: number;
    stops: readonly number[];
    last: number;
    moved: boolean;
  }>(null);
  // Include a rate chosen in YouTube's own menu, keeping the same stops throughout a drag.
  const stops: readonly number[] = RATES.some((value) => value === rate)
    ? RATES
    : [...RATES, rate].sort((a, b) => a - b);
  const min = stops[0];
  const max = stops[stops.length - 1];
  const index = stops.indexOf(rate);
  const change = (next: number) => {
    if (next !== rate) player.setRate(next);
  };

  return (
    <div
      role="slider"
      tabIndex={0}
      className={styles.speed}
      aria-label="Playback speed"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={rate}
      aria-valuetext={`${rate}×`}
      title="Playback speed — tap to cycle or slide sideways"
      style={{ '--progress': `${clamp((rate - min) / (max - min), 0, 1) * 100}%` } as CSSProperties}
      onMouseDown={selectNothing}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          start: index,
          last: index,
          stops,
          moved: false,
        };
      }}
      onPointerMove={(event) => {
        const held = drag.current;
        if (!held || held.id !== event.pointerId) return;
        const delta = event.clientX - held.x;
        if (!held.moved) {
          const vertical = Math.abs(event.clientY - held.y);
          if (vertical >= 10 && vertical > Math.abs(delta)) {
            drag.current = null;
            return;
          }
          if (Math.abs(delta) < 10) return;
          held.moved = true;
        }
        // YouTube can still be confirming an earlier stop when the drag reverses.
        const next = clamp(held.start + Math.round(delta / 20), 0, held.stops.length - 1);
        if (next === held.last) return;
        held.last = next;
        player.setRate(held.stops[next]);
      }}
      onPointerUp={(event) => {
        const held = drag.current;
        if (!held || held.id !== event.pointerId) return;
        drag.current = null;
        if (!held.moved) change(nextRate(rate));
      }}
      onLostPointerCapture={(event) => {
        if (event.target === event.currentTarget) drag.current = null;
      }}
      onKeyDown={(event) => {
        const up = stops[index + 1] ?? max;
        const down = stops[index - 1] ?? min;
        const next = {
          ArrowRight: up,
          ArrowUp: up,
          ArrowDown: down,
          ArrowLeft: down,
          Home: min,
          End: max,
          Enter: nextRate(rate),
          ' ': nextRate(rate),
        }[event.key];
        if (next === undefined) return;
        event.preventDefault();
        change(next);
      }}
    >
      <Gauge size={14} aria-hidden="true" />
      {rate}×
    </div>
  );
}

function SkipButtons({ player, disabled }: { player: ReferencePlayer; disabled: boolean }) {
  const { prefs } = usePreferences();
  const seconds = prefs.referenceSkipSeconds ?? DEFAULT_SKIP_SECONDS;
  const interval = `${seconds} ${seconds === 1 ? 'second' : 'seconds'}`;
  return (
    <span className={styles.skip}>
      {([-1, 1] as const).map((direction) => {
        const Icon = direction < 0 ? RotateCcw : RotateCw;
        const label = `Skip ${direction < 0 ? 'back' : 'forward'} ${interval}`;
        return (
          <button
            key={direction}
            disabled={disabled}
            type="button"
            aria-label={label}
            title={label}
            onClick={() => player.seek(player.time(performance.now()) + direction * seconds)}
          >
            <Icon size={14} aria-hidden="true" />
            {seconds}
          </button>
        );
      })}
    </span>
  );
}

/** Drag to move through the recording, or tap a place to go there. */
function useScrub(
  player: ReferencePlayer,
  /** The moment a drag has reached. */
  dragged: (event: { x: number; startX: number; startTime: number; box: DOMRect }) => number,
  /** The moment under a tap. */
  tapped: (x: number, box: DOMRect) => number,
  /** Stop playback when the user starts dragging (precision scrubbing in Split mode). */
  stopOnDrag = false,
  stopOnTap = false,
) {
  const press = useRef<{ id: number; x: number; time: number; box: DOMRect; moved: boolean }>(null);
  const stopOnDragRef = useRef(stopOnDrag);
  useLayoutEffect(() => {
    stopOnDragRef.current = stopOnDrag;
  });
  const finish = (event: PointerEvent<HTMLElement>, commitTap: boolean) => {
    const held = press.current;
    if (!held || held.id !== event.pointerId) return;
    press.current = null;
    // Once a drag has moved the tape visually, always land where it ended up — even on
    // pointercancel — so the waveform never snaps back to the start of the drag.
    if (held.moved) player.scrubEnd(true);
    else if (commitTap) {
      if (stopOnTap) player.pause();
      player.seek(tapped(event.clientX - held.box.left, held.box));
    }
  };
  // Put away in the middle of a drag, keep where the tape visually got to.
  useEffect(
    () => () => {
      if (press.current?.moved) player.scrubEnd(true);
    },
    [player],
  );
  return {
    onMouseDown: selectNothing,
    onPointerDown(event: PointerEvent<HTMLElement>) {
      if (event.button !== 0 || press.current) return;
      press.current = {
        id: event.pointerId,
        x: event.clientX,
        time: player.time(performance.now()),
        box: event.currentTarget.getBoundingClientRect(),
        moved: false,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove(event: PointerEvent<HTMLElement>) {
      const held = press.current;
      if (!held || held.id !== event.pointerId) return;
      if (!held.moved) {
        if (Math.abs(event.clientX - held.x) < TAP) return;
        held.moved = true;
        // From here on, so the tape doesn't jump by the few pixels that made it a drag.
        held.x = event.clientX;
        held.time = player.time(performance.now());
        if (stopOnDragRef.current) player.pause();
        player.scrubStart();
      }
      player.scrubTo(
        dragged({ x: event.clientX, startX: held.x, startTime: held.time, box: held.box }),
      );
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => finish(event, true),
    onPointerCancel: (event: PointerEvent<HTMLElement>) => finish(event, false),
  };
}

function Rail({
  player,
  frames,
  length,
  sections,
  timeline,
  loop,
  loopPreview,
  loopGrid,
  loopSnap = 'bars',
  loopEditable = false,
  onLoopPreview,
  onLoopCommit,
  tape,
  waveform,
  stopOnDrag = false,
  aligning = false,
}: {
  player: ReferencePlayer;
  frames: Frames;
  length: number;
  sections: (MediaSection & { role: Role })[];
  timeline: FollowTimeline | null;
  loop: LoopSpec | null;
  loopPreview?: LoopDragPreview | null;
  loopGrid?: LoopGrid;
  loopSnap?: LoopSnap;
  loopEditable?: boolean;
  onLoopPreview?: (next: LoopDragPreview | null) => void;
  onLoopCommit?: (next: LoopSpec) => void;
  /** Over the tape, which can lend it some height to press. */
  tape: boolean;
  waveform?: ReactNode;
  stopOnDrag?: boolean;
  aligning?: boolean;
}) {
  const fine = Boolean(waveform);
  const rail = useRef<HTMLDivElement>(null);
  const needle = useRef<HTMLSpanElement>(null);
  const played = useRef<HTMLSpanElement>(null);
  const width = useRef(0);
  const { offset, lockedTime } = usePlayerState(player);
  const activeLoop = loopPreview?.loop ?? loop;
  useEffect(() => {
    const element = rail.current!;
    const observer = new ResizeObserver(() => {
      width.current = element.clientWidth;
      frames.schedule();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [frames]);
  useEffect(() => {
    let second = -1;
    return frames.add((time) => {
      const at = length ? clamp(time / length, 0, 1) : 0;
      needle.current!.style.transform = `translateX(${(at * width.current).toFixed(2)}px)`;
      if (played.current) played.current.style.transform = `scaleX(${at.toFixed(5)})`;
      const value = fine ? Math.round(time * 10) / 10 : Math.floor(time);
      if (value === second) return;
      second = value;
      rail.current!.setAttribute('aria-valuenow', String(second));
      rail.current!.setAttribute(
        'aria-valuetext',
        placeText(fine ? preciseTime(second) : durationLabel(second), timeline, time - offset),
      );
    });
  }, [fine, frames, length, offset, timeline]);
  const timeAt = (x: number, box: DOMRect) => clamp(x / box.width, 0, 1) * length;
  const scrub = useScrub(
    player,
    ({ x, box }) => timeAt(x - box.left, box),
    // A tap near the start edge snaps to 0:00 so a thumb doesn't have to hit a sliver.
    (x, box) => (x <= 12 ? 0 : timeAt(x, box)),
    stopOnDrag || aligning,
    aligning,
  );

  function onKeyDown(event: KeyboardEvent) {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const time = player.time(performance.now());
    const step = fine ? 0.1 : 5;
    // Back goes to the start of this section first, as a music player does.
    const starts = sections.map((section) => section.start);
    const to = {
      ArrowLeft: time - step,
      ArrowDown: time - step,
      ArrowRight: time + step,
      ArrowUp: time + step,
      PageUp: starts.find((start) => start > time + 0.05) ?? time,
      PageDown: starts.findLast((start) => start < time - 1) ?? 0,
      Home: 0,
      End: Math.max(0, length - 1),
    }[event.key];
    if (to !== undefined) {
      if (aligning) player.pause();
      player.seek(to);
    } else if (event.key === ' ' || event.key === 'Enter') player.toggle();
    else return;
    event.preventDefault();
  }

  return (
    <div
      ref={rail}
      className={styles.rail}
      data-over-tape={tape || undefined}
      data-has-loop={activeLoop ? 'true' : undefined}
      role="slider"
      tabIndex={0}
      aria-label="Place in the recording"
      aria-valuemin={0}
      aria-valuemax={fine ? Math.ceil(length) : Math.round(length)}
      aria-valuenow={0}
      onKeyDown={onKeyDown}
      {...(fine ? {} : scrub)}
    >
      <span className={styles.track} data-empty={!sections.length || undefined}>
        {length > 0 &&
          sections.map((section) => (
            <span
              key={section.id}
              className={`${styles.block} ${styles.tone}`}
              data-role={section.role}
              data-section={section.id}
              title={section.label}
              style={{
                left: `${(section.start / length) * 100}%`,
                width: `${((section.end - section.start) / length) * 100}%`,
              }}
            />
          ))}
        {!sections.length && <span ref={played} className={styles.played} />}
        {!fine && activeLoop && loopGrid && (
          <LoopRailOverlay
            railRef={rail}
            length={length}
            offset={offset}
            loop={loop}
            preview={loopPreview ?? null}
            grid={loopGrid}
            snap={loopSnap}
            editable={false}
            part="track"
            onPreview={() => {}}
            onCommit={() => {}}
          />
        )}
      </span>
      {!fine && loopEditable && activeLoop && loopGrid && onLoopPreview && onLoopCommit && (
        <LoopRailOverlay
          railRef={rail}
          length={length}
          offset={offset}
          loop={loop}
          preview={loopPreview ?? null}
          grid={loopGrid}
          snap={loopSnap}
          editable
          part="handles"
          onPreview={onLoopPreview}
          onCommit={onLoopCommit}
        />
      )}
      <span ref={needle} className={styles.needle} />
      {lockedTime !== null && length > 0 && (
        <span
          className={styles.lockMark}
          style={{ left: `${Math.min(100, (lockedTime / length) * 100)}%` }}
        />
      )}
      {waveform}
    </div>
  );
}

export type StageSplitControls = {
  chart: Chart;
  canUndo: boolean;
  onUndo: () => void;
  onTapSplit: (mediaTime: number) => {
    ok: boolean;
    leftId: string | null;
    snappedTime?: number;
    message: string;
  };
  onAdjustBoundary: (leftSectionId: string, deltaBars: number) => { ok: boolean; message: string };
  onMergeSection: (leftSectionId: string) => void;
};

const CUT_FLASH_MS = 260;
const SEAM_HIT_PX = 14;

function Tape({
  player,
  frames,
  media,
  pyramid,
  length,
  sections,
  timeline,
  tempo,
  zoom,
  split,
  splitActive,
  seams,
  cutFlash,
  startPromptLeft,
  onAdjustBoundary,
  loopPreview,
  loopGrid,
  loopSnap = 'bars',
  onLoopPreview,
  onLoopCommit,
}: {
  player: ReferencePlayer;
  frames: Frames;
  media: ReferenceMedia;
  pyramid: ReturnType<typeof peakPyramid> | null;
  length: number;
  sections: MediaSection[];
  timeline: FollowTimeline | null;
  tempo: Tempo;
  zoom: number;
  split?: StageSplitControls;
  splitActive: boolean;
  seams: readonly WaveformSeam[];
  cutFlash: { time: number; at: number } | null;
  startPromptLeft?: string | null;
  onAdjustBoundary?: (leftSectionId: string, deltaBars: number) => void;
  loopPreview?: LoopDragPreview | null;
  loopGrid?: LoopGrid;
  loopSnap?: LoopSnap;
  onLoopPreview?: (next: LoopDragPreview | null) => void;
  onLoopCommit?: (next: LoopSpec) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const size = useRef({ width: 0, height: 0, ratio: 1 });
  const scale = useRef(PIXELS_PER_SECOND * zoom);
  const middle = useRef(0);
  const [hoveringEdge, setHoveringEdge] = useState(false);
  const dragSeam = useRef<{
    pointerId: number;
    seam: WaveformSeam;
    leftBars: number;
    rightBars: number;
    deltaBars: number;
    previewTime: number;
  } | null>(null);
  const dragLoop = useRef<{
    pointerId: number;
    edge: 'start' | 'end';
    baseLoop: LoopSpec;
    latestLoop: LoopSpec;
    previewTime: number;
    callout: string;
  } | null>(null);
  const { offset, loop } = usePlayerState(player);
  const shownLoop = loopPreview?.loop ?? loop;
  const analysis = media.audio?.analysis ?? null;

  const { bpm, meter, unit } = tempo;
  const grid = useMemo(
    () => beatGrid(timeline, { bpm, meter, unit }),
    [timeline, bpm, meter, unit],
  );
  const audioGrid = useMemo<BeatGrid | null>(() => {
    if (grid || !analysis?.tempo?.beats?.length) return null;
    const beats = analysis.tempo.beats;
    const meterName = analysis.tempo.meter?.meter;
    const perBar = meterName === '3/4' ? 3 : meterName === '6/8' ? 2 : 4;
    const downbeat = analysis.tempo.downbeatIndex ?? 0;
    return {
      times: Float64Array.from(beats),
      accents: Uint8Array.from(beats, (_, i) =>
        i >= downbeat && (i - downbeat) % perBar === 0 ? 1 : 0,
      ),
    };
  }, [analysis, grid]);
  const cues = analysis?.cues;
  const splitMode = splitActive;
  const aligning = Boolean(media.alignment);
  const chartSections = split?.chart.content.sections;
  const timings = useMemo(
    () => (chartSections ? sectionTimings(chartSections, bpm, meter || '4/4', unit) : undefined),
    [bpm, chartSections, meter, unit],
  );
  const splitRef = useRef(split);
  const loopPreviewRef = useRef(loopPreview);
  useLayoutEffect(() => {
    splitRef.current = split;
    loopPreviewRef.current = loopPreview;
    frames.schedule();
  }, [frames, loopPreview, split]);
  const seamsRef = useRef(seams);
  useLayoutEffect(() => {
    seamsRef.current = seams;
    frames.schedule();
  }, [frames, seams]);
  const cutFlashRef = useRef(cutFlash);
  useLayoutEffect(() => {
    cutFlashRef.current = cutFlash;
  });
  const startPromptLeftRef = useRef(startPromptLeft ?? null);
  useLayoutEffect(() => {
    startPromptLeftRef.current = startPromptLeft ?? null;
    frames.schedule();
  }, [frames, startPromptLeft]);
  // Exiting Split mode (e.g. via Escape mid-drag) cancels any active seam drag immediately.
  useEffect(() => {
    if (!splitMode && dragSeam.current) {
      dragSeam.current = null;
      frames.schedule();
    }
  }, [frames, splitMode]);
  useEffect(() => {
    if ((splitMode || aligning || !loop) && dragLoop.current) {
      dragLoop.current = null;
      frames.schedule();
    }
  }, [aligning, frames, loop, splitMode]);

  useLayoutEffect(() => {
    const element = canvas.current!;
    const ctx = element.getContext('2d')!;
    // The rail's blocks carry the role colours, so the palette in use reaches the tape too.
    const root = getComputedStyle(document.documentElement);
    const tokens = (name: string) => root.getPropertyValue(name).trim();
    const colours: TapeColours = {
      ink: tokens('--text') || '#f4f4f6',
      muted: tokens('--muted') || '#b3b3b3',
      ground: tokens('--canvas') || '#08080c',
      accent: tokens('--role-chorus') || tokens('--selection-ink') || '#c084fc',
      sections: new Map(
        [
          ...element
            .closest('[data-reference-stage], [data-score-recording]')!
            .querySelectorAll<HTMLElement>('[data-section]'),
        ].map((block) => [block.dataset.section!, getComputedStyle(block).backgroundColor]),
      ),
    };
    let last = 0;
    const paint = (time: number, now: number) => {
      const { width, height, ratio } = size.current;
      if (!width || !height) return;
      const still = prefersReducedMotion();
      const target = PIXELS_PER_SECOND * zoom;
      const dt = last ? Math.max(0, Math.min(0.05, (now - last) / 1000)) : 0.016;
      last = now;
      const logCur = Math.log2(scale.current);
      const logTarget = Math.log2(target);
      const logGap = logTarget - logCur;
      const zooming = !still && Math.abs(logGap) > 0.004;
      scale.current = zooming ? 2 ** (logCur + logGap * (1 - Math.exp(-dt / 0.06))) : target;
      const point = aligning ? player.syncTime(now) : time;
      middle.current = tapeMiddle(point, width, scale.current, still);

      const activeSplit = splitRef.current;
      let splitTargetTime: number | null = null;
      if (splitMode && activeSplit) {
        const planned = planTapSplit({
          chart: activeSplit.chart,
          mediaTime: time,
          offset,
          duration: length,
          timeline,
          tempo: { bpm, meter, unit },
          analysis,
          timings,
          sections,
        });
        if (
          planned.kind === 'split-section' ||
          planned.kind === 'start-chart' ||
          planned.kind === 'append-section' ||
          planned.kind === 'fill-open-section'
        ) {
          splitTargetTime = planned.snappedTime;
        }
      }

      const activeDrag = dragSeam.current;
      const dragPreview: DragSeamPreview | null = activeDrag
        ? {
            leftId: activeDrag.seam.leftId,
            originalTime: activeDrag.seam.time,
            previewTime: activeDrag.previewTime,
            label: `${activeDrag.leftBars + activeDrag.deltaBars} · ${activeDrag.rightBars - activeDrag.deltaBars}`,
          }
        : null;

      const activeLoopDrag = dragLoop.current;
      const dragLoopEdge: DragLoopEdgePreview | null = activeLoopDrag
        ? {
            edge: activeLoopDrag.edge,
            time: activeLoopDrag.previewTime,
            label: activeLoopDrag.callout,
          }
        : null;

      const latestFlash = cutFlashRef.current;
      let flash: { time: number; progress: number } | null = null;
      let flashing = false;
      if (!still && latestFlash) {
        // rAF's `now` can slightly precede `performance.now()` recorded during a key/click event;
        // clamp negative elapsed to 0 so the flash always animates cleanly to completion.
        const elapsed = Math.max(0, now - latestFlash.at);
        if (elapsed < CUT_FLASH_MS) {
          flash = { time: latestFlash.time, progress: elapsed / CUT_FLASH_MS };
          flashing = true;
        } else {
          cutFlashRef.current = null;
        }
      }

      const activeSeamLeftId = splitMode
        ? (findNearestSeam(seamsRef.current, time)?.leftId ?? null)
        : null;
      const promptLeft = startPromptLeftRef.current;
      const promptCenter =
        promptLeft == null ? null : promptLeft === '50%' ? width / 2 : parseFloat(promptLeft);
      const promptBand =
        promptCenter !== null && Number.isFinite(promptCenter)
          ? { left: promptCenter - 68, right: promptCenter + 68 }
          : null;

      const currentLoop = activeLoopDrag?.latestLoop ?? loopPreviewRef.current?.loop ?? loop;

      drawTape(ctx, {
        width,
        height,
        ratio,
        pixelsPerSecond: scale.current,
        middle: middle.current,
        time: point,
        playback: point !== time ? time : undefined,
        duration: length,
        offset,
        pyramid,
        sections,
        grid: aligning ? null : grid,
        audioGrid: aligning ? null : audioGrid,
        cues: aligning ? undefined : cues,
        placing: aligning,
        seams: seamsRef.current,
        activeSeamLeftId,
        splitMode,
        splitTargetTime,
        dragSeam: dragPreview,
        dragLoopEdge,
        cutFlash: flash,
        promptBand,
        loop: currentLoop && toMedia(currentLoop, offset, length),
        colours,
        roomy: height >= 80,
      });
      if (!zooming) last = 0;
      return zooming || flashing;
    };
    const observer = new ResizeObserver(() => {
      const { clientWidth: width, clientHeight: height } = element;
      const ratio = Math.min(3, window.devicePixelRatio || 1);
      size.current = { width, height, ratio };
      element.width = Math.round(width * ratio);
      element.height = Math.round(height * ratio);
      // Sizing a canvas empties it, so it is drawn again before anybody sees.
      const now = performance.now();
      if (paint(player.time(now), now)) frames.schedule();
    });
    observer.observe(element);
    const remove = frames.add(paint);
    return () => {
      observer.disconnect();
      remove();
    };
  }, [
    aligning,
    analysis,
    audioGrid,
    bpm,
    cues,
    frames,
    grid,
    length,
    loop,
    meter,
    offset,
    player,
    pyramid,
    sections,
    splitMode,
    timeline,
    timings,
    unit,
    zoom,
  ]);

  const scrub = useScrub(
    player,
    ({ x, startX, startTime }) =>
      // With reduced motion the tape holds still, so the needle is what is dragged.
      startTime + (prefersReducedMotion() ? x - startX : startX - x) / scale.current,
    (x, box) => middle.current + (x - box.width / 2) / scale.current,
    splitMode || aligning,
    aligning,
  );

  function seamUnderPointer(event: PointerEvent<HTMLElement>): WaveformSeam | null {
    if (!splitMode || !seams.length || !split) return null;
    const box = event.currentTarget.getBoundingClientRect();
    const pointerTime = middle.current + (event.clientX - box.left - box.width / 2) / scale.current;
    return findNearestSeam(seams, pointerTime, SEAM_HIT_PX / scale.current);
  }

  function loopEdgeUnderPointer(event: PointerEvent<HTMLElement>): 'start' | 'end' | null {
    if (splitMode || aligning || !shownLoop || !loopGrid || !onLoopCommit) return null;
    const mediaLoop = toMedia(shownLoop, offset, length);
    if (!mediaLoop) return null;
    const box = event.currentTarget.getBoundingClientRect();
    const pointerTime = middle.current + (event.clientX - box.left - box.width / 2) / scale.current;
    const tol = SEAM_HIT_PX / scale.current;
    const distStart = Math.abs(pointerTime - mediaLoop.start);
    const distEnd = Math.abs(pointerTime - mediaLoop.end);
    if (distStart <= tol && distStart <= distEnd) return 'start';
    if (distEnd <= tol) return 'end';
    return null;
  }

  function finishSeamDrag(event: PointerEvent<HTMLElement>, commit: boolean) {
    const held = dragSeam.current;
    if (!held || held.pointerId !== event.pointerId) return false;
    dragSeam.current = null;
    frames.schedule();
    if (commit && splitMode && held.deltaBars !== 0)
      onAdjustBoundary?.(held.seam.leftId, held.deltaBars);
    return true;
  }

  function finishLoopDrag(event: PointerEvent<HTMLElement>, commit: boolean) {
    const held = dragLoop.current;
    if (!held || held.pointerId !== event.pointerId) return false;
    dragLoop.current = null;
    onLoopPreview?.(null);
    frames.schedule();
    if (commit && !splitMode && !aligning) onLoopCommit?.(held.latestLoop);
    return true;
  }

  return (
    <div
      className={styles.tape}
      data-reference-tape
      data-split-mode={splitMode || undefined}
      data-seam-hover={hoveringEdge || undefined}
      onMouseDown={scrub.onMouseDown}
      onPointerDown={(event) => {
        if (event.button === 0 && !dragSeam.current && !dragLoop.current) {
          const seam = seamUnderPointer(event);
          if (seam && split) {
            const left = split.chart.content.sections.find((s) => s.id === seam.leftId);
            const right = split.chart.content.sections.find((s) => s.id === seam.rightId);
            const leftBars = left ? sectionBars(left) : null;
            const rightBars = right ? sectionBars(right) : null;
            if (leftBars !== null && rightBars !== null) {
              dragSeam.current = {
                pointerId: event.pointerId,
                seam,
                leftBars,
                rightBars,
                deltaBars: 0,
                previewTime: seam.time,
              };
              event.currentTarget.setPointerCapture(event.pointerId);
              frames.schedule();
              return;
            }
          }
          const edge = loopEdgeUnderPointer(event);
          if (edge && loop && loopGrid) {
            const mediaLoop = toMedia(loop, offset, length);
            if (mediaLoop) {
              const t = edge === 'start' ? mediaLoop.start : mediaLoop.end;
              dragLoop.current = {
                pointerId: event.pointerId,
                edge,
                baseLoop: loop,
                latestLoop: loop,
                previewTime: t,
                callout: formatPointLabel(t, loopGrid, edge),
              };
              event.currentTarget.setPointerCapture(event.pointerId);
              frames.schedule();
              return;
            }
          }
        }
        scrub.onPointerDown(event);
      }}
      onPointerMove={(event) => {
        const held = dragSeam.current;
        if (held && held.pointerId === event.pointerId) {
          const box = event.currentTarget.getBoundingClientRect();
          const pointerTime =
            middle.current + (event.clientX - box.left - box.width / 2) / scale.current;
          const clamped = seamDeltaForTime(held.seam, pointerTime);
          if (clamped !== held.deltaBars) {
            held.deltaBars = clamped;
            held.previewTime = seamPreviewTime(held.seam, clamped);
            frames.schedule();
          }
          return;
        }
        const heldLoop = dragLoop.current;
        if (heldLoop && heldLoop.pointerId === event.pointerId && loopGrid) {
          const box = event.currentTarget.getBoundingClientRect();
          const pointerTime =
            middle.current + (event.clientX - box.left - box.width / 2) / scale.current;
          const baseMedia = toMedia(heldLoop.baseLoop, offset, length);
          if (baseMedia) {
            const minMedia =
              heldLoop.edge === 'end' ? Math.min(length, baseMedia.start + MIN_LOOP_SECONDS) : 0;
            const maxMedia =
              heldLoop.edge === 'start'
                ? Math.max(0, baseMedia.end - MIN_LOOP_SECONDS)
                : length || pointerTime;
            const snapMode = effectiveSnap(loopSnap, loopGrid);
            const snapped = snapLoopPoint(loopGrid, pointerTime, snapMode, {
              edge: heldLoop.edge,
              minMedia,
              maxMedia,
            });
            const next =
              heldLoop.edge === 'start'
                ? makeLoop(loopGrid, snapped.mediaTime, baseMedia.end, {
                    from: snapped.anchor,
                    to: heldLoop.baseLoop.bounds?.to,
                  })
                : makeLoop(loopGrid, baseMedia.start, snapped.mediaTime, {
                    from: heldLoop.baseLoop.bounds?.from,
                    to: snapped.anchor,
                  });
            if (next) {
              heldLoop.latestLoop = next;
              heldLoop.previewTime = snapped.mediaTime;
              heldLoop.callout = formatPointLabel(snapped.mediaTime, loopGrid, heldLoop.edge);
              onLoopPreview?.({
                edge: heldLoop.edge,
                loop: next,
                zoomed: false,
                anchorX: clamp(event.clientX - box.left, 16, Math.max(16, box.width - 16)),
                anchorTime: snapped.mediaTime,
                pxPerSecond: scale.current,
                callout: heldLoop.callout,
              });
              frames.schedule();
            }
          }
          return;
        }
        if (event.pointerType === 'mouse' && event.buttons === 0) {
          const over =
            (splitMode && seamUnderPointer(event) !== null) || loopEdgeUnderPointer(event) !== null;
          if (over !== hoveringEdge) setHoveringEdge(over);
        }
        scrub.onPointerMove(event);
      }}
      onPointerUp={(event) => {
        if (!finishSeamDrag(event, true) && !finishLoopDrag(event, true)) scrub.onPointerUp(event);
      }}
      onPointerCancel={(event) => {
        if (!finishSeamDrag(event, false) && !finishLoopDrag(event, false))
          scrub.onPointerCancel(event);
      }}
      onPointerLeave={() => {
        if (hoveringEdge) setHoveringEdge(false);
      }}
    >
      <canvas ref={canvas} className={styles.canvas} aria-hidden="true" />
    </div>
  );
}

function TimeSteps({ player, seconds = false }: { player: ReferencePlayer; seconds?: boolean }) {
  const steps = seconds ? [-10, -5, -1, 1, 5, 10] : [-100, -10, -1, 1, 10, 100];
  const unit = seconds ? 'second' : 'millisecond';
  return (
    <div className={styles.steps} role="group" aria-label={seconds ? 'Seconds' : 'Milliseconds'}>
      {steps.map((by) => (
        <button
          key={by}
          type="button"
          onClick={() => player.step(seconds ? by * 1000 : by)}
          aria-label={`${Math.abs(by)} ${unit}${Math.abs(by) === 1 ? '' : 's'} ${by < 0 ? 'earlier' : 'later'}`}
        >
          {by < 0 ? '−' : '+'}
          {Math.abs(by)}
        </button>
      ))}
      <span aria-hidden="true">{seconds ? 's' : 'ms'}</span>
    </div>
  );
}

/** Both recordings keep their live player and whole-song rail while the beat is being placed. */
function PrecisionControls({
  media,
  frames,
  player,
  zoom,
  onZoom,
}: {
  media: ReferenceMedia;
  frames: Frames;
  player: ReferencePlayer;
  zoom: number;
  onZoom: (zoom: number) => void;
}) {
  const { status, rate, blocked, duration, lockedTime } = usePlayerState(player);
  const locked = lockedTime !== null;
  const [editing, setEditing] = useState<number | null>(null);
  const timeId = useId();
  const time = useRef<HTMLSpanElement>(null);
  const play = useRef<HTMLButtonElement>(null);
  const [pastLimit, setPastLimit] = useState(false);
  const running = status === 'playing' || status === 'waiting';
  const speeds = player.rates().filter((value) => value <= 1);
  useEffect(() => {
    play.current?.focus({ preventScroll: true });
    let over = false;
    return frames.add((_, now) => {
      const at = player.syncTime(now);
      if (time.current) time.current.textContent = preciseTime(at, 3);
      const tooLate = at > MAX_OFFSET;
      if (over !== tooLate) {
        over = tooLate;
        setPastLimit(over);
      }
    });
  }, [frames, player]);

  return (
    <div className={styles.precision}>
      <div className={styles.transport}>
        <button
          className={styles.round}
          ref={play}
          type="button"
          disabled={status === 'error'}
          onClick={player.toggle}
          aria-label={running ? 'Pause the recording' : 'Play the recording'}
        >
          {running ? (
            <Pause size={17} fill="currentColor" />
          ) : (
            <Play size={17} fill="currentColor" />
          )}
        </button>
        <button
          type="button"
          aria-labelledby={`${timeId}-label ${timeId}`}
          title="Enter time"
          className={styles.now}
          onClick={() => {
            player.pause();
            setEditing(player.syncTime(performance.now()));
          }}
        >
          <span className="sr-only" id={`${timeId}-label`}>
            Enter time
          </span>
          <span role="timer" aria-label="Sync position">
            <span id={timeId} ref={time} />
          </span>
          <Pencil size={13} />
        </button>
        <button
          type="button"
          className={styles.lock}
          aria-label="Lock sync time"
          aria-pressed={locked}
          title={locked ? 'Unlock sync time' : 'Lock time to replay from here'}
          onClick={() => player.setSyncLock(!locked)}
        >
          {locked ? <Lock size={17} /> : <LockOpen size={17} />}
        </button>
        {speeds.length > 1 && (
          <button
            className={styles.quiet}
            type="button"
            aria-label={`Speed ${rate}×`}
            onClick={() => player.setRate(speeds.findLast((value) => value < rate) ?? 1)}
          >
            <Gauge size={16} />
            {rate}×
          </button>
        )}
        {player.source === 'audio' && (
          <button
            type="button"
            className={styles.quiet}
            aria-label={`Zoom ${zoom}×`}
            onClick={() => onZoom(zoom >= 16 ? 1 : zoom * 2)}
          >
            <ZoomIn size={16} />
            {zoom}×
          </button>
        )}
      </div>
      {player.source === 'youtube' && <TimeSteps player={player} seconds />}
      <TimeSteps player={player} />
      <p className={styles.hint}>
        {pastLimit
          ? 'Choose a point in the first hour.'
          : status === 'loading'
            ? 'Loading the recording…'
            : blocked
              ? 'Press play on the recording to start.'
              : locked
                ? 'Time locked. Pause returns to this point.'
                : player.source === 'youtube'
                  ? 'YouTube may show a nearby frame.'
                  : 'Drag the waveform or step in milliseconds.'}
      </p>
      <div className={styles.commit}>
        {media.alignment?.beat && !media.alignment.fineTune && (
          <button
            type="button"
            className={styles.quiet}
            onClick={() => {
              player.pause();
              media.openSheet();
            }}
          >
            <ChevronLeft size={16} /> Change beat
          </button>
        )}
        <button
          type="button"
          className={styles.confirm}
          disabled={status === 'error' || status === 'loading' || pastLimit || status === 'ended'}
          onClick={() => media.finishAlignment(true)}
        >
          <Check size={17} /> Set here
        </button>
      </div>
      {editing !== null && (
        <ReferenceTimeSheet
          initial={editing}
          duration={duration}
          onSeek={player.seek}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

/** The stage owns playback and the animation clock, even inside the editor dialog. */
function ScoreTransport({
  player,
  frames,
  length,
  sections,
  timeline,
  loop,
  loopPreview,
  loopGrid,
  loopSnap,
  loopOpen,
  scoreDialog,
  onSnapChange,
  onLoopPreview,
  onLoopCommit,
  onLoopToggleButton,
  onLoopOff,
  onLoopClose,
  here,
  buttons,
  transport,
  waveform,
  video,
}: Omit<
  React.ComponentProps<typeof Rail>,
  'tape' | 'stopOnDrag' | 'loopEditable' | 'onLoopPreview' | 'onLoopCommit'
> & {
  loopGrid: LoopGrid;
  loopSnap: LoopSnap;
  loopOpen: boolean;
  scoreDialog: HTMLDialogElement | null;
  onSnapChange: (next: LoopSnap) => void;
  onLoopPreview: (next: LoopDragPreview | null) => void;
  onLoopCommit: (next: LoopSpec) => void;
  onLoopToggleButton: () => void;
  onLoopOff: () => void;
  onLoopClose: () => void;
  here: MediaSection | null;
  buttons: ReactNode;
  transport: HTMLDivElement | null;
  video: boolean;
}) {
  const [fine, setFine] = useState(true);
  const clock = useRef<HTMLSpanElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const loopBtnRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const { failure, blocked, status } = usePlayerState(player);
  const showTape = !!waveform && fine;
  const available = !!waveform;
  const canLoop = Boolean(loop || here) || (status !== 'error' && length > MIN_LOOP_SECONDS);
  const loopAria = loop
    ? `Loop recording: ${loop.label}`
    : here
      ? `Loop recording: ${here.label}`
      : 'Loop recording';
  const hint = failure
    ? 'Unavailable'
    : blocked
      ? video
        ? 'Play on video'
        : 'Try again'
      : status === 'loading'
        ? 'Loading…'
        : null;
  useEffect(
    () =>
      frames.add((time) => {
        const text = formatElapsed(time);
        if (clock.current && clock.current.textContent !== text) clock.current.textContent = text;
      }),
    [frames, available, hint],
  );

  // Dismiss only the Score Loop popover on Escape or outside pointer press, keeping the editor open.
  useEffect(() => {
    if (!loopOpen || !scoreDialog) return;
    const onPointerDown = (event: globalThis.PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (
        popoverRef.current?.contains(target) ||
        barRef.current?.contains(target) ||
        transport?.contains(target)
      ) {
        return;
      }
      onLoopClose();
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onLoopClose();
      requestAnimationFrame(() => loopBtnRef.current?.focus({ preventScroll: true }));
    };
    scoreDialog.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      scoreDialog.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [loopOpen, onLoopClose, scoreDialog, transport]);

  const time = <span ref={clock} className={styles.scoreTime} />;
  return (
    <div
      ref={barRef}
      className={styles.scoreTransport}
      role="group"
      aria-label="Reference playback"
    >
      {transport && !video
        ? createPortal(<div className={styles.scoreButtons}>{buttons}</div>, transport)
        : buttons}
      {failure ? (
        <span role="alert" title={failure.message}>
          {hint}
        </span>
      ) : (
        <div className={styles.scoreSeek} data-waveform={showTape || undefined}>
          <span className={styles.scoreLabel}>
            {!waveform && time}
            <span
              className={styles.block}
              title={hint ?? here?.label}
              data-role={sections.find((s) => s.id === here?.id)?.role}
            >
              {hint ?? here?.label ?? durationLabel(length)}
            </span>
          </span>
          <Rail
            player={player}
            frames={frames}
            sections={sections}
            timeline={timeline}
            loop={loop}
            loopPreview={loopPreview}
            loopGrid={loopGrid}
            loopSnap={loopSnap}
            length={length}
            tape={false}
            key={String(showTape)}
            waveform={showTape && waveform}
          />
        </div>
      )}
      {!failure && (
        <button
          ref={loopBtnRef}
          type="button"
          className={styles.scoreLoopBtn}
          aria-label={loopAria}
          aria-pressed={loop !== null}
          aria-expanded={loopOpen}
          title={loop ? `Edit loop: ${loop.label}` : 'Loop recording'}
          disabled={!canLoop}
          onClick={onLoopToggleButton}
        >
          <Repeat size={16} aria-hidden="true" />
        </button>
      )}
      {waveform && !failure && (
        <button
          type="button"
          className={styles.scoreSwitch}
          aria-label="Waveform"
          aria-pressed={fine}
          title={fine ? 'Show section strip' : 'Show waveform'}
          onClick={() => setFine(!fine)}
        >
          {fine ? (
            <Columns3 size={16} aria-hidden="true" />
          ) : (
            <AudioLines size={18} aria-hidden="true" />
          )}
          {time}
        </button>
      )}
      {scoreDialog &&
        loopOpen &&
        loop &&
        createPortal(
          <div
            ref={popoverRef}
            className={styles.scoreLoopPopover}
            role="region"
            aria-label="Loop recording controls"
            data-video={video || undefined}
            data-score-loop-popover
          >
            <Rail
              player={player}
              frames={frames}
              length={length}
              sections={sections}
              timeline={timeline}
              loop={loop}
              loopPreview={loopPreview}
              loopGrid={loopGrid}
              loopSnap={loopSnap}
              loopEditable
              onLoopPreview={onLoopPreview}
              onLoopCommit={onLoopCommit}
              tape={false}
            />
            <LoopStrip
              player={player}
              loop={loop}
              preview={loopPreview ?? null}
              grid={loopGrid}
              snap={loopSnap}
              precisionOpen
              onTogglePrecision={onLoopClose}
              onCommit={onLoopCommit}
            />
            <LoopPrecisionPanel
              player={player}
              frames={frames}
              loop={loop}
              preview={loopPreview ?? null}
              grid={loopGrid}
              snap={loopSnap}
              pinned
              onSnapChange={onSnapChange}
              onPreview={onLoopPreview}
              onCommit={onLoopCommit}
              onOff={onLoopOff}
              onClose={() => {
                onLoopClose();
                requestAnimationFrame(() => loopBtnRef.current?.focus({ preventScroll: true }));
              }}
            />
          </div>,
          scoreDialog,
        )}
    </div>
  );
}

function Video({
  session,
  title,
  resizing,
}: {
  session: ReferenceSession;
  title: string;
  resizing: boolean;
}) {
  const { player, id } = session;
  const host = useRef<HTMLDivElement>(null);
  const [attempt, setAttempt] = useState(0);
  const { failure } = usePlayerState(player);
  const first = useRef(title);
  useLayoutEffect(() => {
    const dialog = host.current?.closest('dialog');
    if (!dialog) return;
    // Keep the same iframe and position, but never play under a sheet or behind the keyboard.
    const cramped = matchMedia('(height < 300px), (width < 520px) and (height < 420px)');
    const body = dialog.querySelector<HTMLElement>(':scope > .pill-sheet-body');
    let wanted = 0;
    let last = 0;
    const rememberScroll = () => {
      if (!body) return;
      const top = body.scrollTop;
      if (top === last) return;
      // As the keyboard retreats the browser can clamp the scroll several times.
      // Only a move down the page or away from its end is a new choice of position.
      if (top > last || top < body.scrollHeight - body.clientHeight - 1) wanted = top;
      last = top;
    };
    const update = () => {
      const hidden = cramped.matches || dialog.dataset.keyboard === 'true';
      if ((hidden || dialog.hasAttribute('data-covered')) && player.running()) player.pause();
      if (hidden === dialog.hasAttribute('data-video-hidden')) return;
      if (hidden && body) wanted = body.scrollTop;
      dialog.toggleAttribute('data-video-hidden', hidden);
      if (!body) return;
      if (hidden) {
        // Read the initial clamp now, before the viewport can change again.
        last = body.scrollTop;
        body.addEventListener('scroll', rememberScroll);
      } else {
        body.removeEventListener('scroll', rememberScroll);
        body.scrollTop = wanted;
      }
    };
    const observer = new MutationObserver(update);
    observer.observe(dialog, { attributeFilter: ['data-covered', 'data-keyboard'] });
    cramped.addEventListener('change', update);
    update();
    return () => {
      observer.disconnect();
      body?.removeEventListener('scroll', rememberScroll);
      cramped.removeEventListener('change', update);
      dialog.removeAttribute('data-video-hidden');
    };
  }, [player]);
  useEffect(() => {
    const events = player.events();
    player.attach(createYouTubeEngine(host.current!, id, first.current, events));
    return () => player.detach();
  }, [attempt, id, player]);
  return (
    <div className={styles.video} data-reference-video data-resizing={resizing || undefined}>
      <div ref={host} className={styles.host} hidden={failure !== null} />
      {failure && (
        <div className={styles.failure} role="alert">
          <p>{failure.message}</p>
          <div>
            {failure.retry && (
              <button
                type="button"
                className={styles.chip}
                onClick={() => setAttempt((count) => count + 1)}
              >
                <RotateCcw size={13} aria-hidden="true" />
                Try again
              </button>
            )}
            <a className={styles.chip} href={youTubeWatchUrl(id)} target="_blank" rel="noreferrer">
              Open on YouTube
              <ExternalLink size={13} aria-hidden="true" />
            </a>
          </div>
        </div>
      )}
    </div>
  );
}

/** Which section is playing, for the few controls that name it. It changes once a section. */
function useHere(frames: Frames, sections: MediaSection[]) {
  const [here, setHere] = useState<string | null>(null);
  useEffect(() => {
    let last: string | null | undefined;
    return frames.add((time) => {
      const id = sectionAt(sections, time)?.id ?? null;
      if (id === last) return;
      last = id;
      setHere(id);
    });
  }, [frames, sections]);
  return sections.find((section) => section.id === here) ?? null;
}

/** Closest internal section boundary to the playhead, driving −1, +1 and Merge in Split mode. */
function useNearestSeam(frames: Frames, seams: readonly WaveformSeam[]) {
  const [leftId, setLeftId] = useState<string | null>(null);
  useEffect(() => {
    let last: string | null | undefined;
    return frames.add((time) => {
      const id = findNearestSeam(seams, time)?.leftId ?? null;
      if (id === last) return;
      last = id;
      setLeftId(id);
    });
  }, [frames, seams]);
  return seams.find((seam) => seam.leftId === leftId) ?? null;
}

/** Whether the playhead is paused at/near the first boundary (bar 1) and away from the current offset. */
function isNearFirstBoundary(
  time: number,
  offset: number,
  seams: readonly WaveformSeam[],
  duration: number,
  analysis: Analysis | null,
) {
  if (Math.abs(time - offset) <= 0.05) return false;
  if (time < offset) return true;
  const detectedStart = analysis?.tempo?.firstBeat ?? 0;
  if (offset === 0 && detectedStart > 0.1 && Math.abs(time - detectedStart) <= 2) return true;
  const firstSeam = seams[0]?.time ?? null;
  if (firstSeam === null) {
    const cap = duration > 0 ? Math.min(30, Math.max(12, duration * 0.35)) : 30;
    return time <= offset + cap;
  }
  return Math.abs(time - offset) < Math.abs(time - firstSeam);
}

/** How tall it is, and how much of the controls below the waveform that uncovers, from 0 to 1. */
function paneStyle(height: number) {
  const { bare, chips } = HEIGHTS.audio;
  return {
    '--pane': `${height}px`,
    '--reveal': String(clamp((height - bare) / (chips - bare), 0, 1)),
  };
}

/**
 * The recording's place above the chart: the whole song as a slim rail, then its waveform running
 * under a fixed needle, or the video. It is there only while a recording is out.
 */
export function ReferenceStage({
  session,
  scoreHost,
  scoreTransport,
  media,
  title,
  songLength,
  timeline,
  roles,
  tempo,
  standby = false,
  split,
}: {
  session: ReferenceSession;
  scoreHost: HTMLDivElement | null;
  scoreTransport: HTMLDivElement | null;
  media: ReferenceMedia;
  title: string;
  /** The song's own length, until the recording says its own. */
  songLength: number | null;
  timeline: FollowTimeline | null;
  roles: ReadonlyMap<string, Role>;
  tempo: Tempo;
  /** An outgoing setlist page sliding off screen. */
  standby?: boolean;
  split?: StageSplitControls;
}) {
  const { source, player } = session;
  const isTape = source === 'audio';
  const { alignment } = media;
  const [precisionZoom, setPrecisionZoom] = useState(4);
  const target = alignment?.beat;
  const targetSection = timeline?.segments.find((part) => part.id === target?.section);
  const frames = useFrames(player);
  const scoreDialog = scoreHost?.closest('dialog');
  const peaks = isTape ? media.audio?.peaks : undefined;
  const pyramid = useMemo(() => (peaks ? peakPyramid(peaks) : null), [peaks]);
  const state = usePlayerState(player);
  const { rate, loop, offset, status, blocked, failure } = state;
  const length =
    state.duration || Math.max(0, songLength ?? 0, timeline ? timeline.total + offset : 0);
  const sections = useMemo(
    () =>
      mediaSections(timeline, offset, length).map((section) => ({
        ...section,
        role: roles.get(section.id) ?? ('unknown' as Role),
      })),
    [timeline, offset, length, roles],
  );
  const here = useHere(frames, sections);
  const [most, setMost] = useState(() => mostHere(source));
  const [look, setLook] = useState<StageLook>(() => {
    const stored = readStage();
    // Mounting directly into Split mode (e.g. from Hidden via the sheet) opens expanded cleanly.
    if (
      isTape &&
      media.splitMode &&
      stored.audio < HEIGHTS.audio.chips &&
      mostHere(source) >= HEIGHTS.audio.chips
    ) {
      return { ...stored, audio: Math.min(mostHere(source), HEIGHTS.audio.expanded) };
    }
    return stored;
  });
  const [resizing, setResizing] = useState(false);
  const [settling, setSettling] = useState(false);
  const [prevSplitMode, setPrevSplitMode] = useState(media.splitMode);
  const [prevMost, setPrevMost] = useState(most);
  const [cutFlash, setCutFlash] = useState<{ time: number; at: number } | null>(null);
  const [splitAnnouncement, setSplitAnnouncement] = useState('');
  const [startPrompt, setStartPrompt] = useState<{
    time: number;
    label: string;
    left: string;
  } | null>(null);
  const [loopSnap, setLoopSnap] = useState<LoopSnap>('beats');
  const [loopPreview, setLoopPreview] = useState<LoopDragPreview | null>(null);
  const [precisionOpen, setPrecisionOpen] = useState(false);
  const [scoreLoopOpen, setScoreLoopOpen] = useState(false);
  const windowRef = useRef<HTMLDivElement>(null);
  const chipRowRef = useRef<HTMLDivElement>(null);
  const splitHereRef = useRef<HTMLButtonElement>(null);
  const splitToggleRef = useRef<HTMLButtonElement>(null);
  const refineButtonRef = useRef<HTMLButtonElement>(null);
  const returnChipFocusRef = useRef<'enter' | 'exit' | null>(null);

  const stageAudioGrid = useMemo<BeatGrid | null>(() => {
    const beats = media.audio?.analysis?.tempo?.beats;
    if (!beats?.length) return null;
    const meterName = media.audio?.analysis?.tempo?.meter?.meter;
    const perBar = meterName === '3/4' ? 3 : meterName === '6/8' ? 2 : 4;
    const downbeat = media.audio?.analysis?.tempo?.downbeatIndex ?? 0;
    return {
      times: Float64Array.from(beats),
      accents: Uint8Array.from(beats, (_, i) =>
        i >= downbeat && (i - downbeat) % perBar === 0 ? 1 : 0,
      ),
    };
  }, [media.audio?.analysis]);
  const loopGrid = useMemo(
    () =>
      buildLoopGrid({
        timeline,
        sections,
        roles,
        offset,
        duration: length,
        audioGrid: timeline ? null : stageAudioGrid,
      }),
    [length, offset, roles, sections, stageAudioGrid, timeline],
  );
  if ((!loop || alignment || media.splitMode) && precisionOpen) setPrecisionOpen(false);
  if ((!scoreDialog || !loop) && scoreLoopOpen) setScoreLoopOpen(false);
  if ((alignment || media.splitMode) && loopPreview) setLoopPreview(null);
  // Entering Split mode (or gaining room once the mounted stage un-sticks the header on landscape
  // phones) lifts a compact tape so Split and normal chips share the same expanded height.
  if (media.splitMode !== prevSplitMode || most !== prevMost) {
    const enteredSplit = media.splitMode && !prevSplitMode;
    const roomGrew = most > prevMost && prevMost < HEIGHTS.audio.chips;
    if (media.splitMode !== prevSplitMode) setPrevSplitMode(media.splitMode);
    if (most !== prevMost) setPrevMost(most);
    if (
      isTape &&
      media.splitMode &&
      (enteredSplit || roomGrew) &&
      look.audio < HEIGHTS.audio.chips &&
      most >= HEIGHTS.audio.chips
    ) {
      if (enteredSplit) setSettling(true);
      setLook((cur) => ({ ...cur, audio: Math.min(most, HEIGHTS.audio.expanded) }));
    }
  }
  const seams = useMemo(
    () => (isTape && split ? waveformSeams(split.chart, sections, tempo) : []),
    [isTape, sections, split, tempo],
  );
  const targetSeam = useNearestSeam(frames, seams);
  // What was chosen is kept for a screen with room for it, such as this one turned upright.
  const height = Math.min(look[source], most);
  // Suspend Split mode visuals/shortcuts when a very short viewport hides the chip bar (e.g.
  // rotating to 568×320), resuming automatically if the user rotates back to a taller view.
  const splitActive =
    !alignment && isTape && Boolean(split) && media.splitMode && height >= HEIGHTS.audio.chips;
  const { min } = HEIGHTS[source];
  const stage = useRef<HTMLElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLDivElement>(null);
  const playButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const clock = useRef<HTMLSpanElement>(null);

  const performTapSplit = useCallback(() => {
    if (!isTape || !split) return;
    const time = player.time(performance.now());
    const outcome = split.onTapSplit(time);
    setSplitAnnouncement(outcome.message);
    if (outcome.ok) {
      setCutFlash({ time: outcome.snappedTime ?? time, at: performance.now() });
      frames.schedule();
    }
  }, [frames, isTape, player, split]);

  const onSplitKey = useEffectEvent(performTapSplit);

  const performAdjustBoundary = useCallback(
    (leftSectionId: string, deltaBars: number) => {
      if (!split) return;
      const outcome = split.onAdjustBoundary(leftSectionId, deltaBars);
      if (outcome.message) setSplitAnnouncement(outcome.message);
    },
    [split],
  );

  // Keyboard shortcuts while Split mode is active: `S` splits at the playhead; `Escape` exits.
  useEffect(() => {
    if (alignment || !isTape || !split || !media.splitMode || session.leaving) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (media.sheetOpen || document.querySelector('dialog[open]')) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        if (chipRowRef.current?.contains(document.activeElement)) {
          returnChipFocusRef.current = 'exit';
        }
        media.setSplitMode(false);
        return;
      }
      if ((event.key === 's' || event.key === 'S') && splitActive && !event.repeat) {
        event.preventDefault();
        onSplitKey();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [alignment, isTape, media, session.leaving, split, splitActive]);

  const commitLoop = useCallback(
    (next: LoopSpec) => {
      player.setLoop(next, { seekIfOutside: true });
    },
    [player],
  );

  const toggleLoop = useCallback(() => {
    if (player.get().loop) {
      player.setLoop(null);
      return;
    }
    const at = player.time(performance.now());
    const inside = sectionAt(sections, at);
    if (inside) {
      player.setLoop(sectionLoop(inside, offset));
      return;
    }
    const fallback = defaultLoopAt(loopGrid, at);
    if (fallback) player.setLoop(fallback, { seekIfOutside: true });
  }, [loopGrid, offset, player, sections]);

  const onLoopShortcut = useEffectEvent((key: 'toggle' | 'start' | 'end' | 'close') => {
    if (key === 'close') {
      setPrecisionOpen(false);
      requestAnimationFrame(() => refineButtonRef.current?.focus({ preventScroll: true }));
      return;
    }
    if (status === 'error' || length <= MIN_LOOP_SECONDS) return;
    if (key === 'toggle') {
      toggleLoop();
      return;
    }
    const next = setLoopEdgeAtTime(
      player.get().loop,
      key,
      player.time(performance.now()),
      loopGrid,
      effectiveSnap(loopSnap, loopGrid),
    );
    if (next) commitLoop(next);
  });

  // DAW-familiar loop shortcuts: L toggles loop, [ sets start A, ] sets end B, Escape closes precision ruler.
  useEffect(() => {
    if (alignment || media.splitMode || session.leaving || standby) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
      if (media.sheetOpen || document.querySelector('dialog[open]')) return;
      const el = event.target as HTMLElement | null;
      if (
        el &&
        (el.tagName === 'INPUT' ||
          el.tagName === 'TEXTAREA' ||
          el.tagName === 'SELECT' ||
          el.isContentEditable)
      ) {
        return;
      }
      if (event.key === 'Escape' && precisionOpen) {
        event.preventDefault();
        onLoopShortcut('close');
      } else if (event.key === 'l' || event.key === 'L') {
        event.preventDefault();
        onLoopShortcut('toggle');
      } else if (event.key === '[') {
        event.preventDefault();
        onLoopShortcut('start');
      } else if (event.key === ']') {
        event.preventDefault();
        onLoopShortcut('end');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [alignment, media.sheetOpen, media.splitMode, precisionOpen, session.leaving, standby]);

  function keep(patch: Partial<StageLook>) {
    const next = { ...look, ...patch };
    setLook(next);
    writeStage(next);
    if (isTape && next.audio < HEIGHTS.audio.chips && media.splitMode) {
      media.setSplitMode(false);
    }
  }

  useEffect(() => {
    if (alignment) return;
    let second = -1;
    return frames.add((time) => {
      if (Math.floor(time) === second || !clock.current) return;
      second = Math.floor(time);
      clock.current.textContent = formatElapsed(second);
    });
  }, [frames, alignment]);

  useLayoutEffect(() => {
    const measure = () => setMost(mostHere(source, stage.current!));
    measure();
    const observer = new ResizeObserver(measure);
    for (const element of document.querySelectorAll('.sheet-head, .pill-dock-stage'))
      observer.observe(element);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [source]);

  // It opens and closes in step with the chart below it. Beside the chart it slides in and out,
  // and the page, its header and the dock make way on the same clock.
  const { from, leaving } = session;
  const cut = useRef<{
    stage: Keyframe;
    inset: string;
    head: string;
    body: string;
    carried: string;
  }>(null);
  const slide = useEffectEvent((closing: boolean) => {
    const element = stage.current!;
    // How the header sits is only known once the stage is above it, which is after `most` was.
    if (!closing) {
      const measuredMost = mostHere(source, element);
      const openingHeight =
        isTape &&
        media.splitMode &&
        look.audio < HEIGHTS.audio.chips &&
        measuredMost >= HEIGHTS.audio.chips
          ? Math.min(measuredMost, HEIGHTS.audio.expanded)
          : Math.min(look[source], measuredMost);
      draw(openingHeight);
    }
    const shell = element.closest('.app-shell')!;
    // The stylesheet gives this only where a video stands beside the chart.
    const hasSide = getComputedStyle(shell).getPropertyValue('--video-inset') !== '';
    const beside = hasSide && !isTape;
    const glides = hasSide && (beside || (!closing && from === 'youtube'));
    // Taking another recording's place, it only has something to move there.
    if (!closing && !cut.current && from && (from === source || !glides)) return;
    // Vertical open/close animates GPU-composited `translate` on the stage, header and chart below
    // so the browser never reflows the document or YouTube iframe mid-slide.
    const notch = parseFloat(getComputedStyle(element).paddingTop) || 0;
    const travel = Math.max(0, element.offsetHeight - notch);
    const awayY = `0px ${-travel}px`;
    const away = beside ? { opacity: 0 } : { translate: awayY };
    const here = beside ? { opacity: 1 } : { translate: '0px 0px' };
    const inset = 'var(--video-inset)';
    // A header that scrolls away under a recording, and has, leaves or returns with it.
    const page = element.parentElement!;
    const head = page.querySelector<HTMLElement>('.sheet-head')!;
    const followers = beside
      ? []
      : ([...page.children].filter(
          (child) =>
            child instanceof HTMLElement &&
            child !== element &&
            child !== head &&
            child.tagName !== 'DIALOG' &&
            getComputedStyle(child).position !== 'fixed',
        ) as HTMLElement[]);
    const passed = Math.max(0, -page.getBoundingClientRect().top);
    const carries =
      passed > 0 &&
      head.offsetHeight > 0 &&
      getComputedStyle(head).position === 'relative' &&
      (closing || !from || cut.current !== null);
    const gone = `0px ${-Math.min(passed, head.offsetHeight)}px`;
    // Behind an open sheet nothing sticks, so there it is held in place as the sheet does it.
    const hold = (by: number) => {
      const { dataset, style } = document.documentElement;
      if (carries && dataset.scrollLocked) style.setProperty('--sheet-head-lock-y', `${by}px`);
    };
    const headOpen = carries ? gone : '0px 0px';
    const headClosed = beside ? '0px 0px' : awayY;
    // Turned back part-way, it carries on from where it had got to.
    const start = cut.current ?? {
      stage: closing ? here : away,
      inset: closing === beside ? inset : '0px',
      head: closing ? headOpen : headClosed,
      body: closing ? '0px 0px' : awayY,
      carried: closing ? '0px' : `${head.offsetHeight}px`,
    };
    cut.current = null;
    const timing = { duration: 340, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' };
    const fill: FillMode = closing ? 'forwards' : 'none';
    element.dataset.sliding = '';
    const motion = element.animate([start.stage, closing ? away : here], { ...timing, fill });
    if (glides) element.dataset.gliding = '';
    const glide = glides
      ? shell.animate(
          { '--beside-video': [start.inset, beside && !closing ? inset : '0px'] },
          timing,
        )
      : null;
    if (carries) element.dataset.carrying = 'true';
    hold(passed);
    const headMotion =
      carries || !beside
        ? head.animate(
            { translate: [start.head, closing ? headClosed : headOpen] },
            { ...timing, fill },
          )
        : null;
    const bodyMotions = followers.map((child) =>
      child.animate({ translate: [start.body, closing ? awayY : '0px 0px'] }, { ...timing, fill }),
    );
    // On a scrolled Cut page the sticky section must follow the returning song header,
    // including when a landscape video slides sideways instead of moving the page down.
    if (carries && page.hasAttribute('data-cut-page'))
      bodyMotions.push(
        page.animate(
          { '--cut-carried-head': [start.carried, closing ? `${head.offsetHeight}px` : '0px'] },
          { ...timing, fill },
        ),
      );
    const readTranslate = (el: Element) => {
      const value = getComputedStyle(el).translate;
      return !value || value === 'none' ? '0px 0px' : value;
    };
    const rest = () => {
      delete element.dataset.sliding;
      delete element.dataset.gliding;
      delete element.dataset.carrying;
    };
    motion.onfinish = () => {
      // Commit the resting inset before `data-gliding` leaves, or a late frame can launch a CSS
      // width transition on the dock after its position has already landed.
      if (glides) {
        glide?.cancel();
        void shell.getBoundingClientRect();
      }
      if (closing) {
        // On a notched phone the header regains its top safe-area padding in the exact frame the
        // stage unmounts and transforms clear; skip its CSS height transition for that frame.
        if (!beside && notch > 0) {
          head.style.transition = 'none';
          requestAnimationFrame(() => {
            head.style.transition = '';
          });
        }
        media.hidden();
        return;
      }
      rest();
      hold(0);
    };
    return () => {
      if (motion.playState === 'running') {
        cut.current = {
          stage: beside
            ? { opacity: getComputedStyle(element).opacity }
            : { translate: readTranslate(element) },
          inset: getComputedStyle(shell).getPropertyValue('--beside-video'),
          head: headMotion ? readTranslate(head) : start.head,
          body: followers[0] ? readTranslate(followers[0]) : start.body,
          carried: getComputedStyle(page).getPropertyValue('--cut-carried-head'),
        };
      }
      motion.cancel();
      glide?.cancel();
      headMotion?.cancel();
      for (const anim of bodyMotions) anim.cancel();
      rest();
    };
  });
  const closed = useEffectEvent(() => media.hidden());
  useLayoutEffect(() => {
    if (!prefersReducedMotion()) return slide(leaving);
    if (leaving) closed();
  }, [from, leaving]);
  // Brought back from the keyboard (or attached from the header), it takes focus once unblocked.
  const { sheetOpen, takeFocus } = media;
  useLayoutEffect(() => {
    if (!leaving && !sheetOpen && takeFocus('stage')) {
      const target = playButton.current?.disabled ? closeButton.current : playButton.current;
      target?.focus({ preventScroll: true });
    }
  }, [leaving, sheetOpen, takeFocus]);

  // The song's header sticks under the stage, whatever height that is just now.
  function measureStage() {
    const element = stage.current;
    const page = element?.parentElement;
    if (!element || !page) return;
    page.style.setProperty('--reference-stage', `${element.getBoundingClientRect().height}px`);
  }
  useLayoutEffect(() => {
    const element = stage.current!;
    const page = element.parentElement!;
    measureStage();
    const observer = new ResizeObserver(measureStage);
    observer.observe(element);
    return () => {
      observer.disconnect();
      page.style.removeProperty('--reference-stage');
    };
  }, []);
  useLayoutEffect(() => {
    measureStage();
  }, [height, source, alignment, loop, precisionOpen, loopPreview?.zoomed]);

  // A loop follows its section or bar anchors when the chart around it is edited, and clears if deleted.
  const loopKey = loop ? `${loop.id}:${loop.bounds ? JSON.stringify(loop.bounds) : ''}` : null;
  useEffect(() => {
    if (!loopKey) return;
    const now = player.get().loop;
    if (!now) return;
    const resolved = resolveLoop(now, timeline, loopGrid);
    if (!resolved) {
      player.setLoop(null);
    } else if (
      Math.abs(now.start - resolved.start) > 1e-4 ||
      Math.abs(now.end - resolved.end) > 1e-4 ||
      now.label !== resolved.label ||
      now.id !== resolved.id
    ) {
      player.setLoop(resolved);
    }
  }, [loopGrid, loopKey, player, timeline]);

  const grab = useRef<{ id: number; y: number; from: number; to: number; moved: boolean }>(null);
  /** Straight onto the page, for a drag. */
  function draw(to: number) {
    for (const [name, value] of Object.entries(paneStyle(to)))
      pane.current!.style.setProperty(name, value);
    handle.current!.setAttribute('aria-valuenow', String(Math.round(to)));
    measureStage();
  }
  function toggleHeight() {
    setSettling(true);
    keep({ [source]: nextHeight(source, height, most) });
  }
  function letGo(event: PointerEvent<HTMLElement>, keepIt: boolean) {
    const held = grab.current;
    if (!held || held.id !== event.pointerId) return;
    grab.current = null;
    setResizing(false);
    if (!held.moved) {
      if (keepIt) toggleHeight();
      return;
    }
    const to = settle(source, held.to);
    if (to !== held.to) setSettling(true);
    draw(to);
    if (to !== height) keep({ [source]: to });
  }

  const running = status === 'playing' || status === 'waiting' || player.running();
  const analysis = media.audio?.analysis ?? null;
  const promptEligible =
    splitActive &&
    !running &&
    status !== 'loading' &&
    status !== 'error' &&
    !failure &&
    !blocked &&
    !media.analysing;

  // Clear immediately when leaving paused Split mode so pausing far away never flashes a stale pill.
  if (!promptEligible && startPrompt !== null) setStartPrompt(null);

  useEffect(() => {
    if (!promptEligible) return;
    let lastKey: string | null = null;
    return frames.add((time) => {
      if (player.clock.scrubbing() || !isNearFirstBoundary(time, offset, seams, length, analysis)) {
        if (lastKey !== '') {
          lastKey = '';
          setStartPrompt(null);
        }
        return;
      }
      const snapped = tidyOffset(time);
      const label = preciseTime(snapped);
      let left = '50%';
      if (prefersReducedMotion()) {
        const w = windowRef.current?.clientWidth ?? 0;
        if (w > 0) {
          const pxPerSec = PIXELS_PER_SECOND * look.zoom;
          const mid = tapeMiddle(time, w, pxPerSec, true);
          const rawX = (time - mid) * pxPerSec + w / 2;
          const clamped = w > 240 ? clamp(rawX, 118, w - 118) : w / 2;
          left = `${Math.round(clamped)}px`;
        }
      }
      const key = `${snapped.toFixed(2)}|${left}`;
      if (key !== lastKey) {
        lastKey = key;
        setStartPrompt({ time: snapped, label, left });
      }
    });
  }, [analysis, frames, length, look.zoom, offset, player, promptEligible, seams]);
  const looped = loop ?? here;
  const canLoop = Boolean(looped) || (status !== 'error' && length > MIN_LOOP_SECONDS);
  // The section's name is on the stage already, and here would push the other controls about.
  const loopLabel = looped ? `Loop ${looped.label}` : 'Loop section';
  const play = (editor = false) => (
    <button
      ref={editor ? undefined : playButton}
      type="button"
      className={styles.play}
      aria-label={running ? 'Pause the recording' : 'Play the recording'}
      aria-busy={status === 'waiting' || (status === 'loading' && player.running()) || undefined}
      disabled={status === 'error'}
      onClick={player.toggle}
    >
      {running ? (
        <Pause size={18} aria-hidden="true" />
      ) : (
        <Play size={18} fill="currentColor" aria-hidden="true" />
      )}
    </button>
  );
  const close = (
    <button
      ref={closeButton}
      type="button"
      className={styles.close}
      aria-label={isTape ? 'Hide reference audio' : 'Hide YouTube video'}
      onClick={() => {
        if (stage.current!.contains(document.activeElement)) media.sendFocus('restore');
        media.hide();
      }}
    >
      <X size={16} aria-hidden="true" />
    </button>
  );
  const readouts = (
    <>
      <span ref={clock} className={styles.time}>
        0:00
      </span>
      <span className={styles.here}>{here?.label}</span>
    </>
  );
  const activeLeftBars =
    targetSeam && split
      ? sectionBars(split.chart.content.sections.find((s) => s.id === targetSeam.leftId)!)
      : null;
  const activeRightBars =
    targetSeam && split
      ? sectionBars(split.chart.content.sections.find((s) => s.id === targetSeam.rightId)!)
      : null;
  const seamPair = targetSeam ? `${targetSeam.leftLabel} and ${targetSeam.rightLabel}` : '';

  useLayoutEffect(() => {
    const move = returnChipFocusRef.current;
    returnChipFocusRef.current = null;
    if (move === 'enter' && media.splitMode) {
      splitHereRef.current?.focus({ preventScroll: true });
    } else if (move === 'exit' && !media.splitMode) {
      splitToggleRef.current?.focus({ preventScroll: true });
    }
  }, [media.splitMode]);

  const restart = (
    <button
      type="button"
      className={`${styles.chip} ${styles.iconOnly} ${styles.restart}`}
      aria-label="Restart from bar 1"
      title="Restart from bar 1"
      disabled={status === 'error'}
      onClick={() => player.clock.seekSong(0)}
    >
      <SkipBack size={15} aria-hidden="true" />
    </button>
  );
  const skip = <SkipButtons player={player} disabled={status === 'error'} />;
  const splitChips = split && (
    <>
      <button
        ref={splitHereRef}
        type="button"
        className={`${styles.chip} ${styles.chipPrimary}`}
        aria-label={here ? `Split here in ${here.label}` : 'Split here'}
        onClick={performTapSplit}
      >
        <Scissors size={13} aria-hidden="true" />
        <span>
          Split<span className={styles.splitSuffix}> here</span>
        </span>
      </button>
      {restart}
      {skip}
      <span className={styles.boundaryAdjust} role="group" aria-label="Adjust boundary">
        <button
          type="button"
          className={styles.chip}
          title={seamPair ? `Move boundary between ${seamPair} 1 bar earlier` : undefined}
          aria-label={
            seamPair
              ? `Move boundary between ${seamPair} 1 bar earlier`
              : 'Move boundary 1 bar earlier'
          }
          disabled={!targetSeam || (activeLeftBars !== null && activeLeftBars <= 1)}
          onClick={() => targetSeam && performAdjustBoundary(targetSeam.leftId, -1)}
        >
          −1
        </button>
        <button
          type="button"
          className={styles.chip}
          title={seamPair ? `Move boundary between ${seamPair} 1 bar later` : undefined}
          aria-label={
            seamPair ? `Move boundary between ${seamPair} 1 bar later` : 'Move boundary 1 bar later'
          }
          disabled={!targetSeam || (activeRightBars !== null && activeRightBars <= 1)}
          onClick={() => targetSeam && performAdjustBoundary(targetSeam.leftId, 1)}
        >
          +1
        </button>
      </span>
      <button
        type="button"
        className={styles.chip}
        title={seamPair ? `Merge ${seamPair}` : undefined}
        aria-label={seamPair ? `Merge ${seamPair}` : 'Merge'}
        disabled={!targetSeam}
        onClick={() => {
          if (!targetSeam) return;
          split.onMergeSection(targetSeam.leftId);
        }}
      >
        Merge
      </button>
      <button
        type="button"
        className={`${styles.chip} ${styles.iconOnly}`}
        aria-label="Undo"
        title="Undo"
        disabled={!split.canUndo}
        onClick={split.onUndo}
      >
        <Undo2 size={15} aria-hidden="true" />
      </button>
      <button
        type="button"
        className={styles.chip}
        onClick={() => {
          if (chipRowRef.current?.contains(document.activeElement)) {
            returnChipFocusRef.current = 'exit';
          }
          media.setSplitMode(false);
        }}
      >
        Done
      </button>
    </>
  );

  const chips = (
    <>
      {restart}
      {skip}
      <button
        type="button"
        className={styles.chip}
        aria-label={loopLabel}
        title={`${loopLabel} (L)`}
        aria-pressed={loop !== null}
        disabled={!canLoop}
        onClick={toggleLoop}
      >
        <Repeat size={13} aria-hidden="true" />
        <span className={styles.loopLabel}>Loop</span>
      </button>
      {isTape && split && (
        <button
          ref={splitToggleRef}
          type="button"
          className={styles.chip}
          aria-label="Split sections"
          aria-pressed={media.splitMode}
          onClick={() => {
            const next = !media.splitMode;
            if (chipRowRef.current?.contains(document.activeElement)) {
              returnChipFocusRef.current = next ? 'enter' : 'exit';
            }
            media.setSplitMode(next);
          }}
        >
          <Scissors size={13} aria-hidden="true" />
          Split
        </button>
      )}
      <SpeedScrub player={player} rate={rate} />
      {isTape && (
        <button
          type="button"
          className={`${styles.chip} ${styles.zoom}`}
          onClick={() => keep({ zoom: ZOOMS[(ZOOMS.indexOf(look.zoom) + 1) % ZOOMS.length] })}
        >
          Zoom {look.zoom}×
        </button>
      )}
      <button
        type="button"
        className={`${styles.chip} ${styles.iconOnly}`}
        aria-label="Reference settings"
        aria-haspopup="dialog"
        onClick={media.openSheet}
      >
        <SlidersHorizontal size={14} aria-hidden="true" />
      </button>
    </>
  );

  const handleNode = (
    <div
      ref={handle}
      className={styles.handle}
      role="separator"
      tabIndex={0}
      aria-orientation="horizontal"
      aria-label={isTape ? 'Waveform height' : 'Video height'}
      aria-valuemin={min}
      aria-valuemax={most}
      aria-valuenow={Math.round(height)}
      onMouseDown={selectNothing}
      onPointerDown={(event) => {
        if (event.button !== 0 || grab.current) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        grab.current = {
          id: event.pointerId,
          y: event.clientY,
          from: height,
          to: height,
          moved: false,
        };
        setSettling(false);
      }}
      onPointerMove={(event) => {
        const held = grab.current;
        if (!held || held.id !== event.pointerId) return;
        const by = event.clientY - held.y;
        if (!held.moved && Math.abs(by) < TAP) return;
        if (!held.moved) setResizing(true);
        held.moved = true;
        held.to = clamp(held.from + by, min, most);
        draw(held.to);
      }}
      onPointerUp={(event) => letGo(event, true)}
      onPointerCancel={(event) => letGo(event, false)}
      onKeyDown={(event) => {
        const by = { ArrowUp: -16, ArrowDown: 16, Home: -Infinity, End: Infinity }[event.key];
        if (by !== undefined) {
          const to = Math.min(most, settle(source, clamp(height + by, min, most), by));
          setSettling(true);
          if (to !== height) keep({ [source]: to });
        } else if (event.key === 'Enter' || event.key === ' ') toggleHeight();
        else return;
        event.preventDefault();
      }}
    />
  );

  // Keep a single visible iframe. Detaching holds the position until the new host is ready.
  const video = <Video session={session} title={title} resizing={resizing} />;
  return (
    <section
      ref={stage}
      className={styles.stage}
      aria-label={isTape ? 'Reference audio' : 'Reference video'}
      data-reference-stage
      data-aligning={alignment ? '' : undefined}
      onKeyDown={
        alignment
          ? (event) => {
              if ((event.target as Element).closest('dialog')) return;
              event.stopPropagation();
              if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
                if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey)
                  return;
                event.preventDefault();
                player.step((event.key === 'ArrowRight' ? 1 : -1) * (event.shiftKey ? 10 : 1));
              }
              if (event.key === 'Escape') {
                event.preventDefault();
                media.finishAlignment(false);
              }
            }
          : undefined
      }
      data-sticky-lock
      data-source={source}
      data-loop-picker={(precisionOpen && !loopPreview?.zoomed) || undefined}
      data-standby={standby || undefined}
      data-leaving={leaving || undefined}
      data-settling={settling || undefined}
      onTransitionEnd={() => setSettling(false)}
    >
      {scoreHost &&
        createPortal(
          <ScoreTransport
            player={player}
            frames={frames}
            length={length}
            sections={sections}
            timeline={timeline}
            loop={loop}
            loopPreview={loopPreview}
            loopGrid={loopGrid}
            loopSnap={loopSnap}
            loopOpen={scoreLoopOpen}
            scoreDialog={scoreDialog ?? null}
            onSnapChange={setLoopSnap}
            onLoopPreview={setLoopPreview}
            onLoopCommit={commitLoop}
            onLoopToggleButton={() => {
              if (!player.get().loop) {
                toggleLoop();
                setScoreLoopOpen(true);
              } else {
                setScoreLoopOpen((open) => !open);
              }
            }}
            onLoopOff={() => {
              player.setLoop(null);
              setScoreLoopOpen(false);
            }}
            onLoopClose={() => setScoreLoopOpen(false)}
            here={here}
            buttons={
              <>
                {restart}
                {play(true)}
                {skip}
              </>
            }
            video={!isTape}
            transport={scoreTransport}
            waveform={
              pyramid && (
                <Tape
                  player={player}
                  frames={frames}
                  media={media}
                  pyramid={pyramid}
                  length={length}
                  sections={sections}
                  timeline={timeline}
                  tempo={tempo}
                  zoom={1}
                  splitActive={false}
                  seams={[]}
                  cutFlash={null}
                  loopPreview={loopPreview}
                  loopGrid={loopGrid}
                  loopSnap={loopSnap}
                  onLoopPreview={setLoopPreview}
                  onLoopCommit={commitLoop}
                />
              )
            }
          />,
          scoreHost,
        )}
      <div className={styles.inner}>
        {alignment && (
          <div className={styles.target}>
            <button
              type="button"
              aria-label={alignment.pick ? 'Cancel timestamp pick' : 'Cancel sync'}
              className={styles.close}
              onClick={() => media.finishAlignment(false)}
            >
              <X size={20} />
            </button>
            <h2>
              {alignment.pick ? (
                <span className={styles.pickLabel}>{alignment.pick.label}</span>
              ) : (
                <>
                  {targetSection && (
                    <span className={styles.tone} data-role={roles.get(targetSection.id)}>
                      {targetSection.label}
                    </span>
                  )}
                  <span>
                    Bar {target?.bar ?? 1} · Beat {target?.beat ?? 1}
                  </span>
                </>
              )}
            </h2>
          </div>
        )}
        <Rail
          player={player}
          frames={frames}
          length={length}
          sections={sections}
          timeline={timeline}
          loop={loop}
          loopPreview={loopPreview}
          loopGrid={loopGrid}
          loopSnap={loopSnap}
          loopEditable={!alignment && !splitActive}
          onLoopPreview={setLoopPreview}
          onLoopCommit={commitLoop}
          tape={isTape}
          stopOnDrag={splitActive}
          aligning={!!alignment}
        />
        <div ref={pane} className={styles.pane} style={paneStyle(height) as CSSProperties}>
          {isTape ? (
            <>
              <div ref={windowRef} className={styles.window}>
                <Tape
                  player={player}
                  frames={frames}
                  media={media}
                  pyramid={pyramid}
                  length={length}
                  sections={sections}
                  timeline={timeline}
                  tempo={tempo}
                  zoom={alignment ? precisionZoom : look.zoom}
                  split={split}
                  splitActive={splitActive}
                  seams={seams}
                  cutFlash={cutFlash}
                  startPromptLeft={promptEligible && startPrompt ? startPrompt.left : null}
                  onAdjustBoundary={performAdjustBoundary}
                  loopPreview={loopPreview}
                  loopGrid={loopGrid}
                  loopSnap={loopSnap}
                  onLoopPreview={setLoopPreview}
                  onLoopCommit={commitLoop}
                />
                {!alignment && (
                  <>
                    {play()}
                    {readouts}
                    {close}
                  </>
                )}
                {!alignment && promptEligible && startPrompt && (
                  <button
                    type="button"
                    className={styles.startPrompt}
                    style={{ '--needle-x': startPrompt.left } as CSSProperties}
                    aria-label={`Set song start (bar 1) to ${startPrompt.label}`}
                    onMouseDown={(event) => event.stopPropagation()}
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={() => {
                      media.setBeat(null, startPrompt.time);
                      setSplitAnnouncement(`Bar 1 set to ${startPrompt.label}`);
                    }}
                  >
                    Set start · {startPrompt.label}
                  </button>
                )}
                <span className="sr-only" role="status" aria-live="polite">
                  {splitAnnouncement}
                </span>
                {failure ? (
                  <p className={styles.note} role="alert">
                    {failure.message}
                  </p>
                ) : blocked ? (
                  <p className={styles.note} role="status">
                    Your browser stopped it. Press Play again.
                  </p>
                ) : media.analysing ? (
                  <p className={styles.note} role="status">
                    Drawing the waveform…
                  </p>
                ) : null}
              </div>
              {!alignment && (
                <div className={styles.chips} inert={height < HEIGHTS.audio.chips}>
                  <div ref={chipRowRef} className={styles.chipRow}>
                    {media.splitMode && splitChips ? splitChips : chips}
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              {scoreDialog
                ? createPortal(<div className={styles.scoreVideo}>{video}</div>, scoreDialog)
                : video}
              {!alignment && (
                <div className={styles.controls}>
                  {play()}
                  <span className={styles.place}>{readouts}</span>
                  {chips}
                  {close}
                </div>
              )}
              {!alignment && blocked && (
                <p className={styles.blocked} role="status">
                  Press play on the video to start it.
                </p>
              )}
            </>
          )}
        </div>
        {!alignment &&
          !splitActive &&
          ((loop && (!isTape || height >= HEIGHTS.audio.chips)) || loopPreview?.zoomed) && (
            <div
              className={styles.loopDock}
              data-loop-dock
              data-precision={precisionOpen || loopPreview?.zoomed || undefined}
            >
              {loop && (!isTape || height >= HEIGHTS.audio.chips) && (
                <LoopStrip
                  player={player}
                  loop={loop}
                  preview={loopPreview}
                  grid={loopGrid}
                  snap={loopSnap}
                  precisionOpen={precisionOpen}
                  onTogglePrecision={() => setPrecisionOpen((open) => !open)}
                  onCommit={commitLoop}
                  refineButtonRef={refineButtonRef}
                />
              )}
              {(precisionOpen || loopPreview?.zoomed) && (
                <LoopPrecisionPanel
                  player={player}
                  frames={frames}
                  loop={loop}
                  preview={loopPreview}
                  grid={loopGrid}
                  snap={loopSnap}
                  pinned={precisionOpen}
                  onSnapChange={setLoopSnap}
                  onPreview={setLoopPreview}
                  onCommit={commitLoop}
                  onClose={() => {
                    setPrecisionOpen(false);
                    requestAnimationFrame(() =>
                      refineButtonRef.current?.focus({ preventScroll: true }),
                    );
                  }}
                />
              )}
            </div>
          )}
        {alignment ? (
          <PrecisionControls
            frames={frames}
            media={media}
            player={player}
            zoom={precisionZoom}
            onZoom={setPrecisionZoom}
          />
        ) : (
          handleNode
        )}
      </div>
    </section>
  );
}
