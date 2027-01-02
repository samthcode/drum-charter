import { z } from 'zod';
import {
  beatLengths,
  divisions,
  DRUMS,
  fitsBeat,
  slot,
  hasGrace,
  isFoot,
  graceSources,
  isCymbal,
  DYNAMICS,
  signSize,
  linkable,
  canRest,
  MULTI_BAR_REST_MIN,
  MULTI_BAR_REST_MAX,
  barsKey,
  distinctHits,
  polyrhythmsFit,
  validPolyrhythm,
  POLYRHYTHM_STEPS,
  conflicts,
  validExpression,
  MARKS,
  barMeter,
  FEELS,
  isMeter,
  TEMPO_RANGE,
  TEMPO_UNITS,
  TEXT_MAX,
  TEXT_PATTERN,
  validEndings,
  validJumps,
  type DrumMeter,
  type TempoUnit,
  PART_DIVISIONS,
  PART_LENGTH,
  SCORE_NAME_MAX,
  SHEET_MUSIC_SCALE_MAX,
  SHEET_MUSIC_SCALE_MIN,
} from './drums';

const index = z.int().nonnegative();
const beatIndex = index.max(7);
const point = z.object({ bar: index, beat: beatIndex, tick: index.max(71) });
const meter = z.custom<DrumMeter>(isMeter, 'Unknown time signature.');
const expression = z.discriminatedUnion('kind', [
  z.object({ at: point, kind: z.literal('dynamic'), value: z.enum(DYNAMICS) }),
  z.object({ at: point, kind: z.enum(['crescendo', 'diminuendo']), end: point }),
  z.object({ at: point, kind: z.literal('swell'), end: point, drum: z.enum(DRUMS) }),
  z.object({
    at: point,
    kind: z.literal('text'),
    text: z.string().trim().min(1).max(TEXT_MAX).regex(TEXT_PATTERN),
    below: z.boolean().optional(),
  }),
  z.object({ at: point, kind: z.literal('feel'), value: z.enum(FEELS) }),
  z.object({
    at: point,
    kind: z.literal('tempo'),
    bpm: z.int().min(TEMPO_RANGE[0]).max(TEMPO_RANGE[1]),
    unit: z.enum(Object.keys(TEMPO_UNITS) as TempoUnit[]),
  }),
  z.object({ at: point, kind: z.enum(['rit', 'accel']), end: point }),
  z.object({ at: point, kind: z.enum(['a-tempo', 'fermata']) }),
]);
const until = z.enum(['fine', 'coda']).optional();
const jump = z.discriminatedUnion('kind', [
  z.object({ bar: index, kind: z.enum(['segno', 'coda', 'to-coda', 'fine']) }),
  z.object({ bar: index, kind: z.enum(['da-capo', 'dal-segno']), until }),
]);
const hit = z
  .object({
    tick: z.int().min(0).max(71),
    drum: z.enum(DRUMS),
    mark: z.enum(MARKS).optional(),
    stroke: z.enum(['flam', 'drag', 'buzz']).optional(),
    graceFrom: z.enum(DRUMS).optional(),
    hand: z.enum(['L', 'R']).optional(),
    technique: z
      .enum(['cross-stick', 'rimshot', 'bark', 'half-open', 'choke', 'splash'])
      .optional(),
  })
  .refine((h) => {
    if (h.hand && isFoot(h.drum)) return false;
    if (
      h.stroke &&
      (h.mark === 'flam' ||
        (h.stroke === 'buzz' ? h.drum !== 'snare' : h.stroke === 'drag' && isFoot(h.drum)))
    )
      return false;
    if (h.graceFrom && (!hasGrace(h) || !graceSources.includes(h.graceFrom))) return false;
    switch (h.technique) {
      case 'bark':
      case 'half-open':
        return slot(h.drum) === 'hat';
      case 'cross-stick':
      case 'rimshot':
        return h.drum === 'snare' && h.stroke !== 'buzz';
      case 'choke':
        return isCymbal(h.drum);
      case 'splash':
        return h.drum === 'pedal';
      default:
        return true;
    }
  });
const beat = z.object({
  division: z.int().min(1).max(12),
  // Three eighths of 32nd sextuplets give a compound beat at most 18 steps.
  hits: z.array(hit).max(18 * DRUMS.length),
  split: z
    .array(z.object({ division: z.int().min(1).max(6) }))
    .max(3)
    .optional(),
});

export const ScoreFolderSchema = z.string().trim().min(1).max(80);

const scoreId = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[\w-]+$/);

