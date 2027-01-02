import type { ChartContent, Library, Section } from './model-core';
import {
  endingAt,
  endingEnd,
  jumpText,
  keptJumps,
  passesText,
  type Jump,
  type Passage,
} from './drum-form';
import { beatLengths, meterText, signatureOf, supportedMeter, type DrumMeter } from './drum-metres';
import { crossStick } from './drum-style';
import { pluralize } from './format';
import { unitName } from './tempo-unit';
import { uid } from './uid';

export * from './drum-form';
export * from './drum-metres';

// Positions in staff spaces down from the top line. Variants share a position.
export const KIT = {
  kick: { name: 'Kick', y: 3.5, head: 'black' },
  snare: { name: 'Snare', y: 1.5, head: 'black' },
  hat: { name: 'Hi-hat', y: -0.5, head: 'cross' },
  open: { name: 'Open hat', y: -0.5, head: 'open' },
  pedal: { name: 'Hat pedal', y: 4.5, head: 'cross' },
  high: { name: 'High tom', y: 0.5, head: 'black' },
  mid: { name: 'Mid tom', y: 1, head: 'black' },
  floor: { name: 'Floor tom', y: 2.5, head: 'black' },
  ride: { name: 'Ride', y: 0, head: 'cross' },
  crash2: { name: 'Crash 2', y: -1.5, head: 'cross' },
  china: { name: 'China', y: -1, head: 'open' },
  splash: { name: 'Splash', y: -1.5, head: 'diamond' },
  floor2: { name: 'Floor 2', y: 3, head: 'black' },
  kick2: { name: 'Kick 2', y: 4, head: 'black' },
  bell: { name: 'Ride bell', y: 0, head: 'diamond' },
  cowbell: { name: 'Cowbell', y: 0.5, head: 'triangle' },
  crash: { name: 'Crash', y: -1, head: 'cross' },
} as const;

export type Drum = keyof typeof KIT;
export const DRUMS = Object.keys(KIT) as Drum[];
export const SCORE_NAME_MAX = 80;
export const SHEET_MUSIC_SCALE_MIN = 40;
export const SHEET_MUSIC_SCALE_MAX = 120;
export const SHEET_MUSIC_SCALE_STEP = 5;
export const DEFAULT_SHEET_MUSIC_SCALE = 100;
export function clampSheetMusicScale(value: number): number {
  const stepped = Math.round(value / SHEET_MUSIC_SCALE_STEP) * SHEET_MUSIC_SCALE_STEP;
  return Math.max(SHEET_MUSIC_SCALE_MIN, Math.min(SHEET_MUSIC_SCALE_MAX, stepped));
}
export const MARKS = ['accent', 'ghost', 'marcato', 'flam'] as const;
export type DrumHit = {
  tick: number;
  drum: Drum;
  mark?: (typeof MARKS)[number];
  stroke?: 'flam' | 'drag' | 'buzz';
  graceFrom?: Drum;
  hand?: 'L' | 'R';
  /** A foot splash claps the pedalled hats together and lets them ring, until the hats are next
   * played or pedalled. */
  technique?: 'cross-stick' | 'rimshot' | 'half-open' | 'bark' | 'choke' | 'splash';
};
export const slot = (d: Drum) => (d === 'open' ? 'hat' : d === 'bell' ? 'ride' : d);
export const isCymbal = (d: Drum) =>
  ['ride', 'crash', 'crash2', 'china', 'splash'].includes(slot(d));
export const strokeOf = (h: DrumHit) => (h.mark === 'flam' ? 'flam' : h.stroke);
export const hasGrace = (h: DrumHit) => strokeOf(h) === 'flam' || h.stroke === 'drag';
export const graceSources: Drum[] = ['snare', 'high', 'mid', 'floor', 'floor2'];
export const headOf = (h: DrumHit) =>
  h.technique === 'rimshot'
    ? 'slashed'
    : h.technique === 'cross-stick'
      ? crossStick() === 'circled'
        ? 'open'
        : 'cross'
      : h.technique === 'bark' || h.technique === 'splash'
        ? 'open'
        : h.technique === 'half-open'
          ? 'cross'
          : KIT[h.drum].head;
export const DYNAMICS = ['pp', 'p', 'mp', 'mf', 'f', 'ff'] as const;
export type Point = { bar: number; beat: number; tick: number };
/** How straight notes are played. The score never changes how they are written.
 * - `swing-8` and `shuffle`: each pair of eighths in a simple beat sounds as a triplet quarter and
 *   eighth. Sixteenths inside keep their place in each half, so `1 e & a` falls on 0, 1/3, 2/3 and
 *   5/6 of the beat. The two differ in name and character only.
 * - `swing-16`: the same for each pair of sixteenths in every eighth, in any metre.
 * Beats on a triplet, quintuplet or septuplet grid, and polyrhythms, are played as written. */
export const FEELS = ['straight', 'swing-8', 'swing-16', 'shuffle'] as const;
export type Feel = (typeof FEELS)[number];
/** The note that a tempo counts, in ticks. */
export const TEMPO_UNITS = { eighth: 24, quarter: 48, 'dotted-quarter': 72, half: 96 } as const;
export type TempoUnit = keyof typeof TEMPO_UNITS;
export const TEMPO_RANGE = [20, 400] as const;
export const TEXT_MAX = 40;
/** Text that the score's own lettering can draw. */
export const TEXT_PATTERN = /^[ -~\u00a1-\u00ac\u00ae-\u00ffŴŵŶŷ–—‘’“”…]+$/;
export type Expression = { at: Point } & (
  | { kind: 'dynamic'; value: (typeof DYNAMICS)[number] }
  | { kind: 'crescendo' | 'diminuendo'; end: Point }
  | { kind: 'swell'; end: Point; drum: Drum }
  /** Words for the player, above the stave unless `below`. They change nothing that sounds. */
  | { kind: 'text'; text: string; below?: boolean }
  /** Holds from the start of its bar until the next one. A score starts straight. */
  | { kind: 'feel'; value: Feel }
  /** Holds until the next tempo. */
  | { kind: 'tempo'; bpm: number; unit: TempoUnit }
  /** Back to the last written tempo, or the one the score started at. */
  | { kind: 'a-tempo' }
  /** Slow down or speed up evenly from `at` to `end`, then hold the speed reached until a tempo or
   * an a tempo. When a faster or slower tempo stands at `end`, arrive at that one. */
  | { kind: 'rit' | 'accel'; end: Point }
  /** Hold what sounds or rests here, for about twice its written length, before going on. */
  | { kind: 'fermata' }
);
export type Spanning = Extract<Expression, { end: Point }>;
export const isSpan = (e: Expression): e is Spanning => 'end' in e;
/** Where an expression stops. */
export const endOf = (e: Expression) => (isSpan(e) ? e.end : e.at);
/** Whether an expression says how loud to play, or rolls a cymbal. */
export type Phrase = Extract<
  Expression,
  { kind: 'dynamic' | 'crescendo' | 'diminuendo' | 'swell' }
>;
export const isPhrase = (e: Expression): e is Phrase =>
  e.kind === 'dynamic' || e.kind === 'crescendo' || e.kind === 'diminuendo' || e.kind === 'swell';
export type BarSign = { bar: number; kind: 'one' | 'two' | 'written' };
/** A run of consecutive silent bars engraved as one multi-bar rest. */
export type MultiBarRest = { bar: number; bars: number };
export const MULTI_BAR_REST_MIN = 2;
export const MULTI_BAR_REST_MAX = 99;
/** One eighth of a split beat, with its own grid. */
export type DrumCell = { division: number };
/** `division` is the whole-beat grid. A split beat keeps it to restore on Join,
 * while each eighth in `split` carries its own grid. */
export type DrumBeat = { division: number; hits: DrumHit[]; split?: DrumCell[] };
/** Equal steps over a run of whole beats, sounding against the beats' own hits. A hit's `tick`
 * is its step, so any count stays exact. The run may cross barlines. */
