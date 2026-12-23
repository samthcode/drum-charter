import type { Role } from '../model-core';
import { crossStick } from '../drum-style';
import { meterLabel, openingBars, scoreName, type DrumSheet } from '../drums';
import type { RenderDocument, RenderSection } from '../render';
import { faceFor, type FaceId, type PrintFamily } from './faces';
import { measure, segments } from './fonts';
import {
  itemBottom,
  itemTop,
  moveItem,
  type Hit,
  type Item,
  type Page,
  type RailGuide,
} from './display';
import type { ChartLook, Element, ScoreLook } from './look';
import { engraveKitKey, engraveSheet, type EngraveOptions, type EngravedSystem } from './notation';
import { sheetCaption } from './text';

/* ───────────── Page geometry and ink ───────────── */

/** Paper sizes in PDF points. */
export const PAPER = { A4: [595.28, 841.89], Letter: [612, 792] } as const;
export const MARGIN = { narrow: 25.5, normal: 37.5, wide: 51 } as const;

const INK = '#111111';
const SUB = '#5a5a5a';
const HAIR = '#c4c4c4';
const SOFT = '#f0f0f0';
const SHADE = '#d6d6d6';
const WHITE = '#ffffff';
/** Role colours are deep inks, never washes; their fills use a light tint of the same ink. */
const ROLE_INK: Partial<Record<Role, string>> = {
  intro: '#55656d',
  're-intro': '#55656d',
  outro: '#55656d',
  verse: '#2f6b57',
  chorus: '#5b3f99',
  'post-chorus': '#5b3f99',
  'pre-chorus': '#8a6420',
  bridge: '#8a6420',
  breakdown: '#8a6420',
  solo: '#8a3b20',
  instrumental: '#8a3b20',
};

function tint(hex: string, amount: number) {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c: number) => Math.round(c + (255 - c) * (1 - amount));
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(mix);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

function pageSize(look: { paper: 'A4' | 'Letter'; orient: 'portrait' | 'landscape' }) {
  const [w, h] = PAPER[look.paper];
  return look.orient === 'landscape' ? { width: h, height: w } : { width: w, height: h };
}

/* ───────────── Text ───────────── */

type TextStyle = { face: FaceId; size: number; color: string };
type Run = { text: string; style: TextStyle };
type Line = {
  pieces: { x: number; text: string; style: TextStyle }[];
  width: number;
  size: number;
};

const sameStyle = (a: TextStyle, b: TextStyle) =>
  a.face === b.face && a.size === b.size && a.color === b.color;

/** Greedy line breaking at spaces; a word wider than the line breaks between characters. */
function wrap(runs: Run[], width: number): Line[] {
  const maxWidth = Math.max(1, width);
  const lines: Line[] = [];
  let line: Line = { pieces: [], width: 0, size: 0 };
  let space: Run | null = null;
  const push = (text: string, style: TextStyle, w: number) => {
    const last = line.pieces.at(-1);
    if (last && sameStyle(last.style, style)) last.text += text;
    else line.pieces.push({ x: line.width, text, style });
    line.width += w;
    line.size = Math.max(line.size, style.size);
  };
  const breakLine = () => {
    lines.push(line);
    line = { pieces: [], width: 0, size: 0 };
    space = null;
  };
  for (const run of runs) {
    for (const token of run.text.split(/(\s+)/)) {
      if (!token) continue;
      if (/^\s+$/.test(token)) {
        if (line.pieces.length) space = { text: ' ', style: run.style };
        continue;
      }
      const w = measure(token, run.style.face, run.style.size);
      const gap = space ? measure(' ', space.style.face, space.style.size) : 0;
      if (line.pieces.length && line.width + gap + w > maxWidth) breakLine();
      if (space && line.pieces.length) push(' ', space.style, gap);
      space = null;
      if (w <= maxWidth) {
        push(token, run.style, w);
        continue;
      }
      for (const char of token) {
        const cw = measure(char, run.style.face, run.style.size);
        if (line.pieces.length && line.width + cw > maxWidth) breakLine();
        push(char, run.style, cw);
      }
    }
    line.size = Math.max(line.size, run.style.size);
  }
  if (line.pieces.length) lines.push(line);
  return lines;
}

/** Text shortened with an ellipsis to fit a width; returns empty if nothing meaningful fits. */
function fitText(text: string, style: TextStyle, width: number) {
  if (width <= 0 || !text) return '';
  if (measure(text, style.face, style.size) <= width) return text;
  if (measure('…', style.face, style.size) > width) return '';
  const chars = [...text];
  while (chars.length && measure(chars.join('').trimEnd() + '…', style.face, style.size) > width)
    chars.pop();
  const kept = chars.join('').trimEnd();
  return kept ? kept + '…' : '';
}

/* ───────────── Drawing blocks ───────────── */

/** A laid-out piece of a page, drawn from (0, 0). `breaks` are offsets where it may split. */
type Block = {
  height: number;
  items: Item[];
  hits: Hit[];
  breaks?: number[];
  /** Spans every column (headers). */
  full?: boolean;
  /** Space kept above the block unless it starts a page or column. */
  gap?: number;
  /** Rail divider X (centre of gutter), half-gutter offset and vertical span (Rail layout only). */
  rail?: { x: number; gapHalf: number; y1: number; y2: number };
};

class Draw {
  items: Item[] = [];
  hits: Hit[] = [];

  text(x: number, y: number, text: string, style: TextStyle) {
    for (const segment of segments(text, style.face)) {
      if (segment.text.trim())
        this.items.push({
          kind: 'text',
          x,
          y,
          text: segment.text,
          face: segment.face,
          size: style.size,
          color: style.color,
        });
      x += measure(segment.text, segment.face, style.size);
    }
  }
  /** Right-aligned at `right`. */
  textRight(right: number, y: number, text: string, style: TextStyle) {
    this.text(right - measure(text, style.face, style.size), y, text, style);
  }
  rect(x: number, y: number, w: number, h: number, fill?: string, stroke?: string, width?: number) {
    this.items.push({
      kind: 'rect',
      x,
      y,
      w,
      h,
      ...(fill ? { fill } : {}),
      ...(stroke ? { stroke, width } : {}),
    });
  }
  line(x1: number, y1: number, x2: number, y2: number, color: string, width: number) {
    this.items.push({ kind: 'line', x1, y1, x2, y2, color, width });
  }
  hit(el: Element, x: number, y: number, w: number, h: number, section?: RenderSection) {
    if (w > 0 && h > 0)
      this.hits.push({
        el,
        x,
        y,
        w,
        h,
        ...(section ? { section: { id: section.id, name: section.name } } : {}),
      });
  }
  /** Wrapped text from `top`; returns its height. */
  paragraph(
    runs: Run[],
    x: number,
    top: number,
    width: number,
    leading: number,
    align: 'left' | 'right' = 'left',
    /** Collects the top of every line after the first, where the block may split. */
    breaks?: number[],
  ) {
    let y = top;
    for (const line of wrap(runs, width)) {
      if (y > top) breaks?.push(y);
      const height = line.size * leading;
      const baseline = y + (height - line.size) / 2 + line.size * 0.8;
      const offset = align === 'right' ? width - line.width : 0;
      for (const piece of line.pieces)
        this.text(x + offset + piece.x, baseline, piece.text, piece.style);
      y += height;
    }
    return y - top;
  }
  place(items: Item[], dx: number, dy: number) {
    for (const item of items) this.items.push(moveItem(item, dx, dy));
  }
  block(height: number, extra: Partial<Block> = {}): Block {
    return { height, items: this.items, hits: this.hits, ...extra };
  }
}

/* ───────────── Style ───────────── */

type Ink = {
  ink: string;
  sub: string;
  accent: string;
  mark: (role: Role) => string;
  fill: (role: Role) => string | null;
  band: (role: Role) => string | null;
};

function inkFor(look: Pick<ChartLook, 'colour' | 'accent'>): Ink {
  const accent = look.colour === 'ink' ? INK : look.accent;
  if (look.colour === 'roles')
    return {
      ink: INK,
      sub: SUB,
      accent: INK,
      mark: (role) => ROLE_INK[role] ?? INK,
      fill: (role) => (ROLE_INK[role] ? ROLE_INK[role]! : null),
      band: (role) => (ROLE_INK[role] ? tint(ROLE_INK[role]!, 0.28) : null),
    };
  const strong = (role: Role) => role === 'chorus' || role === 'post-chorus';
  return {
    ink: INK,
    sub: SUB,
    accent,
    mark: () => (look.colour === 'accent' ? accent : INK),
    fill: (role) => (strong(role) ? (look.colour === 'accent' ? accent : INK) : null),
    band: (role) => (role === 'verse' ? SHADE : null),
  };
}

