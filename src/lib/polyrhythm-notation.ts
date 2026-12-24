import { symbols } from '@/components/music-symbols';
import {
  barMeter,
  coveredBeats,
  hasGrace,
  headOf,
  isFoot,
  isPhrase,
  isSpan,
  KIT,
  scoreBeats,
  type BeatPlace,
  type Drum,
  type DrumHit,
  type DrumSheet,
  type Polyrhythm,
} from './drums';
import {
  chordLayout,
  emphasis,
  graceChord,
  onsetEdges,
  restSpans,
  spellBeat,
  stemLength,
  type NoteEvent,
  type RegionBeat,
} from './drum-notation';
import { crossStick, type CrossStick } from './drum-style';

/*
 * Engraving for the beats that polyrhythms cover. Every layer there shares one time scale, so
 * notes stand where they sound, and each layer becomes one voice with one stem direction. The
 * page is planned as boxes of ink: notes move apart sideways, then beams, rests, marks and
 * brackets take the nearest clear space.
 *
 * As elsewhere, ten units make a staff space and y counts down from the top line.
 */

/** Left, top, right, bottom. */
export type Box = readonly [number, number, number, number];
type Symbol = keyof typeof symbols;

const outlines = new Map<Symbol, Box>();
/** The box around a glyph. Its curves stay inside their control points. */
export function glyphInk(symbol: Symbol, x: number, y: number, scale = 1): Box {
  let box = outlines.get(symbol);
  if (!box) {
    const xs: number[] = [];
    const ys: number[] = [];
    for (const [, command, rest] of symbols[symbol].matchAll(/([A-Z])([^A-Z]*)/g)) {
      const values = (rest.match(/-?(?:\d+\.?\d*|\.\d+)/g) ?? []).map(Number);
      if (command === 'H') xs.push(...values);
      else if (command === 'V') ys.push(...values);
      else values.forEach((n, i) => (i % 2 ? ys : xs).push(n));
    }
    box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    outlines.set(symbol, box);
  }
  return [x + box[0] * scale, y + box[1] * scale, x + box[2] * scale, y + box[3] * scale];
}
const overlaps = (a: Box, b: Box, gap = 0) =>
  a[0] < b[2] + gap && b[0] < a[2] + gap && a[1] < b[3] + gap && b[1] < a[3] + gap;
const moved = ([l, t, r, b]: Box, x: number): Box => [l + x, t, r + x, b];

/* ───────────── Rhythm ───────────── */

/** How equal steps over `ticks` are written. A slow step stays a filled crotchet, and a step that
 * falls between two plain values takes the longer. `label` is the tuplet number: how many
 * notes stand in the time of how many plain ones, or the count alone inside one beat. */
export function spellSteps(steps: number, beats: readonly number[]) {
  const ticks = beats.reduce((sum, n) => sum + n, 0);
  const step = ticks / steps;
  const beat = beats.every((n) => n === beats[0]) ? beats[0] : 0;
  // Steps that land on beats need no number, only rests to fill the longer ones.
  if (beat && step % beat === 0)
    return { value: 4 as const, dotted: beat === 72, rests: step / beat - 1 };
  const quarters = ticks / 48;
  // An odd run of dotted beats holds no whole number of crotchets, so slow steps are counted in
  // the beats themselves: 5 over a bar of 9/8 is "5:3".
  if (beat === 72 && beats.length > 1 && beats.length % 2 && steps < 2 * beats.length)
    return { value: 4 as const, dotted: true, rests: 0, label: `${steps}:${beats.length}` };
  let value: 4 | 8 | 16 | 32 =
    steps < 2 * quarters ? 4 : steps < 4 * quarters ? 8 : steps < 8 * quarters ? 16 : 32;
  while (value < 32 && !Number.isInteger((quarters * value) / 4)) value = (value * 2) as 8;
  const plain = (quarters * value) / 4;
  const label = plain === steps ? undefined : beats.length === 1 ? `${steps}` : `${steps}:${plain}`;
  return { value, dotted: false, rests: 0, label };
}
/** A polyrhythm's short name, which also holds where the score needs no number. */
export function polyrhythmName(sheet: DrumSheet, p: Polyrhythm) {
  const beats = coveredBeats(sheet, p).map((b) => b.length);
  return (
    spellSteps(p.steps, beats).label ??
    (beats.length > 1 ? `${p.steps}:${beats.length}` : `${p.steps}`)
  );
}

/** `at` counts ticks from the start of the score. A value of 2 is only ever a rest. */
type VoiceEvent = Omit<NoteEvent, 'value'> & { value: NoteEvent['value'] | 2; beam: number };
type Bracket = { first: number; last: number; from: number; to: number; label: string };
type Voice = {
  /** Index of its polyrhythm, or nothing for the beats' own hits. */
  rhythm?: number;
  events: VoiceEvent[];
  brackets: Bracket[];
};
/** A run of beats joined by polyrhythms that overlap. */
type Region = {
  beats: BeatPlace[];
  from: number;
  to: number;
  voices: Voice[];
  /** Cymbals held into a swell, by the tick they start on. */
  rolls: Map<number, Drum>;
  /** Ticks with a volume mark or the end of a hairpin, which need room of their own. */
  anchors: number[];
};

function beatsVoice(sheet: DrumSheet, beats: BeatPlace[]): Voice | undefined {
  const voice: Voice = { events: [], brackets: [] };
  for (const { bar, beat, start, length } of beats) {
    const { events, tuplets } = spellBeat(sheet.bars[bar][beat], length);
    const offset = voice.events.length;
    // An aligned pair of silent beats takes one rest, as elsewhere.
    const inside = beats.filter((b) => b.bar === bar).map((b) => b.beat);
    const span = restSpans(
      sheet.bars[bar],
      undefined,
      inside[0],
      inside.at(-1)! + 1,
      barMeter(sheet, bar),
    )[beat];
    if (!span) continue;
    for (const e of events)
      voice.events.push({ ...e, at: start + e.at, value: span === 2 ? 2 : e.value, beam: start });
    for (const { n, first, last } of tuplets)
      voice.brackets.push({
        first: offset + first,
        last: offset + last,
        from: start + events[first].at,
        to: start + (events[last + 1]?.at ?? length),
        label: `${n}`,
      });
  }
  return voice.events.some((e) => e.hits.length) ? voice : undefined;
}
function stepsVoice(sheet: DrumSheet, rhythm: number, beats: BeatPlace[]): Voice {
  const { steps, hits } = sheet.polyrhythms![rhythm];
  const from = beats[0].start;
  const to = beats.at(-1)!.start + beats.at(-1)!.length;
  const { value, dotted, rests, label } = spellSteps(
    steps,
    beats.map((b) => b.length),
  );
  const step = (to - from) / steps;
  const events = Array.from({ length: steps }, (_, i) => {
    const at = from + i * step;
    // Without a number the steps are plain notes, so they are beamed by the beat.
    const beam = label ? -1 : beats.findLast((b) => b.start <= at + 1e-6)!.start;
    const event = { tick: i, value, dotted, beam };
    return [
      { ...event, at, hits: hits.filter((h) => h.tick === i) },
      ...Array.from({ length: rests }, (_, r) => ({
        ...event,
        at: at + ((r + 1) * step) / (rests + 1),
        hits: [],
      })),
    ];
  }).flat();
  return {
    rhythm,
    events,
    brackets: label ? [{ first: 0, last: events.length - 1, from, to, label }] : [],
  };
}