export type Polyrhythm = {
  bar: number;
  beat: number;
  beats: number;
  steps: number;
  hits: DrumHit[];
};
/** A run of whole beats from one place in the score. */
export type BeatSpan = Pick<Polyrhythm, 'bar' | 'beat' | 'beats'>;
export const POLYRHYTHM_STEPS = [2, 16] as const;
export const POLYRHYTHM_BARS_MAX = 4;
/** Polyrhythms that may sound over one beat, on top of the beat's own hits. */
export const POLYRHYTHM_LAYERS = 2;
/** Where a score plays in its section, counted from bar 1. */
export type PlaysFrom = {
  bar: number;
  loop?: boolean;
  /** Length of a loop with an explicit end. Without a span the loop runs to the section end. */
  span?: number;
  /** Silent in chart playback, without moving the score or muting its other uses. */
  muted?: boolean;
};
export type DrumSheet = {
  revision: 1;
  id: string;
  name?: string;
  meter: DrumMeter;
  bars: DrumBeat[][];
  signs?: BarSign[];
  rests?: MultiBarRest[];
  passages?: Passage[];
  jumps?: Jump[];
  expressions?: Expression[];
  polyrhythms?: Polyrhythm[];
  /** Present for mixed metre only. The first entry always matches meter. */
  meters?: DrumMeter[];
  /** Collection only, stripped from independent chart copies. */
  folder?: string;
  hidden?: boolean;
  /** Per-placement scale percentage (40–120). Omitted to inherit the Settings default. */
  scale?: number;
  /** Section placements only. Absent while the score is only there to read. */
  playsFrom?: PlaysFrom;
  /** Only collection recovery parts carry their source identity and order.
   * Independent placements and new edits never inherit these fields. */
  recovery?: { batch: string; index: number; sourceId: string };
  /** Chart placements only: the Sheet Music score this one is linked to. The placement still
   * holds the full music, so a missing source never affects reading or printing it. */
  sourceId?: string;
};

/** Whole-beat grids. The first six sit on the toolbar; the rest open from More. */
export function divisions(length: number) {
  return length === 72 ? [3, 6, 12, 2, 4] : [1, 2, 4, 3, 6, 8, 5, 7];
}
/** A split beat holds eighths: two in a simple beat, three in a compound beat. */
export const PART_LENGTH = 24;
/** Grids for one eighth: 1/8, 1/16, 1/32, 16th triplets and 32nd sextuplets. */
export const PART_DIVISIONS = [1, 2, 4, 3, 6] as const;
export const PART_NAMES = ['first', 'second', 'third'] as const;

/** Step i of an n-step grid. Quintuplet and septuplet steps round to the
 * nearest of the 48 ticks per quarter, which keeps every other grid exact. */
export const gridTick = (i: number, length: number, n: number) => Math.round((i * length) / n);
export const gridStep = (tick: number, length: number, n: number) =>
  Math.round((tick * n) / length);

export type BeatCell = { start: number; length: number; division: number; part?: number };
/** The whole beat, or each eighth of a split beat. */
export function beatCells(beat: DrumBeat, length: number): BeatCell[] {
  if (!beat.split) return [{ start: 0, length, division: beat.division }];
  const size = length / beat.split.length;
  return beat.split.map(({ division }, part) => ({
    start: part * size,
    length: size,
    division,
    part,
  }));
}
export const cellHits = (beat: DrumBeat, cell: Pick<BeatCell, 'start' | 'length'>) =>
  beat.hits.filter((h) => h.tick >= cell.start && h.tick < cell.start + cell.length);
/** Every grid position of a beat, across its eighths when split. */
export const gridTicks = (beat: DrumBeat, length: number) =>
  beatCells(beat, length).flatMap((cell) =>
    Array.from(
      { length: cell.division },
      (_, i) => cell.start + gridTick(i, cell.length, cell.division),
    ),
  );
export function fitsBeat(beat: DrumBeat, length: number) {
  return beatCells(beat, length).every((cell) =>
    fitsGrid(cellHits(beat, cell), cell.length, cell.division, cell.start),
  );
}

/** Split a beat into eighths, keeping the grid's step size (or feel) where an eighth
 * can hold it. Returns nothing when a hit cannot sit on any eighth's grid. */
export function splitBeat(beat: DrumBeat, length: number): DrumBeat | undefined {
  if (beat.split) return;
  // Triplets keep their lilt as 16th triplets, the nearest an eighth can hold.
  const preferred =
    length === 48 && beat.division === 3 ? 3 : (PART_LENGTH * beat.division) / length;
  const split: DrumCell[] = [];
  for (let start = 0; start < length; start += PART_LENGTH) {
    const hits = beat.hits.filter((h) => h.tick >= start && h.tick < start + PART_LENGTH);
    const division = [preferred, 2, 1, 4, 3, 6].find(
      (n) =>
        (PART_DIVISIONS as readonly number[]).includes(n) && fitsGrid(hits, PART_LENGTH, n, start),
    );
    if (!division) return;
    split.push({ division });
  }
  return { ...beat, split };
}

/** Join a split beat on its earlier grid, else the coarsest grid that fits. */
export function joinBeat(beat: DrumBeat, length: number): DrumBeat | undefined {
  if (!beat.split) return beat;
  const division = [beat.division, ...[...divisions(length)].sort((a, b) => a - b)].find((n) =>
    fitsGrid(beat.hits, length, n),
  );
  return division ? { division, hits: beat.hits } : undefined;
}
export const emptyBar = (meter: DrumMeter): DrumBeat[] =>
  beatLengths(meter).map((length) => ({ division: length / 24, hits: [] }));
export function newDrumSheet(meter: string): DrumSheet {
  const chosen = supportedMeter(meter) ?? '4/4';
  return { revision: 1, id: uid(), meter: chosen, bars: [emptyBar(chosen)] };
}
export const isFoot = (drum: Drum) => drum === 'kick' || drum === 'kick2' || drum === 'pedal';
export const allSheets = (content: ChartContent) =>
  [...content.sections, ...(content.lyricCues ?? [])].flatMap((owner) => owner.sheets ?? []);
/** Replace placements in a private draft of a chart's content. */
export function mapSheets(content: ChartContent, fn: (sheet: DrumSheet) => DrumSheet) {
  for (const owner of [...content.sections, ...(content.lyricCues ?? [])])
    if (owner.sheets) owner.sheets = owner.sheets.map(fn);
}

/** Non-hidden sheet placements currently rendered in the active chart/lyrics view. */
export function visibleChartSheets({
  content,
  sourceLines,
  sections,
  cues,
  readingSectionId,
  view,
  paired,
  showPinnedCues,
  hideSheetMusic,
}: {
  content: ChartContent;
  sourceLines: readonly { id: string }[];
  sections: readonly Section[];
  cues: readonly { line: number; sheets?: DrumSheet[] }[];
  readingSectionId: string | null;
  view: 'chart' | 'lyrics' | 'both';
  paired: boolean;
  showPinnedCues: boolean;
  hideSheetMusic?: boolean;
}): DrumSheet[] {
  if (hideSheetMusic) return [];
  const visible = (list: readonly { sheets?: DrumSheet[] }[]) =>
    list.flatMap((item) => item.sheets ?? []).filter((sheet) => !sheet.hidden);
  if (readingSectionId && view === 'lyrics' && !paired) {
    const reading = sections.find((section) => section.id === readingSectionId);
    if (reading) {
      const lineIds = new Set(reading.lines.map((line) => line.id));
      const lines = new Set(
        sourceLines
          .map((line, index) => (lineIds.has(line.id) ? index : -1))
          .filter((index) => index >= 0),
      );
      return visible(cues.filter((cue) => lines.has(cue.line)));
    }
  }
  if (view === 'lyrics' && !paired) return visible(cues);
  const sectionSheets = visible(sections);
  if (paired) {
    const sectionLineIds = new Set(
      sections.filter((sec) => !sec.cue).flatMap((sec) => sec.lines.map((line) => line.id)),
    );
    const linkedLines = new Set(
      sourceLines
        .map((line, index) => (sectionLineIds.has(line.id) ? index : -1))
        .filter((index) => index >= 0),
    );
    return [...sectionSheets, ...visible(cues.filter((cue) => linkedLines.has(cue.line)))];
  }
  if (!showPinnedCues) return sectionSheets;
  const pinned = new Set(content.pinnedLines ?? []);
  return [...sectionSheets, ...visible(cues.filter((cue) => pinned.has(cue.line)))];
}

/** Whether every hit sits on an n-step grid spanning `length` ticks from `start`. */
export function fitsGrid(hits: DrumHit[], length: number, division: number, start = 0) {
  return hits.every((hit) => {
    const tick = hit.tick - start;
    return tick === gridTick(gridStep(tick, length, division), length, division);
  });
}

const describeHit = (h: DrumHit) =>
  [
    h.mark,
    h.stroke,
    h.graceFrom && 'from ' + KIT[h.graceFrom].name,
    h.technique,
    KIT[h.drum].name,
    h.hand,
  ]
    .filter(Boolean)
    .join(' ');
/** The steps each sound of a polyrhythm falls on: "Ride 1–3, 5; accent Snare 4". */
export function describeSteps(hits: DrumHit[]) {
  const steps = new Map<string, number[]>();
  for (const h of hits.toSorted((a, b) => KIT[a.drum].y - KIT[b.drum].y || a.tick - b.tick))
    steps.set(describeHit(h), [...(steps.get(describeHit(h)) ?? []), h.tick + 1]);
  const runs = (all: number[]) =>
    all.flatMap((n, i) => {
      if (all[i - 1] === n - 1) return [];
      let end = i;
      while (all[end + 1] === all[end] + 1) end++;
      return end === i ? `${n}` : `${n}–${all[end]}`;
    });
  return [...steps].map(([name, all]) => `${name} ${runs(all).join(', ')}`).join('; ') || 'rest';
}

