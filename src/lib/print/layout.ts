import type { Role } from '../model-core';
import { barMeter, scoreName, type DrumSheet } from '../drums';
import type { RenderDocument, RenderSection } from '../render';
import { faceFor, type FaceId, type PrintFamily } from './faces';
import { measure, segments } from './fonts';
import { itemTop, moveItem, type Hit, type Item, type Page } from './display';
import type { ChartLook, Element, ScoreLook } from './look';
import { engraveKitKey, engraveSheet, type EngraveOptions, type EngravedSystem } from './notation';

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
      if (line.pieces.length && line.width + gap + w > width) breakLine();
      if (space && line.pieces.length) push(' ', space.style, gap);
      space = null;
      if (w <= width) {
        push(token, run.style, w);
        continue;
      }
      for (const char of token) {
        const cw = measure(char, run.style.face, run.style.size);
        if (line.pieces.length && line.width + cw > width) breakLine();
        push(char, run.style, cw);
      }
    }
    line.size = Math.max(line.size, run.style.size);
  }
  if (line.pieces.length) lines.push(line);
  return lines;
}

/** Text shortened with an ellipsis to fit a width. */
function fitText(text: string, style: TextStyle, width: number) {
  if (measure(text, style.face, style.size) <= width) return text;
  const chars = [...text];
  while (chars.length && measure(chars.join('') + '…', style.face, style.size) > width) chars.pop();
  return chars.join('').trimEnd() + '…';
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
  const key = JSON.stringify(options);
  let systems = cache.get(key);
  if (!systems) cache.set(key, (systems = engraveSheet(sheet, options)));
  return systems;
}

const firstBarOf = (sheet: DrumSheet): DrumSheet => ({
  ...sheet,
  bars: sheet.bars.slice(0, 1),
  ...(sheet.meters ? { meters: [barMeter(sheet, 0)] } : {}),
});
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
    shown = firstBars.get(sheet) ?? firstBarOf(sheet);
    firstBars.set(sheet, shown);
  }
  // Staff space: 4.65 pt at 11 pt type and 100%, then the look's size and the placement's own.
  const space = 4.65 * (c.em / 11) * (look.notationSize / 100) * ((sheet.scale ?? 100) / 100);
  const caption = `${sheet.name?.trim() || ''}${first && sheet.bars.length > 1 ? `${sheet.name?.trim() ? ' · ' : ''}bar 1 of ${sheet.bars.length}` : ''}`;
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
    width: first ? Math.min(width, space * 36) : width,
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
  for (const { block, x = 0, gap = 0 } of parts) {
    if (y > 0) y += gap;
    if (y > 0) breaks.push(y);
    d.place(block.items, x, y);
    for (const hit of block.hits) d.hits.push({ ...hit, x: hit.x + x, y: hit.y + y });
    for (const b of block.breaks ?? []) breaks.push(y + b);
    y += block.height;
  }
  return { height: y, items: d.items, hits: d.hits, breaks };
}

/* ───────────── Section body (lyrics, notes, entry, cues, changes) ───────────── */

function bodyBlock(
  c: Ctx,
  s: RenderSection,
  width: number,
  opts: { lyricItalic?: boolean; noteSize?: number; cueSheets?: boolean },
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
        ? d.paragraph([{ text: line, style }], 0, y, width, 1.38)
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
    y += d.paragraph(
      [{ text: `→ ${cue.text}`, style: c.style(0.8, { bold: true, color: c.ink.accent }) }],
      0,
      y,
      width,
      1.3,
    );
    d.hit('cue', 0, start, width, y - start, s);
  }
  if (s.changes.length) {
    if (y) y += gap;
    const start = y;
    for (const change of s.changes)
      y += d.paragraph(
        [
          { text: `${change.bar}: `, style: c.style(0.76, { bold: true }) },
          { text: change.text, style: c.style(0.76, { color: SUB }) },
        ],
        0,
        y,
        width,
        1.35,
      );
    d.hit('mark', 0, start, width, y - start, s);
  }
  return { height: y, items: d.items, hits: d.hits, breaks };
}