const found = new WeakMap<DrumSheet, { style: CrossStick; regions: Region[] }>();
/** The regions of a score. A polyrhythm without a note leaves the page as it was. A score is
 * never changed once drawn, so each is only worked out once. */
export function polyrhythmRegions(sheet: DrumSheet): Region[] {
  if (!sheet.polyrhythms?.some((p) => p.hits.length)) return [];
  const known = found.get(sheet);
  if (known?.style === crossStick()) return known.regions;
  const all = scoreBeats(sheet);
  const spans = sheet.polyrhythms
    .map((p, rhythm) => ({ rhythm, hits: p.hits, beats: coveredBeats(sheet, p, all) }))
    .filter((s) => s.hits.length && s.beats.length)
    .sort((a, b) => a.beats[0].start - b.beats[0].start);
  const runs: { from: number; to: number; spans: typeof spans }[] = [];
  for (const span of spans) {
    const from = span.beats[0].start;
    const to = span.beats.at(-1)!.start + span.beats.at(-1)!.length;
    const last = runs.at(-1);
    if (last && from < last.to) {
      last.to = Math.max(last.to, to);
      last.spans.push(span);
    } else runs.push({ from, to, spans: [span] });
  }
  const regions = runs.map(({ from, to, spans }) => {
    const beats = all.filter((b) => b.start >= from && b.start < to);
    const own = beatsVoice(sheet, beats);
    const voices = spans.map((s) => stepsVoice(sheet, s.rhythm, s.beats));
    const time = (p: { bar: number; beat: number; tick: number }) => {
      const beat = beats.find((b) => b.bar === p.bar && b.beat === p.beat);
      if (!beat) return;
      // A quintuplet or septuplet step rounds to a tick, but stands in its exact place.
      const event = own?.events.find((e) => Math.round(e.at) === beat.start + p.tick);
      return event?.at ?? beat.start + p.tick;
    };
    const rolls = new Map<number, Drum>();
    const anchors = new Set<number>();
    for (const e of (sheet.expressions ?? []).filter(isPhrase))
      for (const p of isSpan(e) ? [e.at, e.end] : [e.at]) {
        const at = time(p);
        if (at === undefined) continue;
        anchors.add(at);
        if (e.kind === 'swell' && p === e.at) rolls.set(at, e.drum);
      }
    return {
      beats,
      from,
      to,
      voices: own ? [...voices, own] : voices,
      rolls,
      anchors: [...anchors].sort((a, b) => a - b),
    };
  });
  found.set(sheet, { style: crossStick(), regions });
  return regions;
}

/* ───────────── Columns ───────────── */

/** Up or down, as the sign of y. */
type Dir = -1 | 1;
type Mark = { symbol: Symbol; x: number; y: number; scale: number };
/** Notes on one stem. Coordinates count from the column until `engraveRegion` places it. */
export type Stem = {
  dir: Dir;
  /** Heads drawn with this stem. One already on the other stem is only drawn there. */
  hits: DrumHit[];
  shift: number;
  x: number;
  base: number;
  tip: number;
  value: NoteEvent['value'];
  /** Drums whose head has a dot, for either of the voices that may share it. */
  dots: ReadonlySet<Drum>;
  beamed: boolean;
  buzzY?: number;
  rollY?: number;
  /** Emphasis for the whole chord, which goes beyond the stem. */
  accent?: 'accent' | 'marcato';
  voices: number[];
  /** How much further left its grace notes stand, clear of the other stem's heads. */
  graceShift: number;
  /** Ink a slur has to clear. */
  obstacles: Box[];
};
type Column = {
  at: number;
  stems: Stem[];
  hits: DrumHit[];
  /** The voices that play each drum. */
  players: Map<Drum, number[]>;
  marks: Mark[];
  /** Ink that is settled before the column has a place on the page. */
  boxes: Box[];
  left: number;
  right: number;
};

// Kept between neighbouring notes, sideways and up or down.
const GAP_X = 2.5;
const GAP_Y = 1;
// Stems that reach a beam, before the beam has a height.
const FAR = 400;
// Sticking and choke letters share lines of their own above the whole system.
const HAND_ROW = -1000;
const CHOKE_ROW = -1100;

const y = (h: DrumHit) => KIT[h.drum].y * 10;
const byHeight = (a: DrumHit, b: DrumHit) => y(a) - y(b);

/** One stroke for a drum that two layers play at once. */
function merged(a: DrumHit, b: DrumHit): DrumHit {
  const loud = [a, b].find(emphasis);
  const next = { ...b, ...a, mark: loud ? loud.mark : a.mark === b.mark ? a.mark : undefined };
  if (!hasGrace(next)) delete next.graceFrom;
  return next;
}
function gather(lists: DrumHit[][]) {
  const hits = new Map<Drum, DrumHit>();
  for (const hit of lists.flat()) {
    const same = hits.get(hit.drum);
    hits.set(hit.drum, { ...(same ? merged(same, hit) : hit), tick: 0 });
  }
  return [...hits.values()].sort(byHeight);
}

/** Boxes for the heads on one stem, with their dots and ghost brackets. */
function headInk(hits: DrumHit[], down: boolean, dots?: ReadonlySet<Drum>): Box[] {
  const boxes: Box[] = [];
  const chord = chordLayout(hits, down);
  for (const h of chord) {
    boxes.push(glyphInk(headOf(h.hit), h.offset, h.y));
    if (h.y <= -10) boxes.push([h.offset - 10, -10.8, h.offset + 10, -9.2]);
    if (h.hit.mark === 'ghost' && !h.groupedGhost)
      boxes.push([h.offset - 11.8, h.y - 8.7, h.offset + 11.8, h.y + 8.7]);
    if (dots?.has(h.hit.drum)) boxes.push([h.dotX - 1.7, h.dotY - 1.7, h.dotX + 1.7, h.dotY + 1.7]);
  }
  if (chord[0]?.groupedGhost)
    boxes.push([
      Math.min(...chord.map((h) => h.left)) - 0.7,
      Math.min(...chord.map((h) => h.y)) - 8.7,
      Math.max(...chord.map((h) => h.right)) + 0.7,
      Math.max(...chord.map((h) => h.y)) + 8.7,
    ]);
  return boxes;
}
/** Boxes for the grace notes before one stem, and the slur that ties them to it. */
function graceInk(hits: DrumHit[], down: boolean): Box[] {
  const grace = graceChord(hits);
  if (!grace.length) return [];
  const drag = hits.some((h) => h.stroke === 'drag');
  const chord = chordLayout(hits, down);
  const stem = Math.min(...chord.map((h) => h.left)) - 12;
  const ys = grace.map((g) => g.y);
  const notes: Box = [
    stem + Math.min(...grace.map((g) => g.x)) - (drag ? 17.5 : 6.5),
    Math.min(...ys) - 21,
    stem + Math.max(6, ...grace.map((g) => g.x + 4)),
    Math.max(...ys) + 4,
  ];
  if (grace.length > 1) return [notes];
  const owner = chord.find((h) => hasGrace(h.hit))!;
  // A slur to a head on the far side of the stem has further to go, and bends further.
  const bend = owner.offset > 6 ? 5 : 0;
  return [
    notes,
    [
      stem - 13,
      Math.min(owner.y - 14 - bend, ys[0] - 24),
      owner.offset,
      Math.max(owner.y, ys[0]) + 15 + bend,
    ],
  ];
}

