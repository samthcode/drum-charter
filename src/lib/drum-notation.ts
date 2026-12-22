import {
  beatLengths,
  barMeter,
  type DrumSheet,
  type Expression,
  passageAt,
  signAt,
  signSize,
  PART_LENGTH,
  fitsGrid,
  gridTick,
  isFoot,
  hasGrace,
  headOf,
  KIT,
  type DrumBeat,
  type DrumHit,
  type Drum,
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
  const placed: { y: number; offset: number; wide: boolean }[] = [];
  const heads = ordered.map((hit) => {
    const y = KIT[hit.drum].y * 10;
    const ghost = hit.mark === 'ghost';
    const wide = ghost || headOf(hit) === 'open' || headOf(hit) === 'slashed';
    const neighbour = hits.some((h) => h !== hit && Math.abs(KIT[h.drum].y * 10 - y) <= 10);
    const radius = ghost ? 11 : y <= -10 || headOf(hit) === 'slashed' ? 10 : 7;
    const gap = ghost && neighbour && !groupedGhost ? 13 : 6;
    let offset = 0;
    // Alternate sides of the stem, then grow outwards for three-way unisons.
    for (let column = 0; ; column++) {
      offset = (feet ? -1 : 1) * (6 + (column % 2 ? 1 : -1) * (gap + Math.floor(column / 2) * 15));
      if (
        !placed.some(
          (p) => Math.abs(p.y - y) <= (p.wide || wide ? 10 : 5) && Math.abs(p.offset - offset) < 12,
        )
      )
        break;
    }
    placed.push({ y, offset, wide });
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
  const grace = hits
    .filter(hasGrace)
    .map((h) => ({ ...h, drum: h.graceFrom ?? h.drum, mark: undefined }))
    .sort((a, b) => KIT[a.drum].y - KIT[b.drum].y);
  return chordLayout(grace, false).map(({ hit, y, offset }) => ({
    drum: hit.drum,
    y,
    x: (offset - 6) * 0.6,
  }));
}

export function emphasis(h: DrumHit) {
  return h.mark === 'accent' || h.mark === 'marcato' ? h.mark : undefined;
}
export function footShift(hits: DrumHit[]) {
  const feet = hits.filter((h) => isFoot(h.drum));
  if (!feet.length || !hits.some((h) => h.drum === 'floor2')) return 0;
  const hand = chordLayout(
    hits.filter((h) => !isFoot(h.drum)),
    false,
  );
  const foot = chordLayout(feet, true);
  let shift = 0;
  for (const a of hand)
    for (const b of foot)
      if (Math.abs(a.y - b.y) <= (a.hit.mark === 'ghost' || b.hit.mark === 'ghost' ? 10 : 5))
        shift = Math.max(shift, a.right - b.left + 1);
  return shift;
}
const CELL_ROOM = 50;

type Range = {
  change?: DrumMeter;
  bar: number;
  from: number;
  to: number;
};
export type StaveLine = {
  ranges: Range[];
  showMeter: boolean;
  width: number;
  /** Fraction of the column to draw this line across, when less than all of it. */
  share?: number;
};
type Measure = { beats: DrumBeat[]; lengths: number[]; bar?: number; expressions?: Expression[] };
export function repeatSpace(sheet: DrumSheet, bar: number, from: number, to: number) {
  const passage = passageAt(sheet, bar);
  return (
    (passage?.start === bar && !from ? 17 : 0) +
    (passage?.end === bar && to === sheet.bars[bar].length ? 13 : 0)
  );
}

// Simultaneous hands always use the same chord. Move the Z up its
// stem by whole spaces, never displace a head to make room for it.
// Leland's Z at 70% spans x=1.8..10.2 and extends 3.92 either side of y.
function buzzSpace(chord: ReturnType<typeof chordLayout>) {
  if (!chord.some((h) => h.hit.stroke === 'buzz')) return;
  function occupied(y: number) {
    return chord.some((h) => {
      if (h.left > 11 || h.right < 1) return false;
      const head = headOf(h.hit);
      const radius = h.hit.mark === 'ghost' || head === 'slashed' ? 9 : head === 'open' ? 6.5 : 5.3;
      return Math.abs(h.y - y) < radius + 4.5;
    });
  }
  let y = 5;
  while (occupied(y)) y -= 10;
  return y;
}
function graceWidth(voice: DrumHit[]) {
  return voice.some((h) => h.stroke === 'drag') ? 33 : voice.some(hasGrace) ? 23 : 0;
}

/** Measure both voices together. A whole chord takes one accent outside
 * its stem. For part of a chord, tuck a smaller mark against its own head. */
function onsetEdges(hits: DrumHit[], roll?: Drum) {
  const label = hits.filter((h) => h.hand).length * 5;
  let left = Math.max(7, label);
  let right = left;
  const accents: { x: number; y: number; symbol?: 'marcato' | 'marcatoBelow' }[] = [];
  const hands = hits.filter((h) => !isFoot(h.drum)).sort((a, b) => KIT[a.drum].y - KIT[b.drum].y);
  const heads = chordLayout(hands, false);
  const buzzY = buzzSpace(heads);
  const rollY =
    roll && hands.length ? Math.min(heads.at(-1)!.y, buzzY ?? Infinity) - 16 : undefined;
  const foot = hits.filter((h) => isFoot(h.drum)).sort((a, b) => KIT[a.drum].y - KIT[b.drum].y);
  for (const { voice, shift } of [
    { voice: hands, shift: 0 },
    { voice: foot, shift: footShift(hits) },
  ]) {
    if (!voice.length) continue;
    const feet = isFoot(voice[0].drum);
    const chord = feet ? chordLayout(voice, true) : heads;
    const grace = graceWidth(voice);
    const leading = shift + Math.min(...chord.map((h) => h.left)) - grace;
    left = Math.max(left, -leading);
    right = Math.max(
      right,
      ...chord.map((h) => h.right + shift),
      voice.some((h) => h.drum === roll || h.stroke === 'buzz') ? shift + 14 : 0,
      voice.some((h) => h.technique === 'bark') ? 24 : 0,
      voice.some((h) => h.technique === 'choke') ? 19 : 0,
    );
    if (voice.some((h) => h.technique === 'choke')) left = Math.max(left, 19);
    if (voice.every((h) => h.mark === voice[0].mark)) continue;
    for (const { hit, y, offset } of chord) {
      if (!emphasis(hit)) continue;
      const symbol = hit.mark === 'marcato' ? (feet ? 'marcatoBelow' : 'marcato') : undefined;
      // Centre the accent in a space. Outside the stave the head and
      // stem have room for a little more clearance.
      const distance = y < 0 || y > 40 ? 13 : y % 10 === 0 ? 15 : 10;
      const stem = feet ? -6 : 6;
      const outside = hit === voice.at(-1) ? distance : -distance;
      const centre = [y + outside, y - outside].find(
        (c) =>
          // A mark halfway between snare and kick could belong to either.
          hits.every((h) => h === hit || Math.abs(KIT[h.drum].y * 10 - c) > distance) &&
          (buzzY === undefined || Math.abs(c - buzzY) >= 10) &&
          (rollY === undefined || Math.abs(c - rollY) >= 14) &&
          accents.every((m) => Math.abs(m.y - c) >= 9),
      );
      // Only a trapped note needs space at the side.
      if (centre !== undefined) {
        const besideStem = feet ? centre > chord[0].y : centre < chord[0].y;
        const x = besideStem ? offset + Math.sign(offset - stem) * 3 : offset;
        accents.push({ x: x + shift, y: centre, symbol });
      } else {
        let side = grace ? Math.max(...chord.map((h) => h.right)) + shift + 7 : leading - 7;
        while (accents.some((m) => Math.abs(m.y - y) < 8 && Math.abs(m.x - side) < 12))
          side += grace ? 12 : -12;
        accents.push({ x: side, y, symbol });
      }
    }
  }
  for (const { x } of accents) {
    left = Math.max(left, 5 - x);
    right = Math.max(right, 5 + x);
  }
  return { left, right, accents, hands, buzzY, rollY, empty: hits.length === 0, flagRight: 0 };
}

/** The original grids space every slot equally. Else measure only the instants
 * actually written, including rests, using exact (unrounded) tuplet positions. */
function beatSteps(beat: DrumBeat, length: number, rolls: Map<number, Drum>) {
  const slots = rhythmicSlots(beat.hits, length);
  const voices = [false, true].map((feet) => spellBeat(beat, length, feet));
  const points = new Map<number, number>();
  if (slots) {
    for (let i = 0; i < slots; i++) {
      const at = (i * length) / slots;
      points.set(at, at);
    }
  } else {
    for (const { events } of voices) for (const { at, tick } of events) points.set(at, tick);
  }
  const steps = [...points]
    .sort(([a], [b]) => a - b)
    .map(([at, tick]) => {
      const hits = beat.hits.filter((h) => h.tick === tick);
      const edge = onsetEdges(hits, rolls.get(tick));
      const headRight = edge.right;
      const rests = [false, false];
      const tupletRests = [false, false];
      for (const [i, { events }] of voices.entries()) {
        const event = events.find((e) => e.at === at);
        if (!event) continue;
        if (!event.hits.length) {
          rests[i] = true;
          tupletRests[i] = event.group !== undefined;
          if (event.value === 32) {
            edge.left = Math.max(edge.left, 8);
            edge.right = Math.max(edge.right, 8);
          }
        }
        if (event.dotted)
          edge.right = Math.max(
            edge.right,
            event.hits.length
              ? Math.max(...chordLayout(event.hits, i === 1).map((h) => h.dotX)) +
                  2 +
                  (i ? footShift(hits) : 0)
              : 12,
          );
      }
      return { at, ...edge, headRight, rests, tupletRests };
    });
  for (const run of beamRuns(voices[0].events)) {
    const event = run[0];
    if (run.length === 1 && event.hits.length && event.value !== 4) {
      const step = steps.find((s) => s.at === event.at)!;
      step.flagRight = event.value === 8 ? 19 : 17;
    }
  }
  return { steps, slots, voices };
}

/** A single map drives the music, selection and split tabs. Each interval
 * pays for its own notation. Longer values get a modest rhythmic allowance
 * (three units per doubling), never a multiple of a neighbouring wide gap. */
export function measureBeats({ beats, lengths, bar, expressions }: Measure, interactive = false) {
  const silent = beats.every((b) => !b.hits.length);
  const measured = beats.map((b, i) => {
    const rolls = new Map<number, Drum>();
    for (const e of expressions ?? [])
      if (e.kind === 'swell' && e.at.bar === bar && e.at.beat === i) rolls.set(e.at.tick, e.drum);
    return beatSteps(b, lengths[i], rolls);
  });
  return measured.map(({ steps, slots, voices }, i) => {
    const length = lengths[i];
    const cells = interactive ? beats[i].split?.length : undefined;
    const gaps = steps.map((step, j) => {
      const following = steps[j + 1];
      const next = following ?? measured[i + 1]?.steps[0];
      const left = next?.left ?? 7;
      const clearance = next?.empty ? 6 : left + 4;
      // Keep the original grids' head and flag clearances and equal slots.
      if (slots) {
        const original = Math.max(step.headRight + left + 6, step.flagRight + clearance);
        const seam =
          !following ||
          (cells && Math.floor(step.at / PART_LENGTH) !== Math.floor(following.at / PART_LENGTH));
        return interactive && seam
          ? Math.max(original, Math.max(step.flagRight, step.right) + left + 3)
          : original;
      }
      // Separate consecutive rests and the ends of adjacent dense groups.
      const restPair = step.rests.some((rest, v) => rest && next?.rests[v]);
      const boundary = !following && next && !measured[i + 1].slots;
      const gap = boundary ? 7 : restPair ? 6 : 4;
      const minimum = Math.max(step.right + left + gap, step.flagRight + left + 3);
      const ticks = (following?.at ?? length) - step.at;
      const air = !following && step.tupletRests.some((rest, v) => rest && next?.rests[v]) ? 10 : 0;
      return Math.max(minimum, 18 + 3 * Math.log2(ticks / 6)) + air;
    });
    const offsets = [0];
    for (const gap of gaps) offsets.push(offsets.at(-1)! + gap);
    const natural = slots ? Math.max(...gaps) * slots : offsets.at(-1)!;
    function position(at: number) {
      if (slots) return (at / length) * natural;
      let j = 0;
      while (steps[j + 1] && steps[j + 1].at <= at) j++;
      const share = (at - steps[j].at) / ((steps[j + 1]?.at ?? length) - steps[j].at);
      return offsets[j] + share * gaps[j];
    }
    // Top up only the short eighth, even when a held note straddles it.
    const extra = Array.from({ length: cells ?? 0 }, (_, c) =>
      Math.max(0, CELL_ROOM - (position((c + 1) * PART_LENGTH) - position(c * PART_LENGTH))),
    );
    const total = natural + extra.reduce((sum, n) => sum + n, 0);
    const place = (at: number) =>
      (position(at) +
        extra.reduce((sum, n, c) => sum + n * Math.max(0, Math.min(1, at / PART_LENGTH - c)), 0)) /
      total;
    const reading = silent ? 120 / beats.length : Math.max(length * 1.14, natural);
    let width = interactive ? Math.max(length * 1.62, reading + 10, total) : reading;
    // Preserve the rhythm inside a beat while allocating room for expression
    // endpoints, even where an editor step itself contains no note.
    const anchors = new Set<number>();
    for (const e of expressions ?? []) {
      for (const p of e.kind === 'dynamic' ? [e.at] : [e.at, e.end]) {
        if (p.bar === bar && p.beat === i)
          anchors.add(steps.find((s) => Math.round(s.at) === p.tick)?.at ?? p.tick);
      }
    }
    const ordered = [...anchors].sort((a, b) => a - b);
    for (const [index, at] of ordered.entries()) {
      const next = ordered[index + 1] ?? length;
      const span = place(next) - place(at);
      if (span > 0) width = Math.max(width, (next === length ? 26 : 44) / span);
    }
    return { beat: beats[i], length, steps, place, width, voices, start: 0 };
  });
}

export function measureWidths(measure: Measure) {
  return measureBeats(measure).map((b) => b.width);
}

/** The first hit has no preceding step to make room for a grace note or
 * displaced head. Keep the same clearance after a clef, signature or barline. */
export function staveLead(beat: DrumBeat, prefix: DrumMeter | 'clef' | 'barline') {
  const base = prefix === 'barline' ? 20 : prefix === 'clef' ? 40 : prefix === '12/8' ? 90 : 72;
  const { left } = onsetEdges(beat.hits.filter((h) => h.tick === 0));
  return base + Math.max(0, left - 11);
}

// A deliberate link is an indivisible printed unit. Its width is independent
// of the source's ornaments, grid and density. Excerpts without the source
// have already been written out by scoreRange.
export const SIGN_SPAN = 88;
export function placeSign(
  sheet: DrumSheet,
  bar: number,
  lines: StaveLine[],
  capacity: number,
  maxBars: number,
) {
  const sign = signAt(sheet, bar);
  if (!sign || sign.kind === 'written') return false;
  if (sign.bar !== bar) return true;
  const ranges = Array.from({ length: signSize(sign) }, (_, i) => ({
    bar: bar + i,
    from: 0,
    to: sheet.bars[bar + i].length,
  }));
  const width = ranges.reduce(
    (sum, r) => sum + SIGN_SPAN + 20 + repeatSpace(sheet, r.bar, 0, r.to),
    0,
  );
  const prev = lines.at(-1);
  if (
    prev &&
    !prev.ranges[0].from &&
    prev.ranges.length + ranges.length <= maxBars &&
    prev.width + width <= capacity
  ) {
    prev.ranges.push(...ranges);
    prev.width += width;
  } else lines.push({ ranges, showMeter: false, width: width + 20 });
  return true;
}

// A scaled-down line may squeeze a little further to take in one more bar.
const SQUEEZE = 1.25;

/**
 * Pack complete measures first. Only split a dense measure where a beat ends. `scale` follows
 * the surrounding text; `musicScale` is the score's own size. Below 1 it shrinks the staff from
 * its full-size layout, so more bars share each line of the same column.
 */
export function scoreLines(
  sheet: DrumSheet,
  available: number,
  large = false,
  scale = 1,
  musicScale = 1,
): StaveLine[] {
  const shrink = large ? 1 : Math.min(1, musicScale);
  if (!large) scale *= Math.max(1, musicScale);
  // The column's width in stave units at the reduced size. Every full-size line shares one
  // width, except a dense beat that overflows it.
  const row =
    shrink < 1
      ? Math.min(...scoreLines(sheet, available, large, scale).map((l) => l.width)) / shrink
      : Infinity;
  const maxBars = Math.floor(4 / shrink);
  const minScale = large ? Math.min(1.26, Math.max(0.81, available / 450)) : 0.6;
  const desired = large ? 1.55 : Math.min(1.12, Math.max(0.74, available / 500)) * scale;
  const target = available / Math.max(minScale, desired);
  const limit = Math.min(available / (minScale * shrink), row * SQUEEZE);
  const lines: StaveLine[] = [];
  const capacity = large
    ? Math.max(available / 1.25, Math.min(560, available / 0.5))
    : Math.min(available / (0.55 * scale * shrink), row * SQUEEZE);
  for (const [bar, beats] of sheet.bars.entries()) {
    if (placeSign(sheet, bar, lines, capacity, maxBars)) continue;
    const meter = barMeter(sheet, bar);
    const lengths = beatLengths(meter);
    const change = bar === 0 || meter !== barMeter(sheet, bar - 1);
    const widths = measureWidths({ beats, lengths, bar, expressions: sheet.expressions });
    const span = widths.reduce((sum, n) => sum + n, 0);
    const previous = lines.at(-1);
    const continuation =
      repeatSpace(sheet, bar, 0, beats.length) +
      span +
      staveLead(beats[0], change ? meter : 'barline');
    // Use complete bars across the line, including changes of metre. On a
    // phone a pair of ordinary bars can share a system even in the reader.
    if (
      previous &&
      previous.ranges.length < maxBars &&
      previous.ranges[0].from === 0 &&
      previous.width + continuation <= capacity
    ) {
      previous.ranges.push({
        bar,
        from: 0,
        to: beats.length,
        ...(change ? { change: meter } : {}),
      });
      previous.width += continuation;
      continue;
    }
    // Balance overflowing systems, then keep splitting either half as needed.
    // Even a bar full of sextuplets can break between any two beats.
    function place(from: number, to: number, span: number) {
      const showMeter = change && from === 0;
      const lead =
        repeatSpace(sheet, bar, from, to) + staveLead(beats[from], showMeter ? meter : 'clef');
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
  if (shrink < 1) {
    const widest = lines.reduce((max, l) => Math.max(max, l.width), row);
    const full = Math.min(widest, Math.max(row, capacity));
    const most = Math.max(...lines.map((l) => l.ranges.length));
    for (const [i, line] of lines.entries()) {
      // Fill the column, except for a score of one line or a short final line. Those keep to
      // their full-size share, so the notes hold their spacing instead of spreading out.
      let share = 1;
      if (lines.length === 1) share = shrink;
      else if (i === lines.length - 1) share = Math.max(shrink, line.ranges.length / most);
      line.width = Math.max(line.width, full * share);
      line.share = Math.min(1, line.width / full);
    }
    return lines;
  }
  // Hold the staff size steady through short final lines without letting
  // a single dense beat shrink a whole score.
  const widest = lines.reduce((max, l) => Math.max(max, l.width), target);
  for (const line of lines)
    line.width = Math.max(line.width, Math.min(widest, Math.max(target, available / 0.55)));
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
