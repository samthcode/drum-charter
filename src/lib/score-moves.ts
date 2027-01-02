import { sectionBars } from './bar-count';
import {
  DYNAMICS,
  excerpt,
  isSpan,
  joinedBars,
  musicCopy,
  sameScore,
  samePlace,
  samePlaysFrom,
  scoreName,
  type DrumSheet,
  type PlaysFrom,
} from './drums';
import { playOrder } from './drum-form';
import { pluralize } from './format';
import { copySheets, mergeSheetLists, type Section } from './model-core';
import { inPlayOrder, scoreLength, scoresByBar, type HeardBar } from './score-placement';

/**
 * Keeping a section's scores on the bars they play as sections are cut, joined, copied and
 * recounted. Anything that does one of those goes through here.
 */

/** The last bar the schema can store. */
export const LAST_BAR = 9999;

const without = (sheet: DrumSheet) => {
  const next = { ...sheet };
  delete next.playsFrom;
  return next;
};
const startAt = (sheet: DrumSheet, bar: number): DrumSheet => ({
  ...sheet,
  playsFrom: { ...sheet.playsFrom, bar: Math.min(LAST_BAR, Math.max(1, bar)) },
});
/** Move starts later by `bars`. Where that is unknown they cannot be kept, so the scores fall
 * silent rather than play in the wrong bar. */
export const shiftPlaces = (sheets: readonly DrumSheet[], bars: number | null) =>
  sheets.map((sheet) => {
    if (!sheet.playsFrom) return sheet;
    return bars === null ? without(sheet) : startAt(sheet, sheet.playsFrom.bar + bars);
  });

/** The loop still going after so many bars: the one that started last. */
const loopAt = (sheets: readonly DrumSheet[], bars: number) =>
  sheets.reduce<DrumSheet | undefined>(
    (last, sheet) =>
      sheet.playsFrom?.loop &&
      !sheet.playsFrom.muted &&
      sheet.playsFrom.bar <= bars &&
      (!sheet.playsFrom.span || sheet.playsFrom.bar + sheet.playsFrom.span > bars) &&
      sheet.playsFrom.bar >= (last?.playsFrom?.bar ?? 0)
        ? sheet
        : last,
    undefined,
  );

/** The dynamic in force as a bar begins, if one was written before it. A hairpin that leads to
 * nothing written moves it one step. */
function dynamicBefore(sheet: DrumSheet, bar: number) {
  let level = DYNAMICS.indexOf('mf');
  let written = false;
  for (const e of (sheet.expressions ?? [])
    .filter((e) => e.at.bar < bar)
    .toSorted((a, b) => a.at.bar - b.at.bar || a.at.beat - b.at.beat || a.at.tick - b.at.tick)) {
    if (e.kind === 'dynamic') level = DYNAMICS.indexOf(e.value);
    else if (e.kind === 'crescendo') level++;
    else if (e.kind === 'diminuendo') level--;
    else continue;
    level = Math.max(0, Math.min(DYNAMICS.length - 1, level));
    written = true;
  }
  return written ? DYNAMICS[level] : undefined;
}

/**
 * Some of the bars a score plays, counted from 0 in playing order, as a score of their own that
 * sounds the same. Nothing where the music cannot be cut there: a polyrhythm or a hairpin runs
 * across, or a repeat would no longer play the same bars.
 */
