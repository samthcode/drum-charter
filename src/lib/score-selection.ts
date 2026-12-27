import {
  copyBars,
  copyCounts,
  draftOf,
  FINE,
  linkAt,
  overwrite,
  pasteClipboard,
  pasteCounts,
  resizeBars,
  scoreSteps,
  stepsOf,
  type ScoreStep,
  type Source,
} from './drum-clipboard';
import {
  BRUSHES,
  brushHits,
  hasBrush,
  paintHit,
  sortHits,
  suitsDrum,
  type Brush,
} from './drum-brush';
import { DrumSheetSchema } from './drum-schema';
import { LOST_MARKS, losesMarks } from './lost-marks';
import { spanBetween, stepTimes } from './polyrhythm-edit';
import { polyrhythmName } from './polyrhythm-notation';
import {
  barMeter,
  comparePoint,
  conflicts,
  describeSpan,
  divisions,
  fitsGrid,
  isCymbal,
  nextCymbal,
  onGrid,
  endOf,
  polyrhythmBars,
  scoreBeats,
  slot,
  syncMusic,
  validExpression,
  type BeatPlace,
  type Drum,
  type DrumHit,
  type DrumSheet,
  type Expression,
  type Point,
} from './drums';

/** A run of music in the editor, from the first to the last of its bars, beats or steps, all counted
 * through the whole score. With `rhythm` the steps are that polyrhythm's own. Whole bars hold
 * everything in them. Beats and steps hold the ordinary hits alone. */
export type Selection = {
  kind: 'bars' | 'beats' | 'steps';
  from: number;
  to: number;
  rhythm?: number;
};
/** A time in the score, in 35ths of a tick, and the time after it that is left out. */
type Stretch = readonly [from: number, to: number];
export type Outcome =
  { sheet: DrumSheet; selection: Selection; notice?: string } | { error: string };

/** The place of a step among all the steps of the score. */
export const stepIndexOf = (steps: ScoreStep[], at: Point) =>
  steps.findLastIndex((s) => comparePoint(s, at) <= 0);

const endOfScore = (beats: BeatPlace[]) => (beats.at(-1)!.start + beats.at(-1)!.length) * FINE;
/** The time a selection takes, from its start to the start of what comes after it. */
export function stretchOf(sheet: DrumSheet, { kind, from, to, rhythm }: Selection): Stretch {
  if (rhythm !== undefined) {
    const times = stepTimes(sheet, sheet.polyrhythms![rhythm]);
    return [times[from] * FINE, times[to + 1] * FINE];
  }
  const beats = scoreBeats(sheet);
  if (kind === 'steps') {
    const steps = scoreSteps(sheet);
    return [steps[from].at, steps[to + 1]?.at ?? endOfScore(beats)];
  }
  const inside =
    kind === 'beats'
      ? beats.slice(from, to + 1)
      : beats.filter((b) => b.bar >= from && b.bar <= to);
  const last = inside.at(-1)!;
  return [inside[0].start * FINE, (last.start + last.length) * FINE];
}
/** The same music as whole bars, or else whole beats, when that is what a selection takes in. */
export function wholeSelection(sheet: DrumSheet, selection: Selection): Selection {
  if (selection.kind === 'bars' || selection.rhythm !== undefined) return selection;
  const beats = scoreBeats(sheet);
  const [start, end] = stretchOf(sheet, selection);
  const from = beats.findIndex((b) => Math.abs(b.start * FINE - start) < 0.5);
  const to = beats.findIndex((b) => Math.abs((b.start + b.length) * FINE - end) < 0.5);
  if (from < 0 || to < 0) return selection;
  if (!beats[from].beat && (beats[to + 1]?.beat ?? 0) === 0)
    return { kind: 'bars', from: beats[from].bar, to: beats[to].bar };
  return { kind: 'beats', from, to };
}
/** A selection in words: "bars 1–2", "beats 2–4", "part of beat 3". `where` adds the bar or the
 * rhythm to those that leave it out. */