type Ctx = {
  look: ChartLook;
  family: PrintFamily;
  /** Base size in points, after any fit-to-page scaling. */
  em: number;
  ink: Ink;
  face: (bold?: boolean, italic?: boolean) => FaceId;
  style: (size: number, opts?: { bold?: boolean; italic?: boolean; color?: string }) => TextStyle;
};

function context(look: ChartLook, scale: number): Ctx {
  const em = look.base * scale;
  const ink = inkFor(look);
  const face = (bold = false, italic = false) => faceFor(look.font, { bold, italic });
  return {
    look,
    family: look.font,
    em,
    ink,
    face,
    style: (size, opts = {}) => ({
      face: face(opts.bold, opts.italic),
      size: size * em,
      color: opts.color ?? INK,
    }),
  };
}

/* ───────────── Notation in charts ───────────── */

const engraved = new WeakMap<DrumSheet, Map<string, EngravedSystem[]>>();

function engraveCached(sheet: DrumSheet, options: EngraveOptions) {
  let cache = engraved.get(sheet);
  if (!cache) engraved.set(sheet, (cache = new Map()));
  const key = crossStick() + JSON.stringify(options);
  let systems = cache.get(key);
  if (!systems) cache.set(key, (systems = engraveSheet(sheet, options)));
  return systems;
}

const firstBars = new WeakMap<DrumSheet, DrumSheet>();

/** A sheet attached to a section: caption, then systems. Breaks fall between systems. */
function sheetBlock(
  c: Ctx,
  sheet: DrumSheet,
  width: number,
  look: ChartLook,
  section: RenderSection,
) {
  const d = new Draw();
  const first = look.notation === 'first';
  let shown = sheet;
  if (first) {
    shown = firstBars.get(sheet) ?? openingBars(sheet);
    firstBars.set(sheet, shown);
  }
  // Staff space: 4.65 pt at 11 pt type and 100%, scaled gently with base size and placement.
  const space =
    4.65 * (Math.min(c.em, 14) / 11) * (look.notationSize / 100) * ((sheet.scale ?? 100) / 100);
  const caption = sheetCaption(sheet, look, section.sheets);
  let y = 0;
  if (caption)
    y += d.paragraph(
      [{ text: caption, style: c.style(0.7, { color: SUB, italic: true }) }],
      0,
      0,
      width,
      1.3,
    );
  const systems = engraveCached(shown, {
    width: first ? Math.min(width, space * 36 * shown.bars.length) : width,
    space,
    perLine: 'auto',
    simile: look.simile,
    barNumbers: first ? 'none' : 'system',
    face: c.face(),
    italic: c.face(false, true),
    ink: INK,
    sub: SUB,
  });
  const breaks: number[] = [];
  for (const system of systems) {
    if (y > 0 && system !== systems[0]) breaks.push(y);
    d.place(system.items, 0, y);
    y += system.height + space * 0.6;
  }
  d.hit('notation', 0, 0, width, y, section);
  return { height: y, items: d.items, hits: d.hits, breaks };
}

/** Stack blocks vertically into one block, keeping their break points. */
function stack(parts: { block: Block; x?: number; gap?: number }[]): Block {
  const d = new Draw();
  const breaks: number[] = [];
  let y = 0;
  let rail: Block['rail'];
  for (const { block, x = 0, gap = 0 } of parts) {
    if (y > 0) y += gap;
    if (y > 0) breaks.push(y);
    if (block.rail && !rail)
      rail = {
        x: block.rail.x + x,
        gapHalf: block.rail.gapHalf,
        y1: block.rail.y1 + y,
        y2: block.rail.y2 + y,
      };
    d.place(block.items, x, y);
    for (const hit of block.hits) d.hits.push({ ...hit, x: hit.x + x, y: hit.y + y });
    for (const b of block.breaks ?? []) breaks.push(y + b);
    y += block.height;
  }
  return { height: y, items: d.items, hits: d.hits, breaks, ...(rail ? { rail } : {}) };
}

/* ───────────── Section body (lyrics, notes, entry, cues, changes) ───────────── */

function bodyBlock(
  c: Ctx,
  s: RenderSection,
  width: number,
  opts: { lyricItalic?: boolean; noteSize?: number },
) {
  const d = new Draw();
  const look = c.look;
  let y = 0;
  const gap = 0.25 * c.em;
  const breaks: number[] = [];
  if (s.lyrics.length) {
    const start = y;
    const style = c.style(0.92 * (look.lyricSize / 100), { italic: opts.lyricItalic });
    for (const line of s.lyrics) {
      if (y > start) breaks.push(y);
      y += line.trim()
        ? d.paragraph([{ text: line, style }], 0, y, width, 1.38, 'left', breaks)
        : style.size * 1.38;
    }
    d.hit('lyrics', 0, start, width, y - start, s);
  }
  if (s.notes) {
    if (y) y += gap;
    const start = y;
    if (y) breaks.push(y);
    y += d.paragraph(
      [
        {
          text: s.notes,
          style: c.style((opts.noteSize ?? 0.88) * (look.noteSize / 100), { bold: true }),
        },
      ],
      0,
      y,
      width,
      1.35,
      'left',
      breaks,
    );
    d.hit('notes', 0, start, width, y - start, s);
  }
  if (s.vocalEntry) {
    if (y) y += gap;
    const start = y;
    y += d.paragraph(
      [{ text: `Vocal entry: ${s.vocalEntry}`, style: c.style(0.76, { color: SUB }) }],
      0,
      y,
      width,
      1.35,
      'left',
      breaks,
    );
    d.hit('notes', 0, start, width, y - start, s);
  }
  for (const cue of s.cues) {
    if (!cue.text.trim()) continue;
    if (y) y += gap;
    const start = y;
    if (y) breaks.push(y);
    y += d.paragraph(
      [{ text: `→ ${cue.text}`, style: c.style(0.8, { bold: true, color: c.ink.accent }) }],
      0,
      y,
      width,
      1.3,
      'left',
      breaks,
    );
    d.hit('cue', 0, start, width, y - start, s);
  }
  if (s.changes.length) {
    if (y) y += gap;
    const start = y;
    for (const change of s.changes) {
      if (y) breaks.push(y);
      y += d.paragraph(
        [
          { text: `${change.bar}: `, style: c.style(0.76, { bold: true }) },
          { text: change.text, style: c.style(0.76, { color: SUB }) },
        ],
        0,
        y,
        width,
        1.35,
        'left',
        breaks,
      );
    }
    d.hit('mark', 0, start, width, y - start, s);
  }
  return { height: y, items: d.items, hits: d.hits, breaks };
}

/** Sheets under a section: its own, then those on its written cues. */
function sheetsOf(s: RenderSection) {
  return [...s.sheets, ...s.cues.flatMap((cue) => cue.sheets)];
}

/* ───────────── Rehearsal marks and counts ───────────── */

function markMetrics(c: Ctx, s: RenderSection, maxWidth?: number) {
  if (!s.mark) return { width: 0, height: 0 };
  const raw = c.style(0.84 * (c.look.headSize / 100), { bold: true });
  const rawHeight = raw.size * 1.65;
  const rawWidth = Math.max(rawHeight, measure(s.mark, raw.face, raw.size) + raw.size * 0.55);
  const shrink = maxWidth && rawWidth > maxWidth && rawWidth > 0 ? maxWidth / rawWidth : 1;
  const style = shrink < 1 ? { ...raw, size: raw.size * shrink } : raw;
  return { width: rawWidth * shrink, height: rawHeight * shrink, style };
}

function markBox(
  d: Draw,
  c: Ctx,
  s: RenderSection,
  x: number,
  top: number,
  filled: boolean,
  maxWidth?: number,
) {
  const m = markMetrics(c, s, maxWidth);
  if (!m.width || !m.style) return { width: 0, height: 0 };
  const colour = c.ink.mark(s.role);
  const fill = filled || c.look.colour === 'roles';
  d.rect(x, top, m.width, m.height, fill ? colour : undefined, fill ? undefined : colour, 1.2);
  d.text(
    x + (m.width - measure(s.mark, m.style.face, m.style.size)) / 2,
    top + m.height / 2 + m.style.size * 0.34,
    s.mark,
    { ...m.style, color: fill ? WHITE : colour },
  );
  d.hit('mark', x, top, m.width, m.height, s);
  return { width: m.width, height: m.height };
}