export function describeBeat(beat: DrumBeat, length: number) {
  const parts = beatCells(beat, length).map((cell) => {
    const steps: string[] = [];
    for (let i = 0; i < cell.division; i++) {
      const tick = cell.start + gridTick(i, cell.length, cell.division);
      const names = beat.hits.filter((h) => h.tick === tick).map(describeHit);
      if (names.length) steps.push(`${i + 1} of ${cell.division} ${names.join(' and ')}`);
    }
    return steps.join(', ') || 'rest';
  });
  if (!beat.split) return parts[0];
  return parts.map((text, i) => `${PART_NAMES[i]} quaver ${text}`).join('; ');
}

export function barMeter(sheet: DrumSheet, index: number) {
  return sheet.meters?.[index] ?? sheet.meter;
}

/** Whether a bar shows a time signature of its own. */
export const meterChanges = (sheet: DrumSheet, index: number) =>
  !index || signatureOf(barMeter(sheet, index)) !== signatureOf(barMeter(sheet, index - 1));

export function setMeters(sheet: DrumSheet, meters: DrumMeter[]) {
  sheet.meter = meters[0];
  if (meters.every((m) => m === sheet.meter)) delete sheet.meters;
  else sheet.meters = meters;
}

/** Zero-based, half-open range. Rebase the time signature at the new first bar. */
export function scoreRange(sheet: DrumSheet, start: number, end: number) {
  const range = { ...sheet, bars: sheet.bars.slice(start, end) };
  if (sheet.meters) setMeters(range, sheet.meters.slice(start, end));
  if (sheet.signs)
    range.signs = sheet.signs
      .filter((s) => s.bar - signSize(s) >= start && s.bar + Math.max(1, signSize(s)) <= end)
      .map((s) => ({ ...s, bar: s.bar - start }));
  if (sheet.rests)
    range.rests = sheet.rests.flatMap((r) => {
      const from = Math.max(r.bar, start);
      const to = Math.min(r.bar + r.bars, end);
      return to - from >= MULTI_BAR_REST_MIN ? [{ bar: from - start, bars: to - from }] : [];
    });
  if (sheet.passages)
    range.passages = sheet.passages
      .filter((p) => p.start >= start && p.end < end)
      .map((p) => mapPassage(p, (i) => i - start));
  if (sheet.jumps)
    range.jumps = keptJumps({
      bars: range.bars,
      jumps: sheet.jumps
        .filter((j) => j.bar >= start && j.bar < end)
        .map((j) => ({ ...j, bar: j.bar - start })),
    });
  if (sheet.expressions)
    range.expressions = sheet.expressions
      .filter((e) => e.at.bar >= start && endOf(e).bar < end)
      .map((e) => mapPoints(e, (i) => i - start));
  if (sheet.polyrhythms) range.polyrhythms = polyrhythmsWithin(sheet, start, end);
  return range;
}

/** Bars taken out as a score of their own, which keep the feel they are played with. */
export function excerpt(sheet: DrumSheet, start: number, end: number) {
  const range = scoreRange(sheet, start, end);
  const feel = feelAt(sheet, start);
  if (feel !== feelAt(range, 0))
    range.expressions = [
      { kind: 'feel', at: { bar: 0, beat: 0, tick: 0 }, value: feel },
      ...(range.expressions ?? []),
    ];
  return range;
}
const lastBefore = <K extends Expression['kind']>(sheet: DrumSheet, bar: number, kinds: K[]) =>
  (sheet.expressions ?? [])
    .filter(
      (e): e is Extract<Expression, { kind: K }> =>
        (kinds as string[]).includes(e.kind) && e.at.bar <= bar,
    )
    .toSorted((a, b) => comparePoint(a.at, b.at))
    .at(-1);
/** The feel a bar is played with, from the last mark at or before it as written. */
export const feelAt = (sheet: DrumSheet, bar: number): Feel =>
  lastBefore(sheet, bar, ['feel'])?.value ?? 'straight';

/** The first and last bar a polyrhythm touches. The last is past the end of the score when the
 * polyrhythm does not fit. */
export function polyrhythmBars(
  sheet: Pick<DrumSheet, 'bars'>,
  { bar, beat, beats }: BeatSpan,
): readonly [number, number] {
  let end = bar;
  for (
    let left = beat + beats - (sheet.bars[bar]?.length ?? 0);
    left > 0;
    left -= sheet.bars[end]?.length ?? left
  )
    end++;
  return [bar, end];
}
/** The polyrhythms that lie wholly inside a half-open range of bars, counted from its start. */
function polyrhythmsWithin(sheet: DrumSheet, start: number, end: number) {
  return (sheet.polyrhythms ?? [])
    .filter((p) => p.bar >= start && polyrhythmBars(sheet, p)[1] < end)
    .map((p) => ({ ...p, bar: p.bar - start }));
}
/** An inclusive range of bars, grown to hold every polyrhythm that crosses either end of it. */
export function joinedBars(sheet: DrumSheet, from: number, to: number): [number, number] {
  const range: [number, number] = [from, to];
  const spans = (sheet.polyrhythms ?? []).map((p) => polyrhythmBars(sheet, p));
  for (let grown = true; grown;) {
    grown = false;
    for (const [a, b] of spans)
      if (a <= range[1] && b >= range[0] && (a < range[0] || b > range[1])) {
        range[0] = Math.min(range[0], a);
        range[1] = Math.max(range[1], b);
        grown = true;
      }
  }
  return range;
}
/** The first gap between bars, at or after `index`, that no polyrhythm crosses. */
export const gapAfter = (sheet: DrumSheet, index: number) =>
  index > 0 && index < sheet.bars.length ? joinedBars(sheet, index - 1, index - 1)[1] + 1 : index;
/** The first bars of a score, as a score of their own. A polyrhythm or multi-bar rest is never cut. */
export const openingBars = (sheet: DrumSheet, bars = 1) => {
  const last = Math.min(bars, sheet.bars.length) - 1;
  return scoreRange(sheet, 0, Math.max(joinedBars(sheet, 0, last)[1], restEnd(sheet, last)) + 1);
};

/** Whether a polyrhythm's place, count and hits suit the score, leaving out what else is there. */
export function validPolyrhythm(sheet: DrumSheet, p: Polyrhythm) {
  const { bar, beat, beats, steps, hits } = p;
  const [, end] = polyrhythmBars(sheet, p);
  const longest = sheet.bars
    .slice(bar, bar + POLYRHYTHM_BARS_MAX)
    .reduce((total, b) => total + b.length, 0);
  return (
    beat < (sheet.bars[bar]?.length ?? 0) &&
    end < sheet.bars.length &&
    beats >= 1 &&
    beats <= longest &&
    steps >= POLYRHYTHM_STEPS[0] &&
    steps <= POLYRHYTHM_STEPS[1] &&
    !sheet.rests?.some((r) => r.bar <= end && r.bar + r.bars - 1 >= bar) &&
    // Playing a passage again, or going to another ending, would start or end in the middle of it.
    Array.from({ length: end - bar }, (_, i) => bar + i + 1).every(
      (i) => stretchAt(sheet, i) === stretchAt(sheet, bar),
    ) &&
    hits.every((h) => h.tick < steps) &&
    distinctHits(hits)
  );
}
/** Whether each onset holds one stroke per instrument, and a drag without other hand graces. */
export const distinctHits = (hits: DrumHit[]) =>
  hits.every(
    (h) =>
      // Legacy flams can share an onset, including after adding emphasis.
      h.stroke !== 'drag' ||
      hits.every(
        (other) => h === other || h.tick !== other.tick || !hasGrace(other) || isFoot(other.drum),
      ),
  ) && new Set(hits.map((h) => `${h.tick}:${slot(h.drum)}`)).size === hits.length;

/** Every beat of the score in order, with its place and its start and length in ticks. */
export function scoreBeats(sheet: DrumSheet) {
  let start = 0;
  return sheet.bars.flatMap((_, bar) =>
    beatLengths(barMeter(sheet, bar)).map((length, beat) => {
      const place = { bar, beat, start, length };
      start += length;
      return place;
    }),
  );
}
export type BeatPlace = ReturnType<typeof scoreBeats>[number];
/** The beats a polyrhythm covers. */
export function coveredBeats(
  sheet: DrumSheet,
  { bar, beat, beats }: BeatSpan,
  all = scoreBeats(sheet),
): BeatPlace[] {
  const first = all.findIndex((b) => b.bar === bar && b.beat === beat);
  return first < 0 ? [] : all.slice(first, first + beats);
}
/** Whether no beat holds more polyrhythms than can be read together. */
export function polyrhythmsFit(sheet: DrumSheet) {
  const load = new Map<string, number>();
  const all = scoreBeats(sheet);
  for (const p of sheet.polyrhythms ?? [])
    for (const { bar, beat } of coveredBeats(sheet, p, all)) {
      const key = `${bar}:${beat}`;
      load.set(key, (load.get(key) ?? 0) + 1);
    }
  return [...load.values()].every((n) => n <= POLYRHYTHM_LAYERS);
}

