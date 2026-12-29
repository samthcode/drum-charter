import { Fragment, isValidElement, type ReactElement, type ReactNode } from 'react';
import { computeSystem, DrumSystem, singleRepeatX } from '@/components/drum-stave';
import { symbols } from '@/components/music-symbols';
import { barMeter, DRUMS, KIT, type DrumSheet } from '../drums';
import { measureBar, placeRest, placeSign, repeatSpace, type StaveLine } from '../score-lines';
import { measure } from './fonts';
import type { FaceId } from './faces';
import type { Item, Shape } from './display';
import { repeatedBars } from './text';

/*
 * Printed notation is engraved by the app's own `DrumSystem`, so a PDF score reads exactly
 * like the score on screen. `DrumSystem` is a pure function of its props (no hooks), so its
 * element tree can be walked into plain shapes for the PDF writer and the SVG preview alike.
 */

type Frame = { tx: number; ty: number; s: number; opacity: number };

function parseTransform(value: unknown) {
  const text = typeof value === 'string' ? value : '';
  const translate = /translate\(\s*([-\d.e]+)[\s,]+([-\d.e]+)\s*\)/.exec(text);
  const scale = /scale\(\s*([-\d.e]+)\s*\)/.exec(text);
  return {
    x: translate ? Number(translate[1]) : 0,
    y: translate ? Number(translate[2]) : 0,
    s: scale ? Number(scale[1]) : 1,
  };
}

const num = (value: unknown, fallback = 0) => (value === undefined ? fallback : Number(value));

function walk(node: ReactNode, frame: Frame, out: Shape[]) {
  if (Array.isArray(node)) {
    for (const child of node) walk(child, frame, out);
    return;
  }
  if (!isValidElement(node)) return;
  const element = node as ReactElement<Record<string, unknown>>;
  const props = element.props;
  if (typeof element.type === 'function') {
    walk((element.type as (p: unknown) => ReactNode)(props), frame, out);
    return;
  }
  if ((element.type as unknown) === Fragment || element.type === 'svg') {
    walk(props.children as ReactNode, frame, out);
    return;
  }
  const at = (x: number, y: number) => [frame.tx + frame.s * x, frame.ty + frame.s * y] as const;
  switch (element.type) {
    case 'g': {
      const t = parseTransform(props.transform);
      const [tx, ty] = at(t.x, t.y);
      walk(
        props.children as ReactNode,
        { tx, ty, s: frame.s * t.s, opacity: frame.opacity * num(props.opacity, 1) },
        out,
      );
      return;
    }
    case 'path': {
      const t = parseTransform(props.transform);
      const [tx, ty] = at(t.x, t.y);
      const stroked = props.fill === 'none';
      out.push({
        kind: 'path',
        d: String(props.d),
        tx,
        ty,
        s: frame.s * t.s,
        ...(stroked ? { stroke: num(props.strokeWidth, 1) } : {}),
      });
      return;
    }
    case 'line': {
      const [x1, y1] = at(num(props.x1), num(props.y1));
      const [x2, y2] = at(num(props.x2), num(props.y2));
      out.push({
        kind: 'line',
        x1,
        y1,
        x2,
        y2,
        width: num(props.strokeWidth, 1) * frame.s,
        ...(frame.opacity < 1 ? { opacity: frame.opacity } : {}),
      });
      return;
    }
    case 'circle': {
      const [cx, cy] = at(num(props.cx), num(props.cy));
      out.push({ kind: 'circle', cx, cy, r: num(props.r) * frame.s });
      return;
    }
  }
}

/** Shapes for one system, with the top staff line at y = 0. */
export function systemShapes(
  sheet: DrumSheet,
  stave: StaveLine,
  layout: ReturnType<typeof computeSystem>,
  repeats?: ReadonlySet<number>,
  numberAll = false,
): Shape[] {
  const shapes: Shape[] = [];
  const meter = barMeter(sheet, stave.ranges[0].bar);
  walk(
    <DrumSystem
      sheet={sheet}
      bars={sheet.bars}
      meter={meter}
      stave={stave}
      layout={layout}
      repeats={repeats}
      numberAll={numberAll}
    />,
    { tx: 0, ty: 0, s: 1, opacity: 1 },
    shapes,
  );
  return shapes;
}

