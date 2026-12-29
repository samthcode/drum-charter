import {
  copyBars,
  draftOf,
  appendRepeatBar,
  insertBars,
  linkAt,
  pasteClipboard,
  removeBars,
  type Range,
} from './drum-clipboard';
import { DrumSheetSchema } from './drum-schema';
import { LOST_MARKS, LOST_REST, losesMarks } from './lost-marks';
import { hasSelectedHits, type Outcome, type Selection } from './score-selection';
import {
  barsKey,
  canLink,
  endingAt,
  endingEnd,
  endOf,
  isReturn,
  joinedBars,
  passageAt,
  jumpText,
  keptJumps,
  playOrder,
  restAt,
  signSize,
  syncMusic,
  validJumps,
  writeOut,
  type BarSign,
  type DrumSheet,
  type Jump,
  type Passage,
} from './drums';

/** A change to the repeats of a score and what it leaves selected, or why it cannot be made. It is
 * cheap to ask for, and `settleRepeat` finishes it. */
export type RepeatPlan =
  | {
      sheet: DrumSheet;
      selection: Selection;
      notice?: string;
      /** The marks this was asked to take away, which are no loss to report. */
      asked?: readonly ('signs' | 'passages' | 'jumps')[];
      /** The marks that should still be there, where bars were deleted with others in them. */
      kept?: ReturnType<typeof marksOutside>;
    }
  | { error: string };

const chosen = (from: number, to: number): Selection => ({ kind: 'bars', from, to });
const overlapping = (sheet: DrumSheet, [from, to]: Range) =>
  (sheet.passages ?? []).filter((p) => p.start <= to && p.end >= from);
const swapPassage = (sheet: DrumSheet, old?: Passage, next?: Passage): DrumSheet => ({
  ...draftOf(sheet),
  passages: [...(sheet.passages ?? []).filter((p) => p !== old), ...(next ? [next] : [])].sort(
    (a, b) => a.start - b.start,
  ),
});

/** The bars that go with these: a rhythm joins some, and a two-bar % or multi-bar rest is one unit. */
export function barsTogether(sheet: DrumSheet, a: number, b: number): Range {
  let range: Range = [Math.min(a, b), Math.max(a, b)];
  for (;;) {
    const [from, to] = joinedBars(sheet, ...range);
    const [first, last] = [linkAt(sheet, from), linkAt(sheet, to)];
    const [rFirst, rLast] = [restAt(sheet, from), restAt(sheet, to)];
    const next: Range = [
      Math.min(from, first?.bar ?? from, rFirst?.bar ?? from),
      Math.max(
        to,
        last ? last.bar + signSize(last) - 1 : to,
        rLast ? rLast.bar + rLast.bars - 1 : to,
      ),
    ];
    if (next[0] === range[0] && next[1] === range[1]) return range;
    range = next;
  }
}

/** What a tap leaves selected. `unit` is the bar under it, with any that go with it. While picking, a
 * tap past either end grows the run, and one inside it or on an end cuts it back. Otherwise it
 * selects just this, or puts it down. */
export function tapSelection(
  selected: Range | undefined,
  [a, b]: Range,
  picking: boolean,
): Range | undefined {
  if (!selected) return [a, b];
  const [from, to] = selected;
  if (a <= from && b >= to) return undefined;
  if (!picking) return [a, b];
  if (a < from || b > to) return [Math.min(a, from), Math.max(b, to)];
  return a === from ? [b + 1, to] : [from, b === to ? a - 1 : b];
}

/** Check a plan and tidy what it leaves behind, saying so when a mark had to go. */
export function settleRepeat(before: DrumSheet, plan: RepeatPlan): Outcome {
  if ('error' in plan) return plan;
  const sheet = draftOf(plan.sheet);
  syncMusic(sheet);
  if (!DrumSheetSchema.safeParse(sheet).success)
    return { error: 'A rhythm runs across those barlines. Keep its bars together.' };
  const kept = plan.kept ?? { ...before };
  for (const key of plan.asked ?? []) delete kept[key];
  const lost =
    losesMarks(kept, sheet) &&
    (!losesMarks({ ...kept, rests: [] }, sheet)
      ? LOST_REST
      : losesMarks({ ...kept, signs: [] }, sheet)
        ? LOST_MARKS
        : 'A % there had to be written out.');
  const notice = [plan.notice, lost].filter(Boolean).join(' ');
  return { sheet, selection: plan.selection, ...(notice && { notice }) };
}