const isExpressionCount = (count: string) => count.length > 4 || !/^[0-9?]+$/.test(count);

/** Estimate the horizontal width `countBlock` will take, for collision-free rail planning. */
function estimateCountWidth(
  c: Ctx,
  s: RenderSection,
  size: number,
  word: boolean,
  maxWidth: number,
) {
  if (isExpressionCount(s.count)) {
    const style = c.style(0.8 * Math.min(1.2, c.look.countSize / 100), { bold: true });
    return Math.min(maxWidth, 7 * c.em, measure(s.count, style.face, style.size));
  }
  const style = c.style(size * (c.look.countSize / 100), { bold: true });
  const rawW = measure(s.count, style.face, style.size);
  const scale = rawW > maxWidth && rawW > 0 ? maxWidth / rawW : 1;
  const w = rawW * scale;
  const wordW =
    word && s.countWord
      ? measure(s.countWord, c.face(), 0.34 * size * (c.look.countSize / 100) * scale * c.em)
      : 0;
  return Math.min(maxWidth, Math.max(w, wordW));
}

/** The big count, right-aligned at `right`, clamped to `maxWidth` so it never overlaps titles. */
function countBlock(
  d: Draw,
  c: Ctx,
  s: RenderSection,
  right: number,
  top: number,
  size: number,
  word: boolean,
  maxWidth: number,
) {
  const limit = Math.max(1, maxWidth);
  if (isExpressionCount(s.count)) {
    // An expression ("until cue", "14 + 2 stop") reads as wrapped words, never overflowing left.
    const boxW = Math.min(7 * c.em, limit);
    const style = c.style(0.8 * Math.min(1.2, c.look.countSize / 100), { bold: true });
    const lines = wrap([{ text: s.count, style }], boxW);
    const actualW = Math.min(
      boxW,
      lines.reduce((max, line) => Math.max(max, line.width), 0),
    );
    const h = d.paragraph([{ text: s.count, style }], right - boxW, top, boxW, 1.2, 'right');
    d.hit('count', right - actualW, top, actualW, h, s);
    return { width: actualW, height: h };
  }
  const factor = size * (c.look.countSize / 100);
  const rawStyle = c.style(factor, { bold: true });
  const rawW = measure(s.count, rawStyle.face, rawStyle.size);
  const shrink = rawW > limit && rawW > 0 ? limit / rawW : 1;
  const style = { ...rawStyle, size: rawStyle.size * shrink };
  const w = rawW * shrink;
  d.textRight(right, top + style.size * 0.78, s.count, style);
  let height = style.size * 0.86;
  let wordW = 0;
  if (word && s.countWord) {
    const small = c.style(0.34 * factor * shrink, { color: SUB });
    wordW = measure(s.countWord, small.face, small.size);
    d.textRight(right, top + height + small.size * 1.05, s.countWord, small);
    height += small.size * 1.3;
  }
  const totalW = Math.max(w, wordW);
  d.hit('count', right - totalW, top, totalW, height, s);
  return { width: totalW, height };
}

/* ───────────── Layouts: Rail, Stacked, Grid ───────────── */

function railRow(c: Ctx, s: RenderSection, width: number): Block {
  const d = new Draw();
  const em = c.em;
  const padTop = 0.52 * em;
  d.line(0, 0, width, 0, HAIR, 0.75);
  const gap = Math.min(1.05 * em, Math.max(0.6 * em, width * 0.032));
  const minBody = Math.min(width * 0.4, 6.5 * em);
  // Respect railWidth proportionally across 22%–54% without clamping out the lower range at 18pt.
  const railWidth = Math.max(
    width * 0.22,
    Math.min(width * (c.look.railWidth / 100), width - gap - minBody),
  );
  const markInfo = markMetrics(c, s);
  const nameX = markInfo.width ? markInfo.width + 0.55 * em : 0;
  const estCount = estimateCountWidth(c, s, 1.85, true, Math.max(2 * em, railWidth * 0.45));
  const sideRoom = railWidth - nameX - estCount - 0.5 * em;
  const nameStyle = c.style(0.96 * (c.look.headSize / 100), { bold: true });
  // Only place [Mark] Name Count on one row when the name has real room; otherwise stack neatly
  // inside `railWidth` so narrow 2-column rails never overlap even at 200% heading size.
  let railHeight = 0;
  let keepTogetherTop = padTop;
  const railBreaks: number[] = [];
  if (sideRoom >= 4.8 * em) {
    const mark = markBox(d, c, s, 0, padTop, false, railWidth);
    const count = countBlock(
      d,
      c,
      s,
      railWidth,
      padTop,
      1.85,
      true,
      Math.max(1, railWidth - nameX - 4.8 * em),
    );
    keepTogetherTop = padTop + Math.max(mark.height, count.height);
    const nameWidth = Math.max(2 * em, railWidth - nameX - count.width - 0.5 * em);
    let nameH = d.paragraph(
      [{ text: s.name, style: nameStyle }],
      nameX,
      padTop + 0.08 * em,
      nameWidth,
      1.15,
      'left',
      railBreaks,
    );
    if (s.tempoLabel)
      nameH +=
        0.1 * em +
        d.paragraph(
          [{ text: s.tempoLabel, style: c.style(0.72, { color: SUB }) }],
          nameX,
          padTop + nameH + 0.16 * em,
          nameWidth,
          1.25,
          'left',
          railBreaks,
        );
    d.hit('mark', nameX, padTop, nameWidth, nameH, s);
    railHeight = Math.max(nameH + 0.08 * em, count.height, mark.height);
  } else {
    const mark = markBox(d, c, s, 0, padTop, false, railWidth);
    const besideMark = railWidth - (mark.width ? mark.width + 0.35 * em : 0);
    const minCountRoom = Math.min(railWidth * 0.45, 2.2 * em);
    let topH = mark.height;
    if (!mark.width || besideMark >= minCountRoom) {
      const count = countBlock(d, c, s, railWidth, padTop, 1.45, false, besideMark);
      topH = Math.max(mark.height, count.height);
    } else {
      // Mark fills most of the rail (e.g. 22% rail + 200% heading): stack count cleanly below it.
      const countTop = padTop + mark.height + 0.2 * em;
      const count = countBlock(d, c, s, railWidth, countTop, 1.35, false, railWidth);
      topH = mark.height + 0.2 * em + count.height;
    }
    keepTogetherTop = padTop + topH;
    const nameTop = padTop + topH + 0.25 * em;
    let nameH = d.paragraph(
      [{ text: s.name, style: nameStyle }],
      0,
      nameTop,
      railWidth,
      1.15,
      'left',
      railBreaks,
    );
    if (s.tempoLabel)
      nameH +=
        0.08 * em +
        d.paragraph(
          [{ text: s.tempoLabel, style: c.style(0.72, { color: SUB }) }],
          0,
          nameTop + nameH + 0.08 * em,
          railWidth,
          1.25,
          'left',
          railBreaks,
        );
    d.hit('mark', 0, nameTop, railWidth, nameH, s);
    railHeight = topH + 0.25 * em + nameH;
  }

  const bodyX = railWidth + gap;
  const body = bodyBlock(c, s, width - bodyX, { noteSize: 0.88 });
  d.place(body.items, bodyX, padTop);
  for (const hit of body.hits) d.hits.push({ ...hit, x: hit.x + bodyX, y: hit.y + padTop });
  // Keep mark + bar count intact. Below them, body breaks never split body items (and any rail
  // text line straddling a break stays whole in head, bounded by headBottom during pagination);
  // below the body, remaining rail lines split directly on railBreaks.
  const bodyBreaks = (body.breaks ?? []).map((b) => b + padTop);
  const bodyBottom = padTop + body.height;
  const safeBodyBreaks = bodyBreaks.filter((b) => b >= keepTogetherTop);
  const safeRailBreaks = railBreaks.filter((b) => b >= Math.max(keepTogetherTop, bodyBottom - 0.5));
  const breaks = [...new Set([...safeBodyBreaks, ...safeRailBreaks])].sort((a, b) => a - b);
  const headHeight = padTop + Math.max(railHeight, body.height);
  const head: Block = {
    height: headHeight,
    items: d.items,
    hits: d.hits,
    breaks,
    rail: { x: railWidth + gap / 2, gapHalf: gap / 2, y1: 0, y2: headHeight },
  };
  const sheets = sheetsOf(s).map((sheet) => ({
    block: sheetBlock(c, sheet, width, s.look, s),
    gap: 0.4 * em,
  }));
  const row = stack([
    { block: head },
    ...sheets.map((x, i) => ({ ...x, gap: i === 0 ? 0.45 * em : x.gap })),
  ]);
  return { ...row, height: row.height + 0.55 * em };
}