/** The first height, stepping away from the notes, where a box clears all the others. */
function clearOf(
  boxes: readonly Box[],
  at: (y: number) => Box,
  start: number,
  step: number,
  gap: number,
) {
  let y = start;
  while (boxes.some((b) => overlaps(b, at(y), gap))) y += step;
  return y;
}
const flagOf = (stem: Pick<Stem, 'dir' | 'value'>) =>
  stem.value === 4 ? undefined : (`${stem.dir < 0 ? 'up' : 'down'}${stem.value}` as 'up8');

function buildColumn(
  at: number,
  parts: { voice: number; dir: Dir; event: VoiceEvent; beamed: boolean }[],
  roll?: Drum,
): Column {
  const side = (dir: Dir) => parts.filter((p) => p.dir === dir);
  const [up, down] = ([-1, 1] as const).map((dir) => gather(side(dir).map((p) => p.event.hits)));
  const all = gather([up, down]);
  // The up stem draws a head that both share, with whatever either layer asks of it.
  const upper = up.map((h) => all.find((a) => a.drum === h.drum)!);
  const lower = down.filter((h) => !up.some((u) => u.drum === h.drum));
  const dots = new Set(
    parts.flatMap((p) => (p.event.dotted ? p.event.hits.map((h) => h.drum) : [])),
  );
  const upperInk = headInk(upper, false, dots);
  const lowerHeads = headInk(lower, true, dots);
  const [above, below] = [chordLayout(upper, false), chordLayout(lower, true)];
  // Move the lower notes right until no head meets another or is crossed by the other stem.
  const isDot = (box: Box) => box[2] - box[0] < 4;
  const meets = (shift: number, apart = shift && 1) =>
    upperInk.some((a) =>
      lowerHeads.some(
        // Notes on one ledger line share it.
        (b) =>
          a[3] - a[1] + b[3] - b[1] > 4 &&
          overlaps(a, moved(b, shift - apart), isDot(a) || isDot(b) ? 1.6 : -0.9),
      ),
    ) ||
    below.some((h) => h.y < above[0]?.y && Math.abs(h.offset + shift - 6) < 5.5) ||
    above.some((h) => h.y > below[0]?.y && Math.abs(h.offset - (shift - 6)) < 5.5);
  // A down stem at `x` hangs from the edge of every head it shares, and runs through no other
  // and no dot.
  const shared = above.filter((h) => down.some((d) => d.drum === h.hit.drum));
  const touches = (offset: number, x: number) => Math.abs(Math.abs(offset - x) - 6) <= 1;
  const crosses = (x: number) => {
    const from = Math.min(
      ...below.map((h) => h.y),
      ...shared.filter((h) => touches(h.offset, x)).map((h) => h.y),
    );
    return above.some(
      (h) =>
        (h.y >= from && Math.abs(h.offset - x) < 5) ||
        (dots.has(h.hit.drum) && h.dotY + 2 >= from && Math.abs(h.dotX - x) < 3),
    );
  };
  const joins = (x: number) => shared.every((h) => touches(h.offset, x)) && !crosses(x);
  const clear = Array.from({ length: 80 }, (_, i) => i / 2).filter((n) => !meets(n));
  let shift = !lower.length
    ? 0
    : (clear.find((n) => joins(n - 6)) ?? clear.find((n) => !crosses(n - 6)) ?? clear[0]);
  // Two stems a hair apart look like a mistake, so let them meet in one line.
  if (Math.abs(shift - 12) < 1.5 && !meets(12, -1) && !crosses(6)) shift = 12;
  const offsets = new Map<Drum, number>();
  for (const h of below) offsets.set(h.hit.drum, h.offset + shift);
  for (const h of above) offsets.set(h.hit.drum, h.offset);

  const players = new Map<Drum, number[]>();
  for (const { voice, event } of parts)
    for (const { drum } of event.hits) players.set(drum, [...(players.get(drum) ?? []), voice]);
  const lowerInk = lowerHeads.map((b) => moved(b, shift));
  const column: Column = {
    at,
    stems: [],
    hits: all,
    players,
    marks: [],
    boxes: [...upperInk, ...lowerInk],
    left: 0,
    right: 0,
  };
  for (const [dir, hits, own] of [
    [-1, upper, up],
    [1, lower, down],
  ] as const) {
    const here = side(dir);
    if (!own.length) continue;
    const events = here.map((p) => p.event);
    const value = Math.max(...events.map((e) => e.value)) as Stem['value'];
    const [notes, slur] = graceInk(hits, dir > 0).map((b) => moved(b, dir > 0 ? shift : 0));
    let graceShift = 0;
    if (notes) {
      const taken = [...column.boxes];
      if (above[0]) taken.push([5, -FAR, 7, above[0].y]);
      if (below[0]) taken.push([shift - 7, below[0].y, shift - 5, FAR]);
      while (taken.some((b) => overlaps(b, moved(notes, -graceShift), 0.5))) graceShift += 3;
      column.boxes.push(moved(notes, -graceShift));
      if (slur) column.boxes.push([slur[0] - graceShift, slur[1], slur[2], slur[3]]);
    }
    // With no head of its own, a down stem hangs from the heads it shares, on their left if it can.
    const sides = shared.map((h) => h.offset).flatMap((o) => [o - 6, o + 6]);
    const x =
      dir < 0
        ? 6
        : hits.length
          ? shift - 6
          : (sides.sort((a, b) => a - b).find(joins) ?? sides.find((n) => !crosses(n)) ?? sides[0]);
    const attached = own.filter((h) => touches(offsets.get(h.drum)!, x));
    const inner = attached.at(dir < 0 ? -1 : 0) ?? own.at(dir < 0 ? -1 : 0)!;
    const head = headOf(inner);
    const inset =
      head === 'cross'
        ? 4
        : head === 'triangle'
          ? -4.8
          : head === 'black' || head === 'slashed'
            ? 1.6
            : 0;
    const base = y(inner) + dir * inset;
    // Pass every head at this instant that stands beyond the first one on the stem.
    const beyond = all.filter((h) => dir * (y(h) - y(inner)) >= 0);
    const extreme = y(beyond.at(dir < 0 ? 0 : -1)!);
    const beamed = here.some((p) => p.beamed);
    const plain = { hits: own, value } as NoteEvent;
    let tip = extreme + dir * stemLength([plain], dir > 0);
    const stem: Stem = {
      dir,
      hits,
      shift: dir > 0 ? shift : 0,
      x,
      base,
      tip,
      value,
      dots,
      beamed,
      voices: here.map((p) => p.voice),
      graceShift,
      obstacles: [],
    };
    const depth = beamed || value === 4 ? 4 : 33;
    if (hits.some((h) => h.stroke === 'buzz')) {
      const box = (at: number) => glyphInk('buzz', x, at, 0.7);
      stem.buzzY = clearOf(
        column.boxes,
        box,
        y(hits.find((h) => h.stroke === 'buzz')!) + dir * 10,
        dir * 10,
        0.4,
      );
      tip = dir * Math.max(dir * tip, dir * stem.buzzY + 6 + depth);
      column.boxes.push(box(stem.buzzY));
    }
    if (roll && hits.some((h) => h.drum === roll)) {
      const box = (at: number) => glyphInk('roll', x, at, 0.74);
      stem.rollY = clearOf(column.boxes, box, extreme + dir * 16, dir * 5, 0.4);
      tip = dir * Math.max(dir * tip, dir * stem.rollY + 11 + depth);
      column.boxes.push(box(stem.rollY));
    }
    stem.tip = tip;
    column.stems.push(stem);
  }
  // Heads on the other stem can stand where a flag would curl. Lengthen the stem past them.
  for (const stem of column.stems) {
    const flag = !stem.beamed && flagOf(stem);
    if (!flag) continue;
    const others = column.boxes.slice();
    const at = (tip: number) => glyphInk(flag, stem.x - 0.55, tip);
    stem.tip = clearOf(others, at, stem.tip, stem.dir * 5, 1);
    column.boxes.push(at(stem.tip));
  }
  const lines = column.stems.map(({ x, base, tip, beamed, dir }): Box => {
    const end = beamed ? dir * FAR : tip;
    return [x - 0.7, Math.min(base, end), x + 0.7, Math.max(base, end)];
  });
  column.boxes.push(...lines);
  for (const stem of column.stems) {
    const { hits, dir, shift } = stem;
    const own = side(dir).flatMap((p) => p.event.hits.map((h) => h.drum));
    const marks = hits.map(emphasis);
    if (!marks.some(Boolean)) continue;
    if (marks.every((m) => m === marks[0]) && own.every((d) => hits.some((h) => h.drum === d))) {
      stem.accent = marks[0];
      continue;
    }
    // Emphasis on part of a chord is tucked against its own head.
    for (const { hit, y: headY, offset, left, right } of chordLayout(hits, dir > 0)) {
      const mark = emphasis(hit);
      if (!mark) continue;
      const symbol = mark === 'marcato' ? (dir > 0 ? 'marcatoBelow' : 'marcato') : 'accent';
      const place = (x: number, centre: number): Mark => ({
        symbol,
        x: x + shift,
        y: centre + (mark === 'accent' ? 3.2 : 0),
        scale: 0.68,
      });
      const ink = (m: Mark) => glyphInk(m.symbol, m.x, m.y, m.scale);
      const clear = (m: Mark, gap: number) => !column.boxes.some((b) => overlaps(b, ink(m), gap));
      const outside = headY < 0 || headY > 40 ? 13 : headY % 10 === 0 ? 15 : 10;
      const beside = (sign: 1 | -1) =>
        Array.from({ length: 12 }, (_, i) =>
          place(sign < 0 ? left - 6.5 - i * 4 : right + 6.5 + i * 4, headY),
        );
      const options = [dir, -dir].flatMap((d) =>
        [outside, 15].flatMap((n) => [0, 3, -3].map((x) => place(offset + x, headY + d * n))),
      );
      const best =
        // Between two heads it could belong to either.
        options.find(
          (m) =>
            clear(m, 0.8) &&
            all.every(
              (h) =>
                h.drum === hit.drum ||
                Math.abs(y(h) - (m.y - (mark === 'accent' ? 3.2 : 0))) > outside,
            ),
        ) ??
        [...beside(-1), ...beside(1)]
          .sort((a, b) => Math.abs(a.x) - Math.abs(b.x))
          .find((m) => clear(m, 1));
      if (!best) continue;
      column.marks.push(best);
      column.boxes.push(ink(best));
    }
  }
  for (const stem of column.stems)
    stem.obstacles = [
      ...(stem.dir < 0 ? lowerInk : upperInk),
      ...lines,
      ...column.marks.map((m) => glyphInk(m.symbol, m.x, m.y, m.scale)),
      ...column.stems.flatMap((s) => [
        ...(s.buzzY === undefined ? [] : [glyphInk('buzz', s.x, s.buzzY, 0.7)]),
        ...(s.rollY === undefined ? [] : [glyphInk('roll', s.x, s.rollY, 0.74)]),
      ]),
    ];
  const hands = all.filter((h) => h.hand).length;
  if (hands) column.boxes.push([-5 * hands, HAND_ROW - 1, 5 * hands, HAND_ROW + 1]);
  if (all.some((h) => h.technique === 'choke'))
    column.boxes.push([-17, CHOKE_ROW - 1, 17, CHOKE_ROW + 1]);
  column.left = -Math.min(...column.boxes.map((b) => b[0]));
  // A bark's cross stands to the right of its stem's end, wherever that comes to be.
  const barks = column.stems.filter((s) => s.hits.some((h) => h.technique === 'bark'));
  column.right = Math.max(
    ...column.boxes.map((b) => b[2]),
    ...barks.map((s) => glyphInk('closed', s.shift + 15, 0, 0.76)[2]),
  );
  return column;
}

