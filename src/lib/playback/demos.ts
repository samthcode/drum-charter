import { beatLengths, newDrumSheet, type Drum, type DrumBeat, type DrumHit } from '../drums';
import type { DrumMeter, DrumSheet } from '../drums';

/** One letter for each step of a bar: how a drum is struck there, or a dot for nothing. */
const STROKES: Record<string, Partial<DrumHit>> = {
  x: {},
  X: { mark: 'accent' },
  g: { mark: 'ghost' },
  f: { stroke: 'flam' },
  d: { stroke: 'drag' },
  c: { technique: 'cross-stick' },
};
export type Pattern = Partial<Record<Drum, string>>;

/** Write out bars from step patterns, each spread evenly over the bar. */
export function writeBars(meter: DrumMeter, bars: readonly Pattern[]): DrumSheet {
  const lengths = beatLengths(meter);
  return {
    ...newDrumSheet(meter),
    bars: bars.map((bar) =>
      lengths.map((length, beat): DrumBeat => {
        let division = 1;
        const hits = Object.entries(bar).flatMap(([drum, steps]) => {
          const each = steps.replaceAll(' ', '');
          const per = each.length / lengths.length;
          division = Math.max(division, per);
          return [...each.slice(beat * per, (beat + 1) * per)].flatMap((step, i): DrumHit[] =>
            step === '.'
              ? []
              : [{ tick: Math.round((i * length) / per), drum: drum as Drum, ...STROKES[step] }],
          );
        });
        return { division, hits };
      }),
    ),
  };
}

export type Demo = { id: string; name: string; tempo: number; sheet: DrumSheet };
/** Short original grooves for hearing a kit in Settings. */
export const DEMOS: readonly Demo[] = [
  {
    id: 'rock',
    name: 'Rock',
    tempo: 104,
    sheet: writeBars('4/4', [
      {
        crash: 'x... .... .... ....',
        hat: '..x. X.x. X.x. X.x.',
        snare: '.... X..g .g.. X...',
        kick: 'x..x .... x.x. ...x',
      },
      {
        hat: 'X.x. X.x. X.x. X...',
        open: '.... .... .... ..x.',
        snare: '.... X..g .g.. X..g',
        kick: 'x..x ..x. x... ..x.',
      },
    ]),
  },
  {
    id: 'swing',
    name: 'Swing',
    tempo: 132,
    sheet: {
      ...writeBars('4/4', [
        { ride: 'x. Xx x. Xx', pedal: '.. x. .. x.', snare: '.g .. .g ..', kick: 'x. .. .. .x' },
        { ride: 'x. Xx x. Xx', pedal: '.. x. .. x.', snare: '.. .c .. .g', kick: '.. .x x. ..' },
      ]),
      expressions: [{ at: { bar: 0, beat: 0, tick: 0 }, kind: 'feel', value: 'swing-8' }],
    },
  },
  {
    id: 'fill',
    name: 'Fill',
    tempo: 112,
    sheet: {
      ...writeBars('4/4', [
        {
          snare: 'Xggx .... .... ....',
          high: '.... Xxxx .... ....',
          mid: '.... .... Xxxx ....',
          floor: '.... .... .... Xxxx',
          kick: 'x... x... x... x...',
        },
        { crash: 'x...', crash2: '..x.', kick: 'x...', snare: '.f..' },
      ]),
      expressions: [
        { kind: 'crescendo', at: { bar: 0, beat: 0, tick: 0 }, end: { bar: 1, beat: 0, tick: 0 } },
        {
          kind: 'swell',
          drum: 'crash2',
          at: { bar: 1, beat: 2, tick: 0 },
          end: { bar: 1, beat: 3, tick: 36 },
        },
      ],
    },
  },
];
