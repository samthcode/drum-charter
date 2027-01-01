import type { DrumCue } from './analysis';
import { displayGain, levelBetween, levelFor, type Peaks } from './peaks';
import { firstFrom, type BeatGrid, type MediaSection, type Range } from './sync';
import type { WaveformSeam } from './tap-split';

export type TapeColours = {
  ink: string;
  muted: string;
  ground: string;
  accent?: string;
  /** By section ID. */
  sections: ReadonlyMap<string, string>;
};

export type DragSeamPreview = {
  leftId: string;
  originalTime: number;
  previewTime: number;
  label: string;
};

export type DragLoopEdgePreview = {
  edge: 'start' | 'end';
  time: number;
  label: string;
};

export type CutFlash = {
  time: number;
  /** 0 (just cut) to 1 (faded out). */
  progress: number;
};

export type TapeView = {
  /** In CSS pixels; `ratio` is the screen's pixels to each. */
  width: number;
  height: number;
  ratio: number;
  pixelsPerSecond: number;
  /** The moment at the middle of the tape, and the one under the needle. */
  middle: number;
  time: number;
  /** Live playback crossing a stationary, locked sync point. */
  playback?: number;
  duration: number;
  offset: number;
  pyramid: readonly Peaks[] | null;
  sections: readonly MediaSection[];
  grid: BeatGrid | null;
  /** Optional audio-detected beat grid shown subtly when the chart has no BPM yet. */
  audioGrid?: BeatGrid | null;
  /** Optional drummer cues (lifts, drops, stops, fills) drawn as subtle top-edge ticks. */
  cues?: readonly DrumCue[];
  /** Adjustable seams for Split mode. */
  seams?: readonly WaveformSeam[];
  /** Currently targeted seam for −1 / +1 / Merge controls in Split mode. */
  activeSeamLeftId?: string | null;
  /** Whether live Tap-to-Split mode is active on the stage. */
  splitMode?: boolean;
  /** A recording being aligned has a sight at each end of the needle. */
  placing?: boolean;
  /** Snapped bar boundary where tapping Split here will cut right now. */
  splitTargetTime?: number | null;
  /** Live seam drag preview in Split mode. */
  dragSeam?: DragSeamPreview | null;
  /** Live loop-edge drag preview when dragging A/B handles directly on the waveform. */
  dragLoopEdge?: DragLoopEdgePreview | null;
  /** Brief cut confirmation pulse (omitted under reduced motion). */
  cutFlash?: CutFlash | null;
  /** Horizontal CSS-pixel band covered by the inline Set-start pill (avoid drawing section labels under it). */
  promptBand?: { left: number; right: number } | null;
  loop: Range | null;
  colours: TapeColours;
  /** Room to name the sections to come. */
  roomy: boolean;
};

/** One bar of the waveform and the space after it. */
const PITCH = 3;
const BAR = 2;
/** Beats closer than this are left out, then bars. */
const CLOSEST_BEATS = 7;

export const PIXELS_PER_SECOND = 36;
export const ZOOMS = [0.25, 0.5, 1, 2, 4] as const;

const gains = new WeakMap<Peaks, number>();
function gainOf(peaks: Peaks) {
  const known = gains.get(peaks);
  if (known !== undefined) return known;
  const gain = displayGain(peaks);
  gains.set(peaks, gain);
  return gain;
}

/**
 * The moment to hold at the middle. The tape runs under a fixed needle; with reduced motion it
 * stays still while the needle crosses it, and turns like a page.
 */
export function tapeMiddle(time: number, width: number, pixelsPerSecond: number, still: boolean) {
  if (!still) return time;
  const page = (width * 0.7) / pixelsPerSecond;
  return page > 0 ? (Math.floor(time / page) + 0.5) * page : time;
}

/**
 * Draws one frame. Every x is worked out from the time and left unrounded, so the tape moves by
 * the fraction of a pixel each frame is due, and each bar always covers the same stretch of the
 * recording, so its height never flickers as it passes.
 */