/** Sheets under a section: its own, then those on its written cues. */
function sheetsOf(s: RenderSection) {
  return [...s.sheets, ...s.cues.flatMap((cue) => cue.sheets)];
}

/* ───────────── Rehearsal marks and counts ───────────── */

function markBox(d: Draw, c: Ctx, s: RenderSection, x: number, top: number, filled: boolean) {
  if (!s.mark) return 0;
  const style = c.style(0.86 * (c.look.headSize / 100), { bold: true });
  const size = style.size * 1.75;
  const width = Math.max(size, measure(s.mark, style.face, style.size) + style.size * 0.6);
  const colour = c.ink.mark(s.role);
  const fill = filled || c.look.colour === 'roles';
  d.rect(x, top, width, size, fill ? colour : undefined, fill ? undefined : colour, 1.2);
  d.text(
    x + (width - measure(s.mark, style.face, style.size)) / 2,
    top + size / 2 + style.size * 0.34,
    s.mark,
    { ...style, color: fill ? WHITE : colour },
  );
  d.hit('mark', x, top, width, size, s);
  return width;
}

/** The big count, right-aligned at `right`, with its small word underneath. */
function countBlock(
  d: Draw,
  c: Ctx,
  s: RenderSection,
  right: number,
  top: number,
  size: number,
  word: boolean,
) {
  if (c.look.layout !== 'roadmap' && s.count.length > 4) {
    // An expression ("until cue") reads as words, not a numeral.
    const style = c.style(0.8, { bold: true });
    const h = d.paragraph(
      [{ text: s.count, style }],
      right - 7 * c.em,
      top,
      7 * c.em,
      1.2,
      'right',
    );
    d.hit('count', right - 7 * c.em, top, 7 * c.em, h, s);
    return { width: Math.min(7 * c.em, measure(s.count, style.face, style.size)), height: h };
  }
  const style = c.style(size * (c.look.countSize / 100), { bold: true });
  const w = measure(s.count, style.face, style.size);
  d.textRight(right, top + style.size * 0.78, s.count, style);
  let height = style.size * 0.86;
  if (word && s.countWord) {
    const small = { ...c.style(0.34 * size * (c.look.countSize / 100), { color: SUB }) };
    d.textRight(right, top + height + small.size * 1.1, s.countWord, small);
    height += small.size * 1.35;
  }
  d.hit('count', right - w, top, w, height, s);
  return {
    width: Math.max(w, word ? measure(s.countWord, c.face(), 0.34 * size * c.em) : 0),
    height,
  };
}

/* ───────────── Layouts ───────────── */