function stackedRow(c: Ctx, s: RenderSection, width: number, first: boolean): Block {
  const d = new Draw();
  const em = c.em;
  const top = 0.48 * em;
  const boldRule = c.em >= 13.5 || c.look.colour === 'roles';
  if (!first || boldRule) d.line(0, 0, width, 0, boldRule ? INK : HAIR, boldRule ? 1.25 : 0.75);
  const mark = markBox(d, c, s, 0, top, false);
  const nameX = mark.width ? mark.width + 0.55 * em : 0;
  const countMax = Math.max(3 * em, width * 0.36);
  const showWord = width >= 260 && !boldRule;
  const count = countBlock(d, c, s, width, top, boldRule ? 1.85 : 1.55, showWord, countMax);
  const nameWidth = Math.max(3 * em, width - nameX - count.width - 0.65 * em);
  const nameStyle = c.style((boldRule ? 1.08 : 0.96) * (c.look.headSize / 100), { bold: true });
  const nameTop =
    top +
    (mark.height > nameStyle.size * 1.2 ? (mark.height - nameStyle.size * 1.15) / 2 : 0.05 * em);
  let nameH = d.paragraph([{ text: s.name, style: nameStyle }], nameX, nameTop, nameWidth, 1.15);
  if (s.tempoLabel) {
    const tempoStyle = c.style(0.74, { color: SUB });
    const singleNameW = measure(s.name, nameStyle.face, nameStyle.size);
    const tempoW = measure(`  ${s.tempoLabel}`, tempoStyle.face, tempoStyle.size);
    if (singleNameW + tempoW <= nameWidth) {
      d.text(nameX + singleNameW, nameTop + nameStyle.size * 0.9, `  ${s.tempoLabel}`, tempoStyle);
    } else {
      nameH +=
        0.08 * em +
        d.paragraph(
          [{ text: s.tempoLabel, style: tempoStyle }],
          nameX,
          nameTop + nameH + 0.08 * em,
          nameWidth,
          1.25,
        );
    }
  }
  d.hit('mark', nameX, top, nameWidth, Math.max(mark.height, nameTop - top + nameH), s);
  const headHeight = top + Math.max(mark.height, nameTop - top + nameH, count.height);
  const head: Block = { height: headHeight, items: d.items, hits: d.hits };
  const body = bodyBlock(c, s, width, { noteSize: boldRule ? 0.95 : 0.88 });
  const sheets = sheetsOf(s).map((sheet) => ({
    block: sheetBlock(c, sheet, width, s.look, s),
    gap: 0.38 * em,
  }));
  const row = stack([
    { block: head },
    ...(body.height ? [{ block: body, gap: 0.3 * em }] : []),
    ...sheets.map((x, i) => ({ ...x, gap: i === 0 ? 0.38 * em : x.gap })),
  ]);
  return { ...row, height: row.height + 0.55 * em };
}

function cueRow(c: Ctx, s: RenderSection, width: number): Block {
  const d = new Draw();
  const em = c.em;
  const pad = 0.42 * em;
  const style = c.style(0.92, { bold: true });
  const detail = s.bars ? `${s.bars} ${s.bars === 1 ? 'bar' : 'bars'}` : '';
  const top = 0.32 * em;
  const h = d.paragraph(
    [
      { text: s.name, style },
      ...(detail ? [{ text: `  ${detail}`, style: c.style(0.8, { color: SUB }) }] : []),
    ],
    0.7 * em + 3,
    top + pad,
    Math.max(3 * em, width - 1.4 * em - 3),
    1.3,
  );
  d.items.unshift({ kind: 'rect', x: 0, y: top, w: width, h: h + 2 * pad, fill: SOFT });
  d.rect(0, top, 3, h + 2 * pad, c.ink.accent);
  d.hit('cue', 0, top, width, h + 2 * pad, s);
  const box: Block = { height: top * 2 + h + 2 * pad, items: d.items, hits: d.hits };
  const sheets = sheetsOf(s).map((sheet, i) => ({
    block: sheetBlock(c, sheet, width, s.look, s),
    gap: i === 0 ? 0 : 0.38 * em,
  }));
  if (!sheets.length) return box;
  const row = stack([{ block: box }, ...sheets]);
  return { ...row, height: row.height + 0.55 * em };
}

function buildGridTile(c: Ctx, s: RenderSection, tileWidth: number): Block {
  const em = c.em;
  const head = new Draw();
  head.line(0, 0, tileWidth, 0, s.cue ? c.ink.accent : INK, 1.5);
  const top = 0.42 * em;
  const mark = s.cue ? { width: 0, height: 0 } : markBox(head, c, s, 0, top, false);
  const count = s.cue
    ? { width: 0, height: 0 }
    : countBlock(head, c, s, tileWidth, top, 1.55, false, tileWidth * 0.42);
  const nameStyle = c.style(0.94 * (c.look.headSize / 100), {
    bold: true,
    color: s.cue ? c.ink.accent : INK,
  });
  const nameX = mark.width ? mark.width + 0.45 * em : 0;
  const nameRoom = tileWidth - nameX - count.width - 0.45 * em;
  let y = top;
  if (nameRoom >= 4 * em || s.cue) {
    const nameW = Math.max(2 * em, s.cue ? tileWidth : nameRoom);
    const nameH = head.paragraph(
      [{ text: s.name, style: nameStyle }],
      nameX,
      top + 0.05 * em,
      nameW,
      1.15,
    );
    head.hit(s.cue ? 'cue' : 'mark', nameX, top, nameW, nameH, s);
    y = top + Math.max(count.height, mark.height, nameH + 0.05 * em);
  } else {
    const topH = Math.max(mark.height, count.height);
    const nameTop = top + topH + 0.2 * em;
    const nameH = head.paragraph([{ text: s.name, style: nameStyle }], 0, nameTop, tileWidth, 1.15);
    head.hit('mark', 0, nameTop, tileWidth, nameH, s);
    y = nameTop + nameH;
  }
  if (s.tempoLabel) {
    y += 0.1 * em;
    y += head.paragraph(
      [{ text: s.tempoLabel, style: c.style(0.7, { color: SUB }) }],
      0,
      y,
      tileWidth,
      1.25,
    );
  }
  const headBlock: Block = { height: y, items: head.items, hits: head.hits };
  const body = bodyBlock(c, s, tileWidth, { lyricItalic: true });
  const sheets = sheetsOf(s).map((sheet) => ({
    block: sheetBlock(c, sheet, tileWidth, s.look, s),
    gap: 0.3 * em,
  }));
  const tile = stack([
    { block: headBlock },
    ...(body.height ? [{ block: body, gap: 0.28 * em }] : []),
    ...sheets,
  ]);
  return { ...tile, height: tile.height + 0.7 * em };
}

function gridTiles(c: Ctx, sections: RenderSection[], width: number, perRow: number): Block[] {
  const em = c.em;
  const gap = 0.9 * em;
  const tileWidth = (width - gap * (perRow - 1)) / perRow;
  const rows: Block[] = [];
  let pending: Block[] = [];

  const flush = () => {
    if (!pending.length) return;
    const d = new Draw();
    let height = 0;
    pending.forEach((tile, j) => {
      const x = j * (tileWidth + gap);
      d.place(tile.items, x, 0);
      for (const hit of tile.hits) d.hits.push({ ...hit, x: hit.x + x });
      height = Math.max(height, tile.height);
    });
    // Preserve every break offset that doesn't slice through any tile in this row.
    const candidates = new Set<number>();
    for (const tile of pending) for (const b of tile.breaks ?? []) candidates.add(b);
    const breaks = [...candidates]
      .sort((a, b) => a - b)
      .filter((b) =>
        pending.every(
          (tile) =>
            b >= tile.height - 0.5 || (tile.breaks ?? []).some((tb) => Math.abs(tb - b) < 0.5),
        ),
      );
    rows.push({ height, items: d.items, hits: d.hits, breaks, full: true });
    pending = [];
  };

  for (const s of sections) {
    const ctx = s.look === c.look ? c : { ...c, look: { ...s.look, layout: c.look.layout } };
    // Sections with attached sheet music get full-width row pagination so long scores split
    // cleanly across pages between systems instead of overflowing a narrow grid cell.
    if (sheetsOf(s).length > 0) {
      flush();
      const fullTile = buildGridTile(ctx, s, width);
      rows.push({ ...fullTile, full: true });
      continue;
    }
    const tile = buildGridTile(ctx, s, tileWidth);
    if (tile.height > 320 && pending.length > 0) flush();
    pending.push(tile);
    if (tile.height > 320 || pending.length >= perRow) flush();
  }
  flush();
  return rows;
}

