import { barMeter, sameScore, scoreName, type DrumSheet, type PlaysFrom } from './drums';
import { playOrder } from './drum-form';
import { signatureOf } from './drum-metres';
import { copySheets, mergeSheetLists } from './model-core';
import { isCompound } from './tempo-unit';

/**
 * Where a section's scores play. The rule when two overlap: the one that starts later plays, a
 * score played once going ahead of a loop from the same bar. When it ends, the loop it
 * interrupted carries on, as if it had been playing all along.
 */

/** Bars a score lasts, with its repeats and jumps played out. */
export const scoreLength = (sheet: DrumSheet) => playOrder(sheet).length;

type Place = PlaysFrom & {
  sheet: DrumSheet;
  length: number;
  /** The bar after its last. */ end: number;
};
const placeOf = (sheet: DrumSheet): Place | null => {
  if (!sheet.playsFrom) return null;
  const { bar, loop } = sheet.playsFrom;
  const length = scoreLength(sheet);
  return { sheet, bar, loop, length, end: loop ? Infinity : bar + length };
};
const placesOf = (sheets: readonly DrumSheet[]) => sheets.flatMap((sheet) => placeOf(sheet) ?? []);

/** Scores by the bar they play from, then those that stay silent, each group in its own order. */
export function inPlayOrder<T extends readonly DrumSheet[] | undefined>(sheets: T): T {
  if (!sheets?.some((s) => s.playsFrom)) return sheets;
  const key = ({ playsFrom }: DrumSheet) =>
    playsFrom ? playsFrom.bar * 2 + Number(!!playsFrom.loop) : Infinity;
  return sheets.toSorted((a, b) => (key(a) === key(b) ? 0 : key(a) - key(b))) as unknown as T;
}

const parts = (meter: string) => meter.split('/').map((n) => parseInt(n, 10));
export const quartersIn = (meter: string) => {
  const [top, bottom] = parts(meter);
  return (top * 4) / bottom;
};
/** Whether a bar of a score can be played in a bar of the chart: whole, or cut short in a
 * shorter bar of the same beat. */
export function fitsBar(score: string, chart: string): 'whole' | 'cut' | null {
  if (isCompound(score) !== isCompound(chart)) return null;
  const spare = quartersIn(score) - quartersIn(chart);
  if (Math.abs(spare) < 1e-6) return 'whole';
  return spare > 0 && parts(score)[1] === parts(chart)[1] ? 'cut' : null;
}

/** What a bar of the section plays: `index` is the bar of the score, in playing order. */
export type HeardBar = { sheet: DrumSheet; index: number; fit: 'whole' | 'cut' };

/** The score heard in each bar of a section, given the metre of every bar. A loop starts again
 * from its first bar when the section returns to the metre the loop began in. */
export function scoresByBar(
  sheets: readonly DrumSheet[],
  meters: readonly string[],
): (HeardBar | null)[] {
  const places = placesOf(sheets).map((place) => {
    const order = playOrder(place.sheet).map(({ bar }) => signatureOf(barMeter(place.sheet, bar)));
    return { ...place, order, from: place.bar, mixed: new Set(order).size > 1 };
  });
  return meters.map((meter, i) => {
    const bar = i + 1;
    let heard: HeardBar | null = null;
    let top: Place | null = null;
    for (const place of places) {
      if (bar < place.bar || bar >= place.end) continue;
      const home = meters[place.bar - 1];
      if (
        place.loop &&
        !place.mixed &&
        i > place.bar - 1 &&
        meter === home &&
        meters[i - 1] !== home
      )
        place.from = bar;
      const index = (bar - place.from) % place.length;
      const fit = fitsBar(place.order[index], meter);
      if (!fit) continue;
      if (top && (place.bar < top.bar || (place.bar === top.bar && place.loop && !top.loop)))
        continue;
      top = place;
      heard = { sheet: place.sheet, index, fit };
    }
    return heard;
  });
}

/** Where a score starts when it is first set to play: a loop from the top, or halfway in if
 * there already is one, and a score played once at the end of whatever else plays. */
export function firstPlace(
  sheet: DrumSheet,
  others: readonly DrumSheet[],
  bars: number | null,
  loop: boolean,
): PlaysFrom {
  const taken = loop
    ? others.some((s) => s.playsFrom?.loop && s.playsFrom.bar === 1)
    : others.some((s) => s.playsFrom);
  const bar = !taken || !bars ? 1 : loop ? Math.floor(bars / 2) + 1 : bars - scoreLength(sheet) + 1;
  return { bar: Math.max(1, bar), ...(loop && { loop }) };
}

/** `5–8`, `4, 8`: bars in order, with runs joined. */
function barRuns(bars: readonly number[]) {
  const runs: [number, number][] = [];
  for (const bar of bars) {
    const last = runs.at(-1);
    if (last?.[1] === bar - 1) last[1] = bar;
    else runs.push([bar, bar]);
  }
  return runs.map(([a, b]) => (a === b ? `${a}` : `${a}–${b}`)).join(', ');
}
const barsText = (bars: readonly number[]) =>
  `${bars.length > 1 ? 'bars' : 'bar'} ${barRuns(bars)}`;