/** Systems for print at a fixed staff size: whole bars per line (or the requested number),
 * splitting a bar between beats only when it cannot fit on a line by itself. */
export function printLines(
  sheet: DrumSheet,
  available: number,
  perLine: number | 'auto',
): StaveLine[] {
  const lines: StaveLine[] = [];
  for (const [bar, beats] of sheet.bars.entries()) {
    if (
      placeRest(
        sheet,
        bar,
        lines,
        perLine === 'auto' ? available : Infinity,
        perLine === 'auto' ? 4 : perLine,
      )
    )
      continue;
    if (
      placeSign(
        sheet,
        bar,
        lines,
        perLine === 'auto' ? available : Infinity,
        perLine === 'auto' ? 4 : perLine,
      )
    )
      continue;
    const { meter, change, widths, lead, splits } = measureBar(sheet, bar);
    const span = widths.reduce((sum, n) => sum + n, 0);
    const previous = lines.at(-1);
    const joined =
      repeatSpace(sheet, bar, 0, beats.length) + span + lead(0, change ? meter : 'barline');
    const room =
      previous &&
      previous.ranges[0].from === 0 &&
      previous.ranges.at(-1)!.to === sheet.bars[previous.ranges.at(-1)!.bar].length &&
      (perLine === 'auto'
        ? previous.ranges.length < 4 && previous.width + joined <= available
        : previous.ranges.length < perLine);
    if (room) {
      previous.ranges.push({
        bar,
        from: 0,
        to: beats.length,
        ...(change ? { change: meter } : {}),
      });
      previous.width += joined;
      continue;
    }
    const place = (from: number, to: number) => {
      const showMeter = change && from === 0;
      const width =
        repeatSpace(sheet, bar, from, to) +
        lead(from, showMeter ? meter : 'clef') +
        widths.slice(from, to).reduce((sum, n) => sum + n, 0);
      // A bar may shrink to three quarters of the staff size before it splits.
      const inside = splits.filter((i) => i > from && i < to);
      if (width <= available / 0.75 || !inside.length) {
        lines.push({ ranges: [{ bar, from, to }], showMeter, width });
        return;
      }
      const centre = from + Math.ceil((to - from) / 2);
      const middle = inside.reduce((best, i) =>
        Math.abs(i - centre) < Math.abs(best - centre) ? i : best,
      );
      place(from, middle);
      place(middle, to);
    };
    place(0, beats.length);
  }
  // Justify every full line; a short last line keeps its share of the width.
  const fullBars = Math.max(...lines.map((line) => line.ranges.length));
  lines.forEach((line, i) => {
    const last = i === lines.length - 1 && i > 0;
    const share = last
      ? Math.min(1, Math.max(line.width / available, line.ranges.length / fullBars))
      : 1;
    line.width = Math.max(line.width, available * share);
  });
  return lines;
}

export type EngraveOptions = {
  /** Available width in points. */
  width: number;
  /** Points per staff space. */
  space: number;
  perLine?: number | 'auto';
  simile: boolean;
  barNumbers: 'system' | 'every' | 'none';
  /** Face and colour for bar numbers and counts. */
  face: FaceId;
  italic: FaceId;
  ink: string;
  sub: string;
};

export type EngravedSystem = { width: number; height: number; items: Item[]; firstBar: number };