export function nameSelection(sheet: DrumSheet, selection: Selection, where = false) {
  const { rhythm } = selection;
  if (rhythm !== undefined) {
    const { from, to } = selection;
    const notes = from === to ? `note ${from + 1}` : `notes ${from + 1}–${to + 1}`;
    return where ? `${notes} of ${polyrhythmName(sheet, sheet.polyrhythms![rhythm])}` : notes;
  }
  const { kind, from, to } = wholeSelection(sheet, selection);
  const bars = (a: number, b: number) => (a === b ? `bar ${a + 1}` : `bars ${a + 1}–${b + 1}`);
  if (kind === 'bars') return bars(from, to);
  const steps = kind === 'steps' ? scoreSteps(sheet) : undefined;
  const beats = scoreBeats(sheet);
  const [first, last] = steps ? [steps[from].index, steps[to].index] : [from, to];
  const { bar } = beats[first];
  const span = describeSpan(sheet, spanBetween(beats, first, last));
  if (steps && bar !== beats[last].bar) return `part of ${bars(bar, beats[last].bar)}`;
  const name = steps ? `part of ${span}` : span;
  if (!where) return name;
  return span.startsWith('bar') ? name.replaceAll(' beat', ', beat') : `bar ${bar + 1}, ${name}`;
}
const within = (at: number, [from, to]: Stretch) => at > from - 0.5 && at < to - 0.5;
/** The steps of the score's own grids inside a selection. */
export function selectedSteps(sheet: DrumSheet, selection: Selection) {
  const stretch = stretchOf(sheet, selection);
  return scoreSteps(sheet).filter((s) => within(s.at, stretch));
}
/** The steps from one time to another as a selection, or whole beats where they are just that. */
function selectStretch(sheet: DrumSheet, [from, to]: Stretch, kind: Selection['kind']): Selection {
  const steps = scoreSteps(sheet);
  const first = steps.findIndex((s) => s.at >= from - 0.5);
  const last = steps.findLastIndex((s) => s.at < to - 0.5);
  if (kind === 'beats' && !steps[first].tick && (steps[last + 1]?.tick ?? 0) === 0)
    return { kind, from: steps[first].index, to: steps[last].index };
  return { kind: 'steps', from: first, to: Math.max(first, last) };
}

type Layer = { hits: DrumHit[]; choose: (hit: DrumHit) => boolean };
/** The score with new hits for each layer that a selection reaches. A bar that repeats another
 * follows its source, so it has no hits of its own to change. */
function editLayers(
  sheet: DrumSheet,
  selection: Selection,
  fn: (layers: Layer[]) => DrumHit[][] | undefined,
): DrumSheet | undefined {
  const { kind, from, to, rhythm } = selection;
  const next = draftOf(sheet);
  const layers: (Layer & { save: (hits: DrumHit[]) => void })[] = [];
  const addRhythm = (index: number, choose: Layer['choose']) =>
    layers.push({
      hits: sheet.polyrhythms![index].hits,
      choose,
      save: (hits) => {
        next.polyrhythms = next.polyrhythms!.map((p, i) => (i === index ? { ...p, hits } : p));
      },
    });
  if (rhythm !== undefined) addRhythm(rhythm, (h) => h.tick >= from && h.tick <= to);
  else {
    const stretch = stretchOf(sheet, selection);
    for (const { bar, beat, start, length } of scoreBeats(sheet)) {
      const item = sheet.bars[bar][beat];
      if (linkAt(sheet, bar) || !item.hits.length) continue;
      const chosen = new Set(
        stepsOf(item, length)
          .filter((s) => within(start * FINE + s.at, stretch))
          .map((s) => s.tick),
      );
      if (!chosen.size) continue;
      layers.push({
        hits: item.hits,
        choose: (h) => chosen.has(h.tick),
        save: (hits) => {
          next.bars[bar] = next.bars[bar].map((b, i) => (i === beat ? { ...b, hits } : b));
        },
      });
    }
    if (kind === 'bars')
      sheet.polyrhythms?.forEach((p, i) => {
        const times = stepTimes(sheet, p);
        if (!linkAt(sheet, p.bar)) addRhythm(i, (h) => within(times[h.tick] * FINE, stretch));
      });
  }
  const changed = fn(layers);
  if (!changed) return;
  changed.forEach((hits, i) => {
    if (hits !== layers[i].hits) layers[i].save(hits);
  });
  return next;
}

