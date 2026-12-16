import { z } from 'zod';
import {
  beatLengths,
  divisions,
  DRUMS,
  fitsBeat,
  KIT,
  MARKS,
  barMeter,
  METRES,
  PART_DIVISIONS,
  PART_LENGTH,
  SCORE_NAME_MAX,
  SHEET_MUSIC_SCALE_MAX,
  SHEET_MUSIC_SCALE_MIN,
} from './drums';

const hit = z.object({
  tick: z.int().min(0).max(71),
  drum: z.enum(DRUMS),
  mark: z.enum(MARKS).optional(),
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

export const DrumSheetSchema = z
  .object({
    revision: z.literal(1),
    id: z
      .string()
      .min(1)
      .max(120)
      .regex(/^[\w-]+$/),
    name: z.string().trim().max(SCORE_NAME_MAX).optional(),
    recovery: z
      .object({
        batch: z
          .string()
          .min(1)
          .max(120)
          .regex(/^[\w-]+$/),
        index: z.int().nonnegative(),
        sourceId: z
          .string()
          .min(1)
          .max(120)
          .regex(/^[\w-]+$/),
      })
      .optional(),
    meter: z.enum(METRES),
    meters: z.array(z.enum(METRES)).optional(),
    folder: ScoreFolderSchema.optional(),
    hidden: z.boolean().optional(),
    scale: z.int().min(SHEET_MUSIC_SCALE_MIN).max(SHEET_MUSIC_SCALE_MAX).optional(),
    bars: z.array(z.array(beat).min(1).max(6)).min(1),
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
            hits.every((h) => h.tick < length) &&
            new Set(hits.map((h) => `${h.tick}:${KIT[h.drum].y}`)).size === hits.length
          );
        })
      );
    });
  }, 'Drum hits must be distinct and fit the beat and time signature.');