/** The marks of a score that are not wholly inside some of its bars. */
function marksOutside(sheet: DrumSheet, [from, to]: Range) {
  const outside = (start: number, end = start) => start < from || end > to;
  return {
    signs: sheet.signs?.filter((s) => outside(s.bar, s.bar + Math.max(1, signSize(s)) - 1)),
    rests: sheet.rests?.filter((r) => outside(r.bar, r.bar + r.bars - 1)),
    passages: sheet.passages?.filter((p) => outside(p.start, p.end)),
    jumps: sheet.jumps?.filter((j) => outside(j.bar)),
    expressions: sheet.expressions?.filter((e) => outside(e.at.bar, endOf(e).bar)),
  };
}
/** The score without the bars. When the last ending goes with them so does its time through, and
 * the signs in an ending that is played last stay with the bars that are now. */
export function deleteBars(sheet: DrumSheet, [from, to]: Range): RepeatPlan {
  if (to - from + 1 >= sheet.bars.length) return { error: 'A score needs at least one bar.' };
  const passage = sheet.passages?.find(
    (p) => p.endings && p.start < from && from <= p.end && p.end <= to,
  );
  let left: RepeatPlan = { sheet, selection: chosen(from, to) };
  let now = passage;
  while (now?.endings && now.endings.at(-1)!.bar >= from) {
    left = dropEnding(left.sheet, now, now.endings.length - 1);
    if ('error' in left) return left;
    now = passageAt(left.sheet, now.start);
  }
  const carried = (jump: Jump) =>
    !!passage && actsLast(jump) && jump.bar >= from && jump.bar <= passage.end;
  if (now)
    left = carryJumps(
      left,
      across([from, passage!.end], [now.endings?.at(-1)!.bar ?? now.start, from - 1]),
    );
  if ('error' in left) return left;
  const next = removeBars(left.sheet, from, to);
  const at = Math.min(from, next.bars.length - 1);
  // Without the ending, the repeat is there to end some other way.
  const repeat = now !== passage && passageAt(next, passage!.start);
  const marks = marksOutside(sheet, [from, to]);
  return {
    sheet: next,
    selection: repeat
      ? chosen(repeat.start, repeat.end)
      : now
        ? chosen(from - 1, from - 1)
        : chosen(at, at),
    // Where they went is only known now, as one can need a sign that was deleted.
    notice: movedText(
      next.jumps?.filter((j) =>
        sheet.jumps!.some((old) => carried(old) && jumpText(old) === jumpText(j)),
      ),
    ),
    kept: { ...marks, jumps: sheet.jumps?.filter((j) => marks.jumps!.includes(j) || carried(j)) },
  };
}

/** A blank bar straight after these. After the last bar of a repeat it is outside, and after any
 * ending but the last it is part of that ending. */
export function addBlank(sheet: DrumSheet, [, to]: Range) {
  const { sheet: next, bar } = insertBars(sheet, to, false);
  return { sheet: next, selection: chosen(bar, bar) };
}

/** Repeat barlines around the bars. A repeat that is already in some of them moves to these. */
export function repeatBars(sheet: DrumSheet, [from, to]: Range): RepeatPlan {
  const [old, another] = overlapping(sheet, [from, to]);
  if (another) return { error: 'There are two repeats in these bars. Remove one first.' };
  if (!old)
    return {
      sheet: swapPassage(sheet, undefined, { start: from, end: to, plays: 2 }),
      selection: chosen(from, to),
    };
  const { endings, ...plain } = { ...old, start: from, end: to };
  const fits = endings && endings[0].bar > from && endings.at(-1)!.bar <= to;
  const plan: RepeatPlan = {
    sheet: swapPassage(sheet, old, fits ? { ...plain, endings } : plain),
    selection: chosen(from, to),
    notice:
      endings && !fits
        ? 'Repeat moved, without its endings.'
        : `Repeat moved from bar${old.start === old.end ? '' : 's'} ${barsText(old.start, old.end)}.`,
  };
  return to > old.end ? carryJumps(plan, across([old.end, old.end], [to, to])) : plan;
}
export const changePassage = (sheet: DrumSheet, old: Passage, next?: Passage): RepeatPlan => ({
  sheet: swapPassage(sheet, old, next),
  selection: chosen(next?.start ?? old.start, next?.end ?? old.end),
  asked: ['passages'],
});