function standRow(c: Ctx, s: RenderSection, width: number, stage: boolean): Block {
  const d = new Draw();
  const em = c.em;
  const padTop = (stage ? 0.45 : 0.55) * em;
  d.line(0, 0, width, 0, stage ? INK : HAIR, stage ? 1.5 : 0.75);
  const railWidth = stage ? width : width * 0.3;
  const gap = 1.1 * em;
  // Rail: mark, name (+ tempo), count.
  const markWidth = markBox(d, c, s, 0, padTop, false);
  const count = countBlock(d, c, s, railWidth, padTop, stage ? 2.3 : 1.95, !stage);
  const nameX = markWidth ? markWidth + 0.6 * em : 0;
  const nameWidth = Math.max(railWidth - nameX - count.width - 0.6 * em, 3 * em);
  const nameStyle = stage
    ? c.style(1.3 * (c.look.headSize / 100), { bold: true })
    : c.style(0.98 * (c.look.headSize / 100), { bold: true });
  const name = stage ? s.name.toUpperCase() : s.name;
  let nameHeight = d.paragraph(
    [{ text: name, style: nameStyle }],
    nameX,
    padTop + (stage ? 0.15 * em : 0.1 * em),
    nameWidth,
    1.15,
  );
  if (c.look.showTempo && s.musical)
    nameHeight += d.paragraph(
      [{ text: s.musical, style: c.style(0.72, { color: SUB }) }],
      nameX,
      padTop + nameHeight + 0.1 * em,
      nameWidth,
      1.3,
    );
  d.hit('mark', nameX, padTop, nameWidth, nameHeight, s);
  const railHeight = Math.max(
    nameHeight + 0.1 * em,
    count.height,
    markWidth ? 0.86 * (c.look.headSize / 100) * em * 1.75 : 0,
  );
  const bodyX = stage ? 0 : railWidth + gap;
  const body = bodyBlock(c, s, width - bodyX, { noteSize: stage ? 1 : 0.88 });
  const bodyTop = stage ? padTop + railHeight + (body.height ? 0.3 * em : 0) : padTop;
  d.place(body.items, bodyX, bodyTop);
  for (const hit of body.hits) d.hits.push({ ...hit, x: hit.x + bodyX, y: hit.y + bodyTop });
  const breaks = (body.breaks ?? []).map((b) => b + bodyTop);
  let height = stage ? bodyTop + body.height : padTop + Math.max(railHeight, body.height);
  const head: Block = { height, items: d.items, hits: d.hits, breaks };
  // Scores run the full width of the row, from the left edge, so they get room to breathe.
  const sheets = sheetsOf(s).map((sheet) => ({
    block: sheetBlock(c, sheet, width, s.look, s),
    gap: 0.4 * em,
  }));
  const row = stack([
    { block: head },
    ...sheets.map((x, i) => ({ ...x, gap: i === 0 ? 0.45 * em : x.gap })),
  ]);
  height = row.height + (stage ? 0.55 : 0.6) * em;
  return { ...row, height };
}

function sessionRow(c: Ctx, s: RenderSection, width: number, first: boolean): Block {
  const d = new Draw();
  const em = c.em;
  const top = 0.5 * em;
  if (!first) d.line(0, 0, width, 0, HAIR, 0.75);
  const markWidth = markBox(d, c, s, 0, top, true);
  const headSize = 0.86 * (c.look.headSize / 100);
  const markHeight = markWidth ? headSize * em * 1.75 : headSize * em * 1.2;
  const centre = top + markHeight / 2;
  const nameX = markWidth ? markWidth + 0.65 * em : 0;
  const nameStyle = c.style(headSize, { bold: true });
  const countStyle = c.style(1.25 * (c.look.countSize / 100), { bold: true });
  const wordStyle = c.style(0.55 * 1.25 * (c.look.countSize / 100), { color: SUB });
  const word = s.countWord ? ` ${s.countWord}` : '';
  const countWidth =
    measure(s.count, countStyle.face, countStyle.size) +
    measure(word, wordStyle.face, wordStyle.size);
  const tempo = c.look.showTempo && s.musical ? `  ${s.musical}` : '';
  const tempoStyle = c.style(0.72, { color: SUB });
  const available = width - nameX - countWidth - em;
  const name = fitText(
    s.name.toUpperCase(),
    nameStyle,
    available - measure(tempo, tempoStyle.face, tempoStyle.size),
  );
  d.text(nameX, centre + nameStyle.size * 0.34, name, nameStyle);
  if (tempo)
    d.text(
      nameX + measure(name, nameStyle.face, nameStyle.size),
      centre + nameStyle.size * 0.34,
      tempo,
      tempoStyle,
    );
  d.hit('mark', nameX, top, available, markHeight, s);
  const countX = width - countWidth;
  d.text(countX, centre + countStyle.size * 0.34, s.count, countStyle);
  if (word)
    d.text(
      countX + measure(s.count, countStyle.face, countStyle.size),
      centre + countStyle.size * 0.34,
      word,
      wordStyle,
    );
  d.hit('count', countX, top, countWidth, markHeight, s);
  const head: Block = { height: top + markHeight, items: d.items, hits: d.hits };
  const sheets = sheetsOf(s).map((sheet) => ({
    block: sheetBlock(c, sheet, width, s.look, s),
    gap: 0.4 * em,
  }));
  const body = bodyBlock(c, s, width, { lyricItalic: true });
  const row = stack([
    { block: head },
    ...sheets.map((x, i) => ({ ...x, gap: i === 0 ? 0.35 * em : x.gap })),
    ...(body.height ? [{ block: body, gap: 0.35 * em }] : []),
  ]);
  return { ...row, height: row.height + 0.7 * em };
}