export const DrumSheetSchema = z
  .object({
    revision: z.literal(1),
    id: scoreId,
    sourceId: scoreId.optional(),
    name: z.string().trim().max(SCORE_NAME_MAX).optional(),
    recovery: z
      .object({
        batch: scoreId,
        index: z.int().nonnegative(),
        sourceId: scoreId,
      })
      .optional(),
    meter,
    meters: z.array(meter).optional(),
    folder: ScoreFolderSchema.optional(),
    hidden: z.boolean().optional(),
    scale: z.int().min(SHEET_MUSIC_SCALE_MIN).max(SHEET_MUSIC_SCALE_MAX).optional(),
    playsFrom: z
      .object({
        bar: z.int().min(1).max(9999),
        loop: z.boolean().optional(),
        span: z.int().min(1).max(9999).optional(),
        muted: z.boolean().optional(),
      })
      .optional(),
    signs: z.array(z.object({ bar: index, kind: z.enum(['one', 'two', 'written']) })).optional(),
    rests: z
      .array(
        z.object({
          bar: index,
          bars: z.int().min(MULTI_BAR_REST_MIN).max(MULTI_BAR_REST_MAX),
        }),
      )
      .optional(),
    passages: z
      .array(
        z.object({
          start: index,
          end: index,
          plays: z.int().min(2).max(999),
          endings: z
            .array(z.object({ bar: index, passes: z.array(z.int().min(1).max(999)).min(1) }))
            .optional(),
        }),
      )
      .optional(),
    jumps: z.array(jump).optional(),
    expressions: z.array(expression).optional(),
    polyrhythms: z
      .array(
        z.object({
          bar: index,
          beat: beatIndex,
          beats: z.int().min(1).max(32),
          steps: z.int().min(POLYRHYTHM_STEPS[0]).max(POLYRHYTHM_STEPS[1]),
          hits: z.array(hit).max(POLYRHYTHM_STEPS[1] * DRUMS.length),
        }),
      )
      .optional(),
    bars: z.array(z.array(beat).min(1).max(8)).min(1),
  })
  .refine((sheet) => {
    if (
      sheet.meters &&
      (sheet.meters.length !== sheet.bars.length || sheet.meters[0] !== sheet.meter)
    )
      return false;
    return sheet.bars.every((bar, index) => {
      const lengths = beatLengths(barMeter(sheet, index));
      return (
        bar.length === lengths.length &&
        bar.every((item, i) => {
          const { division, hits, split } = item;
          const length = lengths[i];
          return (
            divisions(length).includes(division) &&
            (!split ||
              (split.length === length / PART_LENGTH &&
                split.every((cell) =>
                  (PART_DIVISIONS as readonly number[]).includes(cell.division),
                ))) &&
            fitsBeat(item, length) &&
            distinctHits(hits) &&
            hits.every((h) => h.tick < length)
          );
        })
      );
    });
  }, 'Drum hits must be distinct and fit the beat and time signature.')
  .refine((sheet) => {
    const marked = new Set<number>();
    for (const [i, p] of (sheet.passages ?? []).entries()) {
      if (
        p.start > p.end ||
        p.end >= sheet.bars.length ||
        !validEndings(p) ||
        sheet.passages!.slice(0, i).some((q) => q.start <= p.end && q.end >= p.start)
      )
        return false;
    }
    for (const s of sheet.signs ?? []) {
      const n = signSize(s);
      if (s.bar >= sheet.bars.length || (n && !linkable(sheet, s.bar, n))) return false;
      if (n && barsKey(sheet, s.bar, n) !== barsKey(sheet, s.bar - n, n)) return false;
      for (let i = s.bar; i < s.bar + Math.max(1, n); i++) {
        if (marked.has(i)) return false;
        marked.add(i);
      }
    }
    const rested = new Set<number>();
    for (const r of sheet.rests ?? []) {
      if (!canRest(sheet, r.bar, r.bars)) return false;
      for (let i = r.bar; i < r.bar + r.bars; i++) {
        if (rested.has(i)) return false;
        rested.add(i);
      }
    }
    return (
      validJumps(sheet) &&
      (sheet.expressions?.every(
        (e, i) =>
          validExpression(sheet, e) && !sheet.expressions!.slice(0, i).some((f) => conflicts(e, f)),
      ) ??
        true)
    );
  }, 'Invalid repeat or expression.')
  .refine(
    (sheet) =>
      !sheet.polyrhythms ||
      (sheet.polyrhythms.every((p) => validPolyrhythm(sheet, p)) && polyrhythmsFit(sheet)),
    'Invalid polyrhythm.',
  );
