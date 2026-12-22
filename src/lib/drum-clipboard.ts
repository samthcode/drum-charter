import { DrumSheetSchema } from './drum-schema';
import {
  KIT,
  PART_DIVISIONS,
  PART_LENGTH,
  barMeter,
  beatLengths,
  cellHits,
  conflicts,
  divisions,
  emptyBar,
  fitsGrid,
  scoreRange,
  setMeters,
  shiftBars,
  signAt,
  syncMusic,
  writeOut,
  type BarSign,
  type DrumBeat,
  type DrumHit,
  type DrumMeter,
  type DrumSheet,
  type Expression,
  type Passage,
} from './drums';
import { pluralize } from './format';

/** Beats with their lengths in ticks: 48 (simple) or 72 (compound). */
export type BeatClipboard = { kind: 'beats'; beats: DrumBeat[]; lengths: number[] };
/** Whole bars with their metres. Repeats and phrase marks count from the first copied bar. */
export type BarClipboard = {
  kind: 'bars';
  bars: DrumBeat[][];
  meters: DrumMeter[];
  signs?: BarSign[];
  passages?: Passage[];
  expressions?: Expression[];
};
export type DrumClipboard = BeatClipboard | BarClipboard;
export type PasteMode = 'new-bar' | 'overwrite';
/** An inclusive range. */
export type Range = [start: number, end: number];
export type PasteOptions = {
  mode: PasteMode;
  barIndex: number;
  beatIndex: number;
  /** Bars the user selected on purpose, which the paste replaces in either mode. */
  selectedBars?: Range;
  /** Beats the user selected on purpose, which the paste overwrites from the first. */
  selectedBeats?: Range;
};
export type PasteResult =
  { sheet: DrumSheet; bar: number; beat: number; notice?: string } | { error: string };

export const hasHits = (beats: readonly DrumBeat[]) => beats.some((b) => b.hits.length > 0);
export const orderedRange = (a: number, b: number): Range => [Math.min(a, b), Math.max(a, b)];

const metersOf = (sheet: DrumSheet) => sheet.bars.map((_, i) => barMeter(sheet, i));
/** A private copy of the lists that a paste changes. Untouched bars stay shared for undo. */
const draftOf = (sheet: DrumSheet): DrumSheet => ({ ...sheet, bars: sheet.bars.slice() });
const linkAt = (sheet: DrumSheet, bar: number) => {
  const sign = signAt(sheet, bar);
  return sign && sign.kind !== 'written' ? sign : undefined;
};

/** Insert empty bars at `index`, or remove as many when `count` is negative. */
function resizeBars(sheet: DrumSheet, index: number, count: number, meter: DrumMeter) {
  const meters = metersOf(sheet);
  for (let i = 0; i < Math.abs(count); i++) {
    shiftBars(sheet, index, count > 0 ? 1 : -1);
    if (count > 0) {
      sheet.bars.splice(index, 0, emptyBar(meter));
      meters.splice(index, 0, meter);
    } else {
      sheet.bars.splice(index, 1);
      meters.splice(index, 1);
    }
  }
  setMeters(sheet, meters);
}

/** The score with a linked repeat of a bar inserted after it, or nothing when the
 * two bars could not stay linked. */
export function appendRepeatBar(sheet: DrumSheet, barIndex: number): DrumSheet | undefined {
  const sign = linkAt(sheet, barIndex);
  if (!sheet.bars[barIndex] || (sign?.kind === 'two' && sign.bar === barIndex)) return;
  const at = barIndex + 1;
  const following = linkAt(sheet, at);
  const next = draftOf(sheet);
  resizeBars(next, at, 1, barMeter(sheet, barIndex));
  next.bars[at] = structuredClone(sheet.bars[barIndex]);
  next.signs = [...(next.signs ?? []), { bar: at, kind: 'one' }];
  // A bar that already repeated this one now repeats the new bar, which holds the same music.
  if (following?.kind === 'one') next.signs.push({ bar: at + 1, kind: 'one' });
  syncMusic(next);
  return linkAt(next, at)?.bar === at ? next : undefined;
}
export const canAppendRepeatBar = (sheet: DrumSheet, barIndex: number) =>
  !!appendRepeatBar(sheet, barIndex);

