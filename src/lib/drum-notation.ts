import {
  beatLengths,
  type DrumSheet,
  fitsGrid,
  gridTick,
  isFoot,
  KIT,
  type DrumBeat,
  type DrumHit,
  type DrumMeter,
} from './drums';

type NoteValue = 4 | 8 | 16 | 32;
type Event = {
  /** The hits' own tick, used to find them. */
  tick: number;
  /** Exact position in ticks, which differs from `tick` only inside quintuplets and septuplets. */
  at: number;
  hits: DrumHit[];
  value: NoteValue;
  dotted: boolean;
  /** Index of the tuplet this event belongs to. */
  group?: number;
};
/** A tuplet over events `first`–`last`. `ratio` scales written to sounding length. */
type Tuplet = { n: number; first: number; last: number; ratio: number };

// Ignore unused editor slots in both spelling and horizontal layout.
function rhythmicSlots(hits: DrumHit[], length: number) {
  const candidates = length === 72 ? [1, 2, 3, 6] : [1, 2, 3, 4, 6];
  return candidates.find((n) => fitsGrid(hits, length, n));
}

/** Spell each voice independently. Four hi-hats over one kick still give a quarter-note kick.
 * A triplet is written in the time of two eighths, a sextuplet in four sixteenths, and a
 * compound duplet in three eighths. Only the editor's hit times determine the rhythm.
 * Rhythms the original grids cannot hold, such as 32nds, quintuplets or a beat whose
 * halves differ, go through `spellCell`.
 */
export function spellBeat(beat: DrumBeat, length: number, feet: boolean) {
  const hits = beat.hits.filter((hit) => isFoot(hit.drum) === feet);
  // Prefer a duplet to six semiquavers when the second hit divides a compound beat in half.
  const slots = rhythmicSlots(hits, length);
  if (!slots) {
    const spelt = { events: [] as Event[], tuplets: [] as Tuplet[] };
    spellCell(hits, 0, length, spelt, beat.split ? undefined : beat.division);
    return spelt;
  }
  const tuplet = length === 72 ? (slots === 2 ? 2 : 0) : slots === 3 || slots === 6 ? slots : 0;
  const events: Event[] = [];
  for (let i = 0; i < slots;) {
    const tick = (i * length) / slots;
    const heads = hits
      .filter((hit) => hit.tick === tick)
      .sort((a, b) => KIT[a.drum].y - KIT[b.drum].y);
    // A rest may start off the beat. Don't merge it past an eighth boundary.
    const gap =
      Math.min(slots, ...hits.filter((h) => h.tick > tick).map((h) => (h.tick * slots) / length)) -
      i;
    const dotted =
      slots === 1 ? length === 72 : i === 0 && slots === 4 && gap === 3 && heads.length > 0;
    // In 1 e – a the middle note is an eighth, even though it starts off the beat.
    const pair = gap >= 2 && (i % 2 === 0 || (slots === 4 && heads.length > 0 && gap === 2));
    const span = dotted && slots === 4 ? 3 : pair ? 2 : 1;
    const value = slots === 1 ? 4 : slots <= 3 ? (span === 2 ? 4 : 8) : span === 1 ? 16 : 8;
    events.push({ tick, at: tick, hits: heads, value, dotted, group: tuplet ? 0 : undefined });
    i += span;
  }
  const ratio = tuplet === 2 ? 1.5 : 2 / 3;
  const tuplets = tuplet ? [{ n: tuplet, first: 0, last: events.length - 1, ratio }] : [];
  return { events, tuplets };
}

type Grid = { n: number; unit: NoteValue; tuplet?: number; ratio?: number };
/** Grids for a span of ticks, simplest first. `unit` is the written value of one step. */
function cellGrids(length: number): Grid[] {
  if (length === 72)
    return [
      { n: 3, unit: 8 },
      { n: 6, unit: 16 },
      { n: 12, unit: 32 },
      { n: 2, unit: 8, tuplet: 2, ratio: 1.5 },
      { n: 4, unit: 8, tuplet: 4, ratio: 0.75 },
    ];
  if (length === 48)
    return [
      { n: 1, unit: 4 },
      { n: 2, unit: 8 },
      { n: 4, unit: 16 },
      { n: 8, unit: 32 },
      { n: 3, unit: 8, tuplet: 3, ratio: 2 / 3 },
      { n: 6, unit: 16, tuplet: 6, ratio: 2 / 3 },
      { n: 5, unit: 16, tuplet: 5, ratio: 4 / 5 },
      { n: 7, unit: 16, tuplet: 7, ratio: 4 / 7 },
    ];
  if (length === 24)
    return [
      { n: 1, unit: 8 },
      { n: 2, unit: 16 },
      { n: 4, unit: 32 },
      { n: 3, unit: 16, tuplet: 3, ratio: 2 / 3 },
      { n: 6, unit: 32, tuplet: 6, ratio: 2 / 3 },
    ];
  if (length === 12)
    return [
      { n: 1, unit: 16 },
      { n: 2, unit: 32 },
      { n: 3, unit: 32, tuplet: 3, ratio: 2 / 3 },
    ];
  return [{ n: 1, unit: 32 }];
}