/** An independent copy. Visibility, size, where it plays and any link belong to one placement alone. */
export function musicCopy(sheet: DrumSheet, id = uid()): DrumSheet {
  const copy = structuredClone(sheet);
  copy.id = id;
  delete copy.folder;
  delete copy.hidden;
  delete copy.scale;
  delete copy.playsFrom;
  delete copy.recovery;
  delete copy.sourceId;
  return copy;
}

/** A chart placement that follows its score in Sheet Music. */
export function linkedMusicCopy(score: DrumSheet, id = uid()): DrumSheet {
  return { ...musicCopy(score, id), sourceId: score.id };
}

export function unlinkedMusic(sheet: DrumSheet): DrumSheet {
  const next = { ...sheet };
  delete next.sourceId;
  return next;
}

/** Put new music in a placement, keeping its identity, visibility, size and where it plays. */
export function placeMusic(
  placement: DrumSheet,
  music: DrumSheet,
  sourceId = music.sourceId,
): DrumSheet {
  return withPlacementMeta(musicCopy(music, placement.id), { ...placement, sourceId });
}

export function musicKey(sheet: DrumSheet) {
  return JSON.stringify([
    sheet.name,
    sheet.meters ?? sheet.meter,
    sheet.bars,
    sheet.signs?.length ? sheet.signs : null,
    sheet.rests?.length ? sheet.rests : null,
    sheet.passages?.length ? sheet.passages : null,
    sheet.jumps?.length ? sheet.jumps : null,
    sheet.expressions?.length ? sheet.expressions : null,
    sheet.polyrhythms?.length ? sheet.polyrhythms : null,
  ]);
}

export const sameScore = (a: DrumSheet, b: DrumSheet) => musicKey(a) === musicKey(b);

type PlacementMeta = Pick<DrumSheet, 'hidden' | 'scale' | 'playsFrom' | 'sourceId'>;

function withPlacementMeta(sheet: DrumSheet, meta: PlacementMeta): DrumSheet {
  const next: DrumSheet = { ...sheet };
  if (meta.hidden !== undefined) next.hidden = meta.hidden;
  else delete next.hidden;
  if (meta.scale !== undefined) next.scale = meta.scale;
  else delete next.scale;
  if (meta.playsFrom !== undefined) next.playsFrom = meta.playsFrom;
  else delete next.playsFrom;
  if (meta.sourceId !== undefined) next.sourceId = meta.sourceId;
  else delete next.sourceId;
  return next;
}

/** A mute changes playback, but doesn't move a linked score or reset its original bar. */
export const samePlace = (a?: PlaysFrom, b?: PlaysFrom) =>
  a?.bar === b?.bar && !!a?.loop === !!b?.loop && a?.span === b?.span;
export const samePlaysFrom = (a?: PlaysFrom, b?: PlaysFrom) =>
  samePlace(a, b) && !!a?.muted === !!b?.muted;

/** The placements in an open section or cue form, and as they were before its own changes.
 * A linked edit made in the form reaches the stored chart at once, so it moves `original` on
 * too. Anything else that differs from it on Save came from another tab. */
export type SheetsDraft = {
  sheets: DrumSheet[];
  original: DrumSheet[];
  /** Placement IDs whose `playsFrom` is still the automatic default from inserting. */
  defaulted?: readonly string[];
};

export const sheetsDraft = (sheets: DrumSheet[] = []): SheetsDraft => ({
  sheets,
  original: sheets,
});

export function updateLinkedDraft(
  { sheets, original, defaulted }: SheetsDraft,
  sourceId: string,
  music: DrumSheet,
): SheetsDraft {
  const follow = (sheet: DrumSheet) =>
    sheet.sourceId === sourceId ? placeMusic(sheet, music, sourceId) : sheet;
  return {
    sheets: sheets.map(follow),
    original: original.map(follow),
    ...(defaulted && { defaulted }),
  };
}

/** Reconcile a section or cue draft with the placements now on disk. A hide, scale or
 * place changes only the placement itself. A copy made in the form keeps its own music, as the linked take is
 * still in Sheet Music. Other concurrent musical edits keep both takes.
 * A removed placement is never resurrected by a stale parent form. */
export function reconcileSheets(
  original: DrumSheet[] = [],
  draft: DrumSheet[] = [],
  latest: DrumSheet[] = [],
) {
  const result: DrumSheet[] = [];
  for (const current of latest) {
    const before = original.find((s) => s.id === current.id);
    const edit = draft.find((s) => s.id === current.id);
    if (!before) result.push(current);
    else if (!edit) {
      if (!sameScore(current, before)) result.push(current);
    } else {
      const meta: PlacementMeta = {
        hidden: !!edit.hidden !== !!before.hidden ? edit.hidden : current.hidden,
        scale: edit.scale !== before.scale ? edit.scale : current.scale,
        playsFrom: samePlaysFrom(edit.playsFrom, before.playsFrom)
          ? current.playsFrom
          : edit.playsFrom,
        sourceId: edit.sourceId !== before.sourceId ? edit.sourceId : current.sourceId,
      };
      if (before.sourceId && !edit.sourceId && current.sourceId)
        result.push(withPlacementMeta(edit, meta));
      else if (sameScore(edit, before) || sameScore(current, edit))
        result.push(withPlacementMeta(current, meta));
      else if (sameScore(current, before)) result.push(withPlacementMeta(edit, meta));
      else result.push(current, { ...edit, id: uid() });
    }
  }
  return [...result, ...draft.filter((s) => !original.some((old) => old.id === s.id))];
}

/** Older libraries only record names on the scores. Keep them before a move or
 * deletion can take the last score out of a folder. */
export function scoreFolders(library: Library) {
  const names = new Set(library.scoreFolders);
  for (const score of library.sheetMusic ?? []) if (score.folder) names.add(score.folder);
  return [...names].sort((a, b) => a.localeCompare(b));
}

/** New music goes to the front. Only an explicit library or linked edit replaces a score. */
export function saveMusic(library: Library, sheet: DrumSheet, replaceId?: string) {
  const saved = (library.sheetMusic ??= []);
  let folder = sheet.folder;
  if (replaceId) {
    const index = saved.findIndex((item) => item.id === replaceId);
    if (index >= 0) folder = saved.splice(index, 1)[0].folder;
  }
  const copy = musicCopy(sheet, replaceId);
  if (folder) copy.folder = folder;
  saved.unshift(copy);
  return copy;
}

export type LinkedPlace = {
  chartId: string;
  placementId: string;
  song: string;
  /** The section or cue holding the placement. */
  label: string;
  sameChart: boolean;
};
export type LinkedTargets = { inLibrary: boolean; places: LinkedPlace[] };

/** Everything else a linked edit would change, in reading order with the open chart first.
 * Frozen versions are never linked targets. `exclude.chartId` names the open chart, and
 * `exclude.placementId` the placement being edited in it. */
export function describeLinkedTargets(
  library: Library,
  sourceId: string,
  labelOf: (section: Section, sections: readonly Section[]) => string,
  exclude: { chartId?: string; placementId?: string } = {},
): LinkedTargets {
  const places: LinkedPlace[] = [];
  for (const chart of library.charts) {
    const { sections, lyricCues = [] } = chart.content;
    const sameChart = chart.id === exclude.chartId;
    const add = (sheets: DrumSheet[] | undefined, label: () => string) => {
      for (const sheet of sheets ?? []) {
        if (sheet.sourceId !== sourceId || (sameChart && sheet.id === exclude.placementId))
          continue;
        const song = library.songs.find((s) => s.id === chart.songId)?.title.trim();
        places.push({
          chartId: chart.id,
          placementId: sheet.id,
          song: song || 'Untitled song',
          label: label(),
          sameChart,
        });
      }
    };
    for (const section of sections) add(section.sheets, () => labelOf(section, sections));
    for (const cue of lyricCues)
      add(cue.sheets, () => {
        const line = chart.source.lines[cue.line]?.id;
        const owner = sections.find((s) => !s.cue && s.lines.some((l) => l.id === line));
        return owner ? `${labelOf(owner, sections)} cue` : 'Cue';
      });
  }
  places.sort((a, b) => Number(b.sameChart) - Number(a.sameChart));
  return { inLibrary: !!library.sheetMusic?.some((s) => s.id === sourceId), places };
}

