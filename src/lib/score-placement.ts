import { barMeter, scoreName, type DrumSheet, type PlaysFrom } from './drums';
import { playOrder } from './drum-form';
import { signatureOf } from './drum-metres';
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
  const { bar, loop, span } = sheet.playsFrom;
  const length = scoreLength(sheet);
  return { sheet, bar, loop, length, end: bar + (loop ? (span ?? Infinity) : length) };
};
const placesOf = (sheets: readonly DrumSheet[]) =>
  sheets.flatMap((sheet) => (sheet.playsFrom?.muted ? [] : (placeOf(sheet) ?? [])));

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

/**
 * Default placement for a score newly added to a section: play once from bar 1 when its length
 * matches the section, loop from bar 1 when the section is a multiple of it, and leave it silent
 * otherwise — or whenever another score is already placed or the first bar does not fit.
 */
export function defaultPlace(
  sheet: DrumSheet,
  others: readonly DrumSheet[],
  meters: readonly string[] | null | undefined,
): PlaysFrom | undefined {
  if (!meters?.length || others.some((s) => s.playsFrom)) return undefined;
  const length = scoreLength(sheet);
  const bars = meters.length;
  const playsFrom: PlaysFrom | undefined =
    length === bars ? { bar: 1 } : bars % length === 0 ? { bar: 1, loop: true } : undefined;
  if (!playsFrom) return undefined;
  return scoresByBar([{ ...sheet, playsFrom }], meters)[0] ? playsFrom : undefined;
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

/** When a score plays: `From bar 5`, `Bar 8`, `Bars 7–8`. Nothing for a silent one. In a section
 * of so many `bars` it stops at the last of them. */
export function playsText(sheet: DrumSheet, bars?: number | null): string | undefined {
  const place = placeOf(sheet);
  if (!place) return undefined;
  const { bar, loop, end } = place;
  if (loop && !Number.isFinite(end)) return `From bar ${bar}`;
  const last = bars && bar <= bars ? Math.min(end - 1, bars) : end - 1;
  return last > bar ? `Bars ${bar}–${last}` : `Bar ${bar}`;
}
/** The same for reading a chart, where one loop through the whole section needs no words. */
export function chartPlaysText(
  sheet: DrumSheet,
  sheets: readonly DrumSheet[],
  bars?: number | null,
) {
  const { playsFrom } = sheet;
  const whole = playsFrom?.loop && !playsFrom.span && playsFrom.bar === 1;
  if (whole && sheets.every((s) => s === sheet || !s.playsFrom)) return undefined;
  return playsText(sheet, bars);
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
  if (sheet.playsFrom?.muted) return { text: 'Muted in chart playback.' };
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