export function drawTape(ctx: CanvasRenderingContext2D, view: TapeView) {
  const { width, height, ratio, pixelsPerSecond, middle, duration, colours } = view;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const centre = width / 2;
  const x = (time: number) => (time - middle) * pixelsPerSecond + centre;
  const from = Math.max(0, middle - centre / pixelsPerSecond);
  const to = Math.min(duration || Infinity, middle + centre / pixelsPerSecond);
  const shown = view.sections.filter((section) => section.end > from && section.start < to);
  const colourOf = (id: string) => colours.sections.get(id) ?? colours.muted;

  for (const section of shown) {
    ctx.fillStyle = colourOf(section.id);
    const left = Math.max(-1, x(section.start));
    const right = Math.min(width + 1, x(section.end));
    ctx.globalAlpha = 0.1;
    ctx.fillRect(left, 0, right - left, height);
  }

  if (view.grid) drawBeats(ctx, view, view.grid, view.offset, 1, x, from, to);
  else if (view.audioGrid) drawBeats(ctx, view, view.audioGrid, 0, 0.55, x, from, to);

  if (view.pyramid) drawWave(ctx, view, x, from, to, shown, colourOf);
  else {
    ctx.globalAlpha = 0.3;
    ctx.fillStyle = colours.muted;
    ctx.fillRect(x(from), height / 2 - 0.5, x(to) - x(from), 1);
  }

  if (view.cues?.length && (view.roomy || view.splitMode)) {
    drawCues(ctx, view.cues, x, from, to, colours);
  }

  ctx.font = '600 10px Inter, ui-sans-serif, system-ui, sans-serif';
  ctx.textBaseline = 'top';
  for (const section of shown) {
    if (view.placing || section.start <= from) continue;
    const at = x(section.start);
    const draggingThis =
      view.dragSeam && Math.abs(view.dragSeam.originalTime - section.start) < 0.05;
    ctx.globalAlpha = draggingThis ? 0.28 : view.splitMode ? 0.9 : 0.75;
    ctx.strokeStyle = colourOf(section.id);
    ctx.lineWidth = view.splitMode ? 1.5 : 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(at, 0);
    ctx.lineTo(at, height);
    ctx.stroke();
    ctx.setLineDash([]);
    if (view.roomy && section.start > view.time) {
      const labelLeft = at + 6;
      const labelRight = labelLeft + ctx.measureText(section.label).width;
      const blockedByPrompt =
        view.promptBand != null &&
        labelRight > view.promptBand.left &&
        labelLeft < view.promptBand.right;
      if (!blockedByPrompt && labelRight <= x(section.end) - 4) {
        ctx.globalAlpha = 0.9;
        ctx.fillStyle = colourOf(section.id);
        ctx.fillText(section.label, labelLeft, 24);
      }
    }
  }

  // Draggable seam handles in Split mode (anchored near the bottom edge so they never collide with
  // the top `.time` / `.here` overlays, and using neutral ink so they never clash with Chorus purple).
  if (view.splitMode && view.roomy && view.seams?.length) {
    for (const seam of view.seams) {
      if (seam.time < from || seam.time > to) continue;
      const dragging = view.dragSeam?.leftId === seam.leftId;
      const active = view.dragSeam ? dragging : view.activeSeamLeftId === seam.leftId;
      const at = x(dragging ? view.dragSeam!.previewTime : seam.time);
      if (active) {
        ctx.globalAlpha = dragging ? 0.95 : 0.72;
        ctx.strokeStyle = colours.ink;
        ctx.lineWidth = dragging ? 2 : 1.75;
        ctx.beginPath();
        ctx.moveTo(at, 0);
        ctx.lineTo(at, height - 14);
        ctx.stroke();
      }
      // Compact vertical grip handle along the bottom edge, clear of top labels.
      ctx.globalAlpha = dragging ? 1 : active ? 0.95 : 0.45;
      ctx.fillStyle = active ? colours.ink : colours.muted;
      ctx.beginPath();
      ctx.roundRect(at - 3, height - 14, 6, 12, 3);
      ctx.fill();
      if (dragging) {
        // Live bar-count badge beside the dragged seam, keeping Play (left) and Hide × (right)
        // buttons plus the centre needle completely clear.
        const label = view.dragSeam!.label;
        const pad = 5;
        const tw = ctx.measureText(label).width;
        const boxW = tw + pad * 2;
        const edgeGuard = Math.min(56, width * 0.25);
        const minX = edgeGuard;
        const maxX = Math.max(minX, width - edgeGuard - boxW);
        const rightX = at + 8;
        const leftX = at - 8 - boxW;
        const crossesRight = rightX < centre + 2 && rightX + boxW > centre - 2;
        const fitsRight = rightX <= maxX && rightX >= minX;
        const fitsLeft = leftX >= minX && leftX <= maxX;
        const bx =
          fitsRight && !crossesRight
            ? rightX
            : fitsLeft
              ? leftX
              : Math.min(maxX, Math.max(minX, rightX));
        const by = Math.max(20, Math.round(height / 2 - 8));
        ctx.globalAlpha = 0.92;
        ctx.fillStyle = colours.ground;
        ctx.beginPath();
        ctx.roundRect(bx, by, boxW, 16, 4);
        ctx.fill();
        ctx.fillStyle = colours.ink;
        ctx.fillText(label, bx + pad, by + 3);
      }
    }
  }

  // Snapped cut-target preview tick in Split mode.
  if (
    view.splitMode &&
    view.splitTargetTime != null &&
    view.splitTargetTime >= from &&
    view.splitTargetTime <= to
  ) {
    const at = x(view.splitTargetTime);
    ctx.globalAlpha = 0.8;
    ctx.fillStyle = colours.accent ?? colours.ink;
    ctx.fillRect(at - 1, height - 12, 2, 12);
    ctx.beginPath();
    ctx.moveTo(at - 4, height);
    ctx.lineTo(at + 4, height);
    ctx.lineTo(at, height - 5);
    ctx.closePath();
    ctx.fill();
  }

  // Brief cut confirmation pulse in neutral ink (60fps, zero timers, never clashes with Chorus purple).
  if (view.cutFlash && view.cutFlash.time >= from && view.cutFlash.time <= to) {
    const fade = Math.max(0, 1 - view.cutFlash.progress);
    const at = x(view.cutFlash.time);
    ctx.globalAlpha = fade * 0.85;
    ctx.fillStyle = colours.ink;
    ctx.fillRect(at - 1, 0, 2, height);
  }

  if (view.loop) {
    ctx.globalAlpha = 0.62;
    ctx.fillStyle = colours.ground;
    const start = x(view.loop.start);
    const end = x(view.loop.end);
    if (start > 0) ctx.fillRect(0, 0, Math.min(width, start), height);
    if (end < width) ctx.fillRect(Math.max(0, end), 0, width, height);

    // Crisp A/B loop boundary lines and bottom grips on the waveform when not in Split/Align mode.
    if (!view.splitMode && !view.placing) {
      for (const [edge, ex, tag] of [
        ['start', start, 'A'],
        ['end', end, 'B'],
      ] as const) {
        if (ex < -16 || ex > width + 16) continue;
        const dragging = view.dragLoopEdge?.edge === edge;
        const lineCol = dragging ? (colours.accent ?? colours.ink) : colours.ink;
        ctx.globalAlpha = dragging ? 1 : 0.82;
        ctx.fillStyle = lineCol;
        ctx.fillRect(Math.round(ex) - 0.75, 0, dragging ? 2 : 1.5, height);
        // Compact bottom-edge grip tab clear of top .time / .here overlays.
        const pillW = view.roomy ? 16 : 6;
        const pillH = view.roomy ? 15 : 10;
        const pillX = view.roomy ? (edge === 'start' ? ex + 2 : ex - pillW - 2) : ex - pillW / 2;
        const pillY = height - pillH - 2;
        ctx.globalAlpha = dragging ? 1 : 0.9;
        ctx.beginPath();
        ctx.roundRect(pillX, pillY, pillW, pillH, 3.5);
        ctx.fill();
        if (view.roomy) {
          ctx.fillStyle = colours.ground;
          ctx.font = '700 9.5px Inter, ui-sans-serif, system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(tag, pillX + pillW / 2, pillY + pillH / 2 + 0.5);
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
        }
        if (dragging && view.dragLoopEdge) {
          ctx.font = '600 10px Inter, ui-sans-serif, system-ui, sans-serif';
          const label = view.dragLoopEdge.label;
          const pad = 5;
          const tw = ctx.measureText(label).width;
          const boxW = tw + pad * 2;
          const edgeGuard = Math.min(56, width * 0.25);
          const minX = edgeGuard;
          const maxX = Math.max(minX, width - edgeGuard - boxW);
          const rightX = ex + 8;
          const leftX = ex - 8 - boxW;
          const crossesRight = rightX < centre + 2 && rightX + boxW > centre - 2;
          const fitsRight = rightX <= maxX && rightX >= minX;
          const fitsLeft = leftX >= minX && leftX <= maxX;
          const bx =
            fitsRight && !crossesRight
              ? rightX
              : fitsLeft
                ? leftX
                : Math.min(maxX, Math.max(minX, rightX));
          const by = Math.max(20, Math.round(height / 2 - 8));
          ctx.globalAlpha = 0.92;
          ctx.fillStyle = colours.ground;
          ctx.beginPath();
          ctx.roundRect(bx, by, boxW, 16, 4);
          ctx.fill();
          ctx.fillStyle = colours.ink;
          ctx.fillText(label, bx + pad, by + 3);
        }
      }
    }
  }

  // It thins out towards the edges, where the controls are.
  const edge = Math.min(56, width / 5);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'destination-out';
  for (const [outer, inner] of [
    [0, edge],
    [width, width - edge],
  ]) {
    const fade = ctx.createLinearGradient(outer, 0, inner, 0);
    fade.addColorStop(0, 'rgb(0 0 0 / 0.92)');
    fade.addColorStop(0.55, 'rgb(0 0 0 / 0.8)');
    fade.addColorStop(1, 'rgb(0 0 0 / 0)');
    ctx.fillStyle = fade;
    ctx.fillRect(Math.min(outer, inner), 0, edge, height);
  }
  ctx.globalCompositeOperation = 'source-over';

  // On whole screen pixels, so the needle is the one thing that is always sharp.
  ctx.globalAlpha = 1;
  if (view.playback !== undefined) {
    ctx.fillStyle = colours.accent ?? colours.muted;
    ctx.fillRect(x(view.playback) - 1, 0, 2, height);
  }
  ctx.fillStyle = colours.ink;
  const needle = x(view.time);
  ctx.fillRect(Math.round((needle - 0.75) * ratio) / ratio, 0, 1.5, height);
  if (view.placing) {
    for (const y of [0, height]) {
      ctx.beginPath();
      ctx.moveTo(needle - 7, y);
      ctx.lineTo(needle + 7, y);
      ctx.lineTo(needle, y ? y - 9 : 9);
      ctx.fill();
    }
  }
}