/** `Superstition — Chorus 1, Chorus 2, Wonderwall — Bridge and 2 more`. */
function listPlaces(places: LinkedPlace[], withSong: boolean) {
  let song = '';
  const names = places.slice(0, 3).map((place) => {
    const prefix = withSong && place.song !== song ? `${place.song} — ` : '';
    song = place.song;
    return prefix + place.label;
  });
  const more = places.length - names.length;
  return names.join(', ') + (more ? ` and ${more} more` : '');
}

/** Says what saving a linked score changes besides the score itself. */
export function linkedSaveMessage({ inLibrary, places }: LinkedTargets, from: 'chart' | 'library') {
  const count = places.length;
  if (from === 'library')
    return `This score is linked in ${pluralize(count, 'place')} (${listPlaces(places, true)}). Saving will update ${count === 1 ? 'it' : 'them'} too, or you can save a separate copy in Sheet Music.`;
  const here = places.every((place) => place.sameChart);
  const where = here ? 'in this chart' : count === 1 ? 'in another chart' : 'across your charts';
  const parts = [
    inLibrary && 'the linked score in Sheet Music',
    count && `${pluralize(count, 'other place')} ${where} (${listPlaces(places, !here)})`,
  ];
  return `Saving will also update ${parts.filter(Boolean).join(' and ')}, or you can keep this one as a separate copy.`;
}

/** Save an edit to a linked score and to every live placement that follows it. A score
 * missing from the library returns under the same ID, so the group stays linked. */
export function syncLinkedScore(library: Library, sourceId: string, nextSheet: DrumSheet) {
  const previous = library.sheetMusic?.find((s) => s.id === sourceId);
  // A placement can have drifted from its source, for example in an older backup.
  const drifted = new Map<string, DrumSheet>();
  for (const chart of library.charts) {
    if (!allSheets(chart.content).some((s) => s.sourceId === sourceId)) continue;
    mapSheets(chart.content, (sheet) => {
      if (sheet.sourceId !== sourceId) return sheet;
      if (previous && !sameScore(sheet, previous)) drifted.set(musicKey(sheet), sheet);
      return placeMusic(sheet, nextSheet, sourceId);
    });
    chart.updatedAt = new Date().toISOString();
  }
  const score = saveMusic(library, nextSheet, sourceId);
  for (const saved of library.sheetMusic!) drifted.delete(musicKey(saved));
  library.sheetMusic!.splice(1, 0, ...Array.from(drifted.values(), (s) => musicCopy(s)));
  return score;
}

/** Undoing or redoing a linked edit in a chart reverts it everywhere, so a link never joins
 * different music. Call while the library still holds the chart being replaced. */
export function restoreLinkedMusic(library: Library, before: ChartContent, after: ChartContent) {
  const current = new Map(allSheets(before).map((s) => [s.id, s]));
  for (const sheet of allSheets(after)) {
    const { sourceId } = sheet;
    const placed = current.get(sheet.id);
    if (!sourceId || placed?.sourceId !== sourceId || sameScore(sheet, placed)) continue;
    const score = library.sheetMusic?.find((s) => s.id === sourceId);
    if (score && sameScore(score, placed)) syncLinkedScore(library, sourceId, sheet);
  }
}

/** Point an edited chart, or one arriving from a backup or Recently deleted, at the scores now
 * in the library. A link that would join different music is dropped; one to a missing score stays,
 * and reconnects if that score is restored. Never call this on a frozen ChartVersion. */
export function relinkMusic(
  library: Library,
  content: ChartContent,
  scoreMap: ReadonlyMap<string, string> = new Map(),
) {
  const scores = library.sheetMusic ?? [];
  const resolve = (sheet: DrumSheet, id: string) => {
    const mapped = scoreMap.get(id);
    if (mapped) return mapped;
    const local = scores.find((s) => s.id === id);
    if (!local || sameScore(local, sheet)) return id;
    // A recovery file may have restored this score under a new ID.
    return scores.find((s) => s.recovery?.sourceId === id && sameScore(s, sheet))?.id;
  };
  mapSheets(content, (sheet) =>
    sheet.sourceId
      ? withPlacementMeta(sheet, { ...sheet, sourceId: resolve(sheet, sheet.sourceId) })
      : sheet,
  );
}

/** A placement can outlive a library edit or deletion. Keep its music when the
 * placement itself goes away. Don't mutate the previous workspace's shared list. */
export function preserveRemovedMusic(library: Library, before: ChartContent, after?: ChartContent) {
  const previous = allSheets(before);
  if (!previous.length) return;
  const missing = new Map(previous.map((sheet) => [musicKey(sheet), sheet]));
  if (after) for (const sheet of allSheets(after)) missing.delete(musicKey(sheet));
  if (!missing.size) return;
  const saved = library.sheetMusic ?? [];
  for (const sheet of saved) missing.delete(musicKey(sheet));
  if (missing.size)
    library.sheetMusic = [...Array.from(missing.values(), (s) => musicCopy(s)), ...saved];
}

/** A full backup honours explicit deletions, including an empty list. Project backups omit
 * the collection, so extract one copy of each embedded score. Live linked placements share
 * one score, under the ID they are linked to. */
export function backupMusic(incoming: Library) {
  if (incoming.sheetMusic) return incoming.sheetMusic;
  const live = incoming.charts.flatMap((c) => allSheets(c.content));
  const linked = new Map<string, DrumSheet>();
  for (const sheet of live)
    if (sheet.sourceId && !linked.has(sheet.sourceId))
      linked.set(sheet.sourceId, { ...sheet, id: sheet.sourceId });
  const known = new Set(Array.from(linked.values(), musicKey));
  const embedded = [...live, ...incoming.versions.flatMap((c) => allSheets(c.content))]
    .filter((s) => !known.has(musicKey(s)))
    .map((s) => (linked.has(s.id) ? { ...s, id: uid() } : s));
  return [...linked.values(), ...new Map(embedded.map((s) => [musicKey(s), s])).values()];
}

/** Import standalone scores or recover embedded music from a scoped project backup, then
 * relink the incoming charts (live and deleted, never frozen versions) in place: a merged
 * chart shares its content with the incoming one.
 * Returns a map from each incoming score ID to its resolved ID in `library.sheetMusic`. */
export function importMusic(library: Library, incoming: Library): Map<string, string> {
  const scoreMap = importScores(library, incoming);
  const deleted = (incoming.deleted ?? []).flatMap((item) =>
    item.kind === 'song' || item.kind === 'chart' ? item.charts : [],
  );
  for (const chart of [...incoming.charts, ...deleted])
    relinkMusic(library, chart.content, scoreMap);
  return scoreMap;
}

function importScores(library: Library, incoming: Library): Map<string, string> {
  const scoreMap = new Map<string, string>();
  // An identical local score may already be filed elsewhere. Retain the incoming
  // folder even when its only score is skipped, including in older v1 backups.
  const folders = scoreFolders(incoming);
  if (folders.length)
    library.scoreFolders = [...new Set([...(library.scoreFolders ?? []), ...folders])];
  const scores = backupMusic(incoming);
  if (!scores.length) {
    if (incoming.sheetMusic) library.sheetMusic ??= [];
    return scoreMap;
  }
  const saved = library.sheetMusic ?? [];
  // Re-importing a project should not double the collection. Match each saved
  // score at most once: two intentionally identical scores are still two scores.
  const unused = new Map<string, string[]>();
  for (const item of saved) {
    const key = musicKey(item);
    const list = unused.get(key);
    if (list) list.push(item.id);
    else unused.set(key, [item.id]);
  }
  const ids = new Set(saved.map((s) => s.id));
  const batch =
    !incoming.charts.length &&
    !incoming.versions.length &&
    incoming.sheetMusic?.[0]?.recovery?.batch;
  if (batch && scores.every((s) => s.recovery?.batch === batch)) {
    // Match identity AND content on the same record. In particular, a local
    // rename of A and an identical take B must not mask the original A.
    // Only the current recovery batch may refer to a take by its previous
    // identity. In a later backup both IDs may represent independent takes.
    const known = new Map<string, string>();
    for (const s of saved) {
      const id = s.recovery?.batch === batch ? s.recovery.sourceId : s.id;
      const k = id + ':' + musicKey(s);
      if (!known.has(k)) known.set(k, s.id);
    }
    const recovered = saved.filter((s) => s.recovery?.batch === batch);
    const previous = recovered.length;
    for (const score of scores) {
      const source = score.recovery!;
      const key = source.sourceId + ':' + musicKey(score);
      const existingId = known.get(key);
      if (existingId) {
        scoreMap.set(score.id, existingId);
        continue;
      }
      const copy = musicCopy(score, ids.has(score.id) ? uid() : score.id);
      if (score.folder) copy.folder = score.folder;
      copy.recovery = { ...source };
      recovered.push(copy);
      known.set(key, copy.id);
      ids.add(copy.id);
      scoreMap.set(score.id, copy.id);
    }
    if (recovered.length !== previous) {
      recovered.sort((a, b) => a.recovery!.index - b.recovery!.index);
      library.sheetMusic = [...recovered, ...saved.filter((s) => s.recovery?.batch !== batch)];
    }
    return scoreMap;
  }
  // Pass 1: reserve exact ID + content matches so incoming score order cannot steal them.
  const exactMatched = new Set<number>();
  for (let i = 0; i < scores.length; i++) {
    const sheet = scores[i];
    const matching = unused.get(musicKey(sheet));
    const sameId = matching ? matching.indexOf(sheet.id) : -1;
    if (matching && sameId >= 0) {
      const localId = matching.splice(sameId, 1)[0];
      scoreMap.set(sheet.id, localId);
      exactMatched.add(i);
    }
  }
  const additions: DrumSheet[] = [];
  for (let i = 0; i < scores.length; i++) {
    if (exactMatched.has(i)) continue;
    const sheet = scores[i];
    const key = musicKey(sheet);
    const matching = unused.get(key);
    if (matching?.length) {
      scoreMap.set(sheet.id, matching.shift()!);
      continue;
    }
    const copy = musicCopy(sheet, ids.has(sheet.id) ? uid() : sheet.id);
    // Full backups contain independent library entries, not new placements.
    // Keep recovery identities so a later import of the same part is idempotent.
    if (incoming.sheetMusic && sheet.recovery) copy.recovery = { ...sheet.recovery };
    if (sheet.folder && incoming.sheetMusic) copy.folder = sheet.folder;
    additions.push(copy);
    ids.add(copy.id);
    scoreMap.set(sheet.id, copy.id);
  }
  if (additions.length) library.sheetMusic = [...additions, ...saved];
  return scoreMap;
}