/* ───────────── Header and form strip ───────────── */

type Head = {
  title: string;
  by: string;
  attribution?: string;
  /** Big figures right of the title: [value, label]. */
  meta: [string, string][];
  warnings: string[];
};

function chartHead(c: Ctx, doc: RenderDocument): Head {
  const meta: [string, string][] = [];
  if (c.look.showMeta && !doc.lyricsOnly)
    meta.push(
      [doc.bpm ? String(doc.bpm) : '—', doc.bpmUnit.toUpperCase()],
      [doc.meter || '—', 'TIME'],
      [doc.totalBars === null ? '?' : String(doc.totalBars), 'BARS'],
    );
  else if (c.look.showMeta && doc.bpm) meta.push([String(doc.bpm), doc.bpmUnit.toUpperCase()]);
  return {
    title: doc.title,
    by: c.look.showBy ? [doc.artist, doc.arrangement].filter(Boolean).join(' · ') : '',
    attribution: doc.attribution || undefined,
    meta,
    warnings: doc.warnings,
  };
}

function headerBlock(
  c: Ctx,
  head: Head,
  width: number,
  songHead?: { left: string; right: string },
): Block {
  const d = new Draw();
  const em = c.em;
  let y = 0;
  if (songHead) {
    const style = c.style(0.78, { color: SUB });
    d.text(0, style.size, songHead.left, style);
    if (songHead.right) {
      const rightRoom = Math.max(0, width - measure(songHead.left, style.face, style.size) - em);
      const text = fitText(songHead.right, style, rightRoom);
      if (text) d.textRight(width, style.size, text, style);
    }
    y += style.size * 1.3 + 0.5 * em;
  }
  const numberStyle = c.style(1.65, { bold: true });
  const labelStyle = c.style(0.64, { color: SUB });
  const columns = head.meta.map(([value, label]) => ({
    value,
    label,
    width: Math.max(
      measure(value, numberStyle.face, numberStyle.size),
      measure(label, labelStyle.face, labelStyle.size),
    ),
  }));
  const metaWidth =
    columns.reduce((sum, col) => sum + col.width, 0) + Math.max(0, columns.length - 1) * 1.2 * em;
  const metaHeight = columns.length ? numberStyle.size + labelStyle.size * 1.4 : 0;
  const leftWidth = Math.max(8 * em, width - metaWidth - (columns.length ? 16 : 0));
  const titleStyle = c.style(2.2 * (c.look.titleSize / 100), { bold: true });
  const top = y;
  let left = d.paragraph([{ text: head.title, style: titleStyle }], 0, y, leftWidth, 1.06);
  if (head.by)
    left +=
      0.32 * em +
      d.paragraph(
        [{ text: head.by, style: c.style(0.9, { color: SUB }) }],
        0,
        y + left + 0.32 * em,
        leftWidth,
        1.28,
      );
  if (head.attribution)
    left +=
      0.2 * em +
      d.paragraph(
        [{ text: head.attribution, style: c.style(0.68, { color: SUB, italic: true }) }],
        0,
        y + left + 0.2 * em,
        leftWidth,
        1.25,
      );
  // Tempo, time and bars sit right of the title, bottom-aligned with it.
  const height = Math.max(left, metaHeight);
  let x = width;
  for (const col of [...columns].reverse()) {
    d.textRight(
      x,
      top + height - labelStyle.size * 1.4 - numberStyle.size * 0.12,
      col.value,
      numberStyle,
    );
    d.textRight(x, top + height - labelStyle.size * 0.3, col.label, labelStyle);
    x -= col.width + 1.2 * em;
  }
  y = top + height + 0.65 * em;
  d.line(0, y, width, y, INK, 1.5);
  d.hit('title', 0, top, width, y - top);
  y += 0.85 * em;
  if (head.warnings.length) {
    const pad = 0.4 * em;
    const h = d.paragraph(
      [
        { text: 'DRAFT / REVIEW  ', style: c.style(0.78, { bold: true }) },
        { text: head.warnings.join(' '), style: c.style(0.78) },
      ],
      0.7 * em + 2.25,
      y + pad,
      width - 1.4 * em - 2.25,
      1.3,
    );
    d.items.unshift({ kind: 'rect', x: 0, y, w: width, h: h + 2 * pad, fill: SOFT });
    d.rect(0, y, 2.25, h + 2 * pad, INK);
    d.hit('title', 0, y, width, h + 2 * pad);
    y += h + 2 * pad + 0.85 * em;
  }
  return { height: y, items: d.items, hits: d.hits, full: true };
}

const SHORT: [RegExp, string][] = [
  [/^Pre-Chorus/, 'Pre'],
  [/^Post-Chorus/, 'Post'],
  [/^Chorus/, 'Ch'],
  [/^Verse/, 'V'],
  [/^Bridge/, 'Br'],
  [/^Intro/, 'In'],
  [/^Outro/, 'Out'],
  [/^Instrumental/, 'Inst'],
];
const shortName = (name: string) =>
  SHORT.reduce((text, [pattern, short]) => text.replace(pattern, short), name);