/** Which notes of a voice are beamed. Two voices with stems on one side keep clear of each other
 * when only the busier one has beams, outside the other's flags. */
function beamRuns(voice: Voice, from: number, to: number, bars: readonly number[]) {
  const runs: VoiceEvent[][] = [];
  let run: VoiceEvent[] | undefined;
  let group = '';
  for (const e of voice.events) {
    if (e.at < from - 1e-6 || e.at >= to - 1e-6) continue;
    const key = `${e.beam}:${bars.filter((t) => t <= e.at + 1e-6).length}`;
    if (!e.hits.length || e.value <= 4) run = undefined;
    else {
      if (!run || key !== group) runs.push((run = []));
      run.push(e);
    }
    group = key;
  }
  return runs.filter((r) => r.length > 1);
}

/** Whether two voices of a region ever sound together. */
const together = (a: Voice, b: Voice) =>
  a.events[0].at < b.events.at(-1)!.at + 1e-6 && b.events[0].at < a.events.at(-1)!.at + 1e-6;

type Item = {
  ideal: number;
  boxes: Box[];
  /** How readily it moves. */
  ease: number;
  right: number;
};
type Gap = { i: number; j: number; room: number };
/** How far apart each pair of neighbours must stand for their ink to stay clear. */
function gapsOf(items: Item[], reach: number): Gap[] {
  const gaps: Gap[] = [];
  for (let i = 0; i < items.length; i++)
    for (let j = i + 1; j < items.length; j++) {
      if (items[j].ideal - items[i].ideal > reach) break;
      // Neighbours never change places, even where neither is in the other's way.
      let room = j === i + 1 ? 1 : 0;
      for (const a of items[i].boxes)
        for (const b of items[j].boxes)
          if (a[1] < b[3] + GAP_Y && b[1] < a[3] + GAP_Y)
            room = Math.max(room, a[2] - b[0] + GAP_X);
      if (room) gaps.push({ i, j, room });
    }
  return gaps;
}
/** Move items as little as it takes to leave every gap, inside the wall on the right. */
function settle(ideal: number[], items: Item[], gaps: Gap[], wall: number) {
  const x = ideal.slice();
  const start = Math.min(...ideal);
  for (let pass = 0; pass < 80; pass++) {
    let worst = 0;
    for (const { i, j, room } of gaps) {
      const short = x[i] + room - x[j];
      const ease = items[i].ease + items[j].ease;
      if (short <= 0.01 || !ease) continue;
      worst = Math.max(worst, short);
      x[i] -= (short * items[i].ease) / ease;
      x[j] += (short * items[j].ease) / ease;
    }
    for (const [i, item] of items.entries()) {
      if (!item.ease) continue;
      const kept = Math.max(Math.min(x[i], wall - item.right), start);
      worst = Math.max(worst, Math.abs(kept - x[i]));
      x[i] = kept;
    }
    if (worst < 0.05) break;
  }
  // Close what is left exactly: back from the wall and from what cannot move, then on from the
  // start. Without room for that it goes to the right, where the wall stands only for a margin.
  for (const { i, j, room } of [...gaps].sort((a, b) => b.i - a.i))
    if (items[i].ease) x[i] = Math.max(start, Math.min(x[i], x[j] - room));
  for (const { i, j, room } of [...gaps].sort((a, b) => a.j - b.j))
    if (items[j].ease) x[j] = Math.max(x[j], x[i] + room);
  return x;
}