const ONE_OR_TWO = 'A % stands for one bar or two.';
const HELD = 'A mark, sign, ending or new metre here keeps the bar written out.';
/** One or two new bars after these, written as a sign that repeats them. */
export function addSign(sheet: DrumSheet, [from, to]: Range): RepeatPlan {
  if (to - from > 1) return { error: ONE_OR_TWO };
  const next = appendRepeatBar(sheet, from, to);
  if (!next) return { error: HELD };
  const end = 2 * to - from + 1;
  const plan = { sheet: next, selection: chosen(to + 1, end) };
  // At the close of a repeat the new bars are played in it, and after a D.C. they would not be.
  return next.passages?.some((p) => p.end === end) ||
    next.jumps?.some((jump) => isReturn(jump) && jump.bar === to)
    ? carryJumps(plan, across([to, to], [end, end]))
    : plan;
}
/** Write these bars as a sign that repeats the music before them. */
export function makeSign(sheet: DrumSheet, [from, to]: Range): RepeatPlan {
  const size = to - from + 1;
  if (size > 2) return { error: ONE_OR_TWO };
  if (from < size)
    return {
      error: size > 1 ? 'A two-bar % needs two bars before it.' : 'There’s no bar before this one.',
    };
  if (!canLink(sheet, from, size)) return { error: HELD };
  const replaces =
    barsKey(sheet, from, size) !== barsKey(sheet, from - size, size) &&
    hasSelectedHits(sheet, chosen(from, to));
  const signs = (sheet.signs ?? []).filter(
    (s) => s.bar > to || s.bar + Math.max(1, signSize(s)) <= from,
  );
  return {
    sheet: {
      ...draftOf(sheet),
      signs: [...signs, { bar: from, kind: size > 1 ? 'two' : 'one' }],
    },
    selection: chosen(from, to),
    asked: ['signs'],
    ...(replaces && {
      notice: 'The notes there were replaced. Undo brings them back.',
    }),
  };
}
/** The signs that stand in for any of these bars. */
export const linksIn = (sheet: DrumSheet, [from, to]: Range) => {
  const links = new Set<BarSign>();
  for (let bar = from; bar <= to; bar++) {
    const link = linkAt(sheet, bar);
    if (link) links.add(link);
  }
  return [...links];
};
export function writeOutBars(sheet: DrumSheet, range: Range): RepeatPlan {
  const next = draftOf(sheet);
  for (const link of linksIn(sheet, range)) writeOut(next, link);
  return { sheet: next, selection: chosen(...range), asked: ['signs'] };
}
/** Whether print may shorten a bar that is the same as the one before it. */
export function keepWritten(sheet: DrumSheet, bar: number): RepeatPlan {
  const kept = sheet.signs?.find((s) => s.bar === bar && s.kind === 'written');
  return {
    sheet: {
      ...draftOf(sheet),
      signs: kept
        ? sheet.signs!.filter((s) => s !== kept)
        : [...(sheet.signs ?? []), { bar, kind: 'written' }],
    },
    selection: chosen(bar, bar),
  };
}

// ---- Endings

const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const ONE_ENDING = 'Select only the bars of one ending.';
const LAST_BARS = 'Select the last bars of a repeat, or bars straight after one.';
const actsLast = (jump: Jump) => jump.kind !== 'segno' && jump.kind !== 'coda';
/** From the bars that were played last to the ones that are now, as far from the end. */
const across =
  (old: Range, now: Range) =>
  ({ bar }: Jump) =>
    bar < old[0] || bar > old[1] ? bar : Math.max(now[0], bar + now[1] - old[1]);
/** Where signs have gone, such as "Fine and D.C. moved to bar 4." */
const movedText = (jumps: Jump[] = []) =>
  [...new Set(jumps.map((jump) => jump.bar))]
    .map((bar) => {
      const names = jumps.filter((jump) => jump.bar === bar).map(jumpText);
      return `${names.join(' and ')} moved to bar ${bar + 1}.`;
    })
    .join(' ');
/** A D.C., D.S., Fine or To Coda acts on the last time through, so an edit that changes which bars
 * are played last takes them to the bar that `to` gives. */
function carryJumps(plan: RepeatPlan, to: (jump: Jump) => number): RepeatPlan {
  if ('error' in plan || !plan.sheet.jumps) return plan;
  const moved: Jump[] = [];
  const jumps = plan.sheet.jumps.map((jump) => {
    const bar = actsLast(jump) ? to(jump) : jump.bar;
    if (bar === jump.bar) return jump;
    const next = { ...jump, bar };
    moved.push(next);
    return next;
  });
  if (!moved.length) return plan;
  const kept = keptJumps({ bars: plan.sheet.bars, jumps });
  return {
    ...plan,
    sheet: { ...plan.sheet, jumps: kept },
    notice: [plan.notice, movedText(moved.filter((jump) => kept?.includes(jump)))]
      .filter(Boolean)
      .join(' '),
  };
}
/** Make the bars an ending of the repeat they are in, or come straight after. Without endings yet,
 * the last bars of a repeat become its first and a copy of them the second, while bars after it
 * become its second and leave as many of its own as the first. With endings, bars after it are one
 * more, and any others move where an ending starts and stops. */