function cueRow(c: Ctx, s: RenderSection, width: number): Block {
  const d = new Draw();
  const em = c.em;
  const pad = 0.45 * em;
  const style = c.style(0.92, { bold: true });
  const detail = [s.notes, s.bars ? `${s.bars} ${s.bars === 1 ? 'bar' : 'bars'}` : '']
    .filter(Boolean)
    .join(' · ');
  const top = 0.35 * em;
  const h = d.paragraph(
    [
      { text: s.name, style },
      ...(detail ? [{ text: `  ${detail}`, style: c.style(0.8, { color: SUB }) }] : []),
    ],
    0.7 * em + 3,
    top + pad,
    width - 1.4 * em - 3,
    1.3,
  );
  d.items.unshift({ kind: 'rect', x: 0, y: top, w: width, h: h + 2 * pad, fill: SOFT });
  d.rect(0, top, 3, h + 2 * pad, c.ink.accent);
  d.hit('cue', 0, top, width, h + 2 * pad, s);
  return { height: top * 2 + h + 2 * pad, items: d.items, hits: d.hits };
}

function roadmapTiles(c: Ctx, sections: RenderSection[], width: number, perRow: number): Block[] {
  const em = c.em;
  const gap = em;
  const tileWidth = (width - gap * (perRow - 1)) / perRow;
  const rows: Block[] = [];
  for (let i = 0; i < sections.length; i += perRow) {
    const d = new Draw();
    let height = 0;
    sections.slice(i, i + perRow).forEach((s, j) => {
      const x = j * (tileWidth + gap);
      const tile = new Draw();
      tile.line(0, 0, tileWidth, 0, s.cue ? c.ink.accent : INK, 1.5);
      const top = 0.45 * em;
      const markWidth = s.cue ? 0 : markBox(tile, c, s, 0, top, false);
      const count = s.cue
        ? { width: 0, height: 0 }
        : countBlock(tile, c, s, tileWidth, top, 1.7, false);
      const nameStyle = c.style(0.98 * (c.look.headSize / 100), {
        bold: true,
        color: s.cue ? c.ink.accent : INK,
      });
      const nameX = markWidth ? markWidth + 0.5 * em : 0;
      const lineHeight = Math.max(
        count.height,
        markWidth ? 0.86 * (c.look.headSize / 100) * em * 1.75 : 0,
        nameStyle.size * 1.2,
      );
      const name = fitText(s.name, nameStyle, tileWidth - nameX - count.width - 0.5 * em);
      tile.text(nameX, top + lineHeight / 2 + nameStyle.size * 0.34, name, nameStyle);
      tile.hit(s.cue ? 'cue' : 'mark', nameX, top, tileWidth - nameX - count.width, lineHeight, s);
      let y = top + lineHeight + 0.3 * em;
      if (s.lyrics.length) {
        const style = c.style(0.92 * (c.look.lyricSize / 100), { italic: true });
        tile.text(0, y + style.size * 0.95, fitText(s.lyrics[0], style, tileWidth), style);
        tile.hit('lyrics', 0, y, tileWidth, style.size * 1.38, s);
        y += style.size * 1.38;
      }
      const body = bodyBlock(c, { ...s, lyrics: [] }, tileWidth, {});
      tile.place(body.items, 0, y);
      for (const hit of body.hits) tile.hits.push({ ...hit, y: hit.y + y });
      y += body.height + 0.8 * em;
      d.place(tile.items, x, 0);
      for (const hit of tile.hits) d.hits.push({ ...hit, x: hit.x + x });
      height = Math.max(height, y);
    });
    rows.push({ height, items: d.items, hits: d.hits, full: true });
  }
  return rows;
}

