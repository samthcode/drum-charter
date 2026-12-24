import { displayGain, levelBetween, levelFor, type Peaks } from './peaks';
import { firstFrom, type BeatGrid, type MediaSection, type Range } from './sync';

export type TapeColours = {
  ink: string;
  muted: string;
  ground: string;
  /** By section ID. */
  sections: ReadonlyMap<string, string>;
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
  duration: number;
  offset: number;
  pyramid: readonly Peaks[] | null;
  sections: readonly MediaSection[];
  grid: BeatGrid | null;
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
export const ZOOMS = [1, 2, 4] as const;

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

  drawBeats(ctx, view, x, from, to);
  if (view.pyramid) drawWave(ctx, view, x, from, to, shown, colourOf);
  else {
    ctx.globalAlpha = 0.3;
    ctx.fillStyle = colours.muted;
    ctx.fillRect(x(from), height / 2 - 0.5, x(to) - x(from), 1);
  }

  ctx.font = '600 10px Inter, ui-sans-serif, system-ui, sans-serif';
  ctx.textBaseline = 'top';
  for (const section of shown) {
    if (section.start <= from) continue;
    const at = x(section.start);
    ctx.globalAlpha = 0.75;
    ctx.strokeStyle = colourOf(section.id);
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(at, 0);
    ctx.lineTo(at, height);
    ctx.stroke();
    ctx.setLineDash([]);
    if (view.roomy && section.start > view.time) {
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = colourOf(section.id);
      ctx.fillText(section.label, at + 6, 24);
    }
  }

  if (view.loop) {
    ctx.globalAlpha = 0.62;
    ctx.fillStyle = colours.ground;
    const start = x(view.loop.start);
    const end = x(view.loop.end);
    if (start > 0) ctx.fillRect(0, 0, Math.min(width, start), height);
    if (end < width) ctx.fillRect(Math.max(0, end), 0, width, height);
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
  ctx.fillStyle = colours.ink;
  ctx.fillRect(Math.round((x(view.time) - 0.75) * ratio) / ratio, 0, 1.5, height);
}

type Place = (time: number) => number;

function drawBeats(
  ctx: CanvasRenderingContext2D,
  { grid, offset, height, pixelsPerSecond, colours, roomy }: TapeView,
  x: Place,
  from: number,
  to: number,
) {
  if (!grid) return;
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
      ctx.globalAlpha = 0.1;
      ctx.fillRect(at, 0, 1, height);
    }
    ctx.globalAlpha = accent ? 0.6 : 0.3;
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
  const step = PITCH / pixelsPerSecond;
  const peaks = levelFor(pyramid!, step);
  const gain = gainOf(pyramid![0]);
  const middle = height / 2;
  const reach = Math.max(4, middle - 8);
  let index = 0;
  let batch = { colour: '', peaks: new Path2D(), bodies: new Path2D() };
  const batches: (typeof batch)[] = [];
  for (let bar = Math.floor(from / step); bar * step < to; bar++) {
    const start = bar * step;
    while (index < sections.length && sections[index].end <= start) index++;
    const section = sections[index];
    const colour = section && section.start <= start ? colourOf(section.id) : colours.ink;
    if (colour !== batch.colour) {
      batch = { colour, peaks: new Path2D(), bodies: new Path2D() };
      batches.push(batch);
    }
    const level = levelBetween(peaks, start, start + step);
    const at = x(start);
    const peak = Math.max(0.5, level.peak * gain * reach);
    const body = Math.min(peak, Math.max(0.5, level.rms * gain * reach * 1.25));
    batch.peaks.rect(at, middle - peak, BAR, peak * 2);
    batch.bodies.rect(at, middle - body, BAR, body * 2);
  }
  for (const { colour, peaks, bodies } of batches) {
    ctx.fillStyle = colour;
    ctx.globalAlpha = 0.42;
    ctx.fill(peaks);
    ctx.globalAlpha = 0.95;
    ctx.fill(bodies);
  }
}