type Place = (time: number) => number;

function drawCues(
  ctx: CanvasRenderingContext2D,
  cues: readonly DrumCue[],
  x: Place,
  from: number,
  to: number,
  colours: TapeColours,
) {
  for (const cue of cues) {
    if (cue.time < from || cue.time > to) continue;
    const at = x(cue.time);
    ctx.fillStyle = cue.kind === 'stop' ? colours.ink : colours.muted;
    ctx.globalAlpha = cue.kind === 'stop' ? 0.6 : 0.48;
    if (cue.kind === 'stop') {
      ctx.fillRect(at - 1.5, 0, 3, 5);
    } else if (cue.kind === 'fill') {
      ctx.beginPath();
      ctx.arc(at, 3, 1.5, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillRect(at - 0.5, 0, 1, 5);
    }
  }
}

function drawBeats(
  ctx: CanvasRenderingContext2D,
  { height, pixelsPerSecond, colours, roomy }: TapeView,
  grid: BeatGrid,
  offset: number,
  opacityScale: number,
  x: Place,
  from: number,
  to: number,
) {
  const { times, accents } = grid;
  const first = firstFrom(times, from - offset);
  const last = firstFrom(times, to - offset);
  if (last - first < 1) return;
  const spacing =
    ((times[last - 1] - times[first]) / Math.max(1, last - 1 - first)) * pixelsPerSecond;
  const showBeats = spacing >= CLOSEST_BEATS || last - first === 1;
  ctx.fillStyle = colours.ink;
  for (let i = first; i < last; i++) {
    const accent = accents[i] === 1;
    if (!accent && !showBeats) continue;
    const at = x(times[i] + offset) - 0.5;
    if (accent && roomy) {
      ctx.globalAlpha = 0.1 * opacityScale;
      ctx.fillRect(at, 0, 1, height);
    }
    ctx.globalAlpha = (accent ? 0.6 : 0.3) * opacityScale;
    const tall = accent ? 7 : 4;
    ctx.fillRect(at, height - tall, 1, tall);
  }
}

function drawWave(
  ctx: CanvasRenderingContext2D,
  { pyramid, height, pixelsPerSecond, colours }: TapeView,
  x: Place,
  from: number,
  to: number,
  sections: readonly MediaSection[],
  colourOf: (id: string) => string,
) {
  const octave = Math.log2(Math.max(1e-3, pixelsPerSecond / PIXELS_PER_SECOND));
  const lo = Math.floor(octave);
  const t = octave - lo;
  const gain = gainOf(pyramid![0]);
  const middle = height / 2;
  const reach = Math.max(4, middle - 8);
  let index = 0;
  let batch = { colour: '', peaks: new Path2D(), bodies: new Path2D() };
  const batches: (typeof batch)[] = [];

  const selectBatch = (start: number) => {
    while (index < sections.length && sections[index].end <= start) index++;
    const section = sections[index];
    const colour = section && section.start <= start ? colourOf(section.id) : colours.ink;
    if (colour !== batch.colour) {
      batch = { colour, peaks: new Path2D(), bodies: new Path2D() };
      batches.push(batch);
    }
  };

  if (t < 0.002 || t > 0.998) {
    // At rest (0.25×..4×): single octave-locked time grid, exact BAR=2 / PITCH=3.
    const step = PITCH / (PIXELS_PER_SECOND * 2 ** Math.round(octave));
    const peaks = levelFor(pyramid!, step);
    for (let bar = Math.floor(from / step); bar * step < to; bar++) {
      const start = bar * step;
      selectBatch(start);
      const level = levelBetween(peaks, start, start + step);
      const at = x(start);
      const peak = Math.max(0.5, level.peak * gain * reach);
      const body = Math.min(peak, Math.max(0.5, level.rms * gain * reach * 1.25));
      batch.peaks.rect(at, middle - peak, BAR, peak * 2);
      batch.bodies.rect(at, middle - body, BAR, body * 2);
    }
  } else {
    // Mid-zoom: keep every bar locked to the fixed dyadic `lo` / `lo + 1` time grids so bars never
    // slide across the underlying audio peaks ("boil"). Each coarse parent bar smoothly divides
    // into its two child bars as `t` moves 0 → 1 (and merges back as 1 → 0).
    const stepLo = PITCH / (PIXELS_PER_SECOND * 2 ** lo);
    const stepHi = stepLo / 2;
    const peaksLo = levelFor(pyramid!, stepLo);
    const peaksHi = levelFor(pyramid!, stepHi);
    const barW = (BAR / 2) * (1 + t);
    const twinShift = barW + t * (PITCH - BAR);
    for (let parent = Math.floor(from / stepLo); parent * stepLo < to; parent++) {
      const pStart = parent * stepLo;
      const pEnd = pStart + stepLo;
      const pMid = pStart + stepHi;
      const pLevel = levelBetween(peaksLo, pStart, pEnd);
      const leftLevel = levelBetween(peaksHi, pStart, pMid);
      const rightLevel = levelBetween(peaksHi, pMid, pEnd);
      const px = x(pStart);

      selectBatch(pStart);
      const lPeak = Math.max(
        0.5,
        (pLevel.peak + (leftLevel.peak - pLevel.peak) * t) * gain * reach,
      );
      const lBody = Math.min(
        lPeak,
        Math.max(0.5, (pLevel.rms + (leftLevel.rms - pLevel.rms) * t) * gain * reach * 1.25),
      );
      batch.peaks.rect(px, middle - lPeak, barW, lPeak * 2);
      batch.bodies.rect(px, middle - lBody, barW, lBody * 2);

      if (pMid < to) {
        selectBatch(pMid);
        const rPeak = Math.max(
          0.5,
          (pLevel.peak + (rightLevel.peak - pLevel.peak) * t) * gain * reach,
        );
        const rBody = Math.min(
          rPeak,
          Math.max(0.5, (pLevel.rms + (rightLevel.rms - pLevel.rms) * t) * gain * reach * 1.25),
        );
        batch.peaks.rect(px + twinShift, middle - rPeak, barW, rPeak * 2);
        batch.bodies.rect(px + twinShift, middle - rBody, barW, rBody * 2);
      }
    }
  }

  for (const { colour, peaks, bodies } of batches) {
    ctx.fillStyle = colour;
    ctx.globalAlpha = 0.42;
    ctx.fill(peaks);
    ctx.globalAlpha = 0.95;
    ctx.fill(bodies);
  }
}
