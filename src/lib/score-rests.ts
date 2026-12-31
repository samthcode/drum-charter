import { draftOf, orderedRange, resizeBars, type Range } from './drum-clipboard';
import { DrumSheetSchema } from './drum-schema';
import {
  barMeter,
  canRest,
  gapAfter,
  isReturn,
  MULTI_BAR_REST_MAX,
  MULTI_BAR_REST_MIN,
  passageAt,
  restAt,
  restEnd,
  signAt,
  stretchAt,
  syncMusic,
  writeOutRest,
  type DrumSheet,
  type MultiBarRest,
} from './drums';
import { LOST_MARKS, LOST_REST, losesMarks } from './lost-marks';
import { barsTogether } from './score-repeats';
import type { Outcome, Selection } from './score-selection';

export const DEFAULT_REST_BARS = 4;
export const REST_QUICK_COUNTS = [2, 4, 8, 12, 16] as const;

export type BarUnit = {
  start: number;
  end: number;
  rest?: MultiBarRest;
};

/** One tab per rest, and per two-bar sign when showing full staves beside the video. */
export function editorBarUnits(sheet: DrumSheet, staves = false): BarUnit[] {
  const units: BarUnit[] = [];
  for (let i = 0; i < sheet.bars.length; i++) {
    const rest = restAt(sheet, i);
    if (rest && rest.bar === i) {
      units.push({ start: rest.bar, end: rest.bar + rest.bars - 1, rest });
      i = rest.bar + rest.bars - 1;
    } else if (staves && signAt(sheet, i)?.kind === 'two') {
      units.push({ start: i, end: i + 1 });
      i++;
    } else {
      units.push({ start: i, end: i });
    }
  }
  return units;
}

const chosen = (from: number, to: number): Selection => ({ kind: 'bars', from, to });
const isClosingJump = (kind: string) => kind !== 'segno' && kind !== 'coda';
function lostNotice(before: DrumSheet, after: DrumSheet, ignoreRests = false) {
  const kept = ignoreRests ? { ...before, rests: [] } : before;
  if (!losesMarks(kept, after)) return undefined;
  if (!losesMarks({ ...kept, rests: [] }, after)) return LOST_REST;
  return losesMarks({ ...kept, signs: [] }, after)
    ? LOST_MARKS
    : 'A % there had to be written out.';
}

/** Insert a new multi-bar rest straight after `afterBar` (outside any polyrhythm or rest covering it). */
export function insertMultiBarRest(
  sheet: DrumSheet,
  afterBar: number,
  count = DEFAULT_REST_BARS,
): Outcome {
  const bars = Math.max(MULTI_BAR_REST_MIN, Math.min(MULTI_BAR_REST_MAX, Math.round(count)));
  const at = Math.max(gapAfter(sheet, afterBar + 1), restEnd(sheet, afterBar) + 1);
  const next = draftOf(sheet);
  resizeBars(next, at, bars, barMeter(sheet, afterBar));
  next.rests = [...(next.rests ?? []), { bar: at, bars }];
  syncMusic(next);
  if (!DrumSheetSchema.safeParse(next).success || !restAt(next, at))
    return { error: 'A multi-bar rest can’t go here.' };
  const notice = lostNotice(sheet, next);
  return { sheet: next, selection: chosen(at, at + bars - 1), ...(notice && { notice }) };
}

/** Turn a selected run of bars into a multi-bar rest, or expand a single silent bar into one. */
export function makeMultiBarRest(
  sheet: DrumSheet,
  range: Range,
  defaultCount = DEFAULT_REST_BARS,
): Outcome {
  const [rawFrom, rawTo] = orderedRange(range[0], range[1]);
  const [from, to] = barsTogether(sheet, rawFrom, rawTo);
  const existing = restAt(sheet, from);
  if (existing && existing.bar === from && existing.bar + existing.bars - 1 === to)
    return { sheet, selection: chosen(from, to) };

  const count = to - from + 1;
  if (count > MULTI_BAR_REST_MAX)
    return { error: `A multi-bar rest holds ${MULTI_BAR_REST_MAX} bars at most.` };

  if (count === 1) {
    if (sheet.bars[from].some((b) => b.hits.length > 0))
      return { error: 'Clear the notes in this bar first.' };
    const bars = Math.max(
      MULTI_BAR_REST_MIN,
      Math.min(MULTI_BAR_REST_MAX, Math.round(defaultCount)),
    );
    const extra = bars - 1;
    const next = draftOf(sheet);
    const oldPassage = passageAt(sheet, from);
    const extendsPassage = !!oldPassage && oldPassage.end === from;
    const closingJumps = (sheet.jumps ?? []).filter((j) => j.bar === from && isClosingJump(j.kind));
    resizeBars(next, from + 1, extra, barMeter(sheet, from));
    if (extendsPassage && next.passages)
      next.passages = next.passages.map((p) =>
        p.start === oldPassage.start && p.end === from ? { ...p, end: from + extra } : p,
      );
    if (closingJumps.length && next.jumps)
      next.jumps = next.jumps.map((j) =>
        j.bar === from && isClosingJump(j.kind) ? { ...j, bar: from + extra } : j,
      );
    next.rests = [
      ...(next.rests ?? []).filter((r) => r.bar + r.bars <= from || r.bar > from + extra),
      { bar: from, bars },
    ];
    syncMusic(next);
    if (!DrumSheetSchema.safeParse(next).success || !restAt(next, from))
      return { error: 'A mark, rhythm or repeat here keeps this bar written out.' };
    const notice = lostNotice(sheet, next);
    return { sheet: next, selection: chosen(from, from + extra), ...(notice && { notice }) };
  }

  for (let i = from; i <= to; i++) {
    if (sheet.bars[i].some((b) => b.hits.length > 0))
      return { error: 'Clear the notes in these bars first.' };
    if (barMeter(sheet, i) !== barMeter(sheet, from))
      return { error: 'All bars in a multi-bar rest need the same time signature.' };
    if (
      passageAt(sheet, i) !== passageAt(sheet, from) ||
      stretchAt(sheet, i) !== stretchAt(sheet, from)
    )
      return { error: 'A multi-bar rest can’t cross a repeat or ending.' };
  }

  const next = draftOf(sheet);
  next.rests = [
    ...(next.rests ?? []).filter((r) => r.bar + r.bars <= from || r.bar > to),
    { bar: from, bars: count },
  ];
  if (!canRest(next, from, count))
    return { error: 'A mark, sign or rhythm here keeps these bars written out.' };
  syncMusic(next);
  if (!DrumSheetSchema.safeParse(next).success || !restAt(next, from))
    return { error: 'A mark, sign or rhythm here keeps these bars written out.' };
  const notice = lostNotice(sheet, next, true);
  return { sheet: next, selection: chosen(from, to), ...(notice && { notice }) };
}