function formBlock(c: Ctx, doc: RenderDocument, width: number): Block | null {
  const look = c.look;
  if (look.form === 'off' || doc.lyricsOnly || !doc.sections.length) return null;
  const d = new Draw();
  const em = c.em;
  const markOf = (s: RenderSection) => (look.formMarks ? s.mark : '');
  const items = doc.sections.map((s) => ({ s, bars: s.bars || (s.cue ? 1 : 4) }));
  // Cue rows are call-outs between sections: they take no bars of the song.
  const total = Math.max(
    1,
    items.reduce((sum, x) => sum + (x.s.cue ? 0 : x.bars), 0),
  );
  let height = 0;
  if (look.form === 'text') {
    const runs: Run[] = [];
    items.forEach(({ s }, i) => {
      if (i) runs.push({ text: '  ›  ', style: c.style(0.84, { color: SUB }) });
      if (s.cue)
        runs.push({
          text: `▲ ${s.name}`,
          style: c.style(0.84, { bold: true, color: c.ink.accent }),
        });
      else {
        const m = markOf(s);
        if (m)
          runs.push({
            text: `${m} `,
            style: c.style(0.84, { bold: true, color: c.ink.mark(s.role) }),
          });
        // Secondary ink as well as bold: the handwritten face has a single weight.
        runs.push(
          { text: `${s.name} `, style: c.style(0.84) },
          { text: s.count, style: c.style(0.84, { bold: true, color: SUB }) },
        );
      }
    });
    height = d.paragraph(runs, 0, 0, width, 1.65);
  } else if (look.form === 'timeline') {
    const label = c.style(0.68);
    const num = c.style(0.6, { color: SUB });
    const bandTop = label.size * 1.35;
    const bandHeight = 0.48 * em;
    const numY = bandTop + bandHeight + 0.35 * em + num.size;
    const endLabel = doc.totalBars !== null && doc.totalBars > 1 ? String(doc.totalBars) : '';
    const endLeft = width - (endLabel ? measure(endLabel, num.face, num.size) + 0.35 * em : 0);
    let lastNumRight = -Infinity;
    let x = 0;
    // Bar numbers are only true up to the first section whose length nobody knows.
    let at: number | null = 1;
    for (const { s, bars } of items) {
      if (s.cue) {
        d.line(x + 0.1 * em, bandTop - 2, x + 0.1 * em, bandTop + bandHeight + 2, c.ink.accent, 2);
        continue;
      }
      const w = (bars / total) * width;
      d.line(x, 0, x, bandTop + bandHeight + 0.35 * em, INK, 1);
      const m = markOf(s);
      const rawName = bars <= 4 ? shortName(s.name) : s.name;
      const room = w - 0.45 * em;
      const text = fitText(`${m ? `${m} ` : ''}${rawName}`, label, room);
      const bold = { ...label, face: c.face(true), color: c.ink.mark(s.role) };
      if (m && text.startsWith(m + ' ')) {
        d.text(x + 0.25 * em, label.size, m, bold);
        d.text(
          x + 0.25 * em + measure(m + ' ', bold.face, bold.size),
          label.size,
          text.slice(m.length + 1),
          label,
        );
      } else if (text) {
        d.text(x + 0.25 * em, label.size, text, label);
      } else if (m && measure(m, bold.face, bold.size) <= room) {
        d.text(x + 0.25 * em, label.size, m, bold);
      }
      const fill = c.ink.fill(s.role) ?? c.ink.band(s.role);
      d.rect(
        x + 0.25 * em,
        bandTop,
        Math.max(1, w - 0.45 * em),
        bandHeight,
        fill ?? undefined,
        fill ?? INK,
        0.75,
      );
      const numText = at === null ? '' : String(at);
      const numX = x + 0.2 * em;
      const numW = measure(numText, num.face, num.size);
      if (numText && numX >= lastNumRight + 0.35 * em && numX + numW <= endLeft) {
        d.text(numX, numY, numText, num);
        lastNumRight = numX + numW;
      }
      if (at !== null) at = s.bars === null ? null : at + bars;
      x += w;
    }
    if (endLabel) d.textRight(width, numY, endLabel, num);
    height = bandTop + bandHeight + 0.35 * em + num.size * 1.3;
  } else if (look.form === 'lanes') {
    const allLanes: [string, Role[]][] = [
      ['Verse', ['verse']],
      ['Pre-chorus', ['pre-chorus']],
      ['Chorus', ['chorus', 'post-chorus']],
      ['Other', []],
    ];
    const known = new Set(allLanes.flatMap(([, roles]) => roles));
    const lanes = allLanes.filter(([, roles]) =>
      items.some(({ s }) => !s.cue && (roles.length ? roles.includes(s.role) : !known.has(s.role))),
    );
    const labelStyle = c.style(0.66, { color: SUB });
    const markStyle = c.style(0.66, { bold: true });
    const labelWidth =
      Math.max(...lanes.map(([lbl]) => measure(lbl, labelStyle.face, labelStyle.size))) + 0.8 * em;
    const trackWidth = Math.max(4 * em, width - labelWidth);
    const laneHeight = 1.2 * em;
    lanes.forEach(([label, roles], lane) => {
      const y = lane * (laneHeight + 2);
      d.text(0, y + laneHeight / 2 + labelStyle.size * 0.34, label, labelStyle);
      d.line(labelWidth, y + laneHeight, width, y + laneHeight, HAIR, 0.75);
      let at = 0;
      for (const { s, bars } of items) {
        if (s.cue) continue;
        const inLane = roles.length ? roles.includes(s.role) : !known.has(s.role);
        if (inLane) {
          const x = labelWidth + (at / total) * trackWidth;
          const w = (bars / total) * trackWidth;
          const fill = c.ink.fill(s.role) ?? c.ink.band(s.role) ?? WHITE;
          d.rect(x, y + 1, w, laneHeight - 2, fill, c.ink.fill(s.role) ?? INK, 0.75);
          const light =
            fill === WHITE || fill === SHADE || fill.startsWith('#d') || !c.ink.fill(s.role);
          const m = markOf(s);
          if (m && measure(m, markStyle.face, markStyle.size) < w - 2)
            d.text(
              x + (w - measure(m, markStyle.face, markStyle.size)) / 2,
              y + laneHeight / 2 + markStyle.size * 0.34,
              m,
              { ...markStyle, color: light ? INK : WHITE },
            );
        }
        at += bars;
      }
    });
    height = lanes.length * (laneHeight + 2);
  } else {
    // Blocks and Labelled: proportional boxes.
    const labelled = look.form === 'labelled';
    const boxHeight = (labelled ? 2.75 : 1.75) * em;
    const cueWidth = 0.45 * em;
    const cues = items.filter((x) => x.s.cue).length;
    const songBars = items.filter((x) => !x.s.cue).reduce((sum, x) => sum + x.bars, 0);
    const room = width - cues * (cueWidth + 2) - (items.length - cues - 1) * 2;
    let x = 0;
    for (const { s, bars } of items) {
      if (s.cue) {
        d.rect(x, 0, cueWidth, boxHeight, c.ink.accent);
        x += cueWidth + 2;
        continue;
      }
      const w = (bars / Math.max(1, songBars)) * room;
      const fill = c.ink.fill(s.role) ?? c.ink.band(s.role);
      const dark = !!c.ink.fill(s.role);
      d.rect(x, 0, w, boxHeight, fill ?? undefined, fill ?? INK, 0.75);
      const colour = dark ? WHITE : INK;
      const m = markOf(s);
      if (labelled) {
        const label = c.style(0.7, { color: colour });
        const bold = { ...label, face: c.face(true) };
        const innerW = w - 0.55 * em;
        const raw = `${m ? `${m} ` : ''}${bars <= 4 ? shortName(s.name) : s.name}`;
        const text = fitText(raw, label, innerW);
        if (m && text.startsWith(m + ' ')) {
          d.text(x + 0.28 * em, boxHeight * 0.42, m, bold);
          d.text(
            x + 0.28 * em + measure(m + ' ', bold.face, bold.size),
            boxHeight * 0.42,
            text.slice(m.length + 1),
            label,
          );
        } else if (text) {
          d.text(x + 0.28 * em, boxHeight * 0.42, text, label);
        } else if (m && measure(m, bold.face, bold.size) <= innerW) {
          d.text(x + 0.28 * em, boxHeight * 0.42, m, bold);
        }
        const countStyle = c.style(0.86, { bold: true, color: colour });
        const countText = fitText(s.count, countStyle, innerW);
        if (countText) d.text(x + 0.28 * em, boxHeight * 0.82, countText, countStyle);
      } else {
        const style = c.style(0.74, { bold: true, color: colour });
        const text = m || fitText(shortName(s.name), style, w - 4);
        if (text) {
          const mw = measure(text, style.face, style.size);
          if (mw < w - 2) d.text(x + (w - mw) / 2, boxHeight / 2 + style.size * 0.34, text, style);
        }
      }
      x += w + 2;
    }
    height = boxHeight;
  }
  d.hit('form', 0, 0, width, height);
  return { height: height + 0.95 * em, items: d.items, hits: d.hits, full: true };
}

function notesBlock(c: Ctx, text: string, width: number): Block {
  const d = new Draw();
  const breaks: number[] = [];
  const h = d.paragraph(
    [{ text, style: c.style(0.86 * (c.look.noteSize / 100)) }],
    0,
    0,
    Math.min(width, 46 * c.em),
    1.35,
    'left',
    breaks,
  );
  d.hit('notes', 0, 0, width, h);
  return { height: h + 0.85 * c.em, items: d.items, hits: d.hits, breaks, full: true };
}

/* ───────────── A chart as blocks ───────────── */

type Unit = { label: string; footer: string; blocks: Block[]; cols: number; colGap: number };

function lyricsOnlyBlocks(c: Ctx, s: RenderSection, width: number): Block[] {
  const stanzas: string[][] = [[]];
  for (const line of s.lyrics) {
    if (!line.trim()) {
      if (stanzas.at(-1)!.length) stanzas.push([]);
    } else stanzas.at(-1)!.push(line);
  }
  return stanzas
    .filter((lines) => lines.length)
    .map((lines) => {
      const body = bodyBlock(
        c,
        { ...s, lyrics: lines, notes: '', vocalEntry: '', cues: [], changes: [] },
        width,
        {},
      );
      return { ...body, gap: 0.75 * c.em };
    });
}