export function makeEnding(sheet: DrumSheet, [from, to]: Range): RepeatPlan {
  const within = sheet.passages?.find((p) => p.start <= from && from <= p.end);
  const passage = within ?? sheet.passages?.find((p) => p.end + 1 === from);
  if (!passage) return { error: LAST_BARS };
  if (overlapping(sheet, [from, to]).some((p) => p !== passage))
    return { error: 'Some of these bars are in another repeat.' };
  const { start, end, plays, endings } = passage;
  const write = (next: Passage): RepeatPlan => ({
    sheet: swapPassage(sheet, passage, next),
    selection: chosen(from, Math.max(from, Math.min(to, next.end))),
  });
  if (!within) {
    if (endings)
      return carryJumps(
        write({
          ...passage,
          end: to,
          plays: plays + 1,
          endings: [...endings, { bar: from, passes: [plays + 1] }],
        }),
        across([endings.at(-1)!.bar, end], [from, to]),
      );
    if (start === end) return { error: 'The repeat needs two bars or more to end differently.' };
    const first = Math.max(start + 1, 2 * from - to - 1);
    return carryJumps(
      write({
        start,
        end: to,
        plays,
        endings: [
          { bar: first, passes: upTo(plays - 1) },
          { bar: from, passes: [plays] },
        ],
      }),
      across([first, end], [from, to]),
    );
  }
  if (from === start) return { error: 'Leave a bar before it that is played every time.' };
  if (!endings)
    return to === end
      ? copyEnding(sheet, passage, from)
      : { error: to > end ? ONE_ENDING : LAST_BARS };
  const [first, last] = [
    endingAt(passage, from),
    Math.max(0, endingAt(passage, Math.min(to, end))),
  ];
  // From the start of an ending, its end moves. From anywhere else, its start does.
  const at = endings[first]?.bar === from ? first : last;
  if (from <= (endings[at - 1]?.bar ?? start) || (at < last && to >= endingEnd(passage, at + 1)))
    return { error: ONE_ENDING };
  const inBody = to < endings[0].bar;
  const close = at === endings.length - 1 && !inBody ? to : end;
  const plan = write({
    ...passage,
    end: close,
    endings: endings.map((e, i) =>
      i === at
        ? { ...e, bar: from }
        : i === at + 1 && !inBody
          ? { ...e, bar: Math.min(to, end) + 1 }
          : e,
    ),
  });
  if ('error' in plan) return plan;
  const now = passageAt(plan.sheet, start)!.endings!;
  const lastBar = now.at(-1)!.bar;
  return carryJumps(plan, (jump) => {
    const { bar } = jump;
    if (bar === end && close > end) return close;
    // One that was played last cannot stay in bars that go to an earlier ending.
    const wasLast = bar < endings[0].bar || bar >= endings.at(-1)!.bar;
    if (!wasLast || bar < now[0].bar || bar >= lastBar) return bar;
    return isReturn(jump) ? close : Math.max(lastBar, bar + close - end);
  });
}
/** Another ending at the close of a repeat, in new bars that start as a copy of the last ones. */
export function copyEnding(sheet: DrumSheet, passage: Passage, from?: number): RepeatPlan {
  const { start, end, endings } = passage;
  const fallback = endings?.at(-1)!.bar ?? end;
  const tailRest = restAt(sheet, fallback);
  const begin = from ?? (tailRest ? tailRest.bar : fallback);
  if (begin <= start)
    return {
      error: tailRest
        ? 'Leave a bar before the rest that is played every time.'
        : 'The repeat needs two bars or more to end differently.',
    };
  const cutRest = restAt(sheet, begin);
  if (cutRest && cutRest.bar < begin) return { error: 'Keep a multi-bar rest inside one ending.' };
  const [first, last] = joinedBars(sheet, begin, end);
  if (first < begin || last > end)
    return { error: 'A rhythm joins these bars. Keep them in one ending.' };
  const pasted = pasteClipboard(sheet, copyBars(sheet, begin, end), {
    mode: 'new-bar',
    barIndex: end,
    beatIndex: 0,
  });
  if ('error' in pasted) return pasted;
  const plays = endings ? passage.plays + 1 : passage.plays;
  const old = pasted.sheet.passages!.find((p) => p.start === start);
  const plan: RepeatPlan = {
    sheet: swapPassage(pasted.sheet, old, {
      start,
      end: pasted.bar,
      plays,
      endings: [
        ...(endings ?? [{ bar: begin, passes: upTo(plays - 1) }]),
        { bar: end + 1, passes: [plays] },
      ],
    }),
    selection: chosen(end + 1, pasted.bar),
    ...(pasted.notice && { notice: pasted.notice }),
  };
  return carryJumps(plan, across([begin, end], [end + 1, pasted.bar]));
}
/** Take an ending away. The last one leaves its bars after the repeat, and takes its time through
 * with it if there are others. Any other joins the next. */