/** A sheet as printed systems, each laid out from (0, 0). */
export function engraveSheet(sheet: DrumSheet, options: EngraveOptions): EngravedSystem[] {
  const unit = options.space / 10;
  const repeats = repeatedBars(sheet, options.simile);
  const lines = printLines(sheet, options.width / unit - 2, options.perLine ?? 'auto');
  const numbers = options.barNumbers !== 'none';
  const systems = lines.map((stave) => {
    const meter = barMeter(sheet, stave.ranges[0].bar);
    return { stave, layout: computeSystem(sheet.bars, meter, stave, false, false, sheet) };
  });
  // Count a continuous run of at least three visible signs, even across
  // systems. Writing out the music (including an automatic restart) ends it.
  const repeatCounts = new Map<number, { centre: number; count: number }>();
  if (options.barNumbers !== 'every') {
    const run: { bar: number; centre: number }[] = [];
    const flushRun = () => {
      if (run.length >= 3)
        run.forEach(({ bar, centre }, i) => repeatCounts.set(bar, { centre, count: i + 2 }));
      run.length = 0;
    };
    for (const { layout } of systems) {
      layout.parts.forEach((part, index) => {
        const centre = singleRepeatX(part, index, repeats);
        if (centre === undefined) flushRun();
        else run.push({ bar: part.indexBar, centre });
      });
    }
    flushRun();
  }
  return systems.map(({ stave, layout }) => {
    const scale = Math.min(unit, options.width / (layout.width + 2));
    const numberRoom =
      numbers || layout.parts.some((part) => repeatCounts.has(part.indexBar)) ? 14 : 0;
    const top = layout.above + numberRoom;
    const items: Item[] = [
      {
        kind: 'music',
        x: 0,
        y: top * scale,
        scale,
        color: options.ink,
        shapes: systemShapes(sheet, stave, layout, repeats, options.barNumbers === 'every'),
      },
    ];
    const text = (x: number, y: number, value: string, face: FaceId, size: number, color: string) =>
      items.push({
        kind: 'text',
        x: x * scale,
        y: y * scale,
        text: value,
        face,
        size: size * scale,
        color,
      });
    layout.parts.forEach((part, p) => {
      const range = stave.ranges[p];
      const left = part.layouts[0].start - part.lead;
      const numbered =
        range.from === 0 &&
        (options.barNumbers === 'every' ||
          (options.barNumbers === 'system' && p === 0 && range.bar > 0));
      if (numbered)
        text(
          left + (p === 0 ? 2 : 5),
          top - layout.above - 4,
          range.restBars ? `${range.bar + 1}–${range.bar + range.restBars}` : String(range.bar + 1),
          options.italic,
          12,
          options.sub,
        );
      const entry = repeatCounts.get(part.indexBar);
      if (entry !== undefined) {
        const label = String(entry.count);
        const w = measure(label, options.italic, 12 * scale) / scale;
        text(entry.centre - w / 2, top - layout.above - 4, label, options.italic, 12, options.sub);
      }
    });
    return {
      width: (layout.width + 2) * scale,
      height: (layout.height + numberRoom) * scale,
      items,
      firstBar: stave.ranges[0].bar,
    };
  });
}

/** The kit key: each drum's notehead on a short stave, with its name. */
export function engraveKitKey(
  width: number,
  space: number,
  face: FaceId,
  size: number,
  ink: string,
  sub: string,
): { height: number; items: Item[] } {
  const unit = space / 10;
  const items: Item[] = [];
  const drums = [...DRUMS].sort((a, b) => KIT[a].y - KIT[b].y);
  const cellHeight = 70 * unit;
  let x = 0;
  let y = 0;
  for (const drum of drums) {
    const name = KIT[drum].name;
    const cell = 34 * unit + measure(name, face, size) + 14 * unit;
    if (x > 0 && x + cell > width) {
      x = 0;
      y += cellHeight;
    }
    const shapes: Shape[] = [0, 10, 20, 30, 40].map((ly) => ({
      kind: 'line',
      x1: 0,
      y1: ly,
      x2: 30,
      y2: ly,
      width: 1.1,
      opacity: 0.65,
    }));
    const headY = KIT[drum].y * 10;
    if (KIT[drum].y <= -1)
      shapes.push({ kind: 'line', x1: 5, y1: -10, x2: 25, y2: -10, width: 1.5 });
    shapes.push({ kind: 'path', d: symbols[KIT[drum].head], tx: 15, ty: headY, s: 1 });
    items.push({ kind: 'music', x, y: y + 18 * unit, scale: unit, color: ink, shapes });
    items.push({
      kind: 'text',
      x: x + 36 * unit,
      y: y + 18 * unit + 24 * unit,
      text: name,
      face,
      size,
      color: sub,
    });
    x += cell;
  }
  return { height: y + cellHeight, items };
}