function chartBlocks(
  c: Ctx,
  doc: RenderDocument,
  width: number,
  songHead?: { left: string; right: string },
) {
  const look = c.look;
  const flowCols = look.layout === 'grid' && !doc.lyricsOnly ? 1 : look.cols;
  const colGap = 18;
  const colWidth = (width - colGap * (flowCols - 1)) / flowCols;
  const blocks: Block[] = [headerBlock(c, chartHead(c, doc), width, songHead)];
  const form = formBlock(c, doc, width);
  if (form) blocks.push(form);
  if (doc.notes) blocks.push(notesBlock(c, doc.notes, width));
  if (doc.lyricsOnly) {
    blocks.push(...lyricsOnlyBlocks(c, doc.sections[0], colWidth));
  } else if (look.layout === 'grid') {
    const perRow = look.orient === 'landscape' ? (c.em >= 14 ? 3 : 4) : c.em >= 14 ? 2 : 3;
    blocks.push(...gridTiles(c, doc.sections, width, perRow));
  } else {
    let first = true;
    for (const s of doc.sections) {
      const ctx = s.look === look ? c : { ...c, look: { ...s.look, layout: look.layout } };
      if (s.cue) blocks.push(cueRow(ctx, s, colWidth));
      else if (look.layout === 'stacked') blocks.push(stackedRow(ctx, s, colWidth, first));
      else blocks.push(railRow(ctx, s, colWidth));
      first = false;
    }
  }
  return { blocks, cols: flowCols, colGap };
}

/* ───────────── Pagination ───────────── */

type Frame = { width: number; height: number; margin: number; footer: number };
type RawPage = { items: Item[]; hits: Hit[]; guides: RailGuide[] };

/** Lay blocks onto pages: full-width blocks at the top, the rest in columns, each block kept
 * whole where it fits on a fresh page and split at a break point otherwise. */
function paginate(unit: Unit, frame: Frame): RawPage[] {
  const contentWidth = frame.width - 2 * frame.margin;
  const available = frame.height - 2 * frame.margin - frame.footer;
  const colWidth = (contentWidth - unit.colGap * (unit.cols - 1)) / unit.cols;
  const pages: RawPage[] = [];
  let page: RawPage = { items: [], hits: [], guides: [] };
  let fullBottom = 0;
  let col = 0;
  let y = 0;
  const newPage = () => {
    page = { items: [], hits: [], guides: [] };
    pages.push(page);
    fullBottom = 0;
    col = 0;
    y = 0;
  };
  newPage();
  const put = (block: Block, x: number, top: number) => {
    const ox = frame.margin + x;
    const oy = frame.margin + top;
    for (const item of block.items) page.items.push(moveItem(item, ox, oy));
    for (const hit of block.hits) page.hits.push({ ...hit, x: hit.x + ox, y: hit.y + oy });
    if (block.rail) {
      const colLeft = ox;
      const guideX = ox + block.rail.x;
      const y1 = oy + block.rail.y1;
      const y2 = oy + block.rail.y2;
      // Merge only contiguous rail segments so the guide never cuts across inline drum staves or cue bars.
      const existing = page.guides.find(
        (g) =>
          Math.abs(g.colLeft - colLeft) < 0.5 &&
          Math.abs(g.x - guideX) < 0.5 &&
          y1 <= g.y2 + 12 &&
          y2 >= g.y1 - 12,
      );
      if (existing) {
        existing.y1 = Math.min(existing.y1, y1);
        existing.y2 = Math.max(existing.y2, y2);
      } else {
        page.guides.push({ colLeft, colWidth, x: guideX, gapHalf: block.rail.gapHalf, y1, y2 });
      }
    }
  };
  const advance = () => {
    if (col < unit.cols - 1) {
      col++;
      y = fullBottom;
    } else newPage();
  };
  const queue = [...unit.blocks];
  while (queue.length) {
    let block = queue.shift()!;
    if (block.full) {
      // Full-width blocks stack above the columns; once columns have begun they start a page.
      if (col > 0) newPage();
      if (y + block.height > available) {
        const split = [...(block.breaks ?? [])].reverse().find((b) => b > 0 && b <= available - y);
        // Whole on a fresh page if it fits one; otherwise split at a line, running on.
        if (y > 0 && (block.height <= available || split === undefined)) {
          newPage();
          queue.unshift(block);
          continue;
        }
        if (split !== undefined) {
          const [head, tail] = splitBlock(block, split);
          put(head, 0, y);
          newPage();
          queue.unshift({ ...tail, full: true });
          continue;
        }
      }
      put(block, 0, y);
      y += block.height;
      fullBottom = y;
      continue;
    }
    const gap = y > fullBottom ? (block.gap ?? 0) : 0;
    const room = available - y - gap;
    if (block.height <= room) {
      put(block, col * (colWidth + unit.colGap), y + gap);
      y += gap + block.height;
      continue;
    }
    const fresh = available - fullBottom;
    const breaks = (block.breaks ?? []).filter((b) => b > 0 && b < block.height);
    const fitsAt = (b: number, limit: number) => b <= limit && headBottom(block, b) <= limit;
    const split = [...breaks].reverse().find((b) => fitsAt(b, room));
    // Keep a block whole when it fits a fresh column and splitting would strand a sliver.
    const worthSplitting = split !== undefined && (block.height > fresh || room > fresh * 0.3);
    if (!worthSplitting) {
      if (y > fullBottom) {
        advance();
        queue.unshift(block);
        continue;
      }
      // Too tall to start under this page's header, but either fits or splits cleanly on a fresh page.
      if (
        fullBottom > 0 &&
        (block.height <= available || breaks.some((b) => fitsAt(b, available)))
      ) {
        newPage();
        queue.unshift(block);
        continue;
      }
      // Taller than a whole column with nowhere to split: let it run off the page.
      put(block, col * (colWidth + unit.colGap), y);
      y += block.height;
      continue;
    }
    const [head, tail] = splitBlock(block, split!);
    put(head, col * (colWidth + unit.colGap), y + gap);
    advance();
    block = tail;
    queue.unshift(block);
  }
  return pages;
}

function headBottom(block: Block, at: number): number {
  let max = at;
  for (const item of block.items) {
    if (itemTop(item) < at - 0.01) max = Math.max(max, itemBottom(item));
  }
  return max;
}

function splitBlock(block: Block, at: number): [Block, Block] {
  const hb = headBottom(block, at);
  const head: Block = {
    height: hb,
    items: [],
    hits: [],
    ...(block.rail && block.rail.y1 < at
      ? {
          rail: {
            x: block.rail.x,
            gapHalf: block.rail.gapHalf,
            y1: block.rail.y1,
            y2: Math.min(block.rail.y2, hb),
          },
        }
      : {}),
  };
  const tail: Block = {
    height: block.height - at,
    items: [],
    hits: [],
    breaks: (block.breaks ?? []).filter((b) => b > at).map((b) => b - at),
    ...(block.rail && block.rail.y2 > at
      ? {
          rail: {
            x: block.rail.x,
            gapHalf: block.rail.gapHalf,
            y1: Math.max(0, block.rail.y1 - at),
            y2: block.rail.y2 - at,
          },
        }
      : {}),
  };
  for (const item of block.items) {
    if (itemTop(item) < at - 0.01) head.items.push(item);
    else tail.items.push(moveItem(item, 0, -at));
  }
  for (const hit of block.hits) {
    if (hit.y < at) head.hits.push({ ...hit, h: Math.min(hit.h, at - hit.y) });
    if (hit.y + hit.h > at)
      tail.hits.push({
        ...hit,
        y: Math.max(0, hit.y - at),
        h: hit.y + hit.h - Math.max(at, hit.y),
      });
  }
  return [head, tail];
}

function frameFor(
  look: {
    paper: 'A4' | 'Letter';
    orient: 'portrait' | 'landscape';
    margin: keyof typeof MARGIN;
    footer: boolean;
  },
  em: number,
): Frame {
  const { width, height } = pageSize(look);
  return { width, height, margin: MARGIN[look.margin], footer: look.footer ? 1.8 * em : 0 };
}

function finishPages(
  units: { unit: Unit; pages: RawPage[] }[],
  frame: Frame,
  look: { footer: boolean; font: PrintFamily; base?: number },
  em: number,
): Page[] {
  const total = units.reduce((sum, u) => sum + u.pages.length, 0);
  const out: Page[] = [];
  for (const { unit, pages } of units) {
    for (const page of pages) {
      const d = new Draw();
      if (look.footer) {
        const style = {
          face: faceFor(look.font, { bold: false, italic: false }),
          size: 0.68 * em,
          color: SUB,
        };
        const bold = {
          ...style,
          face: faceFor(look.font, { bold: true, italic: false }),
          color: INK,
        };
        const y = frame.height - frame.margin * 0.5;
        const number = `${out.length + 1} / ${total}`;
        const right = frame.width - frame.margin;
        const room = right - frame.margin - measure(number, style.face, style.size) - 12;
        const label = fitText(unit.label, bold, room);
        d.text(frame.margin, y, label, bold);
        if (unit.footer && label === unit.label)
          d.text(
            frame.margin + measure(label, bold.face, bold.size),
            y,
            fitText(` · ${unit.footer}`, style, room - measure(label, bold.face, bold.size)),
            style,
          );
        d.textRight(right, y, number, style);
      }
      out.push({
        width: frame.width,
        height: frame.height,
        items: [...page.items, ...d.items],
        hits: [{ el: 'page', x: 0, y: 0, w: frame.width, h: frame.height }, ...page.hits],
        ...(page.guides.length ? { guides: page.guides } : {}),
      });
    }
  }
  return out;
}