export function dropEnding(sheet: DrumSheet, passage: Passage, index: number): RepeatPlan {
  const { endings, ...plain } = passage;
  const last = index === endings!.length - 1;
  const at = last ? index - 1 : index;
  const gone = endings![at + 1].passes;
  // Adding an ending added a time through, so taking it away takes that back.
  const fewer =
    last && at > 0 && gone.length === 1 && endings![at].passes.includes(passage.plays - 1);
  const passes = fewer
    ? endings![at].passes
    : [...endings![at].passes, ...gone].sort((a, b) => a - b);
  const left = [
    ...endings!.slice(0, at),
    { bar: endings![at].bar, passes },
    ...endings!.slice(at + 2),
  ];
  const end = last ? endings![index].bar - 1 : passage.end;
  const next: Passage = {
    ...plain,
    end,
    plays: passage.plays - +fewer,
    ...(left.length > 1 && { endings: left }),
  };
  const plan = changePassage(sheet, passage, next);
  if ('error' in plan || !next.endings) return plan;
  return { ...plan, selection: chosen(left[at].bar, endingEnd(next, at)) };
}

const barsText = (from: number, to: number) =>
  from === to ? `${from + 1}` : `${from + 1}–${to + 1}`;
/** The bars heard on each time through, such as `1–4 (2×), then 1–3, 5`. */
export function heardBars(sheet: DrumSheet, passage: Passage) {
  const passes: Range[][] = [];
  for (const { bar, pass } of playOrder(
    { bars: sheet.bars.slice(0, passage.end + 1), passages: [passage] },
    passage.start,
  )) {
    const runs = (passes[pass - 1] ??= []);
    const run = runs.at(-1);
    if (run && run[1] === bar - 1) run[1] = bar;
    else runs.push([bar, bar]);
  }
  const heard: { bars: string; times: number }[] = [];
  for (const runs of passes) {
    const bars = runs.map((run) => barsText(...run)).join(', ');
    const last = heard.at(-1);
    if (last?.bars === bars) last.times++;
    else heard.push({ bars, times: 1 });
  }
  return heard.map(({ bars, times }) => bars + (times > 1 ? ` (${times}×)` : '')).join(', then ');
}

// ---- Segno, Coda and the ways back

/** Write a sign, or take it away if it is there already. A score has one of each, and one way
 * back. */
export function toggleJump(sheet: DrumSheet, jump: Jump): RepeatPlan {
  const jumps = sheet.jumps ?? [];
  const same = jumps.some((j) => j.bar === jump.bar && jumpText(j) === jumpText(jump));
  const others = jumps.filter((j) => (isReturn(jump) ? !isReturn(j) : j.kind !== jump.kind));
  const after = { ...sheet, jumps: same ? others : [...others, jump] };
  const back = jumps.find(isReturn);
  const passage = passageAt(sheet, jump.bar);
  const ending = passage ? endingAt(passage, jump.bar) : -1;
  if (actsLast(jump) && !same && ending >= 0 && ending < passage!.endings!.length - 1)
    return { error: `Write ${jumpText(jump)} in the last ending, which is played last.` };
  if (isReturn(jump) && !same && !validJumps(after)) return { error: whatIsMissing(sheet, jump) };
  const next = keptJumps(after);
  return {
    sheet: { ...draftOf(sheet), jumps: next },
    selection: chosen(jump.bar, jump.bar),
    asked: ['jumps'],
    ...(back &&
      !isReturn(jump) &&
      !next?.includes(back) && { notice: `${jumpText(back)} needed that sign, so it went too.` }),
  };
}
function whatIsMissing({ jumps = [] }: DrumSheet, jump: Extract<Jump, { until?: unknown }>) {
  const segno = jumps.find((j) => j.kind === 'segno');
  if (jump.kind === 'dal-segno' && !(segno && segno.bar <= jump.bar))
    return 'D.S. needs a Segno in this bar or before it.';
  return jump.until === 'fine'
    ? 'Write Fine first, in the bars that are played again.'
    : 'Write To Coda first, up to this bar, and Coda after it.';
}