const BARLINE: Box = [-0.9, 0, 0.9, 40];
// A barline inside a region takes no time, so it stands just before the beat it opens.
const BARLINE_BEFORE = 12;

type Plan = {
  columns: Column[];
  /** Barlines first where they share a place with nothing, then notes, all in order. */
  items: (Item & { column?: Column; bar?: number })[];
  gaps: Gap[];
  runs: { voice: number; events: VoiceEvent[] }[];
  /** Notes that would have a beam, had another voice not taken their side. */
  loose: number;
};
function plan(
  region: Region,
  dirs: readonly Dir[],
  from: number,
  to: number,
  bars: number[],
  /** Barlines before a time signature, which are drawn with it. */
  signed: readonly number[] = [],
): Plan {
  // Where voices share a side, the outer one is the one with more to beam.
  const weight = region.voices.map((v) =>
    beamRuns(v, from, to, bars).reduce((n, run) => n + run.length, 0),
  );
  const outer = region.voices
    .map((_, i) => i)
    .filter((i) => weight[i])
    .sort((a, b) => weight[b] - weight[a] || a - b)
    .reduce<number[]>(
      (taken, i) =>
        taken.some((j) => dirs[i] === dirs[j] && together(region.voices[i], region.voices[j]))
          ? taken
          : [...taken, i],
      [],
    );
  const runs = outer.flatMap((voice) =>
    beamRuns(region.voices[voice], from, to, bars).map((events) => ({ voice, events })),
  );
  const beamed = new Set(runs.flatMap((r) => r.events));
  const at = new Map<number, Parameters<typeof buildColumn>[1]>();
  region.voices.forEach((v, voice) => {
    for (const event of v.events) {
      if (!event.hits.length || event.at < from - 1e-6 || event.at >= to - 1e-6) continue;
      const key = Math.round(event.at * 1e4) / 1e4;
      const list = at.get(key) ?? [];
      list.push({ voice, dir: dirs[voice], event, beamed: beamed.has(event) });
      at.set(key, list);
    }
  });
  const columns = [...at]
    .sort(([a], [b]) => a - b)
    .map(([time, parts]) => buildColumn(time, parts, region.rolls.get(time)));
  const items: Plan['items'] = columns.map((column) => ({
    column,
    ideal: column.at,
    boxes: column.boxes,
    ease: 1,
    right: column.right,
  }));
  for (const bar of bars)
    if (bar > from + 1e-6 && bar < to - 1e-6 && !signed.includes(bar))
      items.push({ bar, ideal: bar - 0.01, boxes: [BARLINE], ease: 6, right: 1 });
  items.sort((a, b) => a.ideal - b.ideal);
  const loose = weight.reduce((sum, n) => sum + n, 0) - beamed.size;
  return { columns, items, gaps: gapsOf(items, 110), runs, loose };
}

/* ───────────── The page ───────────── */

export type EngravedRegion = {
  dirs: readonly Dir[];
  columns: (Column & { x: number })[];
  beams: {
    dir: Dir;
    y: number;
    events: NoteEvent[];
    all: NoteEvent[];
    xs: number[];
    voices: number[];
  }[];
  marks: (Mark & { voices: number[] })[];
  rests: {
    at: number;
    x: number;
    y: number;
    value: 2 | 4 | 8 | 16 | 32;
    dotted: boolean;
    voices: number[];
  }[];
  brackets: {
    dir: Dir;
    y: number;
    middle: number;
    label: string;
    voices: number[];
    /** The bracket's ends, left out where one beam already shows the group. An open end carries
     * on into the next line. */
    line?: { left: number; right: number; opens: boolean; closes: boolean };
  }[];
  barlines: number[];
  ink: Box[];
  top: number;
  bottom: number;
  /** Where a tick stands among the notes, once they have moved apart. */
  xAt: (tick: number) => number;
  /** Where the room for a tick starts: just before its exact place, unless notes from either side
   * of it moved past that. */
  seam: (tick: number) => number;
};

export const DIGIT = 0.87;
const digitWidth = (c: string) => {
  const [l, , r] = glyphInk(c === ':' ? 'tcolon' : (`t${c}` as 't3'), 0, 0);
  return (r - l + 0.8) * DIGIT;
};
/** A tuplet number set in the music font, centred on `x`. */
export function tupletGlyphs(label: string, x: number) {
  const widths = [...label].map(digitWidth);
  const width = widths.reduce((sum, n) => sum + n, 0);
  let left = x - width / 2;
  const glyphs = [...label].map((c, i) => {
    const symbol = c === ':' ? 'tcolon' : (`t${c}` as 't3');
    const [l] = glyphInk(symbol, 0, 0, DIGIT);
    const at = left - l + 0.4 * DIGIT;
    left += widths[i];
    return { symbol, x: at } as const;
  });
  return { width, glyphs };
}

type Window = {
  from: number;
  to: number;
  /** Where a tick stands on the page. */
  xAt: (tick: number) => number;
  /** Notes keep to the left of this. */
  wall: number;
  bars: number[];
  /** Time signatures inside the region, which hold their place. */
  signatures?: { at: number; left: number; right: number }[];
};
const BEAM = 7.5;
/** A rest may stand this far past the wall that notes keep to. */
const REST_OVER = 3;
const restInk = ({ value, dotted }: VoiceEvent, x: number, y: number): Box => {
  const [l, t, r, b] = glyphInk(`rest${value}`, x, y);
  return [l, t, dotted ? x + 12 : r, b];
};
const levels = { 4: 0, 8: 1, 16: 2, 32: 3 } as const;

/** Stand every note as near its exact place as its neighbours allow. */
function arrange(planned: Plan, { from, to, xAt, wall, signatures = [] }: Window) {
  let { items, gaps } = planned;
  const ideal = items.map((i) =>
    i.bar !== undefined ? xAt(i.bar) - BARLINE_BEFORE : xAt(i.ideal),
  );
  for (const { at, left, right } of signatures) {
    const before = items.filter((i) => i.ideal < at - 1e-6).length;
    const boxes: Box[] = [[0, 0, right - left, 40]];
    items = items.toSpliced(before, 0, { ideal: at - 0.02, boxes, ease: 0, right: 0 });
    ideal.splice(before, 0, left);
    gaps = gapsOf(items, 110);
  }
  const placed = settle(ideal, items, gaps, wall);
  // Rests and selections follow the notes around them, so nothing changes places with a note
  // that moved. Barlines tell where a silent first beat starts.
  const known = new Map([
    [from, xAt(from)],
    ...signatures.map(({ at }): [number, number] => [at, xAt(at)]),
    ...items.flatMap(({ bar }, i): [number, number][] =>
      bar === undefined ? [] : [[bar, placed[i] + BARLINE_BEFORE]],
    ),
    ...items.flatMap(({ column }, i): [number, number][] =>
      column ? [[column.at, placed[i]]] : [],
    ),
  ]);
  const times = [...known.keys()].sort((a, b) => a - b);
  const settled = (time: number) => {
    const i = times.findLastIndex((t) => t <= time + 1e-3);
    const [a, b] = [times[i], times[i + 1] ?? to];
    const x = known.get(a)!;
    const next = known.get(b) ?? Math.max(xAt(to), x);
    return b > a ? x + ((next - x) * (time - a)) / (b - a) : x;
  };
  const off = items.map((item, i) => (item.column ? Math.abs(placed[i] - ideal[i]) : 0));
  return {
    items,
    placed,
    settled,
    nudge: Math.max(...off),
    nudges: off.reduce((sum, n) => sum + n, 0),
    right: Math.max(...items.map((item, i) => (item.column ? placed[i] + item.right : 0))),
  };
}