/** Choose how long each step of a grid lasts. A note lasts until the next hit
 * when one plain or dotted value can say so; rests only fill aligned spans. */
function stepSpans(filled: boolean[], binary: boolean) {
  const n = filled.length;
  const spans: { i: number; span: number; dotted: boolean }[] = [];
  for (let i = 0; i < n;) {
    let next = i + 1;
    while (next < n && !filled[next]) next++;
    const gap = next - i;
    let span = 1;
    let dotted = false;
    for (let p = 1; p <= gap; p *= 2) if (i % p === 0) span = p;
    if (filled[i]) {
      for (let p = 2; p * 1.5 <= gap; p *= 2)
        if (i % (2 * p) === 0 && p * 1.5 > span) {
          span = p * 1.5;
          dotted = true;
        }
      // As in 1 e – a, an off-beat note may last until a hit two or four steps on,
      // but only within the beat's next level up: a 32nd never hides the half beat.
      const block = 2 * gap;
      if (
        binary &&
        !dotted &&
        gap > span &&
        !(gap & (gap - 1)) &&
        i % (gap / 2) === 0 &&
        Math.floor(i / block) === Math.floor((i + gap - 1) / block)
      )
        span = gap;
    }
    spans.push({ i, span, dotted });
    i += span;
  }
  return spans;
}

/** Spell a span on the simplest grid that holds its hits, else split it into
 * eighths (or sixteenths) and spell each one. */
function spellCell(
  hits: DrumHit[],
  start: number,
  length: number,
  spelt: { events: Event[]; tuplets: Tuplet[] },
  /** The tuplet the drummer chose wins over a plain grid that also holds the notes. */
  chosen?: number,
) {
  const local = hits.filter((h) => h.tick >= start && h.tick < start + length);
  const grids = cellGrids(length);
  const picked = grids.find((g) => g.tuplet && g.n === chosen);
  let grid =
    picked && local.length && fitsGrid(local, length, picked.n, start)
      ? picked
      : grids.find((g) => fitsGrid(local, length, g.n, start));
  if (!grid) {
    const parts = length === 72 ? 3 : 2;
    if (length / parts >= 6) {
      for (let part = 0; part < parts; part++)
        spellCell(hits, start + (part * length) / parts, length / parts, spelt);
      return;
    }
    grid = grids.at(-1)!;
  }
  const { n, unit, tuplet, ratio = 1 } = grid;
  const filled = Array.from({ length: n }, (_, i) =>
    local.some((h) => h.tick === start + gridTick(i, length, n)),
  );
  const group = tuplet ? spelt.tuplets.length : undefined;
  const first = spelt.events.length;
  for (const { i, span, dotted } of stepSpans(filled, !tuplet && !(n & (n - 1)))) {
    const tick = start + gridTick(i, length, n);
    const heads = local
      .filter((h) => h.tick === tick)
      .sort((a, b) => KIT[a.drum].y - KIT[b.drum].y);
    const value = (unit / (dotted ? span / 1.5 : span)) as NoteValue;
    spelt.events.push({ tick, at: start + (i * length) / n, hits: heads, value, dotted, group });
  }
  if (tuplet) spelt.tuplets.push({ n: tuplet, first, last: spelt.events.length - 1, ratio });
}

/** Keep a common beam through short internal rests. Rests get no stem. */
export function beamRuns(events: Event[]) {
  const runs: Event[][] = [];
  let notes: Event[] = [];
  for (const event of events) {
    if (event.value === 4) notes = [];
    if (event.hits.length && event.value > 4) {
      if (!notes.length) runs.push(notes);
      notes.push(event);
    } else runs.push([event]);
  }
  return runs;
}

const BEAMS: Record<NoteValue, number> = { 4: 0, 8: 1, 16: 2, 32: 3 };
type BeamSegment = { level: number; from: number; to?: number; side?: 1 | -1 };
/** Secondary (16th) and tertiary (32nd) beams of a beamed run. They join
 * neighbouring notes with no rest between them, break between tuplets, and
 * 32nd beams break at each eighth. A lone short note gets a stub. */
