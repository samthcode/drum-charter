import { z } from 'zod';
import { beatLengths, divisions, DRUMS, fitsGrid, KIT, MARKS, MAX_BARS, METRES } from './drums';

const hit = z.object({
  tick: z.int().min(0).max(71),
  drum: z.enum(DRUMS),
  mark: z.enum(MARKS).optional(),
});
const beat = z.object({
  division: z.int().min(1).max(6),
  hits: z.array(hit).max(6 * DRUMS.length),
});

export const DrumSheetSchema = z
  .object({
    revision: z.literal(1),
    id: z
      .string()
      .min(1)
      .max(120)
      .regex(/^[\w-]+$/),
    name: z.string().trim().max(80).optional(),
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
    hidden: z.boolean().optional(),
    bars: z.array(z.array(beat).min(1).max(6)).min(1).max(MAX_BARS),
  })
  .refine((sheet) => {
    const lengths = beatLengths(sheet.meter);
    return sheet.bars.every(
      (bar) =>
        bar.length === lengths.length &&
        bar.every(({ division, hits }, i) => {
          const length = lengths[i];
          return (
            divisions(length).includes(division) &&
            fitsGrid(hits, length, division) &&
            hits.every((h) => h.tick < length) &&
            new Set(hits.map((h) => `${h.tick}:${KIT[h.drum].y}`)).size === hits.length
          );
        }),
    );
  }, 'Drum hits must be distinct and fit the beat and time signature.');