/* ───────────── Public entry points ───────────── */

/** Fit on one page shrinks from the chosen base size until the chart fits one page; it never
 * blows up a short chart past the user's chosen type size. */
const FIT_SCALES = [1, 0.94, 0.88, 0.82, 0.76, 0.7, 0.65, 0.6];

function layoutUnit(look: ChartLook, build: (c: Ctx, width: number) => Unit) {
  const tries = look.fit ? FIT_SCALES : [1];
  let fallback: { unit: Unit; pages: RawPage[]; em: number } | undefined;
  for (const scale of tries) {
    const c = context(look, scale);
    const frame = frameFor(look, look.base);
    const unit = build(c, frame.width - 2 * frame.margin);
    const pages = paginate(unit, frame);
    if (scale === 1) fallback = { unit, pages, em: c.em };
    if (pages.length <= 1) return { unit, pages, em: c.em };
  }
  return fallback!;
}

export type SetlistCover = {
  /** What the cover calls the collection, unless it is a setlist. */
  kind?: string;
  name: string;
  notes: string;
  entries: { title: string; detail: string; tempo: string; bars: string; note: string }[];
};

function coverBlocks(c: Ctx, cover: SetlistCover, width: number): Block[] {
  const em = c.em;
  const head = new Draw();
  let y = 0;
  y += head.paragraph(
    [{ text: cover.name, style: c.style(2.2 * (c.look.titleSize / 100), { bold: true }) }],
    0,
    0,
    width,
    1.06,
  );
  if (c.look.showBy)
    y +=
      0.32 * em +
      head.paragraph(
        [
          {
            text: `${cover.kind ?? 'Setlist'} · ${cover.entries.length} song${cover.entries.length === 1 ? '' : 's'}`,
            style: c.style(0.9, { color: SUB }),
          },
        ],
        0,
        y + 0.32 * em,
        width,
        1.28,
      );
  y += 0.65 * em;
  head.line(0, y, width, y, INK, 1.5);
  head.hit('title', 0, 0, width, y);
  y += 0.85 * em;
  if (cover.notes.trim()) {
    const start = y;
    y +=
      head.paragraph(
        [{ text: cover.notes.trim(), style: c.style(0.86 * (c.look.noteSize / 100)) }],
        0,
        y,
        Math.min(width, 46 * em),
        1.35,
      ) +
      0.85 * em;
    head.hit('notes', 0, start, width, y - start);
  }
  const blocks: Block[] = [{ height: y, items: head.items, hits: head.hits, full: true }];
  cover.entries.forEach((entry, i) => {
    const d = new Draw();
    const pad = 0.65 * em;
    d.line(0, 0, width, 0, HAIR, 0.75);
    const numberStyle = c.style(1.6, { bold: true });
    d.text(0, pad + numberStyle.size * 0.8, String(i + 1), numberStyle);
    const x = 2.2 * em + 0.8 * em;
    const tempoStyle = c.style(1.02, { bold: true });
    const smallStyle = c.style(0.76, { color: SUB });
    const right = Math.max(
      measure(entry.tempo, tempoStyle.face, tempoStyle.size),
      measure(entry.bars, smallStyle.face, smallStyle.size),
    );
    const textWidth = Math.max(6 * em, width - x - right - 0.8 * em);
    let h = d.paragraph(
      [{ text: entry.title, style: c.style(1.1, { bold: true }) }],
      x,
      pad,
      textWidth,
      1.2,
    );
    h += d.paragraph(
      [{ text: entry.detail, style: c.style(0.82, { color: SUB }) }],
      x,
      pad + h,
      textWidth,
      1.3,
    );
    d.textRight(width, pad + tempoStyle.size * 0.9, entry.tempo, tempoStyle);
    d.textRight(width, pad + tempoStyle.size * 1.2 + smallStyle.size, entry.bars, smallStyle);
    if (entry.note.trim() && c.look.transitions)
      h +=
        0.35 * em +
        d.paragraph(
          [{ text: `→ ${entry.note.trim()}`, style: c.style(0.82, { italic: true }) }],
          x,
          pad + h + 0.35 * em,
          textWidth,
          1.3,
        );
    const height =
      pad * 2 + Math.max(h, numberStyle.size, tempoStyle.size * 1.2 + smallStyle.size * 1.3);
    d.hit('cover', 0, 0, width, height);
    blocks.push({ height, items: d.items, hits: d.hits, full: true });
  });
  return blocks;
}

/** Pages for one chart. */
export function layoutChart(doc: RenderDocument): Page[] {
  return layoutSet(null, [{ document: doc, note: '' }], doc.look);
}

/** Pages for a setlist: an optional running-order cover, then each song from a new page. */
export function layoutSet(
  cover: SetlistCover | null,
  entries: readonly { document: RenderDocument; note: string }[],
  look: ChartLook,
): Page[] {
  const frame = frameFor(look, look.base);
  const units: { unit: Unit; pages: RawPage[] }[] = [];
  if (cover && look.cover) {
    const c = context(look, 1);
    const unit: Unit = {
      label: cover.name,
      footer: cover.kind ?? 'Setlist',
      blocks: coverBlocks(c, cover, frame.width - 2 * frame.margin),
      cols: 1,
      colGap: 0,
    };
    units.push({ unit, pages: paginate(unit, frame) });
  }
  entries.forEach(({ document: doc, note }, i) => {
    const songHead = cover
      ? {
          left: `Song ${i + 1} of ${entries.length}`,
          right: note.trim() && look.transitions ? `Transition: ${note.trim()}` : '',
        }
      : undefined;
    const laid = layoutUnit(doc.look, (c, width) => ({
      label: doc.title,
      footer: [doc.artist, doc.arrangement].filter(Boolean).join(' · '),
      ...chartBlocks(c, doc, width, songHead),
    }));
    units.push({ unit: laid.unit, pages: laid.pages });
  });
  return finishPages(units, frame, look, look.base);
}

/** Pages for a standalone score. */
export function layoutScore(sheet: DrumSheet, look: ScoreLook): Page[] {
  const em = 11.5;
  const c = context(
    { ...STAND_INK, font: look.font, base: em, titleSize: look.titleSize } as ChartLook,
    1,
  );
  const frame = frameFor(look, em);
  const width = frame.width - 2 * frame.margin;
  const title = scoreName(sheet);
  const head: Head = {
    title,
    by: 'Drums',
    // A tempo is a mark in the music, and may change on the way: time and bars only.
    meta: look.showMeta
      ? [
          [meterLabel(sheet), 'TIME'],
          [String(sheet.bars.length), 'BARS'],
        ]
      : [],
    warnings: [],
  };
  const blocks: Block[] = [headerBlock(c, head, width)];
  if (look.legend) {
    const key = engraveKitKey(width, 3.4, c.face(), 0.74 * em, INK, SUB);
    const d = new Draw();
    d.place(key.items, 0, 0);
    d.hit('legend', 0, 0, width, key.height);
    blocks.push({ height: key.height + 0.6 * em, items: d.items, hits: d.hits, full: true });
  }
  const space = 4.8 * (look.staffSize / 100);
  const systems = engraveCached(sheet, {
    width,
    space,
    perLine: look.perLine === 'auto' ? 'auto' : Number(look.perLine),
    simile: look.simile,
    barNumbers: look.barNos,
    face: c.face(),
    italic: c.face(false, true),
    ink: INK,
    sub: SUB,
  });
  for (const system of systems) {
    const d = new Draw();
    d.place(system.items, 0, 0);
    d.hit('staff', 0, 0, width, system.height);
    blocks.push({ height: system.height, items: d.items, hits: d.hits, gap: space * 1.6 });
  }
  const unit: Unit = { label: title, footer: 'Drums', blocks, cols: 1, colGap: 0 };
  return finishPages([{ unit, pages: paginate(unit, frame) }], frame, look, em);
}

const STAND_INK = { colour: 'ink', accent: INK } as const;
