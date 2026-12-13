import {
  beatLengths,
  type DrumSheet,
  fitsGrid,
  isFoot,
  KIT,
  type DrumBeat,
  type DrumHit,
  type DrumMeter,
} from './drums';

type Event = {
  tick: number;
  hits: DrumHit[];
  value: 4 | 8 | 16;
  dotted: boolean;
};

// Ignore unused editor slots in both spelling and horizontal layout.
function rhythmicSlots(hits: DrumHit[], length: number) {
  const candidates = length === 72 ? [1, 2, 3, 6] : [1, 2, 3, 4, 6];
  return candidates.find((n) => fitsGrid(hits, length, n))!;
}

/** Spell each voice independently. Four hi-hats over one kick still give a quarter-note kick.
 * A triplet is written in the time of two eighths, a sextuplet in four sixteenths, and a
 * compound duplet in three eighths. Only the editor's hit times determine the rhythm.
 */
export function spellBeat(beat: DrumBeat, length: number, feet: boolean) {
  const hits = beat.hits.filter((hit) => isFoot(hit.drum) === feet);
  // Prefer a duplet to six semiquavers when the second hit divides a compound beat in half.
  const slots = rhythmicSlots(hits, length);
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
    events.push({ tick, hits: heads, value, dotted });
    i += span;
  }
  return { events, tuplet } as const;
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
export function stemLength(run: Event[], feet: boolean) {
  const event = run[0];
  if (feet || run.length !== 1 || event.value === 4 || event.hits.length < 2) return 34;
  const chord = chordLayout(event.hits, false);
  const top = chord.at(-1)!.y;
  return chord.some((h) => h.y <= top + 5 && h.offset > 6) ? 44 : 34;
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
  let left = start - 8;
  let right = start + 8;
  for (const feet of [false, true]) {
    const { events } = spellBeat(beat, length, feet);
    const runs = beamRuns(events);
    for (const run of runs) {
      const isolatedFlag =
        !feet && run.length === 1 && run[0].hits.length > 0 && run[0].value !== 4;
      for (const event of run) {
        const x = start + (width * event.tick) / length;
        if (!event.hits.length) {
          left = Math.min(left, x - 7);
          right = Math.max(right, x + (event.dotted ? 12 : 7));
          continue;
        }
        const edge = onsetEdges(event.hits);
        const dotExtra = event.dotted ? 8 : 0;
        const flagRight = isolatedFlag ? (event.value === 16 ? 17 : 19) : 0;
        left = Math.min(left, x - Math.max(edge.left, 8));
        right = Math.max(right, x + Math.max(edge.right + dotExtra, flagRight, 8));
      }
    }
  }
  return { left, right };
}

/** Keep equal steps within a beat. Size them for the tightest neighbouring
 * pair, including the first count of the next beat. */
export function measureWidths({ beats, lengths }: Measure) {
  if (beats.every((b) => !b.hits.length)) return beats.map(() => 120 / beats.length);
  const edges = beats.map((beat, i) => {
    const slots = rhythmicSlots(beat.hits, lengths[i]);
    const steps = Array.from({ length: slots }, (_, j) =>
      onsetEdges(beat.hits.filter((h) => h.tick === (j * lengths[i]) / slots)),
    );
    // An isolated flag projects to the right of the stem, even if its
    // head is narrow. Reserve room for it up to the next head or barline.
    for (const run of beamRuns(spellBeat(beat, lengths[i], false).events)) {
      const event = run[0];
      if (run.length !== 1 || !event.hits.length || event.value === 4) continue;
      const step = steps[(event.tick * slots) / lengths[i]];
      // The right edge of an up-stem Leland sixteenth is 11 units
      // beyond its stem. Down-stem flags sit inside the normal head width.
      step.flagRight = event.value === 16 ? 17 : 19;
    }
    return steps;
  });
  return edges.map((steps, i) => {
    const spacing = Math.max(
      ...steps.map(({ right, flagRight }, j) => {
        const next = steps[j + 1] ?? edges[i + 1]?.[0];
        // A rest needs only its own clearance beside the tip of a flag.
        // Don't expand every slot of a sparse tuplet as if it held a chord.
        const clearance = next?.empty ? 6 : (next?.left ?? 7) + 4;
        return Math.max(right + (next?.left ?? 7) + 6, flagRight + clearance);
      }),
    );
    return Math.max(lengths[i] * 1.14, steps.length * spacing);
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