export function secondaryBeams(run: Event[], events: Event[]) {
  const segments: BeamSegment[] = [];
  for (const level of [2, 3]) {
    const joined = (i: number) => {
      const a = run[i];
      const b = run[i + 1];
      return (
        !!b &&
        BEAMS[a.value] >= level &&
        BEAMS[b.value] >= level &&
        events.indexOf(b) === events.indexOf(a) + 1 &&
        a.group === b.group &&
        (level < 3 || Math.floor(a.at / 24) === Math.floor(b.at / 24))
      );
    };
    for (let i = 0; i < run.length; i++) {
      if (BEAMS[run[i].value] < level) continue;
      if (joined(i)) segments.push({ level, from: i, to: i + 1 });
      else if (!(i > 0 && joined(i - 1))) segments.push({ level, from: i, side: i ? -1 : 1 });
    }
  }
  return segments;
}

/** Lay out one stem before adding its dots. The hand voice works upwards,
 * the foot voice downwards. Reserve extra room for parentheses on seconds. */
export function chordLayout(hits: DrumHit[], feet: boolean) {
  const ordered = feet ? hits : [...hits].reverse();
  const groupedGhost = hits.length > 1 && hits.every((h) => h.mark === 'ghost');
  let previous: DrumHit | undefined;
  const heads = ordered.map((hit) => {
    const y = KIT[hit.drum].y * 10;
    const wide = (h: DrumHit) => h.mark === 'ghost' || h.drum === 'open';
    const displaced =
      previous &&
      Math.abs(KIT[previous.drum].y * 10 - y) <= (feet || wide(hit) || wide(previous) ? 10 : 5);
    previous = displaced ? undefined : hit;
    const side = (feet ? 1 : -1) * (displaced ? -1 : 1);
    const ghost = hit.mark === 'ghost';
    const neighbour = hits.some((h) => h !== hit && Math.abs(KIT[h.drum].y * 10 - y) <= 10);
    const offset = (feet ? -6 : 6) + side * (ghost && neighbour && !groupedGhost ? 13 : 6);
    const radius = ghost ? 11 : hit.drum === 'crash' ? 10 : 7;
    return { hit, y, offset, groupedGhost, left: offset - radius, right: offset + radius };
  });
  const dotX = Math.max(...heads.map((h) => h.right)) + 6;
  const spaces = new Set(heads.filter(({ y }) => y % 10).map(({ y }) => y));
  return heads.map((head) => {
    let dotY = head.y;
    if (dotY % 10 === 0) {
      dotY += spaces.has(dotY - 5) ? 5 : -5;
      while (spaces.has(dotY)) dotY += 10;
      spaces.add(dotY);
    }
    return { ...head, dotX, dotY };
  });
}

// The flag curls towards the right of an up-stem. Extend the stem by one
// staff space if a displaced head would sit under that curve.
// A third beam or a 32nd flag needs a longer stem.
export function stemLength(run: Event[], feet: boolean) {
  const event = run[0];
  const extra = run.some((e) => e.value === 32) ? 8 : 0;
  if (feet || run.length !== 1 || event.value === 4 || event.hits.length < 2) return 34 + extra;
  const chord = chordLayout(event.hits, false);
  const top = chord.at(-1)!.y;
  return (chord.some((h) => h.y <= top + 5 && h.offset > 6) ? 44 : 34) + extra;
}

/** Simultaneous flams share a single slashed grace stem. Displace seconds
 * to its other side, keeping grace heads at their real staff positions. */
export function graceChord(hits: DrumHit[]) {
  const grace = hits.filter((h) => h.mark === 'flam');
  return chordLayout(grace, false).map(({ y, offset }) => ({ y, x: (offset - 6) * 0.6 }));
}

export const GRACE_SPACE = 19;

type Range = {
  bar: number;
  from: number;
  to: number;
};
export type StaveLine = {
  ranges: Range[];
  showMeter: boolean;
  width: number;
};
type Measure = { beats: DrumBeat[]; lengths: number[] };

/** Measure both voices on one count. Include the outer parentheses, displaced
 * heads, accents and grace notes. A rest still needs room between two chords. */