/** From the editor's Rest button: convert an empty bar in place when possible, otherwise insert a
 * new multi-bar rest straight after the current bar. */
export function addOrConvertRest(
  sheet: DrumSheet,
  barIndex: number,
  defaultCount = DEFAULT_REST_BARS,
): Outcome {
  const existing = restAt(sheet, barIndex);
  if (existing) return { sheet, selection: chosen(existing.bar, existing.bar + existing.bars - 1) };
  const silent = sheet.bars[barIndex].every((b) => !b.hits.length);
  if (silent) {
    const converted = makeMultiBarRest(sheet, [barIndex, barIndex], defaultCount);
    if (!('error' in converted)) return converted;
  }
  return insertMultiBarRest(sheet, barIndex, defaultCount);
}

/** Resize an existing multi-bar rest to `nextCount` bars (`1` turns it back into one editable bar). */
export function resizeMultiBarRest(sheet: DrumSheet, restBar: number, nextCount: number): Outcome {
  const rest = restAt(sheet, restBar);
  if (!rest) return { error: 'No multi-bar rest here.' };
  const target = Math.max(1, Math.min(MULTI_BAR_REST_MAX, Math.round(nextCount)));
  const oldStart = rest.bar;
  const oldEnd = rest.bar + rest.bars - 1;
  if (target === rest.bars) return { sheet, selection: chosen(oldStart, oldEnd) };

  const delta = target - rest.bars;
  const next = draftOf(sheet);
  writeOutRest(next, rest);
  const meter = barMeter(sheet, oldStart);

  if (delta > 0) {
    const oldPassage = passageAt(sheet, oldEnd);
    const extendsPassage = !!oldPassage && oldPassage.end === oldEnd;
    resizeBars(next, oldEnd + 1, delta, meter);
    if (extendsPassage && next.passages)
      next.passages = next.passages.map((p) =>
        p.start === oldPassage.start && p.end === oldEnd ? { ...p, end: oldEnd + delta } : p,
      );
    if (next.jumps)
      next.jumps = next.jumps.map((j) =>
        j.bar === oldEnd && isClosingJump(j.kind) ? { ...j, bar: oldEnd + delta } : j,
      );
  } else {
    const newEnd = oldStart + target - 1;
    if (next.jumps)
      next.jumps = next.jumps.map((j) =>
        j.bar === oldEnd && isClosingJump(j.kind) ? { ...j, bar: newEnd } : j,
      );
    resizeBars(next, oldStart + target, delta, meter);
  }

  if (target >= MULTI_BAR_REST_MIN)
    next.rests = [...(next.rests ?? []), { bar: oldStart, bars: target }];
  syncMusic(next);
  if (!DrumSheetSchema.safeParse(next).success)
    return { error: 'That rest length no longer fits the score.' };
  // If a return jump moved onto a target that broke it, or another mark was lost, say so.
  const hadReturn = sheet.jumps?.some(isReturn);
  const hasReturn = next.jumps?.some(isReturn);
  const notice =
    (hadReturn && !hasReturn && 'A jump mark no longer fitted.') ||
    lostNotice(sheet, next, target < MULTI_BAR_REST_MIN);
  return {
    sheet: next,
    selection: chosen(oldStart, oldStart + target - 1),
    ...(notice && { notice }),
  };
}

/** Expand a multi-bar rest into individual editable empty bars. */
export function writeOutMultiBarRest(sheet: DrumSheet, restBar: number): Outcome {
  const rest = restAt(sheet, restBar);
  if (!rest) return { error: 'No multi-bar rest here.' };
  const next = draftOf(sheet);
  writeOutRest(next, rest);
  syncMusic(next);
  return { sheet: next, selection: chosen(rest.bar, rest.bar) };
}