function partOf(sheet: DrumSheet, from: number, to: number) {
  const all = playOrder(sheet);
  const played = all.slice(from, to);
  const start = Math.min(...played.map(({ bar }) => bar));
  const last = Math.max(...played.map(({ bar }) => bar));
  const joined = (bar: number) =>
    bar > 0 && bar < sheet.bars.length && joinedBars(sheet, bar - 1, bar - 1)[1] >= bar;
  const spans = (sheet.expressions ?? []).filter(isSpan);
  // One that leads to the first beat is over as the part begins.
  const crossesStart =
    joined(start) ||
    spans.some(
      ({ at, end }) =>
        at.bar < start && (end.bar > start || (end.bar === start && !!(end.beat || end.tick))),
    );
  const crossesEnd = (bar: number) =>
    joined(bar) || spans.some(({ at, end }) => at.bar < bar && end.bar >= bar);
  if (!played.length || crossesStart) return null;
  // The section may end where the music cannot be cut. Whatever follows is never heard.
  for (const end of to < all.length ? [last + 1, sheet.bars.length] : [last + 1]) {
    if (crossesEnd(end)) continue;
    const part = musicCopy(excerpt(sheet, start, end));
    const gone = played[0].pass - 1;
    if (gone && part.passages)
      part.passages = part.passages
        .map((p) => (p.start || p.endings ? p : { ...p, plays: p.plays - gone }))
        .filter((p) => p.plays > 1);
    const order = playOrder(part).map(({ bar }) => bar + start);
    if (order.length < played.length || (to === all.length && order.length > played.length))
      continue;
    if (played.some(({ bar }, i) => bar !== order[i])) continue;
    const dynamic = dynamicBefore(sheet, start);
    if (
      dynamic &&
      !part.expressions?.some((e) => e.kind === 'dynamic' && !e.at.bar && !e.at.beat && !e.at.tick)
    )
      part.expressions = [
        { kind: 'dynamic', at: { bar: 0, beat: 0, tick: 0 }, value: dynamic },
        ...(part.expressions ?? []),
      ];
    const { hidden, scale } = sheet;
    return {
      sheet: { ...part, ...(hidden && { hidden }), ...(scale !== undefined && { scale }) },
      bars: [start + 1, last + 1] as const,
    };
  }
  return null;
}

/** Share out a section's scores where it is cut: those that start later go to the second part. */
export function cutScores(sheets: readonly DrumSheet[], bars: number) {
  const later = (sheet: DrumSheet) => !!sheet.playsFrom && sheet.playsFrom.bar > bars;
  return {
    first: sheets.filter((sheet) => !later(sheet)),
    second: shiftPlaces(sheets.filter(later), -bars),
  };
}

export type ScoreSplit = {
  first: DrumSheet[];
  second: DrumSheet[];
  /** Bars of a score, as written, that the second part was given a copy of. */
  copies: { name: string; bars: readonly [number, number] }[];
  /** Scores that could not be cut there, so the second part does not play what it did. */
  uncut: DrumSheet[];
};

/**
 * Split a section's scores after `bars` so that every bar still plays what it did, given the metre
 * of each. A loop starting a round there carries on as the same linked score. In the middle of
 * one, or of a score played once, the second part gets a copy of the bars it still has to play.
 */
export function splitScores(
  sheets: readonly DrumSheet[],
  bars: number,
  meters: readonly string[],
): ScoreSplit {
  const { first, second } = cutScores(sheets, bars);
  const rest = meters.slice(bars);
  const wanted = scoresByBar(sheets, meters).slice(bars);
  /** Added scores by ID: the score each stands for, and the bar of it that it begins on. */
  const stands = new Map<string, { id: string; index: number }>();
  const add = (made: DrumSheet, sheet: DrumSheet, index: number, playsFrom: PlaysFrom) => {
    stands.set(made.id, { id: sheet.id, index });
    return { ...made, playsFrom };
  };
  const same = (want: HeardBar | null, got: HeardBar | null) => {
    if (!want || !got) return want === got;
    const { id, index } = stands.get(got.sheet.id) ?? { id: got.sheet.id, index: 0 };
    return want.sheet.id === id && want.index === got.index + index && want.fit === got.fit;
  };
  const wrong = (placed: readonly DrumSheet[]) => {
    const heard = scoresByBar(placed, rest);
    return wanted.flatMap((bar, i) => (same(bar, heard[i]) ? [] : [{ bar, got: heard[i], i }]));
  };

  const continued = (sheet: DrumSheet, at: number): PlaysFrom => {
    const { bar, span } = sheet.playsFrom!;
    return { bar: at, loop: true, ...(span && { span: bar + span - bars - at }) };
  };
  const added: DrumSheet[] = [];
  const copies: ScoreSplit['copies'] = [];
  for (let tries = 0; tries <= rest.length; tries++) {
    const [next] = wrong([...added, ...second]);
    if (!next) return { first, second: [...added, ...second], copies, uncut: [] };
    const { bar, i } = next;
    if (!bar || !first.includes(bar.sheet)) break;
    const { sheet, index } = bar;
    if (sheet.playsFrom!.loop && !index) {
      added.push(add(copySheets([sheet])[0], sheet, 0, continued(sheet, i + 1)));
      continue;
    }
    const { span, bar: start } = sheet.playsFrom!;
    const remaining = span ? start + span - bars - i - 1 : rest.length - i;
    const part = partOf(sheet, index, Math.min(scoreLength(sheet), index + remaining));
    if (!part) break;
    added.push(add(part.sheet, sheet, index, { bar: i + 1 }));
    copies.push({ name: scoreName(sheet), bars: part.bars });
  }

  // As near as whole scores can come: the loop starts again, and one played once stops.
  const loop = loopAt(first, bars + 1);
  const plain =
    loop && !second.some((s) => s.playsFrom?.loop && !s.playsFrom.muted && s.playsFrom.bar === 1)
      ? [add(copySheets([loop])[0], loop, 0, continued(loop, 1)), ...second]
      : second;
  const uncut = new Set(
    wrong(plain).flatMap(({ bar }) => (bar && first.includes(bar.sheet) ? [bar.sheet] : [])),
  );
  return { first, second: plain, copies: [], uncut: [...uncut] };
}