function engrave(
  region: Region,
  dirs: readonly Dir[],
  page: Window,
  planned = plan(
    region,
    dirs,
    page.from,
    page.to,
    page.bars,
    page.signatures?.map((s) => s.at),
  ),
) {
  const { from, to, wall } = page;
  const { items, placed, settled: xAt, nudge, nudges } = arrange(planned, page);
  const columns: EngravedRegion['columns'] = [];
  const barlines: number[] = [];
  items.forEach((item, i) => {
    if (item.bar !== undefined) barlines.push(placed[i]);
    if (!item.column) return;
    columns.push({ ...item.column, stems: item.column.stems.map((s) => ({ ...s })), x: placed[i] });
  });
  const columnAt = (at: number) => columns.find((c) => Math.abs(c.at - at) < 1e-3);
  const x = (at: number) => columnAt(at)?.x ?? xAt(at);

  // Beams go beyond everything between their ends, so no stem or head can cross one.
  const settled = (c: EngravedRegion['columns'][number]) =>
    c.boxes.filter((b) => Math.abs(b[1]) < FAR && Math.abs(b[3]) < FAR).map((b) => moved(b, c.x));
  const ink: Box[] = [
    ...columns.flatMap(settled),
    ...barlines.map((b) => moved(BARLINE, b)),
    ...(page.signatures ?? []).map(({ left, right }): Box => [left, 0, right, 40]),
  ];
  const beams: EngravedRegion['beams'] = [];
  for (const { voice, events } of planned.runs) {
    const dir = dirs[voice];
    const stems = events.map((e) => columnAt(e.at)!.stems.find((s) => s.dir === dir)!);
    const xs = events.map((e, i) => columnAt(e.at)!.x + stems[i].x);
    const depth = BEAM * Math.max(...events.map((e) => levels[e.value as 8])) - 2.5;
    let end = dir * Math.max(...stems.map((s) => dir * s.tip));
    for (const b of ink)
      if (b[0] < xs.at(-1)! + 3 && b[2] > xs[0] - 3)
        end = dir * Math.max(dir * end, dir * (dir < 0 ? b[1] : b[3]) + depth + 3);
    for (const s of stems) s.tip = end;
    beams.push({
      dir,
      y: end,
      events: events as NoteEvent[],
      all: region.voices[voice].events as NoteEvent[],
      xs,
      voices: [voice],
    });
  }
  // The beams' own ink waits until every one has a height, as neighbours may differ.
  for (const { dir, y, xs, events } of beams) {
    const depth = BEAM * Math.max(...events.map((e) => levels[e.value])) - 2.5;
    ink.push([
      xs[0] - 0.7,
      Math.min(y, y - dir * depth),
      xs.at(-1)! + 0.7,
      Math.max(y, y - dir * depth),
    ]);
  }
  for (const c of columns)
    for (const s of c.stems)
      if (s.beamed)
        ink.push([
          c.x + s.x - 0.7,
          Math.min(s.base, s.tip),
          c.x + s.x + 0.7,
          Math.max(s.base, s.tip),
        ]);

  const marks: EngravedRegion['marks'] = [];
  for (const c of columns) {
    marks.push(
      ...c.marks.map((m) => ({ ...m, x: c.x + m.x, voices: c.stems.flatMap((s) => s.voices) })),
    );
    for (const { dir, hits, tip, shift, accent, voices } of c.stems) {
      const centre = c.x + shift;
      const edge = (n: number) => dir * Math.max(dir * tip, dir * (dir < 0 ? 0 : 40)) + dir * n;
      /** The nearest clear place for a mark outwards from `start`, and how far that is. */
      const place = (symbol: Symbol, mx: number, start: number, scale: number, out: Dir) => {
        // Measure from the middle of the glyph, as some stand on their origin.
        const [, t, , b] = glyphInk(symbol, 0, 0, scale);
        const middle = (t + b) / 2;
        const at = clearOf(ink, (y) => glyphInk(symbol, mx, y - middle, scale), start, out * 2, 2);
        return { symbol, x: mx, y: at - middle, scale, far: Math.abs(at - start) };
      };
      const put = ({ symbol, x, y, scale }: ReturnType<typeof place>) => {
        ink.push(glyphInk(symbol, x, y, scale));
        marks.push({ symbol, x, y, scale, voices });
      };
      const add = (symbol: Symbol, mx: number, start: number, scale: number) =>
        put(place(symbol, mx, start, scale, dir));
      if (hits.some((h) => h.technique === 'bark')) add('closed', centre + 15, edge(9), 0.76);
      if (hits.some((h) => h.technique === 'half-open')) add('half', centre, edge(9), 0.9);
      if (accent) {
        const facing = (d: Dir) => (accent === 'marcato' && d > 0 ? 'marcatoBelow' : accent);
        const beyond = place(facing(dir), centre, edge(8), 1, dir);
        // Past another layer's beam it would read as that layer's, but on the side of the heads,
        // where nothing else has a stem, it cannot.
        const other = -dir as Dir;
        const out = Math.max(...hits.map((h) => other * y(h) + 13), other > 0 ? 48 : 8);
        const near =
          c.stems.length === 1 &&
          beyond.far > 12 &&
          place(facing(other), centre, other * out, 1, other);
        put(near && near.far < beyond.far ? near : beyond);
      }
    }
  }

  const rests: EngravedRegion['rests'] = [];
  let strays = 0;
  region.voices.forEach((voice, v) => {
    const dir = dirs[v];
    for (const e of voice.events) {
      if (e.hits.length || e.at < from - 1e-6 || e.at >= to - 1e-6) continue;
      const ideal = xAt(e.at);
      const same = rests.find(
        (r) => r.value === e.value && r.dotted === e.dotted && Math.abs(r.x - ideal) < 6,
      );
      if (same && region.voices.length > 1) {
        same.voices.push(v);
        continue;
      }
      const start = region.voices.length === 1 ? 20 : dir < 0 ? 0 : 40;
      // Never out of turn with what stands on either side.
      const drawn = [...columns, ...rests];
      const after = Math.max(...drawn.filter((d) => d.at < e.at - 1e-3).map((d) => d.x));
      const before = Math.min(...drawn.filter((d) => d.at > e.at + 1e-3).map((d) => d.x));
      const sides = (e.at - from < 1e-6 ? [0, 3, 6] : [0, 3, -3, 6, -6]).filter(
        (side) => !side || (ideal + side > after && ideal + side < before),
      );
      let best: { x: number; y: number; cost: number } | undefined;
      // The nearest clear space, moving up or down before sideways and outwards before in.
      for (let far = 0; far <= 160; far += 5)
        for (const d of far ? [dir, -dir] : [dir])
          for (const side of sides) {
            const cost = far + Math.abs(side) * 2 + (d === dir ? 0 : 1);
            if (best && best.cost <= cost) continue;
            const at = restInk(e, ideal + side, start + d * far);
            if (at[2] > wall + REST_OVER || ink.some((b) => overlaps(b, at, 1.6))) continue;
            best = { x: ideal + side, y: start + d * far, cost };
          }
      if (!best) continue;
      strays += best.cost;
      rests.push({
        at: e.at,
        x: best.x,
        y: best.y,
        value: e.value,
        dotted: e.dotted,
        voices: [v],
      });
      ink.push(restInk(e, best.x, best.y));
    }
  });

  const brackets: EngravedRegion['brackets'] = [];
  const groups = region.voices
    .flatMap((voice, v) => voice.brackets.map((b) => ({ ...b, voice, v })))
    .filter((b) => b.to > from + 1e-6 && b.from < to - 1e-6)
    .sort((a, b) => a.to - a.from - (b.to - b.from));
  for (const { voice, v, first, last, label, ...span } of groups) {
    const dir = dirs[v];
    const events = voice.events.slice(first, last + 1);
    const here = events.filter((e) => e.at >= from - 1e-6 && e.at < to - 1e-6);
    const opens = span.from < from - 1e-6;
    const closes = span.to > to + 1e-6;
    const beam = beams.find(
      (b) =>
        b.voices[0] === v &&
        b.events.length === events.length &&
        b.events.every((e) => events.includes(e as VoiceEvent)),
    );
    const alone =
      beam && !dirs.some((d, i) => i !== v && d === dir && together(voice, region.voices[i]));
    const { width } = tupletGlyphs(label, 0);
    // A line that shows a single note of the group still needs room around the label.
    const least = width + 16;
    const start = opens ? xAt(from) - 12 : x(here[0]?.at ?? span.from) - 8;
    const right = closes
      ? wall
      : Math.min(wall, Math.max(x(here.at(-1)?.at ?? span.to) + 8, start + least));
    const left = Math.min(start, right - least);
    const middle = alone ? (beam.xs[0] + beam.xs.at(-1)!) / 2 : (left + right) / 2;
    const box = (at: number): Box =>
      alone
        ? [middle - width / 2, at - 6.5, middle + width / 2, at + 6.5]
        : [
            Math.min(left, middle - width / 2),
            at - 6.5,
            Math.max(right, middle + width / 2),
            at + 6.5,
          ];
    // Beside the beam, but never on the staff, where a line would strike it through.
    const nearest = alone ? dir * Math.max(dir * beam.y + 9, dir < 0 ? 9 : 49) : dir < 0 ? -17 : 57;
    const at = clearOf(ink, box, nearest, dir * 2, 2);
    ink.push(box(at));
    brackets.push({
      dir,
      y: at,
      middle,
      label,
      voices: [v],
      ...(alone ? {} : { line: { left, right, opens, closes } }),
    });
  }

  const row = (b: Box) => b[1] > HAND_ROW + 50;
  const visible = ink.filter(row);
  const top = Math.min(0, ...visible.map((b) => b[1]));
  const bottom = Math.max(40, ...visible.map((b) => b[3]));

  // Prefer notes in their own places, then stems that cross no other layer's notes.
  let crossed = 0;
  for (const c of columns) {
    const [up, down] = ([-1, 1] as const).map((d) => c.stems.find((s) => s.dir === d));
    if (!up || !down) continue;
    if (down.shift) crossed += 1;
    if (Math.max(...up.hits.map(y)) > Math.min(...down.hits.map(y), Infinity)) crossed += 1;
  }
  // All else being equal, hands point up and feet down, and the higher voice is on top.
  const lean = region.voices.reduce((sum, voice, v) => {
    const hits = voice.events.flatMap((e) => e.hits);
    const share = (of: (h: DrumHit) => number) => hits.reduce((n, h) => n + of(h), 0) / hits.length;
    const low = share(y) / 20 + share((h) => (isFoot(h.drum) ? 3 : 0));
    return sum + (dirs[v] < 0 ? low : 5 - low);
  }, 0);
  // Layers that share a side, counted in pairs.
  const shared = region.voices.reduce(
    (n, voice, i) =>
      n +
      region.voices.slice(0, i).filter((v, j) => dirs[i] === dirs[j] && together(voice, v)).length,
    0,
  );
  const cost =
    nudges * 0.6 +
    nudge * 2 +
    crossed * 5 +
    strays * 0.12 +
    (bottom - top) * 0.12 +
    shared * 9 +
    planned.loose * 3 +
    lean;
  const result: EngravedRegion = {
    dirs,
    columns,
    beams,
    marks,
    rests,
    brackets,
    barlines,
    ink: visible,
    top,
    bottom,
    xAt,
    seam: (tick) => {
      const drawn = [...columns, ...rests];
      const before = Math.max(...drawn.filter((d) => d.at < tick - 1e-3).map((d) => d.x));
      const after = Math.min(...drawn.filter((d) => d.at >= tick - 1e-3).map((d) => d.x));
      const room = Math.min(7, (after - before) / 2);
      return Math.min(after - room, Math.max(before + room, page.xAt(tick) - 12));
    },
  };
  return { ...result, cost, nudge };
}