export const scoreName = (sheet: DrumSheet) => sheet.name?.trim() || 'Untitled score';

/** Cut at a UTF-16 length, as text fields do, without splitting a surrogate pair. */
const clip = (text: string, max: number) =>
  text
    .slice(0, max)
    .replace(/[\uD800-\uDBFF]$/, '')
    .trimEnd();

/** A cue row is known by its first line. */
export function cueLabel(text: string) {
  const [line] = text.trim().split('\n');
  return (line.length > 40 ? clip(line, 39) + '…' : line.trim()) || 'Cue';
}

/** Default name for a score written in a chart. A long title gives way before the section
 * label, leaving room for a clash number. */
export function generatedScoreName(title: string, label: string) {
  const song = title.trim();
  if (!song) return clip(label.trim(), SCORE_NAME_MAX);
  const suffix = ` — ${label.trim()}`;
  const room = SCORE_NAME_MAX - ' (99)'.length - suffix.length;
  if (song.length <= room || room < 8) return clip(song + suffix, SCORE_NAME_MAX);
  return clip(song, room - 1) + '…' + suffix;
}

/** Number a generated name when it is taken, in parentheses so that it cannot read as the
 * section's own number. Names people type may clash freely. */
export function uniqueGeneratedScoreName(base: string, existingNames: Iterable<string>) {
  const names = new Set(Array.from(existingNames, (name) => name.trim()));
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? '' : ` (${n})`;
    const name = clip(base.trim(), SCORE_NAME_MAX - suffix.length) + suffix;
    if (!names.has(name)) return name;
  }
}

/** Keep the distinguishing suffix even when the original fills the name field. */
export function scoreCopyName(sheet: DrumSheet, scores: DrumSheet[]) {
  const names = new Set(scores.map(scoreName));
  const base = scoreName(sheet).replace(/ copy(?: \d+)?$/, '');
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? ' copy' : ' copy ' + n;
    const name = clip(base, SCORE_NAME_MAX - suffix.length) + suffix;
    if (!names.has(name)) return name;
  }
}

export function describeBar(sheet: DrumSheet, i: number) {
  const rest = restAt(sheet, i);
  const meter = barMeter(sheet, i);
  if (rest) {
    const span = `${rest.bar + 1}–${rest.bar + rest.bars}`;
    return (
      `Bars ${span}. ` +
      barDirections(sheet, i) +
      (sheet.meters ? meterText(meter) + ' · ' : '') +
      `${rest.bars}-bar rest.`
    );
  }
  const lengths = beatLengths(meter);
  return (
    `Bar ${i + 1}. ` +
    barDirections(sheet, i) +
    (sheet.meters ? meterText(meter) + ' · ' : '') +
    sheet.bars[i].map((b, j) => `Beat ${j + 1}, ${describeBeat(b, lengths[j])}.`).join(' ')
  );
}
export function describeScore(sheet: DrumSheet) {
  const parts: string[] = [];
  for (let i = 0; i < sheet.bars.length; i++) {
    const rest = restAt(sheet, i);
    parts.push(describeBar(sheet, i));
    if (rest) i = rest.bar + rest.bars - 1;
  }
  return meterText(sheet.meter) + ' · ' + parts.join(' ');
}
export const scoreMeta = (sheet: DrumSheet) =>
  `${meterLabel(sheet)} · ${pluralize(sheet.bars.length, 'bar')}`;
/** What a score is called on saving if it was given no name. */
export const standInName = (sheet: DrumSheet) =>
  `${sheet.bars.length}-bar ${meterLabel(sheet).replace('Mixed', 'mixed-metre')} groove`;
/** The name of a score not saved yet, or the one it would be given. */
export const scoreTitle = (sheet: DrumSheet) => sheet.name?.trim() || standInName(sheet);
/** The score's one time signature, or `Mixed`. */
export const meterLabel = (sheet: DrumSheet) =>
  signatures(sheet).length > 1 ? 'Mixed' : signatureOf(sheet.meter);
/** Each time signature in the score once, whatever the grouping. */
export const signatures = (sheet: DrumSheet) => [
  ...new Set((sheet.meters ?? [sheet.meter]).map(signatureOf)),
];
export function scoreMatches(sheet: DrumSheet, query: string) {
  return [scoreName(sheet), ...signatures(sheet), sheet.folder]
    .join(' ')
    .toLowerCase()
    .includes(query.trim().toLowerCase());
}

/** The multi-bar rest covering a bar, if any. */
export const restAt = (sheet: Pick<DrumSheet, 'rests'>, i: number) =>
  sheet.rests?.find((r) => r.bar <= i && i < r.bar + r.bars);
/** The last bar of the multi-bar rest covering a bar, or the bar itself. */
export const restEnd = (sheet: Pick<DrumSheet, 'rests'>, i: number) => {
  const rest = restAt(sheet, i);
  return rest ? rest.bar + rest.bars - 1 : i;
};
/** Whether an expression can coexist with a multi-bar rest over `[bar, bar + bars - 1]`. Only
 * bar-opening words, tempo or feel may stand at the start of the rest, or a preceding span may
 * arrive at its opening barline; anything inside breaks it. */
function leavesRest(e: Expression, bar: number, bars: number) {
  const last = bar + bars - 1;
  if (e.at.bar > last || endOf(e).bar < bar) return true;
  if (isSpan(e)) {
    const end = endOf(e);
    return e.at.bar < bar && end.bar === bar && !end.beat && !end.tick;
  }
  if (!['text', 'tempo', 'a-tempo', 'feel'].includes(e.kind)) return false;
  return e.at.bar === bar && !e.at.beat && !e.at.tick;
}
/** Whether `[bar, bar + bars - 1]` may be engraved as one multi-bar rest. */
export function canRest(sheet: DrumSheet, bar: number, bars: number) {
  if (
    !Number.isInteger(bar) ||
    !Number.isInteger(bars) ||
    bar < 0 ||
    bars < MULTI_BAR_REST_MIN ||
    bars > MULTI_BAR_REST_MAX ||
    bar + bars > sheet.bars.length
  )
    return false;
  const last = bar + bars - 1;
  const meter = barMeter(sheet, bar);
  const passage = passageAt(sheet, bar);
  const stretch = stretchAt(sheet, bar);
  for (let i = bar; i <= last; i++) {
    if (
      barMeter(sheet, i) !== meter ||
      passageAt(sheet, i) !== passage ||
      stretchAt(sheet, i) !== stretch ||
      sheet.bars[i].some((b) => b.hits.length > 0)
    )
      return false;
  }
  if (
    sheet.polyrhythms?.some((p) => {
      const [a, b] = polyrhythmBars(sheet, p);
      return a <= last && b >= bar;
    })
  )
    return false;
  if (
    sheet.signs?.some((s) => {
      const n = signSize(s);
      return n > 0 && s.bar <= last && s.bar + n - 1 >= bar;
    })
  )
    return false;
  if (
    sheet.jumps?.some((j) => {
      if (j.bar < bar || j.bar > last) return false;
      const opens = j.kind === 'segno' || j.kind === 'coda';
      return opens ? j.bar !== bar : j.bar !== last;
    })
  )
    return false;
  if (sheet.expressions?.some((e) => !leavesRest(e, bar, bars))) return false;
  return true;
}
export function writeOutRest(sheet: DrumSheet, rest: MultiBarRest) {
  sheet.rests = (sheet.rests ?? []).filter((r) => r !== rest);
  if (!sheet.rests.length) delete sheet.rests;
}