export const hasSelectedHits = (sheet: DrumSheet, selection: Selection) => {
  let found = false;
  editLayers(sheet, selection, (layers) => {
    found = layers.some(({ hits, choose }) => hits.some(choose));
    return undefined;
  });
  return found;
};
export const clearSelection = (sheet: DrumSheet, selection: Selection) =>
  editLayers(sheet, selection, (layers) =>
    layers.map(({ hits, choose }) => (hits.some(choose) ? hits.filter((h) => !choose(h)) : hits)),
  )!;
/** Give every selected hit a brush, or take it off them. Nothing when none can take it. */
export const brushSelection = (sheet: DrumSheet, selection: Selection, brush: Brush) =>
  editLayers(sheet, selection, (layers) => brushHits(layers, brush));

/** The choices that every selected hit able to take them already has. */
export function brushOf(sheet: DrumSheet, selection: Selection): Brush {
  const own: Brush = {};
  editLayers(sheet, selection, (layers) => {
    const chosen = layers.flatMap(({ hits, choose }) => hits.filter(choose));
    for (const { brush } of BRUSHES) {
      const suited = chosen.filter((h) => suitsDrum(h.drum, brush));
      if (suited.length && suited.every((h) => hasBrush(h, brush))) Object.assign(own, brush);
    }
    return undefined;
  });
  return own;
}

/** Put a drum on every selected step that has none of it. */
export function fillSelection(sheet: DrumSheet, selection: Selection, drum: Drum, brush: Brush) {
  const next = draftOf(sheet);
  const { rhythm, from, to } = selection;
  const fill = (hits: DrumHit[], ticks: number[]) => {
    const layer = { hits: [...hits] };
    for (const tick of ticks)
      if (!hits.some((h) => h.tick === tick && slot(h.drum) === slot(drum)))
        paintHit(layer, { tick, drum }, brush);
    return layer.hits;
  };
  if (rhythm !== undefined) {
    const ticks = Array.from({ length: to - from + 1 }, (_, i) => from + i);
    next.polyrhythms = sheet.polyrhythms!.map((p, i) =>
      i === rhythm ? { ...p, hits: fill(p.hits, ticks) } : p,
    );
    return next;
  }
  const steps = selectedSteps(sheet, selection).filter((s) => !linkAt(sheet, s.bar));
  for (const index of new Set(steps.map((s) => s.index))) {
    const inside = steps.filter((s) => s.index === index);
    const [{ bar, beat }] = inside;
    const ticks = inside.map((s) => s.tick);
    next.bars[bar] = next.bars[bar].map((b, i) =>
      i === beat ? { ...b, hits: fill(b.hits, ticks) } : b,
    );
  }
  return next;
}

/** Give every beat that a selection touches another grid. A beat keeps its own when its notes or
 * marks need it, when it is split, or when its length has no such grid. `kept` counts those that
 * hold music. */