/* ───────────── Header and form strip ───────────── */

type Head = {
  title: string;
  by: string;
  /** Big figures right of the title: [value, label]. */
  meta: [string, string][];
  warnings: string[];
};

function chartHead(c: Ctx, doc: RenderDocument): Head {
  const meta: [string, string][] = [];
  if (c.look.showMeta && !doc.lyricsOnly)
    meta.push(
      [doc.bpm ? String(doc.bpm) : '—', 'BPM'],
      [doc.meter || '—', 'TIME'],
      [doc.totalBars === null ? '?' : String(doc.totalBars), 'BARS'],
    );
  else if (c.look.showMeta && doc.bpm) meta.push([String(doc.bpm), 'BPM']);
  return {
    title: doc.title,
    by: c.look.showBy ? [doc.artist, doc.arrangement].filter(Boolean).join(' · ') : '',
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
    if (songHead.right)
      d.textRight(width, style.size, fitText(songHead.right, style, width * 0.7), style);
    y += style.size * 1.3 + 0.5 * em;
  }
  const numberStyle = c.style(1.75, { bold: true });
  const labelStyle = c.style(0.66, { color: SUB });
  const columns = head.meta.map(([value, label]) => ({
    value,
    label,
    width: Math.max(
      measure(value, numberStyle.face, numberStyle.size),
      measure(label, labelStyle.face, labelStyle.size),
    ),
  }));
  const metaWidth =
    columns.reduce((sum, col) => sum + col.width, 0) + Math.max(0, columns.length - 1) * 1.3 * em;
  const metaHeight = columns.length ? numberStyle.size + labelStyle.size * 1.4 : 0;
  const leftWidth = width - metaWidth - (columns.length ? 18 : 0);
  const titleStyle = c.style(2.35 * (c.look.titleSize / 100), { bold: true });
  const top = y;
  let left = d.paragraph([{ text: head.title, style: titleStyle }], 0, y, leftWidth, 1.06);
  if (head.by)
    left +=
      0.35 * em +
      d.paragraph(
        [{ text: head.by, style: c.style(0.92, { color: SUB }) }],
        0,
        y + left + 0.35 * em,
        leftWidth,
        1.3,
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
    x -= col.width + 1.3 * em;
  }
  y = top + height + 0.7 * em;
  d.line(0, y, width, y, INK, 1.5);
  d.hit('title', 0, top, width, y - top);
  y += 0.9 * em;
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
    y += h + 2 * pad + 0.9 * em;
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
      if (i) runs.push({ text: '  ›  ', style: c.style(0.86, { color: SUB }) });
      if (s.cue)
        runs.push({
          text: `▲ ${s.name}`,
          style: c.style(0.86, { bold: true, color: c.ink.accent }),
        });
      else {
        if (s.mark)
          runs.push({
            text: `${s.mark} `,
            style: c.style(0.86, { bold: true, color: c.ink.mark(s.role) }),
          });
        // Secondary ink as well as bold: the handwritten face has a single weight.
        runs.push(
          { text: `${s.name} `, style: c.style(0.86) },
          { text: s.count, style: c.style(0.86, { bold: true, color: SUB }) },
        );
      }
    });
    height = d.paragraph(runs, 0, 0, width, 1.7);
  } else if (look.form === 'timeline') {
    const label = c.style(0.7);
    const num = c.style(0.62, { color: SUB });
    const bandTop = label.size * 1.35;
    const bandHeight = 0.5 * em;
    let x = 0;
    let at = 1;
    for (const { s, bars } of items) {
      if (s.cue) {
        d.line(x + 0.1 * em, bandTop - 2, x + 0.1 * em, bandTop + bandHeight + 2, c.ink.accent, 2);
        continue;
      }
      const w = (bars / total) * width;
      d.line(x, 0, x, bandTop + bandHeight + 0.35 * em, INK, 1);
      const text = `${s.mark ? `${s.mark} ` : ''}${bars <= 4 ? shortName(s.name) : s.name}`;
      const fitted = fitText(text, label, Math.max(0, w - 0.4 * em));
      if (s.mark && fitted.startsWith(s.mark + ' ')) {
        const bold = { ...label, face: c.face(true), color: c.ink.mark(s.role) };
        d.text(x + 0.3 * em, label.size, s.mark, bold);
        d.text(
          x + 0.3 * em + measure(s.mark + ' ', bold.face, bold.size),
          label.size,
          fitted.slice(s.mark.length + 1),
          label,
        );
      } else if (fitted) d.text(x + 0.3 * em, label.size, fitted, label);
      const fill = c.ink.fill(s.role) ?? c.ink.band(s.role);
      d.rect(
        x + 0.3 * em,
        bandTop,
        Math.max(1, w - 0.5 * em),
        bandHeight,
        fill ?? undefined,
        fill ?? INK,
        0.75,
      );
      d.text(x + 0.25 * em, bandTop + bandHeight + 0.35 * em + num.size, String(at), num);
      at += bars;
      x += w;
    }
    d.textRight(width, bandTop + bandHeight + 0.35 * em + num.size, String(at - 1), num);
    height = bandTop + bandHeight + 0.35 * em + num.size * 1.3;
  } else if (look.form === 'lanes') {
    const lanes: [string, Role[]][] = [
      ['Verse', ['verse']],
      ['Pre-chorus', ['pre-chorus']],
      ['Chorus', ['chorus', 'post-chorus']],
      ['Other', []],
    ];
    const known = new Set(lanes.flatMap(([, roles]) => roles));
    const labelWidth = 5.4 * 0.66 * em * 1.5;
    const trackWidth = width - labelWidth;
    const laneHeight = 1.25 * em;
    const labelStyle = c.style(0.66, { color: SUB });
    const markStyle = c.style(0.66, { bold: true });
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
          if (s.mark && measure(s.mark, markStyle.face, markStyle.size) < w - 2)
            d.text(
              x + (w - measure(s.mark, markStyle.face, markStyle.size)) / 2,
              y + laneHeight / 2 + markStyle.size * 0.34,
              s.mark,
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
    const boxHeight = (labelled ? 2.9 : 1.9) * em;
    const cueWidth = 0.5 * em;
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
      if (labelled) {
        const label = c.style(0.72, { color: colour });
        const bold = { ...label, face: c.face(true) };
        const text = fitText(
          `${s.mark ? `${s.mark} ` : ''}${bars <= 4 ? shortName(s.name) : s.name}`,
          label,
          w - 0.6 * em,
        );
        d.text(x + 0.3 * em, boxHeight * 0.42, text, label);
        if (s.mark && text.startsWith(s.mark)) d.text(x + 0.3 * em, boxHeight * 0.42, s.mark, bold);
        const count = c.style(0.9, { bold: true, color: colour });
        d.text(x + 0.3 * em, boxHeight * 0.82, fitText(s.count, count, w - 0.6 * em), count);
      } else if (s.mark) {
        const style = c.style(0.74, { bold: true, color: colour });
        const mw = measure(s.mark, style.face, style.size);
        if (mw < w - 2) d.text(x + (w - mw) / 2, boxHeight / 2 + style.size * 0.34, s.mark, style);
      }
      x += w + 2;
    }
    height = boxHeight;
  }
  d.hit('form', 0, 0, width, height);
  return { height: height + 1.05 * em, items: d.items, hits: d.hits, full: true };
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
  return { height: h + 0.9 * c.em, items: d.items, hits: d.hits, breaks, full: true };
}