export const signSize = (s: BarSign) => (s.kind === 'two' ? 2 : s.kind === 'one' ? 1 : 0);
/** Whether a player can jump into the music that a repeat sign stands for or refers to. They would
 * reach the sign without having just played what it repeats. A jump to the first bar of that music
 * does no harm. */
export const jumpedInto = ({ jumps }: Pick<DrumSheet, 'jumps'>, bar: number, size: number) =>
  size > 0 &&
  !!jumps?.some(
    (j) => (j.kind === 'segno' || j.kind === 'coda') && j.bar > bar - size && j.bar < bar + size,
  );
/** The sign that stands in for a bar. One that a jump could mislead is read as written out, which
 * its bars always hold, until the next edit takes it away. */
export const signAt = (sheet: DrumSheet, i: number) =>
  sheet.signs?.find(
    (s) =>
      (s.bar === i || (s.kind === 'two' && s.bar + 1 === i)) &&
      !jumpedInto(sheet, s.bar, signSize(s)),
  );
export const passageAt = (sheet: DrumSheet, i: number) =>
  sheet.passages?.find((p) => p.start <= i && i <= p.end);
/** Names the bars that always follow one another as written: outside any passage, in the bars before
 * a passage's endings, or in one ending. */
export function stretchAt(sheet: DrumSheet, i: number) {
  const p = passageAt(sheet, i);
  return p ? `${p.start}:${endingAt(p, i)}` : '';
}
export function mapPassage(p: Passage, map: (bar: number) => number): Passage {
  const next = { ...p, start: map(p.start), end: map(p.end) };
  if (p.endings) next.endings = p.endings.map((e) => ({ ...e, bar: map(e.bar) }));
  return next;
}
export const comparePoint = (a: Point, b: Point) =>
  a.bar - b.bar || a.beat - b.beat || a.tick - b.tick;
export function mapPoints(e: Expression, map: (bar: number) => number): Expression {
  const shift = (p: Point) => ({ ...p, bar: map(p.bar) });
  return isSpan(e) ? { ...e, at: shift(e.at), end: shift(e.end) } : { ...e, at: shift(e.at) };
}
const FEEL_NAMES: Record<Feel, string> = {
  straight: 'straight',
  'swing-8': 'swung quavers',
  'swing-16': 'swung semiquavers',
  shuffle: 'shuffle',
};
/** What an expression asks for, without its place. */
export function expressionText(e: Expression) {
  switch (e.kind) {
    case 'dynamic':
      return e.value;
    case 'swell':
      return `${KIT[e.drum].name} swell`;
    case 'text':
      return `“${e.text}”`;
    case 'feel':
      return `feel: ${FEEL_NAMES[e.value]}`;
    case 'tempo':
      return `tempo: ${unitName(e.unit)} = ${e.bpm}`;
    case 'a-tempo':
      return 'a tempo';
    case 'rit':
      return 'rit.';
    case 'accel':
      return 'accel.';
    default:
      return e.kind;
  }
}
/** The beats a polyrhythm covers, in words: "beats 1–3", "bar 2" or "bar 1 beat 3 to bar 2 beat 1". */
export function describeSpan(sheet: DrumSheet, span: BeatSpan) {
  const { bar, beat, beats } = span;
  const [, to] = polyrhythmBars(sheet, span);
  let last = beat + beats - 1;
  for (let i = bar; i < to; i++) last -= sheet.bars[i].length;
  if (!beat && last === sheet.bars[to].length - 1)
    return bar === to ? `bar ${bar + 1}` : `bars ${bar + 1}–${to + 1}`;
  if (bar !== to) return `bar ${bar + 1} beat ${beat + 1} to bar ${to + 1} beat ${last + 1}`;
  return beat === last ? `beat ${beat + 1}` : `beats ${beat + 1}–${last + 1}`;
}
export const capitalise = (text: string) => text[0].toUpperCase() + text.slice(1);
export function barDirections(sheet: DrumSheet, i: number) {
  const sign = signAt(sheet, i),
    p = passageAt(sheet, i);
  const label = (a: Point) =>
    `bar ${a.bar + 1} beat ${a.beat + 1} step ${gridTicks(sheet.bars[a.bar][a.beat], beatLengths(barMeter(sheet, a.bar))[a.beat]).indexOf(a.tick) + 1}`;
  const parts = [
    ...(sheet.polyrhythms ?? []).map((r) =>
      r.bar === i
        ? `${r.steps} equal steps over ${describeSpan(sheet, r)}: ${describeSteps(r.hits)}`
        : r.bar < i &&
          i <= polyrhythmBars(sheet, r)[1] &&
          `${r.steps} equal steps continue from bar ${r.bar + 1}`,
    ),
    p && p.start === i && `Repeat bars ${i + 1}–${p.end + 1} ×${p.plays}`,
    ...(p?.endings ?? []).map(
      (e, n) =>
        e.bar === i &&
        `Ending ${passesText(e.passes).slice(0, -1)}${endingEnd(p!, n) > i ? ` to bar ${endingEnd(p!, n) + 1}` : ''}`,
    ),
    ...(sheet.jumps ?? []).filter((j) => j.bar === i).map((j) => jumpText(j).replace(/\.$/, '')),
    sign?.bar === i &&
      (sign.kind === 'one'
        ? 'Repeat previous bar'
        : sign.kind === 'two'
          ? 'Repeat previous two bars'
          : null),
    ...(sheet.expressions ?? [])
      .filter((e) => e.at.bar === i)
      .map((e) =>
        isSpan(e)
          ? `${expressionText(e)} from ${label(e.at)} to ${label(e.end)}`
          : e.kind === 'feel'
            ? capitalise(expressionText(e))
            : `${e.kind === 'tempo' || e.kind === 'fermata' ? capitalise(expressionText(e)) : expressionText(e)} at ${label(e.at)}`,
      ),
  ];
  return parts
    .filter(Boolean)
    .map((x) => x + '. ')
    .join('');
}
/** Whether a repeat sign may stand here: every time the player reaches it, they have just played the
 * music it repeats. */
export const canLink = (sheet: DrumSheet, bar: number, size: number) =>
  linkable(sheet, bar, size) && !jumpedInto(sheet, bar, size);
/** The part of the rule that saved scores must keep. A sign that only a jump makes wrong opens, and
 * shows its music written out. */
export function linkable(sheet: DrumSheet, bar: number, size: number) {
  if (bar < size || bar + size > sheet.bars.length) return false;
  // A repeat sign never targets or overlaps a multi-bar rest.
  if (sheet.rests?.some((r) => r.bar < bar + size && r.bar + r.bars > bar - size)) return false;
  // The sign stands for whole bars, so no polyrhythm may cross into or out of either side.
  for (const p of sheet.polyrhythms ?? []) {
    const [a, b] = polyrhythmBars(sheet, p);
    if (
      a < bar + size &&
      b >= bar - size &&
      (a < bar - size || b >= bar + size || (a < bar && b >= bar))
    )
      return false;
  }
  const passage = passageAt(sheet, bar);
  const source = stretchAt(sheet, bar - size);
  for (let i = bar - size; i < bar + size; i++) {
    if (
      barMeter(sheet, i) !== barMeter(sheet, bar) ||
      passageAt(sheet, i) !== passage ||
      stretchAt(sheet, i) !== (i < bar ? source : stretchAt(sheet, bar))
    )
      return false;
    if (i >= bar && sheet.expressions?.some((e) => !leavesRepeat(e, i))) return false;
  }
  // The bar before a later ending is not the one heard before it.
  return source === stretchAt(sheet, bar) || endingAt(passage!, bar) === 0;
}
/** Whether a repeat sign can stand for this bar under an expression. One that only speaks of time
 * or carries words may start or end with the bar, as the sign has no place to show inside it. */
function leavesRepeat(e: Expression, bar: number) {
  if (e.at.bar > bar || endOf(e).bar < bar) return true;
  if (!['text', 'tempo', 'a-tempo', 'rit', 'accel'].includes(e.kind)) return false;
  return [e.at, endOf(e)].every((p) => p.bar !== bar || (!p.beat && !p.tick));
}