function onsetEdges(hits: DrumHit[]) {
  let left = 7;
  let right = 7;
  for (const feet of [false, true]) {
    const voice = hits
      .filter((h) => isFoot(h.drum) === feet)
      .sort((a, b) => KIT[a.drum].y - KIT[b.drum].y);
    if (!voice.length) continue;
    const chord = chordLayout(voice, feet);
    const partial =
      voice.some((h) => h.mark === 'accent') && voice.some((h) => h.mark !== 'accent');
    const extra = (voice.some((h) => h.mark === 'flam') ? GRACE_SPACE : 0) + (partial ? 14 : 0);
    left = Math.max(left, ...chord.map((h) => extra - h.left));
    right = Math.max(right, ...chord.map((h) => h.right));
  }
  return { left, right, empty: hits.length === 0, flagRight: 0 };
}

/** Visual horizontal bounds of a beat's drawn notation (noteheads, flams, accents, dots, flags). */
export function beatVisualSpan(beat: DrumBeat, length: number, start: number, width: number) {
  if (!beat.hits.length) return { left: start - 10, right: start + width - 20 };
  const place = beatSpacing(beat, length);
  let left = start - 8;
  let right = start + 8;
  for (const feet of [false, true]) {
    const { events } = spellBeat(beat, length, feet);
    const runs = beamRuns(events);
    for (const run of runs) {
      const isolatedFlag =
        !feet && run.length === 1 && run[0].hits.length > 0 && run[0].value !== 4;
      for (const event of run) {
        const x = start + width * place(event.at);
        if (!event.hits.length) {
          left = Math.min(left, x - 7);
          right = Math.max(right, x + (event.dotted ? 12 : 7));
          continue;
        }
        const edge = onsetEdges(event.hits);
        const dotExtra = event.dotted ? 8 : 0;
        const flagRight = isolatedFlag ? (event.value === 8 ? 19 : 17) : 0;
        left = Math.min(left, x - Math.max(edge.left, 8));
        right = Math.max(right, x + Math.max(edge.right + dotExtra, flagRight, 8));
      }
    }
  }
  return { left, right };
}

/** Positions to space: the equal steps of the simplest original grid, else
 * every note and rest either voice spells (such as a triplet half beside 16ths). */
function spacingSteps(beat: DrumBeat, length: number) {
  const slots = rhythmicSlots(beat.hits, length);
  if (slots)
    return Array.from({ length: slots }, (_, j) => (j * length) / slots).map((at) => [at, at]);
  const steps = new Map<number, number>();
  for (const feet of [false, true])
    for (const { at, tick } of spellBeat(beat, length, feet).events) steps.set(at, tick);
  return [...steps].sort((a, b) => a[0] - b[0]);
}

// Longer gaps get less than their share of the width, as in engraved music.
const weight = (ticks: number) => ticks ** 0.62;

/** Where a moment of a beat sits, as a fraction of its width. Beats on an
 * original grid keep equal steps. A mixed beat (32nds then an eighth) spaces its
 * notes by duration, so the dense part stays readable without stretching the rest. */
export function beatSpacing(beat: DrumBeat, length: number): (at: number) => number {
  if (!beat.hits.length || rhythmicSlots(beat.hits, length)) return (at) => at / length;
  const points = [...spacingSteps(beat, length).map(([at]) => at), length];
  const edges = [0];
  for (let i = 1; i < points.length; i++)
    edges.push(edges[i - 1] + weight(points[i] - points[i - 1]));
  const total = edges.at(-1)!;
  return (at) => {
    let i = 0;
    while (i < points.length - 2 && at >= points[i + 1]) i++;
    const share = (at - points[i]) / (points[i + 1] - points[i]);
    return (edges[i] + share * (edges[i + 1] - edges[i])) / total;
  };
}

/** Size each beat for the tightest neighbouring pair of steps, including the
 * first count of the next beat. Equal steps on a grid; weighted steps otherwise. */
export function measureWidths({ beats, lengths }: Measure) {
  if (beats.every((b) => !b.hits.length)) return beats.map(() => 120 / beats.length);
  const edges = beats.map((beat, i) => {
    const steps = spacingSteps(beat, lengths[i]).map(([at, tick]) => ({
      at,
      ...onsetEdges(beat.hits.filter((h) => h.tick === tick)),
    }));
    // An isolated flag projects to the right of the stem, even if its
    // head is narrow. Reserve room for it up to the next head or barline.
    for (const run of beamRuns(spellBeat(beat, lengths[i], false).events)) {
      const event = run[0];
      if (run.length !== 1 || !event.hits.length || event.value === 4) continue;
      const step = steps.find((s) => s.at === event.at);
      // The right edge of an up-stem Leland sixteenth is 11 units
      // beyond its stem. Down-stem flags sit inside the normal head width.
      if (step) step.flagRight = event.value === 8 ? 19 : 17;
    }
    return steps;
  });
  return edges.map((steps, i) => {
    const length = lengths[i];
    const place = beatSpacing(beats[i], length);
    // Off the original grids, a beat keeps a little air before the next one, and a sparse
    // tuplet still gets room for each of its notes and rests under the numeral.
    const mixed = beats[i].hits.length > 0 && !rhythmicSlots(beats[i].hits, length);
    const width = Math.max(
      ...steps.map(({ at, right, flagRight }, j) => {
        const next = steps[j + 1] ?? edges[i + 1]?.[0];
        // A rest needs only its own clearance beside the tip of a flag.
        // Don't expand every slot of a sparse tuplet as if it held a chord.
        const clearance = next?.empty ? 6 : (next?.left ?? 7) + 4;
        const air = mixed && !steps[j + 1] ? 10 : 0;
        const gap = Math.max(right + (next?.left ?? 7) + 6, flagRight + clearance) + air;
        return gap / (place(steps[j + 1]?.at ?? length) - place(at));
      }),
    );
    return Math.max(length * 1.14, width, mixed ? steps.length * 16 : 0);
  });
}