/* ───────────── Fitting a region into the score ───────────── */

// Ticks to units, as beats elsewhere take at the least.
const READING = 1.14;
const EDITING = 1.62;
/** Notes may stand this far from their exact place before the region must grow. */
const NUDGE_MAX = 7;
/** The room a region may take, over its usual width, to put notes back in place. */
const WIDEN_MAX = 1.25;

/** No note stands further than this from its exact place where any width could help it. */
const FAR_NUDGE = 24;

type Measured = { dirs: readonly Dir[]; scale: number; lefts: Map<BeatPlace, number> };
const sizes = new WeakMap<
  Region,
  { dirs?: readonly Dir[]; reading?: Measured; editing?: Measured }
>();
const barsOf = (region: Region) =>
  region.beats.filter((b) => !b.beat && b.start > region.from).map((b) => b.start);

/** A scale that is never more than the notes need: everything in a row, each clear of the last. */
function leastScale({ items, gaps }: Plan, usual: number) {
  const reach = items.map(() => 0);
  for (const { i, j, room } of [...gaps].sort((a, b) => a.i - b.i))
    reach[j] = Math.max(reach[j], reach[i] + room);
  const slack = 2 * NUDGE_MAX;
  return items.reduce(
    (scale, { ideal }, i) =>
      Math.max(scale, (reach[i] - slack) / (ideal - items[0].ideal || Infinity)),
    usual,
  );
}
/** The stem directions that cost least. Three voices at most sound together, so a longer chain of
 * them is settled a voice or a pair at a time instead of trying every combination. */
function bestDirections(region: Region, costOf: (dirs: readonly Dir[]) => number) {
  const { voices } = region;
  let best: Dir[] = voices.map(() => -1);
  let least = costOf(best);
  const consider = (flips: readonly number[]) => {
    const next = best.map((dir, i): Dir => (flips.includes(i) ? (dir < 0 ? 1 : -1) : dir));
    const cost = costOf(next);
    if (cost >= least - 1e-9) return false;
    [best, least] = [next, cost];
    return true;
  };
  if (voices.length <= 5) {
    const all = Array.from({ length: 2 ** voices.length }, (_, mask) =>
      voices.map((_, i): Dir => ((mask >> i) & 1 ? 1 : -1)),
    );
    const costs = all.map(costOf);
    return all[costs.reduce((least, cost, i) => (cost < costs[least] - 1e-9 ? i : least), 0)];
  }
  const flips = voices.flatMap((voice, i) => [
    [i],
    ...voices.flatMap((other, j) => (j > i && together(voice, other) ? [[i, j]] : [])),
  ]);
  for (let pass = 0, moved = true; moved && pass < 4; pass++)
    moved = flips.reduce((any, flip) => consider(flip) || any, false);
  return best;
}
/** Stem directions for the whole region, and units per tick. A score keeps to the narrowest
 * width that reads well, as justified lines share out any spare room, while the editor has
 * room to space notes exactly. */