export function nextCymbal(sheet: DrumSheet, at: Point, drum: Drum) {
  for (let bar = at.bar; bar < sheet.bars.length; bar++) {
    if (stretchAt(sheet, bar) !== stretchAt(sheet, at.bar)) break;
    for (const [beat, b] of sheet.bars[bar].entries()) {
      const ticks = b.hits.filter(
        (h) => slot(h.drum) === slot(drum) && comparePoint({ bar, beat, tick: h.tick }, at) > 0,
      );
      if (ticks.length) {
        const hit = ticks.reduce((a, b) => (a.tick < b.tick ? a : b));
        return hit.drum === drum ? { bar, beat, tick: hit.tick } : undefined;
      }
    }
  }
}
export function onGrid(sheet: DrumSheet, p: Point) {
  const b = sheet.bars[p.bar]?.[p.beat];
  return !!b && gridTicks(b, beatLengths(barMeter(sheet, p.bar))[p.beat]).includes(p.tick);
}
export function writeOut(sheet: DrumSheet, sign: BarSign) {
  sheet.signs = (sheet.signs ?? []).filter((s) => s !== sign);
  for (let i = 0; i < signSize(sign); i++) sheet.signs.push({ bar: sign.bar + i, kind: 'written' });
}
export function validExpression(sheet: DrumSheet, e: Expression) {
  if (!onGrid(sheet, e.at)) return false;
  if (e.kind === 'feel') return !e.at.beat && !e.at.tick;
  if (!isSpan(e)) return true;
  if (!onGrid(sheet, e.end) || comparePoint(e.at, e.end) >= 0) return false;
  if (e.kind !== 'swell') return true;
  const next = nextCymbal(sheet, e.at, e.drum);
  return (
    isCymbal(e.drum) &&
    sheet.bars[e.at.bar][e.at.beat].hits.some(
      (h) => h.tick === e.at.tick && h.drum === e.drum && h.technique !== 'choke',
    ) &&
    !!next &&
    comparePoint(next, e.end) === 0
  );
}
/** Expressions of one sort share a line above or below the stave, or a meaning. */
const LANES: Record<Expression['kind'], string> = {
  dynamic: 'volume',
  crescendo: 'hairpin',
  diminuendo: 'hairpin',
  swell: 'swell',
  text: 'text',
  feel: 'feel',
  tempo: 'tempo',
  'a-tempo': 'tempo',
  rit: 'tempo',
  accel: 'tempo',
  fermata: 'fermata',
};
export function conflicts(a: Expression, b: Expression) {
  if (LANES[a.kind] !== LANES[b.kind]) return false;
  if (a.kind === 'text' && b.kind === 'text' && !a.below !== !b.below) return false;
  const together = !comparePoint(a.at, b.at);
  if (a.kind === 'swell') return together;
  const spans = [a, b].filter(isSpan);
  if (!spans.length) return together;
  if (spans.length === 2)
    return comparePoint(a.at, spans[1].end) < 0 && comparePoint(b.at, spans[0].end) < 0;
  // A new tempo inside a rit. would end it there. It may open one, or come where it arrives.
  const [span] = spans;
  const { at } = span === a ? b : a;
  return comparePoint(at, span.at) > 0 && comparePoint(at, span.end) < 0;
}
/** Everything played in `size` bars, to compare them with others. */
export const barsKey = (sheet: DrumSheet, bar: number, size: number) =>
  JSON.stringify([sheet.bars.slice(bar, bar + size), polyrhythmsWithin(sheet, bar, bar + size)]);

/** The beats of a linked bar are always its resolved music. Copy on write
 * lets structural edits detach a link without losing the previous sound. */
export function syncMusic(sheet: DrumSheet) {
  if (sheet.expressions)
    sheet.expressions = sheet.expressions.filter((e) => validExpression(sheet, e));
  if (sheet.signs)
    sheet.signs = [...sheet.signs]
      .sort((a, b) => a.bar - b.bar)
      .filter((s) => {
        const size = signSize(s);
        if (!size) return true;
        if (!canLink(sheet, s.bar, size)) return false;
        if (sheet.polyrhythms) {
          const source = polyrhythmsWithin(sheet, s.bar - size, s.bar);
          if (
            JSON.stringify(source) !== JSON.stringify(polyrhythmsWithin(sheet, s.bar, s.bar + size))
          )
            sheet.polyrhythms = [
              ...sheet.polyrhythms.filter((p) => p.bar < s.bar || p.bar >= s.bar + size),
              ...source.map((p) => ({ ...p, bar: p.bar + s.bar })),
            ];
        }
        for (let i = s.bar; i < s.bar + size; i++) sheet.bars[i] = sheet.bars[i - size];
        return true;
      });
  if (sheet.rests) {
    const valid: MultiBarRest[] = [];
    for (const r of [...sheet.rests].sort((a, b) => a.bar - b.bar)) {
      if (valid.some((prev) => prev.bar + prev.bars > r.bar)) continue;
      if (canRest(sheet, r.bar, r.bars)) valid.push(r);
    }
    sheet.rests = valid;
  }
  if (sheet.jumps) sheet.jumps = keptJumps(sheet);
  for (const key of ['expressions', 'signs', 'rests', 'passages', 'jumps', 'polyrhythms'] as const)
    if (!sheet[key]?.length) delete sheet[key];
}
/** Insert before index, or delete at index. Never retarget a link. Call before the bars
 * themselves change, and insert at a `gapAfter`: a polyrhythm that would be cut goes. */
export function shiftBars(sheet: DrumSheet, index: number, delta: 1 | -1) {
  const shift = (n: number) => (n >= index ? n + delta : n);
  if (sheet.polyrhythms)
    sheet.polyrhythms = sheet.polyrhythms
      .filter((p) => {
        const [a, b] = polyrhythmBars(sheet, p);
        return delta > 0 ? a >= index || b < index : a > index || b < index;
      })
      .map((p) => ({ ...p, bar: shift(p.bar) }));
  if (sheet.signs)
    sheet.signs = sheet.signs
      .filter((s) => {
        const n = signSize(s);
        return (
          !(delta < 0 && s.bar === index) &&
          (!n || index < s.bar - n || index >= s.bar + n || (index === s.bar - n && delta > 0))
        );
      })
      .map((s) => ({ ...s, bar: shift(s.bar) }));
  if (sheet.rests)
    sheet.rests = sheet.rests.flatMap((r) => {
      if (delta > 0) {
        if (index <= r.bar) return [{ ...r, bar: r.bar + 1 }];
        if (index < r.bar + r.bars) return [];
        return [r];
      }
      if (index < r.bar) return [{ ...r, bar: r.bar - 1 }];
      if (index < r.bar + r.bars)
        return r.bars - 1 >= MULTI_BAR_REST_MIN ? [{ ...r, bars: r.bars - 1 }] : [];
      return [r];
    });
  if (sheet.passages)
    sheet.passages = sheet.passages
      .flatMap((p) => (delta < 0 && p.endings ? withoutBar(p, index) : [p]))
      .map((p) => ({
        ...mapPassage(p, shift),
        start: delta < 0 && p.start === index ? index : shift(p.start),
      }))
      .filter((p) => p.end >= p.start);
  if (sheet.jumps)
    sheet.jumps = sheet.jumps
      .filter((j) => delta > 0 || j.bar !== index)
      .map((j) => ({ ...j, bar: shift(j.bar) }));
  if (delta < 0 && sheet.jumps) sheet.jumps = keptJumps(sheet);
  if (sheet.expressions) {
    const feel = feelAt(sheet, index + 1);
    sheet.expressions = sheet.expressions
      .filter((e) => delta > 0 || (e.at.bar !== index && endOf(e).bar !== index))
      .map((e) => mapPoints(e, shift));
    if (delta < 0 && index < sheet.bars.length - 1) keepFeel(sheet, index, feel);
  }
}
/** Mark a bar with the feel it had, when an edit before it has changed what is in force there. */
export function keepFeel(sheet: DrumSheet, bar: number, feel: Feel) {
  if (feelAt(sheet, bar) === feel) return;
  const at = { bar, beat: 0, tick: 0 };
  sheet.expressions = [
    ...(sheet.expressions ?? []).filter((e) => e.kind !== 'feel' || e.at.bar !== bar),
    { kind: 'feel', at, value: feel },
  ];
}
/** A passage's endings as they will be once one of its bars goes, still counted with that bar. An
 * ending that loses its only bar gives its passes to its neighbour. */
function withoutBar(p: Passage, bar: number): Passage[] {
  const { endings, ...plain } = p;
  // Without bars to come back to, the endings simply follow one another.
  if (p.start === bar && endings![0].bar === bar + 1) return [];
  const index = endings!.findIndex((e, i) => e.bar === bar && endingEnd(p, i) === bar);
  if (index < 0)
    return [{ ...p, endings: endings!.map((e) => (e.bar === bar ? { ...e, bar: bar + 1 } : e)) }];
  const heir = index + 1 < endings!.length ? index + 1 : index - 1;
  const kept = endings!
    .map((e, i) =>
      i === heir
        ? { ...e, passes: [...e.passes, ...endings![index].passes].sort((a, b) => a - b) }
        : e,
    )
    .filter((_, i) => i !== index);
  return [kept.length > 1 ? { ...plain, endings: kept } : plain];
}