export function copyBeats(
  sheet: DrumSheet,
  barIndex: number,
  startBeat: number,
  endBeat: number,
): BeatClipboard {
  return {
    kind: 'beats',
    beats: structuredClone(sheet.bars[barIndex].slice(startBeat, endBeat + 1)),
    lengths: beatLengths(barMeter(sheet, barIndex)).slice(startBeat, endBeat + 1),
  };
}

/** Repeats, passages and phrase marks travel only when they lie wholly inside the range. */
export function copyBars(sheet: DrumSheet, startBar: number, endBar: number): BarClipboard {
  const { bars, signs, passages, expressions } = scoreRange(sheet, startBar, endBar + 1);
  const clip: BarClipboard = {
    kind: 'bars',
    bars: structuredClone(bars),
    meters: metersOf(sheet).slice(startBar, endBar + 1),
  };
  if (signs?.length) clip.signs = structuredClone(signs);
  if (passages?.length) clip.passages = structuredClone(passages);
  if (expressions?.length) clip.expressions = structuredClone(expressions);
  return clip;
}

/** What the clipboard holds, for the Paste button: "2 bars", "1 beat". */
export const describeClipboard = (clip: DrumClipboard) =>
  clip.kind === 'bars' ? pluralize(clip.bars.length, 'bar') : pluralize(clip.beats.length, 'beat');

type Source = { beat: DrumBeat; length: number };
/** One eighth of a source beat, on its way into a destination beat. */
type Piece = { hits: DrumHit[]; division?: number };

/** Each eighth's own grid, or nothing when the whole-beat grid does not divide into eighths. */
function partDivision({ beat, length }: Source, part: number) {
  const n = beat.split ? beat.split[part].division : (beat.division * PART_LENGTH) / length;
  return (PART_DIVISIONS as readonly number[]).includes(n) ? n : undefined;
}
/** A tuplet with a hit inside an eighth, so its rhythm belongs to the beat as a whole. */
const isTuplet = (source: Source) =>
  partDivision(source, 0) === undefined && source.beat.hits.some((h) => h.tick % PART_LENGTH);

/** Take one eighth of a beat, with ticks counted from the start of that eighth. */
function takePiece(source: Source, part: number): Piece {
  const start = part * PART_LENGTH;
  return {
    division: partDivision(source, part),
    hits: cellHits(source.beat, { start, length: PART_LENGTH }).map((h) => ({
      ...structuredClone(h),
      tick: h.tick - start,
    })),
  };
}

/** Join eighths into one beat without moving a hit. A shared grid gives a whole beat, and
 * otherwise each eighth keeps its own. Returns nothing when an eighth has no exact grid. */
function joinPieces(pieces: Piece[], joined: number): DrumBeat | undefined {
  const length = pieces.length * PART_LENGTH;
  const grids: number[] = [];
  for (const { hits, division } of pieces) {
    const n = [division, ...PART_DIVISIONS].find((n) => n && fitsGrid(hits, PART_LENGTH, n));
    if (!n) return;
    grids.push(n);
  }
  const hits = pieces
    .flatMap((piece, i) => piece.hits.map((h) => ({ ...h, tick: h.tick + i * PART_LENGTH })))
    .sort((a, b) => a.tick - b.tick || KIT[a.drum].y - KIT[b.drum].y);
  const whole = grids[0] * pieces.length;
  if (grids.every((n) => n === grids[0]) && divisions(length).includes(whole))
    return { division: whole, hits };
  return { division: joined, hits, split: grids.map((division) => ({ division })) };
}

/** Lay beats over the score from (bar, beat), one eighth at a time. Every pasted hit keeps its
 * exact place in time, so the music may cross beats and barlines but its rhythm never changes.
 * Bars are added in the last metre when the music runs past the end. */