function measureRegion(sheet: DrumSheet, region: Region, interactive: boolean): Measured {
  const cache = sizes.get(region) ?? {};
  sizes.set(region, cache);
  const kept = interactive ? cache.editing : cache.reading;
  if (kept) return kept;
  const bars = barsOf(region);
  const usual = interactive ? EDITING : READING;
  const after = nextLeft(sheet, region, interactive);
  const page = (scale: number, from = region.from, to = region.to): Window => ({
    from,
    to,
    bars,
    xAt: (t) => (t - from) * scale,
    wall: (to - from) * scale - (to < region.to ? 4 : after),
  });
  // The editor and the finished score point stems the same way.
  const dirs = (cache.dirs ??= bestDirections(region, (dirs) => {
    const planned = plan(region, dirs, region.from, region.to, bars);
    return engrave(region, dirs, page(leastScale(planned, EDITING)), planned).cost;
  }));
  const planned = plan(region, dirs, region.from, region.to, bars);
  // A line may start or end at any barline, so each bar must also stand by itself.
  const edges = [region.from, ...bars, region.to];
  const parts = edges.slice(1).map((to, i) => {
    const from = edges[i];
    return { from, to, planned: bars.length ? plan(region, dirs, from, to, bars) : planned };
  });
  const nudge = (scale: number) => arrange(planned, page(scale)).nudge;
  const rests = region.voices.flatMap((v) => v.events.filter((e) => !e.hits.length));
  const holds = (scale: number) =>
    parts.every(({ from, to, planned }) => {
      const window = page(scale, from, to);
      const { right, settled } = arrange(planned, window);
      return (
        right <= window.wall + 0.5 &&
        rests.every(
          (e) =>
            e.at < from - 1e-6 ||
            e.at >= to - 1e-6 ||
            restInk(e, settled(e.at), 0)[2] <= window.wall + REST_OVER,
        )
      );
    });
  let scale = usual;
  // A volume mark needs as much room here as between other beats.
  region.anchors.forEach((t, i) => {
    const next = region.anchors[i + 1];
    scale = Math.max(scale, (next ? 44 : 26) / ((next ?? region.to) - t));
  });
  // The notes must all fit. Beyond that, a little more room may put them nearer their exact
  // places, but only where it helps: notes a hair apart in time meet at any width.
  while (!holds(scale)) scale *= 1.05;
  const most = Math.max(scale, usual * WIDEN_MAX);
  const near = Math.max(interactive ? 1 : NUDGE_MAX, nudge(most) + 1);
  while (scale < most && nudge(scale) > near) scale = Math.min(most, scale * 1.05);
  // A note that would stand far from its place is worth more than that.
  const far = Math.max(FAR_NUDGE, nudge(usual * 8) + 4);
  while (nudge(scale) > far && scale < usual * 8) scale *= 1.05;
  const { columns, rests: drawn } = engrave(region, dirs, page(scale), planned);
  const lefts = new Map(
    region.beats.map((b) => {
      const start = page(scale).xAt(b.start);
      const own = columns.filter((c) => c.at >= b.start - 1e-6 && c.at < b.start + b.length);
      const silent = drawn.filter((r) => Math.abs(r.x - start) < 7);
      return [
        b,
        Math.max(
          7,
          // Where a line starts here, nothing before the beat moves its notes along.
          ...own.map((c) => c.left + start - Math.min(c.x, page(scale).xAt(c.at))),
          ...silent.map((r) => start - glyphInk(`rest${r.value}`, r.x, r.y)[0]),
        ),
      ];
    }),
  );
  const measured = { dirs, scale, lefts };
  if (interactive) cache.editing = measured;
  else cache.reading = measured;
  return measured;
}
/** Room to leave before whatever follows the region. */
function nextLeft(sheet: DrumSheet, region: Region, interactive: boolean): number {
  const last = region.beats.at(-1)!;
  const next = sheet.bars[last.bar][last.beat + 1];
  if (!next) return 4;
  const joined = polyrhythmRegions(sheet).find((r) => r.from === region.to);
  if (joined) return measureRegion(sheet, joined, interactive).lefts.get(joined.beats[0])! + 4;
  return onsetEdges(next.hits.filter((h) => h.tick === 0)).left + 4;
}

/** For each beat of a bar, the room it needs inside a region, or nothing outside one. */
export function regionBeats(sheet: DrumSheet, bar: number, interactive = false) {
  const beats: (RegionBeat | undefined)[] = sheet.bars[bar].map(() => undefined);
  for (const region of polyrhythmRegions(sheet))
    for (const place of region.beats) {
      if (place.bar !== bar) continue;
      const { scale, lefts } = measureRegion(sheet, region, interactive);
      beats[place.beat] = { width: place.length * scale, left: lefts.get(place)! };
    }
  return beats;
}
/** Whether a region runs on from the beat before this one. */
export const continues = (sheet: DrumSheet, bar: number, beat: number) =>
  polyrhythmRegions(sheet).some((r) =>
    r.beats.some((b, i) => i > 0 && b.bar === bar && b.beat === beat),
  );

/** One beat of a line, once it has its place there. */
type PlacedBeat = { bar: number; beat: number; start: number; width: number };
/** Every region on one line of music, engraved where its beats now stand. */
export function engraveRegions(
  sheet: DrumSheet,
  beats: PlacedBeat[],
  end: number,
  interactive: boolean,
  signatures: { bar: number; left: number; right: number }[],
) {
  return polyrhythmRegions(sheet).flatMap((region) => {
    const here = region.beats.flatMap((place) => {
      const placed = beats.find((b) => b.bar === place.bar && b.beat === place.beat);
      return placed ? [{ ...place, x: placed.start, width: placed.width }] : [];
    });
    if (!here.length) return [];
    const last = here.at(-1)!;
    const from = here[0].start;
    const to = last.start + last.length;
    const xAt = (tick: number) => {
      const b = here.findLast((b) => b.start <= tick + 1e-6) ?? here[0];
      return b.x + ((tick - b.start) * b.width) / b.length;
    };
    const { dirs } = measureRegion(sheet, region, interactive);
    const signed = signatures.flatMap(({ bar, left, right }) => {
      const first = here.find((b) => b.bar === bar && !b.beat);
      return first && first.start > from ? [{ at: first.start, left, right }] : [];
    });
    const engraved = engrave(region, dirs, {
      from,
      to,
      xAt,
      wall:
        to < region.to
          ? Math.min(end, last.x + last.width) - 4
          : last.x + last.width - nextLeft(sheet, region, interactive),
      bars: barsOf(region),
      signatures: signed,
    });
    return [
      {
        ...engraved,
        source: region,
        bar: here[0].bar,
        start: here[0].x,
        end: last.x + last.width,
        from,
        to,
      },
    ];
  });
}
export type PlacedRegion = ReturnType<typeof engraveRegions>[number];