/** Whether taking `sheet` out leaves every bar playing the same music, because a score from
 * before the join plays it anyway. */
function carriesOn(
  sheet: DrumSheet,
  joined: readonly DrumSheet[],
  before: readonly DrumSheet[],
  meters: readonly string[],
) {
  const withIt = scoresByBar(joined, meters);
  const left = scoresByBar(
    joined.filter((s) => s !== sheet),
    meters,
  );
  const at = withIt.findIndex((bar) => bar?.sheet === sheet);
  const [mine, other] = [withIt[at], left[at]];
  if (!mine || !other || !before.includes(other.sheet)) return false;
  const offset = other.index - mine.index;
  const alike = withIt.every((bar, i) => {
    const now = left[i];
    if (bar?.sheet !== sheet) return bar?.sheet === now?.sheet && bar?.index === now?.index;
    return now?.sheet === other.sheet && now.index - bar.index === offset && now.fit === bar.fit;
  });
  if (!alike || !!sheet.hidden !== !!other.sheet.hidden || sheet.scale !== other.sheet.scale)
    return false;
  if (sheet.playsFrom!.loop)
    return !offset && sheet.sourceId === other.sheet.sourceId && sameScore(sheet, other.sheet);
  if (sheet.sourceId || offset < 0) return false;
  const part = partOf(other.sheet, offset, offset + scoreLength(sheet));
  return !!part && sameScore(sheet, part.sheet);
}

/**
 * Join the scores of two sections, where the second begins `shift` bars after the first, or silence
 * the second's where that is unknown. What a split copied into the second is taken out again.
 */
export function mergeScores(
  first: readonly DrumSheet[] | undefined,
  second: readonly DrumSheet[] | undefined,
  {
    bars,
    shift = bars,
    meters,
  }: {
    /** The first section's length. A score that starts past it was not heard, and stays so. */
    bars: number | null;
    shift?: number | null;
    /** The metre of every bar once joined, as far as it is known. */
    meters: readonly string[];
  },
) {
  const before = first?.map((sheet) =>
    bars !== null && (sheet.playsFrom?.bar ?? 0) > bars ? without(sheet) : sheet,
  );
  const after = second && shiftPlaces(second, shift);
  let joined = mergeSheetLists(before, after);
  if (joined && before?.length && shift !== null)
    for (const sheet of inPlayOrder(after ?? []))
      if (sheet.playsFrom && carriesOn(sheet, joined, before, meters))
        joined = joined.filter((s) => s !== sheet);
  return joined;
}

/**
 * Move a heading: the lower section's first bars go to the section above it, or the other way
 * round. Scores go with the bars they start in. What starts the lower section, a loop or a score
 * longer than the bars that moved, stays at its start.
 */