/** When a score plays: `From bar 5`, `Bar 8`, `Bars 7–8`. Nothing for a silent one. */
export function playsText(sheet: DrumSheet): string | undefined {
  const place = placeOf(sheet);
  if (!place) return undefined;
  const { bar, loop, length } = place;
  if (loop) return `From bar ${bar}`;
  return length > 1 ? `Bars ${bar}–${bar + length - 1}` : `Bar ${bar}`;
}
/** The same for reading a chart, where one loop through the whole section needs no words. */
export function chartPlaysText(sheet: DrumSheet, sheets: readonly DrumSheet[]) {
  const { playsFrom } = sheet;
  const whole = playsFrom?.loop && playsFrom.bar === 1;
  if (whole && sheets.every((s) => s === sheet || !s.playsFrom)) return undefined;
  return playsText(sheet);
}

/** Anything that keeps a placed score from being heard as written. `trouble` means it is not
 * heard at all. */
export function placeNote(
  sheet: DrumSheet,
  sheets: readonly DrumSheet[],
  meters: readonly string[] | null,
): { text: string; trouble?: boolean } | null {
  const place = placeOf(sheet);
  if (!place) return null;
  if (!meters) return { text: 'Add a bar count to see where this falls in the section.' };
  const total = meters.length;
  if (place.bar > total)
    return {
      text: `Not heard: this section ends at bar ${total}.`,
      trouble: true,
    };
  const by = scoresByBar(sheets, meters);
  const all = Array.from({ length: total }, (_, i) => i + 1);
  const own = all.filter((bar) => by[bar - 1]?.sheet === sheet);
  const range = all.filter((bar) => bar >= place.bar && bar < place.end);
  const metres = (bars: number[]) => [...new Set(bars.map((bar) => meters[bar - 1]))].join(' and ');
  const silent = range.filter((bar) => !by[bar - 1]);
  if (!own.length) {
    if (silent.length)
      return {
        text: `Not heard: ${barsText(silent)} ${silent.length > 1 ? 'are' : 'is'} in ${metres(silent)}.`,
        trouble: true,
      };
    const over = by[place.bar - 1]!.sheet;
    return { text: `Not heard: ${scoreName(over)} plays over it.`, trouble: true };
  }
  if (silent.length) return { text: `Silent in ${barsText(silent)}, in ${metres(silent)}.` };
  const cut = own.filter((bar) => by[bar - 1]!.fit === 'cut');
  if (cut.length) return { text: `Cut short in ${barsText(cut)}, in ${metres(cut)}.` };
  if (!place.loop && place.end - 1 > total)
    return { text: `Cut off when the section ends at bar ${total}.` };
  return null;
}

const without = (sheet: DrumSheet) => {
  const next = { ...sheet };
  delete next.playsFrom;
  return next;
};
/** Move starts later by `bars`. Where that is unknown they cannot be kept, so the scores fall
 * silent rather than play in the wrong bar. */
export const shiftPlaces = (sheets: readonly DrumSheet[], bars: number | null) =>
  sheets.map((sheet) => {
    if (!sheet.playsFrom) return sheet;
    if (bars === null) return without(sheet);
    return { ...sheet, playsFrom: { ...sheet.playsFrom, bar: sheet.playsFrom.bar + bars } };
  });

/** The loop still going when a section reaches its end. */
const lastLoop = (sheets: readonly DrumSheet[]) =>
  sheets.reduce<DrumSheet | undefined>(
    (last, sheet) =>
      sheet.playsFrom?.loop && sheet.playsFrom.bar >= (last?.playsFrom?.bar ?? 0) ? sheet : last,
    undefined,
  );

/** Share out a section's scores as it is split after `bars`. Those that start later go to the
 * second part. With `keepLoop`, a loop still going there is copied into it, so the same bars sound
 * the same. */
export function splitScores(sheets: readonly DrumSheet[], bars: number, keepLoop = true) {
  const later = (sheet: DrumSheet) => !!sheet.playsFrom && sheet.playsFrom.bar > bars;
  const first = sheets.filter((sheet) => !later(sheet));
  const second = shiftPlaces(sheets.filter(later), -bars);
  const loop = keepLoop && lastLoop(first);
  if (loop && !second.some((s) => s.playsFrom?.loop && s.playsFrom.bar === 1))
    second.unshift({ ...copySheets([loop])[0], playsFrom: { bar: 1, loop: true } });
  return { first, second };
}

/** Join the scores of two sections, the first `bars` long. A loop that both have, and that would
 * carry on through the join, is kept once. */
export function mergeScores(
  first: readonly DrumSheet[] | undefined,
  second: readonly DrumSheet[] | undefined,
  bars: number | null,
) {
  const loop = bars !== null && lastLoop(first ?? []);
  const carriesOn = (sheet: DrumSheet) =>
    !!loop &&
    !!sheet.playsFrom?.loop &&
    sheet.playsFrom.bar === 1 &&
    (bars! + 1 - loop.playsFrom!.bar) % scoreLength(loop) === 0 &&
    sheet.sourceId === loop.sourceId &&
    !!sheet.hidden === !!loop.hidden &&
    sheet.scale === loop.scale &&
    sameScore(sheet, loop);
  return mergeSheetLists(
    first,
    second &&
      shiftPlaces(
        second.filter((sheet) => !carriesOn(sheet)),
        bars,
      ),
  );
}

/** A score's place carried into another section. One that finishes with this section finishes
 * with the other, however long that is. */
export function carryPlace(
  sheet: DrumSheet,
  from: number | null,
  to: number | null,
): PlaysFrom | undefined {
  const { playsFrom } = sheet;
  if (!playsFrom || playsFrom.loop || !from || !to) return playsFrom;
  const length = scoreLength(sheet);
  return playsFrom.bar + length - 1 === from ? { bar: Math.max(1, to - length + 1) } : playsFrom;
}