export function gridSelection(sheet: DrumSheet, selection: Selection, division: number) {
  const next = draftOf(sheet);
  let kept = 0;
  const touched = new Set(selectedSteps(sheet, selection).map((s) => s.index));
  for (const [index, { bar, beat, length }] of scoreBeats(sheet).entries()) {
    const item = sheet.bars[bar][beat];
    if (!touched.has(index) || linkAt(sheet, bar) || (item.division === division && !item.split))
      continue;
    const bars = next.bars.slice();
    bars[bar] = bars[bar].map((b, i) => (i === beat ? { ...b, division } : b));
    const marked = sheet.expressions?.some((e) =>
      [e.at, endOf(e)].some(
        (p) => p.bar === bar && p.beat === beat && !onGrid({ ...next, bars }, p),
      ),
    );
    if (
      !item.split &&
      !marked &&
      divisions(length).includes(division) &&
      fitsGrid(item.hits, length, division)
    )
      next.bars = bars;
    else if (item.hits.length) kept++;
  }
  return { sheet: next, kept };
}

/** Draw a hairpin from the first selected step to the last, in place of any it runs into. The
 * same one again goes. Nothing when there is only one step. */
export function hairpinSelection(
  sheet: DrumSheet,
  selection: Selection,
  kind: 'crescendo' | 'diminuendo',
): DrumSheet | undefined {
  const steps = selectedSteps(sheet, selection);
  if (steps.length < 2) return;
  const pin: Expression = { kind, at: pointOf(steps[0]), end: pointOf(steps.at(-1)!) };
  return toggleExpression(sheet, pin);
}
const pointOf = ({ bar, beat, tick }: Point): Point => ({ bar, beat, tick });
const samePlace = (a: Expression, b: Expression) =>
  !comparePoint(a.at, b.at) && !comparePoint(endOf(a), endOf(b));
function toggleExpression(sheet: DrumSheet, e: Expression): DrumSheet {
  const all = sheet.expressions ?? [];
  const same = all.find((x) => x.kind === e.kind && samePlace(x, e));
  return {
    ...sheet,
    expressions: same ? all.filter((x) => x !== same) : [...all.filter((x) => !conflicts(x, e)), e],
  };
}

/** Tie a cymbal from the start of the selection to its next hit in it, as a swell. A selection
 * without two such hits gets them at its ends: of the cymbal it has, `drum`, or a crash. */
export function swellSelection(
  sheet: DrumSheet,
  selection: Selection,
  drum: Drum,
): { sheet: DrumSheet } | { error: string } {
  const steps = selectedSteps(sheet, selection);
  if (steps.length < 2) return { error: 'Select a longer run for a swell.' };
  const hits = steps.flatMap(({ bar, beat, tick }) =>
    sheet.bars[bar][beat].hits
      .filter((h) => h.tick === tick && isCymbal(h.drum) && h.technique !== 'choke')
      .map((h) => ({ at: { bar, beat, tick }, drum: h.drum })),
  );
  const last = pointOf(steps.at(-1)!);
  const first = hits.find((h) => comparePoint(h.at, last) < 0) ?? {
    at: pointOf(steps[0]),
    drum: hits[0]?.drum ?? (isCymbal(drum) ? drum : 'crash'),
  };
  const next = draftOf(sheet);
  const place = (p: Point) => {
    const { hits } = next.bars[p.bar][p.beat];
    if (hits.some((h) => h.tick === p.tick && h.drum === first.drum)) return;
    next.bars[p.bar] = next.bars[p.bar].map((b, i) => {
      if (i !== p.beat) return b;
      const layer = { hits: [...b.hits] };
      paintHit(layer, { tick: p.tick, drum: first.drum }, {});
      return { ...b, hits: layer.hits };
    });
  };
  place(first.at);
  let end = nextCymbal(next, first.at, first.drum);
  if (!end || comparePoint(end, last) > 0) {
    place(last);
    end = nextCymbal(next, first.at, first.drum);
  }
  const tie: Expression | undefined = end && {
    kind: 'swell',
    drum: first.drum,
    at: first.at,
    end,
  };
  if (!tie || !validExpression(next, tie))
    return { error: 'Another cymbal sound comes in between.' };
  return { sheet: toggleExpression(next, tie) };
}