export function moveScores(
  upper: readonly DrumSheet[],
  lower: readonly DrumSheet[],
  was: { upper: number; lower: number },
  now: { upper: number; lower: number },
) {
  const grown = now.lower - was.lower;
  const opens = (sheet: DrumSheet, moved: number) =>
    sheet.playsFrom!.loop || scoreLength(sheet) > moved;
  if (grown > 0) {
    const goes = ({ playsFrom }: DrumSheet) =>
      !!playsFrom && playsFrom.bar > now.upper && playsFrom.bar <= was.upper;
    const taken = shiftPlaces(upper.filter(goes), grown - was.upper);
    const looped = taken.some((s) => s.playsFrom!.loop && !s.playsFrom!.muted);
    return {
      upper: upper.filter((s) => !goes(s)),
      lower: [
        ...taken,
        ...lower.map((s) => {
          if (!s.playsFrom) return s;
          const stays = s.playsFrom.bar === 1 && opens(s, grown) && !(s.playsFrom.loop && looped);
          return stays ? s : startAt(s, s.playsFrom.bar + grown);
        }),
      ],
    };
  }
  const gone = -grown;
  const running = loopAt(lower, gone + 1);
  const goes = (sheet: DrumSheet) =>
    !!sheet.playsFrom &&
    sheet.playsFrom.bar <= gone &&
    sheet !== running &&
    !(sheet.playsFrom.bar === 1 && !sheet.playsFrom.loop && opens(sheet, gone));
  // The section above may have no count that grows to hold them.
  const room = now.upper > was.upper;
  return {
    upper: [
      // One left past the end was not heard, and the longer count must not wake it.
      ...upper.map((s) =>
        s.playsFrom && s.playsFrom.bar > was.upper && s.playsFrom.bar <= now.upper
          ? startAt(s, s.playsFrom.bar + now.upper - was.upper)
          : s,
      ),
      ...(room ? shiftPlaces(lower.filter(goes), now.upper - gone) : []),
    ],
    lower: lower.flatMap((s) => {
      if (!s.playsFrom) return [s];
      if (goes(s)) return room ? [] : [without(s)];
      return [startAt(s, s.playsFrom.bar - gone)];
    }),
  };
}

/** A score's place in a section of another length. One that finishes with the first section
 * finishes with the other, unless it is a part that starts it. */
export function carryPlace(
  sheet: DrumSheet,
  from: number | null,
  to: number | null,
): PlaysFrom | undefined {
  const { playsFrom } = sheet;
  if (!playsFrom || playsFrom.loop || !from || !to || from === to) return playsFrom;
  const length = scoreLength(sheet);
  if (playsFrom.bar + length - 1 !== from || (playsFrom.bar === 1 && length > 1)) return playsFrom;
  return { ...playsFrom, bar: Math.max(1, to - length + 1) };
}

/** Follow an automatic count that has changed from `was`. */
export function followCount(section: Section, was: number | null) {
  const now = sectionBars(section);
  if (now === was) return;
  section.sheets = section.sheets?.map((sheet) => {
    const playsFrom = carryPlace(sheet, was, now);
    return playsFrom === sheet.playsFrom ? sheet : { ...sheet, playsFrom };
  });
  if (!section.sheets) delete section.sheets;
}

export { samePlace };

/** Where a score was last put, by the drummer or by what the form opened with, and the count its
 * section showed then. */
export type Began = { bars: number | null; place: PlaysFrom | undefined };
/** What an open form's count has done to its scores: the count it last showed, and for each score
 * where it began and where that count has it now. */
export type Carried = {
  bars: number | null;
  automatic: boolean;
  scores: Readonly<Record<string, Began & { now: PlaysFrom | undefined }>>;
};

/**
 * Bring an open form's scores up to the count it now shows, or null if they already are. An
 * automatic count takes a fill at the end along, always from where it began, so that changing the
 * timing back puts it back. A typed count leaves scores alone, unless it is the one they began at,
 * and only a score placed while it shows begins at it.
 */