function attributionBlock(c: Ctx, text: string, width: number): Block {
  const d = new Draw();
  const h = d.paragraph(
    [{ text, style: c.style(0.68, { color: SUB, italic: true }) }],
    0,
    0.6 * c.em,
    width,
    1.3,
  );
  return { height: h + 0.6 * c.em, items: d.items, hits: d.hits };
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
      return { ...body, gap: 0.8 * c.em };
    });
}

function chartBlocks(
  c: Ctx,
  doc: RenderDocument,
  width: number,
  songHead?: { left: string; right: string },
) {
  const look = c.look;
  const cols = doc.lyricsOnly && look.cols === 1 ? 2 : look.cols;
  const colGap = look.layout === 'stage' ? 21 : 18;
  const colWidth = (width - colGap * (cols - 1)) / cols;
  const blocks: Block[] = [headerBlock(c, chartHead(c, doc), width, songHead)];
  const form = formBlock(c, doc, width);
  if (form) blocks.push(form);
  if (doc.notes) blocks.push(notesBlock(c, doc.notes, width));
  if (doc.lyricsOnly) {
    blocks.push(...lyricsOnlyBlocks(c, doc.sections[0], colWidth));
  } else if (look.layout === 'roadmap') {
    blocks.push(...roadmapTiles(c, doc.sections, width, look.orient === 'landscape' ? 4 : 3));
  } else {
    let first = true;
    for (const s of doc.sections) {
      const ctx = s.look === look ? c : { ...c, look: { ...s.look, layout: look.layout } };
      if (s.cue) blocks.push(cueRow(ctx, s, colWidth));
      else if (look.layout === 'session') blocks.push(sessionRow(ctx, s, colWidth, first));
      else blocks.push(standRow(ctx, s, colWidth, look.layout === 'stage'));
      first = false;
    }
  }
  const flowCols = look.layout === 'roadmap' ? 1 : cols;
  // In columns the attribution follows the last section rather than claiming a page of its own.
  if (doc.attribution)
    blocks.push(
      flowCols > 1
        ? attributionBlock(c, doc.attribution, colWidth)
        : { ...attributionBlock(c, doc.attribution, width), full: true },
    );
  return { blocks, cols: flowCols, colGap };
}

