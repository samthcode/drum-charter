import type { Drum, DrumBeat, DrumHit } from '../drums';

/*
 * Bars of drum music as text, for share links.
 *
 *   bars   0ac24a,0ab24a,…|=|…     beats split by `,` and bars by `|`; `=` repeats the bar before
 *   beat   0ac24aA/4+2+2           hits, then the grid where it is not the last beat's, then the
 *                                  grids of a split beat
 *   hits   24aA                    a tick, then each drum struck on it with its letters
 *
 * Every letter is written into links people keep, so none of them may ever change meaning.
 */

const DRUM: Record<Drum, string> = {
  kick: 'a',
  snare: 'b',
  hat: 'c',
  open: 'd',
  pedal: 'e',
  high: 'f',
  mid: 'g',
  floor: 'h',
  ride: 'i',
  crash2: 'j',
  china: 'k',
  splash: 'l',
  floor2: 'm',
  kick2: 'n',
  bell: 'o',
  cowbell: 'p',
  crash: 'q',
};
const MARK: Record<NonNullable<DrumHit['mark']>, string> = {
  accent: 'A',
  ghost: 'G',
  marcato: 'M',
  flam: 'F',
};
const STROKE: Record<NonNullable<DrumHit['stroke']>, string> = { flam: 'T', drag: 'D', buzz: 'B' };
const HAND: Record<NonNullable<DrumHit['hand']>, string> = { L: 'L', R: 'R' };
const TECHNIQUE: Record<NonNullable<DrumHit['technique']>, string> = {
  'cross-stick': 'X',
  rimshot: 'I',
  'half-open': 'H',
  bark: 'K',
  choke: 'C',
  splash: 'S',
};
/** Comes before the letter of the drum that a grace note is played on. */
const GRACE = 'Z';

const invert = <V extends string>(codes: Record<V, string>) =>
  new Map(Object.entries(codes).map(([value, code]) => [code as string, value as V]));
const DRUM_AT = invert(DRUM);
const MARK_AT = invert(MARK);
const STROKE_AT = invert(STROKE);
const HAND_AT = invert(HAND);
const TECHNIQUE_AT = invert(TECHNIQUE);

export function writeHits(hits: readonly DrumHit[]): string {
  let tick: number | null = null;
  let text = '';
  for (const hit of hits) {
    if (hit.tick !== tick) text += tick = hit.tick;
    text += DRUM[hit.drum];
    if (hit.mark) text += MARK[hit.mark];
    if (hit.stroke) text += STROKE[hit.stroke];
    if (hit.hand) text += HAND[hit.hand];
    if (hit.technique) text += TECHNIQUE[hit.technique];
    if (hit.graceFrom) text += GRACE + DRUM[hit.graceFrom];
  }
  return text;
}

const damaged = () => new Error('Damaged score.');

/** Matches DrumSheetSchema: 8 beats per bar, 18 steps × 17 drums per beat, 3 split parts. */
export const MAX_BEATS_PER_BAR = 8;
export const MAX_HITS_PER_BEAT = 18 * 17;
const MAX_SPLIT_CELLS = 3;

export function readHits(text: string, maxHits = MAX_HITS_PER_BEAT): DrumHit[] {
  const hits: DrumHit[] = [];
  const pattern = /(\d{0,2})([a-q])([A-Y]*)(?:Z([a-q]))?/y;
  let tick: number | null = null;
  while (pattern.lastIndex < text.length) {
    if (hits.length >= maxHits) throw damaged();
    const match = pattern.exec(text);
    if (!match) throw damaged();
    if (match[1]) tick = Number(match[1]);
    if (tick === null) throw damaged();
    const hit: DrumHit = { tick, drum: DRUM_AT.get(match[2])! };
    for (const letter of match[3]) {
      const mark = MARK_AT.get(letter);
      const stroke = STROKE_AT.get(letter);
      const hand = HAND_AT.get(letter);
      const technique = TECHNIQUE_AT.get(letter);
      if (mark) hit.mark = mark;
      else if (stroke) hit.stroke = stroke;
      else if (hand) hit.hand = hand;
      else if (technique) hit.technique = technique;
      else throw damaged();
    }
    if (match[4]) hit.graceFrom = DRUM_AT.get(match[4])!;
    hits.push(hit);
  }
  return hits;
}

/** The grid a bar starts on, so that a bar of eighths names none. */
const FIRST_DIVISION = 2;

export function writeBars(bars: readonly (readonly DrumBeat[])[]): string {
  let previous: string | null = null;
  return bars
    .map((beats) => {
      let division = FIRST_DIVISION;
      const bar = beats
        .map((beat) => {
          let text = writeHits(beat.hits);
          if (beat.division !== division || beat.split) {
            text += `/${beat.division}${(beat.split ?? []).map((cell) => `+${cell.division}`).join('')}`;
            division = beat.division;
          }
          return text;
        })
        .join(',');
      if (bar === previous) return '=';
      previous = bar;
      return bar;
    })
    .join('|');
}

/** `bars` and `hits` caps apply before cloning so repeated `=` bars cannot blow up memory. */
export function readBars(
  text: string,
  limits: { bars: number; hits: number },
): { bars: DrumBeat[][]; hits: number } {
  const rawBars = text.split('|');
  if (!rawBars.length || rawBars.length > limits.bars) throw damaged();
  let previous: DrumBeat[] | null = null;
  let previousHits = 0;
  let totalHits = 0;
  const bars = rawBars.map((bar) => {
    if (bar === '=') {
      if (!previous) throw damaged();
      totalHits += previousHits;
      if (totalHits > limits.hits) throw damaged();
      return structuredClone(previous);
    }
    let division = FIRST_DIVISION;
    const rawBeats = bar.split(',');
    if (!rawBeats.length || rawBeats.length > MAX_BEATS_PER_BAR) throw damaged();
    let barHits = 0;
    previous = rawBeats.map((beat) => {
      const match = /^([^/]*)(?:\/(\d{1,2})((?:\+\d)*))?$/.exec(beat);
      if (!match) throw damaged();
      if (match[2]) division = Number(match[2]);
      const splitParts = match[3] ? match[3].slice(1).split('+') : null;
      if (splitParts && splitParts.length > MAX_SPLIT_CELLS) throw damaged();
      const hits = readHits(match[1], Math.min(MAX_HITS_PER_BEAT, limits.hits - totalHits));
      barHits += hits.length;
      totalHits += hits.length;
      if (totalHits > limits.hits) throw damaged();
      return {
        division,
        hits,
        ...(splitParts && {
          split: splitParts.map((cell) => ({ division: Number(cell) })),
        }),
      };
    });
    previousHits = barHits;
    return previous;
  });
  return { bars, hits: totalHits };
}