/** The first hit has no preceding step to make room for a grace note or
 * displaced head. Keep the same clearance after a clef, signature or barline. */
export function staveLead(beat: DrumBeat, prefix: DrumMeter | 'clef' | 'barline') {
  const base = prefix === 'barline' ? 20 : prefix === 'clef' ? 40 : prefix === '12/8' ? 90 : 72;
  const { left } = onsetEdges(beat.hits.filter((h) => h.tick === 0));
  return base + Math.max(0, left - 11);
}

/** Pack complete measures first. Only split a dense measure where a beat ends. */
export function scoreLines(
  sheet: DrumSheet,
  available: number,
  large = false,
  scale = 1,
): StaveLine[] {
  const lengths = beatLengths(sheet.meter);
  const minScale = large ? Math.min(1.26, Math.max(0.81, available / 450)) : 0.6;
  const desired = large ? 1.55 : Math.min(1.12, Math.max(0.74, available / 500)) * scale;
  const target = available / Math.max(minScale, desired);
  const limit = available / minScale;
  const lines: StaveLine[] = [];
  for (const [bar, beats] of sheet.bars.entries()) {
    const widths = measureWidths({ beats, lengths });
    const span = widths.reduce((sum, n) => sum + n, 0);
    const previous = lines.at(-1);
    const continuation = span + staveLead(beats[0], 'barline');
    // Keep two short measures together on a wide screen.
    if (
      available >= 550 &&
      previous?.ranges.length === 1 &&
      previous.ranges[0].from === 0 &&
      previous.width + continuation <= available / (large ? 1.25 : 0.7)
    ) {
      previous.ranges.push({ bar, from: 0, to: beats.length });
      previous.width += continuation;
      continue;
    }
    // Balance overflowing systems, then keep splitting either half as needed.
    // Even a bar full of sextuplets can break between any two beats.
    function place(from: number, to: number, span: number) {
      const showMeter = bar === 0 && from === 0;
      const lead = staveLead(beats[from], showMeter ? sheet.meter : 'clef');
      if (lead + span <= limit || to - from === 1 || !beats.some((b) => b.hits.length)) {
        lines.push({ ranges: [{ bar, from, to }], showMeter, width: lead + span });
        return;
      }
      let split = from + 1;
      let smallest = Infinity;
      for (let i = from + 1; i < to; i++) {
        const left = widths.slice(from, i).reduce((sum, n) => sum + n, 0);
        const longest = Math.max(lead + left, staveLead(beats[i], 'clef') + span - left);
        if (longest < smallest) {
          smallest = longest;
          split = i;
        }
      }
      const left = widths.slice(from, split).reduce((sum, n) => sum + n, 0);
      place(from, split, left);
      place(split, to, span - left);
    }
    place(0, beats.length, span);
  }
  const width = Math.max(target, ...lines.map((l) => l.width));
  for (const line of lines) line.width = width;
  return lines;
}

/** Aligned pairs of silent quarter beats become one minim rest in the given voice. */
export function restSpans(
  beats: DrumBeat[],
  feet: boolean,
  from: number,
  to: number,
  meter: string,
) {
  const spans = beats.map(() => 1);
  if (!['2/4', '4/4', '6/4'].includes(meter)) return spans;
  const silent = (b: DrumBeat) => !b.hits.some((h) => isFoot(h.drum) === feet);
  for (let i = from + (from % 2); i + 1 < to; i += 2) {
    if (silent(beats[i]) && silent(beats[i + 1])) {
      spans[i] = 2;
      spans[i + 1] = 0;
    }
  }
  return spans;
}