/* ───────────── Pagination ───────────── */

type Frame = { width: number; height: number; margin: number; footer: number };

/** Lay blocks onto pages: full-width blocks at the top, the rest in columns, each block kept
 * whole where it fits on a fresh page and split at a break point otherwise. */
function paginate(unit: Unit, frame: Frame) {
  const contentWidth = frame.width - 2 * frame.margin;
  const available = frame.height - 2 * frame.margin - frame.footer;
  const colWidth = (contentWidth - unit.colGap * (unit.cols - 1)) / unit.cols;
  const pages: { items: Item[]; hits: Hit[] }[] = [];
  let page = { items: [] as Item[], hits: [] as Hit[] };
  let fullBottom = 0;
  let col = 0;
  let y = 0;
  const newPage = () => {
    page = { items: [], hits: [] };
    pages.push(page);
    fullBottom = 0;
    col = 0;
    y = 0;
  };
  newPage();
  const put = (block: Block, x: number, top: number) => {
    for (const item of block.items)
      page.items.push(moveItem(item, frame.margin + x, frame.margin + top));
    for (const hit of block.hits)
      page.hits.push({ ...hit, x: hit.x + frame.margin + x, y: hit.y + frame.margin + top });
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
    const split = [...breaks].reverse().find((b) => b <= room);
    // Keep a block whole when it fits a fresh column and splitting would strand a sliver.
    const worthSplitting = split !== undefined && (block.height > fresh || room > fresh * 0.3);
    if (!worthSplitting) {
      if (y > fullBottom) {
        advance();
        queue.unshift(block);
        continue;
      }
      // Too tall to go under this page's header, but it fits a page of its own.
      if (fullBottom > 0 && block.height <= available) {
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

function splitBlock(block: Block, at: number): [Block, Block] {
  const head: Block = { height: at, items: [], hits: [] };
  const tail: Block = {
    height: block.height - at,
    items: [],
    hits: [],
    breaks: (block.breaks ?? []).filter((b) => b > at).map((b) => b - at),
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
  units: { unit: Unit; pages: { items: Item[]; hits: Hit[] }[] }[],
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
      });
    }
  }
  return out;
}

/* ───────────── Public entry points ───────────── */

/** Fit on one page tries larger type first, then smaller, and keeps the first that fits. */
const FIT_SCALES = [1.4, 1.3, 1.2, 1.1, 1, 0.92, 0.85, 0.78, 0.72, 0.66, 0.6];

function layoutUnit(look: ChartLook, build: (c: Ctx, width: number) => Unit) {
  const tries = look.fit ? FIT_SCALES : [1];
  let fallback: { unit: Unit; pages: { items: Item[]; hits: Hit[] }[]; em: number } | undefined;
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
  name: string;
  notes: string;
  entries: { title: string; detail: string; tempo: string; bars: string; note: string }[];
};

function coverBlocks(c: Ctx, cover: SetlistCover, width: number): Block[] {
  const em = c.em;
  const head = new Draw();
  let y = 0;
  y += head.paragraph(
    [{ text: cover.name, style: c.style(2.35 * (c.look.titleSize / 100), { bold: true }) }],
    0,
    0,
    width,
    1.06,
  );
  if (c.look.showBy)
    y +=
      0.35 * em +
      head.paragraph(
        [
          {
            text: `Setlist · ${cover.entries.length} song${cover.entries.length === 1 ? '' : 's'}`,
            style: c.style(0.92, { color: SUB }),
          },
        ],
        0,
        y + 0.35 * em,
        width,
        1.3,
      );
  y += 0.7 * em;
  head.line(0, y, width, y, INK, 1.5);
  head.hit('title', 0, 0, width, y);
  y += 0.9 * em;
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
      0.9 * em;
    head.hit('notes', 0, start, width, y - start);
  }
  const blocks: Block[] = [{ height: y, items: head.items, hits: head.hits, full: true }];
  cover.entries.forEach((entry, i) => {
    const d = new Draw();
    const pad = 0.7 * em;
    d.line(0, 0, width, 0, HAIR, 0.75);
    const numberStyle = c.style(1.7, { bold: true });
    d.text(0, pad + numberStyle.size * 0.8, String(i + 1), numberStyle);
    const x = 2.2 * em + 0.8 * em;
    const tempoStyle = c.style(1.05, { bold: true });
    const smallStyle = c.style(0.78, { color: SUB });
    const right = Math.max(
      measure(entry.tempo, tempoStyle.face, tempoStyle.size),
      measure(entry.bars, smallStyle.face, smallStyle.size),
    );
    const textWidth = width - x - right - 0.8 * em;
    let h = d.paragraph(
      [{ text: entry.title, style: c.style(1.12, { bold: true }) }],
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
  const units: { unit: Unit; pages: { items: Item[]; hits: Hit[] }[] }[] = [];
  if (cover && look.cover) {
    const c = context(look, 1);
    const unit: Unit = {
      label: cover.name,
      footer: 'Setlist',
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
  const em = 11;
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
    // A score has no tempo of its own: time and bars only.
    meta: look.showMeta
      ? [
          [sheet.meters ? 'Mixed' : sheet.meter, 'TIME'],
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