/** The selected music as pieces to lay down elsewhere. */
function sourcesIn(sheet: DrumSheet, [from, to]: Stretch): Source[] {
  return scoreBeats(sheet).flatMap(({ bar, beat, start, length }) => {
    const [a, b] = [start * FINE, (start + length) * FINE];
    if (b <= from || a >= to) return [];
    return [
      {
        beat: sheet.bars[bar][beat],
        length,
        start: Math.max(0, from - a),
        end: Math.min(b, to) - a,
      },
    ];
  });
}
function layAt(sheet: DrumSheet, sources: Source[], at: number, merge = false) {
  const { bar, beat, start } = scoreBeats(sheet).findLast((b) => b.start * FINE <= at + 0.5)!;
  return overwrite(sheet, sources, bar, beat, at - start * FINE, merge);
}
/** Say so when an edit has cost the score a mark. */
const reported = (before: DrumSheet, outcome: Outcome): Outcome =>
  'error' in outcome || !losesMarks(before, outcome.sheet)
    ? outcome
    : { ...outcome, notice: LOST_MARKS };
/** Settle an edited copy, or say why it cannot be. */
function settled(
  next: DrumSheet,
  select: (sheet: DrumSheet) => Selection,
  problem?: string,
): Outcome {
  if (problem) return { error: problem };
  syncMusic(next);
  if (!DrumSheetSchema.safeParse(next).success) return { error: 'That can’t go there.' };
  return { sheet: next, selection: select(next) };
}

/** Music on the move. Each step starts from the score without it, so it passes over other notes
 * and leaves them as they were. */
export type Lift = {
  /** The score and selection the last move left. Another edit in between starts afresh. */
  sheet: DrumSheet;
  origin: { sheet: DrumSheet; selection: Selection };
  by: number;
};
/** Move the selected notes earlier or later by whole steps of the grid. Whole bars keep their
 * place, and the notes go round inside them: what falls off one end comes back at the other. */
export function moveSelection(
  sheet: DrumSheet,
  selection: Selection,
  by: 1 | -1,
  lift?: Lift,
): (Outcome & { lift?: Lift }) | { error: string } {
  const again = lift?.sheet === sheet ? lift : undefined;
  const origin = again?.origin ?? { sheet, selection };
  const total = (again?.by ?? 0) + by;
  const outcome = reported(sheet, total ? moved(origin.sheet, origin.selection, total) : origin);
  if ('error' in outcome) return outcome;
  return { ...outcome, lift: { sheet: outcome.sheet, origin, by: total } };
}
const EDGE = { [-1]: 'That’s the start of the score.', 1: 'That’s the end of the score.' };
function moved(sheet: DrumSheet, selection: Selection, by: number): Outcome {
  const { kind, from, to, rhythm } = selection;
  if (!hasSelectedHits(sheet, selection)) return { error: 'No notes to move here.' };
  if (rhythm !== undefined) {
    const p = sheet.polyrhythms![rhythm];
    const chosen = (h: DrumHit) => h.tick >= from && h.tick <= to;
    const lifted = p.hits.filter(chosen).map((h) => ({ ...h, tick: h.tick + by }));
    if (lifted.some((h) => h.tick < 0 || h.tick >= p.steps))
      return { error: `That’s the ${by < 0 ? 'start' : 'end'} of the rhythm.` };
    const taken = (h: DrumHit) =>
      lifted.some((l) => l.tick === h.tick && slot(l.drum) === slot(h.drum));
    const hits = sortHits([...p.hits.filter((h) => !chosen(h) && !taken(h)), ...lifted]);
    return settled(
      {
        ...draftOf(sheet),
        polyrhythms: sheet.polyrhythms!.map((r) => (r === p ? { ...p, hits } : r)),
      },
      () => ({
        ...selection,
        from: Math.max(0, from + by),
        to: Math.min(p.steps - 1, to + by),
      }),
    );
  }
  const stretch = stretchOf(sheet, selection);
  const steps = scoreSteps(sheet);
  if (kind === 'bars') {
    if (sheet.polyrhythms?.some((p) => p.bar <= to && polyrhythmBars(sheet, p)[1] >= from))
      return { error: 'A bar with a rhythm across it can’t shift.' };
    const inside = steps.filter((s) => within(s.at, stretch));
    const start = inside[((by % inside.length) + inside.length) % inside.length].at;
    const next = draftOf(sheet);
    const cut = stretch[0] + stretch[1] - start;
    const sources = [
      ...sourcesIn(sheet, [cut, stretch[1]]),
      ...sourcesIn(sheet, [stretch[0], cut]),
    ];
    return settled(
      next,
      () => selection,
      start === stretch[0] ? undefined : layAt(next, sources, stretch[0]),
    );
  }
  const first = steps.findIndex((s) => within(s.at, stretch));
  const target = steps[first + by];
  const base = clearSelection(sheet, selection);
  const played = steps.filter(
    (s) => within(s.at, stretch) && sheet.bars[s.bar][s.beat].hits.some((h) => h.tick === s.tick),
  );
  const end = endOfScore(scoreBeats(sheet));
  const offset = target && target.at - stretch[0];
  if (!target || played.at(-1)!.at + offset >= end) return { error: EDGE[by < 0 ? -1 : 1] };
  const landed: Stretch = [target.at, Math.min(end, stretch[1] + offset)];
  const sources = sourcesIn(sheet, [stretch[0], landed[1] - offset]);
  return settled(
    base,
    (next) => selectStretch(next, landed, 'steps'),
    layAt(base, sources, target.at, true),
  );
}