export function carryDraft(
  sheets: readonly DrumSheet[],
  carried: Carried,
  bars: number | null,
  automatic: boolean,
): { sheets: DrumSheet[]; carried: Carried } | null {
  const follows = (sheet: DrumSheet) => {
    const last = carried.scores[sheet.id];
    return last && samePlace(last.now, sheet.playsFrom) ? last : null;
  };
  if (
    bars === carried.bars &&
    automatic === carried.automatic &&
    sheets.every(
      (s) => carried.scores[s.id] && samePlaysFrom(carried.scores[s.id].now, s.playsFrom),
    )
  )
    return null;
  const scores = { ...carried.scores };
  const next = sheets.map((sheet) => {
    // One new to the form, or placed by hand since, begins at the count that was showing.
    const { bars: from, place: original } = follows(sheet) ?? {
      bars: carried.bars,
      place: sheet.playsFrom,
    };
    const place =
      original && original.muted !== sheet.playsFrom?.muted
        ? { ...original, muted: sheet.playsFrom?.muted }
        : original;
    let now = sheet.playsFrom;
    if (bars && bars === from) now = place;
    else if (bars && automatic) now = carryPlace({ ...sheet, playsFrom: place }, from, bars);
    scores[sheet.id] = { bars: from, place, now };
    return samePlace(now, sheet.playsFrom) ? sheet : { ...sheet, playsFrom: now };
  });
  return { sheets: next, carried: { bars, automatic, scores } };
}

type Places = ReadonlyMap<string, 'inside' | 'past'>;
const placeIn = (sheet: DrumSheet, bars: number | null) =>
  sheet.playsFrom && (bars !== null && sheet.playsFrom.bar > bars ? 'past' : 'inside');
/** Where every score plays before an edit, for `silencedNote` to look back on. */
export const scorePlaces = (sections: readonly Section[]): Places =>
  new Map(
    sections.flatMap((section) =>
      section.cue
        ? []
        : (section.sheets ?? []).flatMap((sheet) => {
            const place = placeIn(sheet, sectionBars(section));
            return place ? [[sheet.id, place] as const] : [];
          }),
    ),
  );

/** What an edit has kept from playing, in words, or nothing. `given` are sections that were just
 * given a score, which may start past their end. */
export function silencedNote(
  before: Places,
  sections: readonly Section[],
  { except, given = [] }: { except?: string; given?: readonly string[] } = {},
) {
  let [lost, past] = [0, 0];
  let counted = true;
  for (const section of sections) {
    if (section.cue || section.id === except) continue;
    const bars = sectionBars(section);
    for (const sheet of section.sheets ?? []) {
      const was = before.get(sheet.id);
      const now = placeIn(sheet, bars);
      if (was === 'inside' && !now) {
        lost++;
        if (bars === null) counted = false;
      }
      if (now === 'past' && (was === 'inside' || (!was && given.includes(section.id)))) past++;
    }
  }
  return [
    lost &&
      `${pluralize(lost, 'score')} no longer ${lost > 1 ? 'play' : 'plays'}, with no ${counted ? 'bars' : 'bar count'} to place ${lost > 1 ? 'them' : 'it'}`,
    past &&
      (past > 1
        ? `${past} scores now start past the end of their sections, so they won’t play`
        : '1 score now starts past the end of its section, so it won’t play'),
  ]
    .filter(Boolean)
    .join('. ');
}

/** What became of scores that a split fell in the middle of, in words, or nothing. */
export function splitNote({ copies, uncut }: ScoreSplit, second: string) {
  const [copy] = copies;
  if (copies.length > 1) return `${second} has its own copies of the bars it still plays`;
  if (copy) {
    const [from, to] = copy.bars;
    return `${second} has its own copy of ${from === to ? `bar ${from}` : `bars ${from}–${to}`} of “${copy.name}”`;
  }
  return uncut
    .map(
      (sheet) =>
        `“${scoreName(sheet)}” can’t be cut there, so it ${sheet.playsFrom!.loop ? `starts again in ${second}` : 'stops at the split'}`,
    )
    .join('. ');
}