function overwriteBeats(sheet: DrumSheet, sources: Source[], bar: number, beat: number) {
  let from = 0; // The source beat being read, and the eighth within it.
  let part = 0;
  for (; from < sources.length; bar++, beat = 0) {
    if (bar === sheet.bars.length) resizeBars(sheet, bar, 1, barMeter(sheet, bar - 1));
    const link = linkAt(sheet, bar);
    if (link) writeOut(sheet, link);
    const lengths = beatLengths(barMeter(sheet, bar));
    const beats = sheet.bars[bar].slice();
    for (; beat < lengths.length && from < sources.length; beat++) {
      const length = lengths[beat];
      if (!part && sources[from].length === length) {
        beats[beat] = structuredClone(sources[from++].beat);
        continue;
      }
      const old: Source = { beat: beats[beat], length };
      const pieces: Piece[] = [];
      for (let i = 0; i < length / PART_LENGTH; i++) {
        const source = sources[from];
        if (!source) {
          pieces.push(takePiece(old, i));
          continue;
        }
        const last = source.length / PART_LENGTH - 1;
        if (!part && i + last >= length / PART_LENGTH && isTuplet(source))
          return 'Can’t split a tuplet across a beat boundary without changing its rhythm.';
        pieces.push(takePiece(source, part));
        if (part++ === last) {
          from++;
          part = 0;
        }
      }
      const joined = joinPieces(pieces, old.beat.division);
      if (!joined) return 'A tuplet here can’t share its beat without changing the rhythm.';
      beats[beat] = joined;
    }
    sheet.bars[bar] = beats;
  }
}

/** Replace `count` bars from `start` with copied bars. A count of zero inserts them. Returns
 * how many repeat and phrase marks could not be kept. */
function replaceBars(sheet: DrumSheet, start: number, count: number, clip: BarClipboard) {
  const total = clip.bars.length;
  const inside = (n: number) => n >= start && n < start + total;
  const replaced = (n: number) => n >= start && n < start + count;
  // Marks inside the replaced bars go with them. One that reaches outside is a loss to report.
  const ends = (e: Expression) => (e.kind === 'dynamic' ? [e.at] : [e.at, e.end]);
  let lost = 0;
  if (count)
    sheet.expressions = sheet.expressions?.filter((e) => {
      const gone = ends(e).filter((p) => replaced(p.bar)).length;
      if (gone && gone < ends(e).length) lost++;
      return !gone;
    });

  resizeBars(sheet, start + Math.min(count, total), total - count, clip.meters[0]);
  const meters = metersOf(sheet);
  for (let i = start; i < start + total; i++) {
    const link = linkAt(sheet, i);
    if (link) writeOut(sheet, link);
    sheet.bars[i] = structuredClone(clip.bars[i - start]);
    meters[i] = clip.meters[i - start];
  }
  setMeters(sheet, meters);

  sheet.signs = [
    ...(sheet.signs ?? []).filter((s) => !inside(s.bar)),
    ...(clip.signs ?? []).map((s) => ({ ...s, bar: s.bar + start })),
  ];
  if (clip.passages) {
    const kept = (sheet.passages ?? []).filter((p) => !inside(p.start) || !inside(p.end));
    const added = clip.passages
      .map((p) => ({ ...p, start: p.start + start, end: p.end + start }))
      .filter((p) => !kept.some((q) => q.start <= p.end && q.end >= p.start));
    lost += clip.passages.length - added.length;
    sheet.passages = [...kept, ...added];
  }
  if (clip.expressions) {
    const kept = sheet.expressions ?? [];
    const move = <T extends { bar: number }>(p: T) => ({ ...p, bar: p.bar + start });
    const added = clip.expressions
      .map((e): Expression =>
        e.kind === 'dynamic'
          ? { ...e, at: move(e.at) }
          : { ...e, at: move(e.at), end: move(e.end) },
      )
      .filter((e) => !kept.some((other) => conflicts(e, other)));
    lost += clip.expressions.length - added.length;
    sheet.expressions = [...kept, ...added];
  }
  return lost;
}

const sum = (values: number[]) => values.reduce((total, n) => total + n, 0);