/** Play the selection again straight after itself, over what is there. Whole bars go in as new
 * ones. The copy is selected, so another repeat carries on from it. */
export function repeatSelection(sheet: DrumSheet, selection: Selection): Outcome {
  const { kind, from, to, rhythm } = selection;
  if (kind !== 'bars' && !hasSelectedHits(sheet, selection)) {
    const stretch = stretchOf(sheet, selection);
    const layered = sheet.polyrhythms?.some((p) => {
      const times = stepTimes(sheet, p);
      return p.hits.some((h) => within(times[h.tick] * FINE, stretch));
    });
    return {
      error: layered
        ? 'These notes are in a rhythm of their own. Repeat its bars instead.'
        : 'There are no notes here to repeat.',
    };
  }
  if (rhythm !== undefined) {
    const p = sheet.polyrhythms![rhythm];
    const hits = pasteCounts(p, to + 1, copyCounts(p, from, to));
    if (!hits) return { error: 'Those notes don’t fit after themselves.' };
    return settled(
      {
        ...draftOf(sheet),
        polyrhythms: sheet.polyrhythms!.map((r) => (r === p ? { ...p, hits } : r)),
      },
      () => ({ ...selection, from: to + 1, to: 2 * to - from + 1 }),
    );
  }
  if (kind === 'bars') {
    const clip = copyBars(sheet, from, to);
    const result = pasteClipboard(sheet, clip, { mode: 'new-bar', barIndex: to, beatIndex: 0 });
    if ('error' in result) return result;
    return {
      sheet: result.sheet,
      selection: { kind, from: result.bar - clip.bars.length + 1, to: result.bar },
      // A mark that the copy could not take is still where it was.
      ...(result.loses && { notice: LOST_MARKS }),
    };
  }
  const stretch = stretchOf(sheet, selection);
  const next = draftOf(sheet);
  if (stretch[1] >= endOfScore(scoreBeats(sheet)) - 0.5)
    resizeBars(next, sheet.bars.length, 1, barMeter(sheet, sheet.bars.length - 1));
  const problem = layAt(next, sourcesIn(sheet, stretch), stretch[1]);
  const landed: Stretch = [stretch[1], 2 * stretch[1] - stretch[0]];
  return reported(
    sheet,
    settled(next, (done) => selectStretch(done, landed, kind), problem),
  );
}
