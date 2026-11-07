import { z } from 'zod';

const scale = () => z.number().int().min(60).max(240).default(100);
const color = () => z.string().regex(/^#[0-9a-f]{6}$/i);

/** Optional on older profiles so immutable snapshots retain their original shape. */
export const AppearanceSchema = z.object({
  font: z.enum(['sans', 'serif', 'mono']).default('sans'),
  ink: color().default('#17212c'),
  accent: color().default('#426b87'),
  colors: z.enum(['roles', 'accent', 'none']).default('roles'),
  tint: z.number().int().min(0).max(24).default(9),
  headingCase: z.enum(['uppercase', 'sentence']).default('uppercase'),
  layout: z.enum(['inline', 'stacked']).default('inline'),
  titleScale: scale(),
  headingScale: scale(),
  countScale: z.number().int().min(60).max(300).default(100),
  lyricScale: scale(),
  noteScale: scale(),
  detailScale: scale(),
  padding: z.number().int().min(4).max(28).default(8),
  gap: z.number().int().min(0).max(32).default(14),
  lineHeight: z.number().min(1).max(2).default(1.45),
  ruleWidth: z.number().int().min(0).max(4).default(1),
  radius: z.number().int().min(0).max(16).default(0),
  showSectionTitles: z.boolean().default(true),
  showSectionNumbers: z.boolean().default(false),
  showBarCounts: z.boolean().default(true),
  showSectionTempo: z.boolean().default(true),
  showLyrics: z.boolean().default(true),
  showPickups: z.boolean().default(true),
  showChanges: z.boolean().default(true),
  showSubtitle: z.boolean().default(true),
  showArtist: z.boolean().default(true),
  showFooter: z.boolean().default(true),
});
export type ChartAppearance = z.infer<typeof AppearanceSchema>;
export const defaultAppearance = (): ChartAppearance => AppearanceSchema.parse({});
export const chartFonts = {
  sans: 'Arial, Helvetica, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  mono: '"Courier New", Courier, monospace',
};

/** WCAG contrast ratio against the white chart paper. */
export function paperContrast(hex: string): number {
  const rgb = hex.slice(1).match(/.{2}/g);
  if (!rgb || rgb.length !== 3) return 1;
  const [r, g, b] = rgb.map((part) => {
    const value = parseInt(part, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}