/** Paste into a copy of the score. Refuses rather than move a hit or change a subdivision. */
export function pasteClipboard(
  sheet: DrumSheet,
  clip: DrumClipboard,
  { mode, barIndex, beatIndex, selectedBars, selectedBeats }: PasteOptions,
): PasteResult {
  const next = draftOf(sheet);
  let bar = barIndex;
  let beat = 0;
  let lost = 0;
  let problem: string | undefined;

  if (clip.kind === 'bars' && selectedBars) {
    bar = selectedBars[0];
    lost = replaceBars(next, bar, selectedBars[1] - bar + 1, clip);
  } else if (clip.kind === 'bars' && mode === 'new-bar' && !selectedBeats) {
    replaceBars(next, barIndex + 1, 0, clip);
    // The last new bar, so that pasting again carries on after it.
    bar = barIndex + clip.bars.length;
  } else if (
    clip.kind === 'bars' &&
    !selectedBeats &&
    beatIndex === 0 &&
    clip.meters.every(
      (m, i) => barIndex + i >= sheet.bars.length || m === barMeter(sheet, barIndex + i),
    )
  ) {
    const over = Math.min(clip.bars.length, sheet.bars.length - barIndex);
    lost = replaceBars(next, barIndex, over, clip);
  } else {
    const sources: Source[] =
      clip.kind === 'beats'
        ? clip.beats.map((beat, i) => ({ beat, length: clip.lengths[i] }))
        : clip.bars.flatMap((beats, i) => {
            const lengths = beatLengths(clip.meters[i]);
            return beats.map((beat, j) => ({ beat, length: lengths[j] }));
          });
    const intoBars =
      clip.kind === 'beats' && !selectedBeats && (selectedBars || mode === 'new-bar');
    if (intoBars) {
      // Room for the beats in blank bars of the metre here. Any beats left over stay as rests.
      const meter = barMeter(sheet, selectedBars?.[0] ?? barIndex);
      const count = Math.ceil(sum(sources.map((s) => s.length)) / sum(beatLengths(meter)));
      const blank: BarClipboard = {
        kind: 'bars',
        bars: Array.from({ length: count }, () => emptyBar(meter)),
        meters: Array(count).fill(meter),
      };
      const start = selectedBars?.[0] ?? barIndex + 1;
      lost = replaceBars(next, start, selectedBars ? selectedBars[1] - start + 1 : 0, blank);
      problem = overwriteBeats(next, sources, start, 0);
      bar = selectedBars ? start : barIndex + count;
    } else {
      beat = selectedBeats?.[0] ?? beatIndex;
      problem = overwriteBeats(next, sources, barIndex, beat);
    }
  }
  if (problem) return { error: problem };

  const marks = next.expressions?.length ?? 0;
  syncMusic(next);
  lost += marks - (next.expressions?.length ?? 0);
  if (!DrumSheetSchema.safeParse(next).success) return { error: 'That can’t be pasted here.' };
  return {
    sheet: next,
    bar,
    beat,
    ...(lost ? { notice: 'A repeat or phrase mark no longer fitted.' } : {}),
  };
}

/** Check stored music through the score schema, by laying it out as a score of its own. */
export function parseClipboard(input: unknown): DrumClipboard | null {
  if (!input || typeof input !== 'object') return null;
  const raw = input as Partial<BarClipboard> | Partial<BeatClipboard>;
  const score = (bars: unknown, meters: unknown[], rest = {}) => {
    const parsed = DrumSheetSchema.safeParse({
      ...rest,
      revision: 1,
      id: 'clipboard',
      meter: meters[0],
      meters,
      bars,
    });
    return parsed.success ? parsed.data : null;
  };
  if (raw.kind === 'bars') {
    const { bars, meters, signs, passages, expressions } = raw;
    if (!Array.isArray(meters)) return null;
    const sheet = score(bars, meters, { signs, passages, expressions });
    return sheet && copyBars(sheet, 0, sheet.bars.length - 1);
  }
  if (raw.kind !== 'beats' || !Array.isArray(raw.beats) || !Array.isArray(raw.lengths)) return null;
  const { beats, lengths } = raw;
  if (beats.length !== lengths.length || lengths.some((n) => n !== 48 && n !== 72)) return null;
  // One beat a bar, in a metre that starts with a beat of its length.
  const meters = lengths.map((n) => (n === 72 ? '6/8' : '2/4'));
  const sheet = score(
    beats.map((beat, i) => [beat, emptyBar(meters[i])[1]]),
    meters,
  );
  return sheet && { kind: 'beats', beats: sheet.bars.map(([beat]) => beat), lengths: [...lengths] };
}

const CLIPBOARD_KEY = 'drumcharter:drum-clipboard:v1';
/** Covers private browsing and full storage. It is always as fresh as the stored copy. */
let memory: DrumClipboard | null = null;

export function readDrumClipboard(): DrumClipboard | null {
  if (memory || typeof window === 'undefined') return memory;
  try {
    memory = parseClipboard(JSON.parse(window.sessionStorage.getItem(CLIPBOARD_KEY) ?? 'null'));
  } catch {
    // Nothing usable is stored.
  }
  return memory;
}
export function writeDrumClipboard(clip: DrumClipboard) {
  memory = clip;
  try {
    window.sessionStorage.setItem(CLIPBOARD_KEY, JSON.stringify(clip));
  } catch {
    // The copy in memory still works until the page reloads.
  }
}
