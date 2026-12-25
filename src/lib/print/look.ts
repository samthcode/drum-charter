import { z } from 'zod';
import { PRINT_FAMILIES } from './faces';

/**
 * Export looks: every printed setting for a chart (or setlist) and for a score. Presets hold
 * whole looks; an export remembers its preset plus any edits, and a chart remembers its own
 * per-section exceptions. Every field parses with a default, so a look saved by an older or
 * newer build still opens.
 */

export const ACCENTS = ['#b42318', '#c2410c', '#1d4ed8', '#047857', '#6d28d9'] as const;

const percent = (min: number, max: number) => z.number().int().min(min).max(max);
const hex = z.string().regex(/^#[0-9a-f]{6}$/i);

const LEGACY_LAYOUT: Record<string, 'rail' | 'stacked' | 'grid'> = {
  stand: 'rail',
  session: 'stacked',
  stage: 'stacked',
  roadmap: 'grid',
};

const layoutSchema = z.preprocess(
  (value) => (typeof value === 'string' && value in LEGACY_LAYOUT ? LEGACY_LAYOUT[value] : value),
  z.enum(['rail', 'stacked', 'grid']),
);

const showTempoSchema = z.preprocess(
  (value) => (typeof value === 'boolean' ? (value ? 'all' : 'none') : value),
  z.enum(['changes', 'all', 'none']),
);

const chartShape = {
  layout: layoutSchema,
  paper: z.enum(['A4', 'Letter']),
  orient: z.enum(['portrait', 'landscape']),
  cols: z.union([z.literal(1), z.literal(2)]),
  margin: z.enum(['narrow', 'normal', 'wide']),
  fit: z.boolean(),
  footer: z.boolean(),
  font: z.enum(PRINT_FAMILIES),
  base: z.number().min(9).max(18).multipleOf(0.5),
  colour: z.enum(['ink', 'accent', 'roles']),
  accent: hex,
  titleSize: percent(60, 200),
  showBy: z.boolean(),
  showMeta: z.boolean(),
  form: z.enum(['timeline', 'labelled', 'blocks', 'lanes', 'text', 'off']),
  formMarks: z.boolean(),
  marks: z.enum(['letters', 'numbers', 'none']),
  railWidth: percent(22, 54),
  headSize: percent(60, 200),
  countSize: percent(60, 240),
  showTempo: showTempoSchema,
  showChanges: z.boolean(),
  lyrics: z.enum(['opening', 'pinned', 'all', 'none']),
  lyricSize: percent(60, 200),
  showNotes: z.boolean(),
  noteSize: percent(60, 200),
  showCues: z.boolean(),
  showEntry: z.boolean(),
  notation: z.enum(['inline', 'first', 'none']),
  notationSize: percent(40, 120),
  showScoreNames: z.boolean(),
  simile: z.boolean(),
  cover: z.boolean(),
  transitions: z.boolean(),
  tabText: z.boolean(),
};

const scoreShape = {
  paper: chartShape.paper,
  orient: chartShape.orient,
  margin: chartShape.margin,
  footer: z.boolean(),
  font: chartShape.font,
  titleSize: percent(60, 200),
  showMeta: z.boolean(),
  legend: z.boolean(),
  staffSize: percent(60, 160),
  perLine: z.enum(['auto', '2', '4']),
  simile: z.boolean(),
  barNos: z.enum(['system', 'every', 'none']),
  tabText: z.boolean(),
};

export type ChartLook = { [K in keyof typeof chartShape]: z.infer<(typeof chartShape)[K]> };
export type ScoreLook = { [K in keyof typeof scoreShape]: z.infer<(typeof scoreShape)[K]> };

export const STAND: ChartLook = {
  layout: 'rail',
  paper: 'A4',
  orient: 'portrait',
  cols: 1,
  margin: 'normal',
  fit: false,
  footer: true,
  font: 'engraved',
  base: 12.5,
  colour: 'ink',
  accent: ACCENTS[0],
  titleSize: 100,
  showBy: true,
  showMeta: true,
  form: 'timeline',
  formMarks: true,
  marks: 'letters',
  railWidth: 34,
  headSize: 100,
  countSize: 100,
  showTempo: 'changes',
  showChanges: true,
  lyrics: 'opening',
  lyricSize: 100,
  showNotes: true,
  noteSize: 100,
  showCues: true,
  showEntry: true,
  notation: 'inline',
  notationSize: 80,
  showScoreNames: false,
  simile: true,
  cover: true,
  transitions: true,
  tabText: true,
};

const CLEAN: ScoreLook = {
  paper: 'A4',
  orient: 'portrait',
  margin: 'normal',
  footer: true,
  font: 'engraved',
  titleSize: 100,
  showMeta: true,
  legend: false,
  staffSize: 100,
  perLine: 'auto',
  simile: true,
  barNos: 'system',
  tabText: true,
};

/** Each field falls back to the default look's value, so a partial or newer look still parses. */
function withDefaults<T extends object>(shape: Record<keyof T, z.ZodType>, base: T) {
  const fields = Object.entries(shape).map(([key, schema]) => {
    const fallback = base[key as keyof T];
    return [key, (schema as z.ZodType).catch(fallback).default(fallback as never)];
  });
  return z.object(Object.fromEntries(fields)) as unknown as z.ZodType<T>;
}
/** Edits drop any field that no longer parses rather than refusing the whole look. */
function editsOf<T extends object>(shape: Record<keyof T, z.ZodType>) {
  const fields = Object.entries(shape).map(([key, schema]) => [
    key,
    (schema as z.ZodType).optional().catch(undefined),
  ]);
  return z
    .object(Object.fromEntries(fields))
    .transform((parsed) =>
      Object.fromEntries(Object.entries(parsed).filter(([, value]) => value !== undefined)),
    ) as unknown as z.ZodType<Partial<T>>;
}

export const ChartLookSchema = withDefaults<ChartLook>(chartShape, STAND);
export const ScoreLookSchema = withDefaults<ScoreLook>(scoreShape, CLEAN);
export const ChartEditsSchema = editsOf<ChartLook>(chartShape);
export const ScoreEditsSchema = editsOf<ScoreLook>(scoreShape);
export type ChartEdits = Partial<ChartLook>;
export type ScoreEdits = Partial<ScoreLook>;

/** Settings one section can take differently from the rest of the chart. Sizes and styles
 * always apply to every section. */
export const SECTION_KEYS = [
  'lyrics',
  'notation',
  'showNotes',
  'showCues',
  'showEntry',
  'showChanges',
] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];
export type SectionException = Partial<Pick<ChartLook, SectionKey>>;
export const SectionExceptionSchema = editsOf<SectionException>(
  Object.fromEntries(SECTION_KEYS.map((key) => [key, chartShape[key]])) as unknown as Record<
    SectionKey,
    z.ZodType
  >,
);

export type BuiltInPreset<L> = { id: string; name: string; look: L };

export const CHART_PRESETS: readonly BuiltInPreset<ChartLook>[] = [
  { id: 'stand', name: 'Stand', look: STAND },
  {
    id: 'compact',
    name: 'Compact',
    look: {
      ...STAND,
      layout: 'stacked',
      cols: 2,
      margin: 'narrow',
      fit: true,
      font: 'legible',
      base: 11.5,
      form: 'text',
      notationSize: 70,
    },
  },
  {
    id: 'stage',
    name: 'Stage',
    look: {
      ...STAND,
      layout: 'stacked',
      cols: 1,
      font: 'legible',
      base: 14,
      colour: 'roles',
      form: 'blocks',
      countSize: 125,
      lyrics: 'pinned',
      notationSize: 90,
    },
  },
  {
    id: 'lead',
    name: 'Lead sheet',
    look: {
      ...STAND,
      layout: 'stacked',
      cols: 1,
      font: 'engraved',
      base: 12.5,
      form: 'labelled',
      lyrics: 'all',
      notationSize: 100,
    },
  },
];

export const SCORE_PRESETS: readonly BuiltInPreset<ScoreLook>[] = [
  { id: 'clean', name: 'Clean', look: CLEAN },
  {
    id: 'practice',
    name: 'Practice',
    look: {
      ...CLEAN,
      legend: true,
      staffSize: 110,
      perLine: '2',
      simile: false,
      barNos: 'every',
    },
  },
  {
    id: 'compact',
    name: 'Compact',
    look: { ...CLEAN, margin: 'narrow', titleSize: 80, staffSize: 75, perLine: '4' },
  },
  {
    id: 'large',
    name: 'Large',
    look: {
      ...CLEAN,
      orient: 'landscape',
      font: 'legible',
      titleSize: 120,
      staffSize: 140,
      perLine: '2',
    },
  },
];

export type LookKind = 'chart' | 'score';
export type LookOf<K extends LookKind> = K extends 'chart' ? ChartLook : ScoreLook;

/** A user preset as the export page sees it (stored as `LookPreset` in the library). */
export type PresetOption<L> = { id: string; name: string; look: L; mine: boolean };

/** The fields of `look` that differ from `base`. */
export function lookEdits<L extends object>(look: L, base: L): Partial<L> {
  const edits: Partial<L> = {};
  for (const key of Object.keys(look) as (keyof L)[]) {
    if (look[key] !== base[key]) edits[key] = look[key];
  }
  return edits;
}

export const hasEdits = (edits: object | undefined) => !!edits && Object.keys(edits).length > 0;

/** A chart look with one section's exceptions applied. */
export function sectionLook(look: ChartLook, exception: SectionException | undefined): ChartLook {
  return exception ? { ...look, ...exception } : look;
}

/* ───────────── Controls: every setting, grouped as the inspector shows them ───────────── */

export type Element =
  | 'page'
  | 'title'
  | 'form'
  | 'legend'
  | 'mark'
  | 'count'
  | 'lyrics'
  | 'notes'
  | 'cue'
  | 'notation'
  | 'cover'
  | 'staff';

/** Size setting driven by corner-dragging a selected element on the preview page. */
export const ELEMENT_SIZE_CONTROL: Partial<
  Record<Element, { key: string; label: string; min: number; max: number; step: number }>
> = {
  title: { key: 'titleSize', label: 'Title size', min: 60, max: 200, step: 5 },
  mark: { key: 'headSize', label: 'Section name size', min: 60, max: 200, step: 5 },
  count: { key: 'countSize', label: 'Bar count size', min: 60, max: 240, step: 5 },
  lyrics: { key: 'lyricSize', label: 'Lyric size', min: 60, max: 200, step: 5 },
  notes: { key: 'noteSize', label: 'Note size', min: 60, max: 200, step: 5 },
  notation: { key: 'notationSize', label: 'Score size', min: 40, max: 120, step: 5 },
  staff: { key: 'staffSize', label: 'Staff size', min: 60, max: 160, step: 5 },
};

type Base<K, L> = {
  key: K;
  label: string;
  /** Has no effect on Markdown or plain text (dimmed there). */
  print?: true;
  /** Only affects Markdown and plain text (dimmed for PDF). */
  text?: true;
  /** Hide when irrelevant for the current look. */
  when?: (look: L) => boolean;
};
export type Control<L> =
  | (Base<keyof L, L> & { type: 'toggle' })
  | (Base<keyof L, L> & {
      type: 'choice';
      options: readonly (readonly [string | number, string])[];
    })
  | (Base<keyof L, L> & { type: 'range'; min: number; max: number; step: number; unit: string })
  | (Base<keyof L, L> & { type: 'swatch'; options: readonly string[] });

export type ControlGroup<L> = {
  name: string;
  /** The page elements this group shapes; hovering the group lights them up. */
  elements: readonly Element[];
  /** Groups shown together behind the "Page & type" row. */
  page?: true;
  controls: readonly Control<L>[];
};

const sizes = <L, K extends keyof L>(
  key: K,
  label: string,
  min: number,
  max: number,
  when?: (look: L) => boolean,
): Control<L> => ({
  key,
  label,
  type: 'range',
  min,
  max,
  step: 5,
  unit: '%',
  print: true,
  ...(when ? { when } : {}),
});

export const CHART_CONTROLS: readonly ControlGroup<ChartLook>[] = [
  {
    name: 'Layout',
    elements: ['page'],
    page: true,
    controls: [
      {
        key: 'layout',
        label: 'Layout',
        type: 'choice',
        print: true,
        options: [
          ['rail', 'Rail'],
          ['stacked', 'Stacked'],
          ['grid', 'Grid'],
        ],
      },
      {
        key: 'railWidth',
        label: 'Notes column start',
        type: 'range',
        min: 22,
        max: 54,
        step: 2,
        unit: '%',
        print: true,
        when: (look) => look.layout === 'rail',
      },
    ],
  },
  {
    name: 'Page',
    elements: ['page'],
    page: true,
    controls: [
      {
        key: 'paper',
        label: 'Paper',
        type: 'choice',
        print: true,
        options: [
          ['A4', 'A4'],
          ['Letter', 'Letter'],
        ],
      },
      {
        key: 'orient',
        label: 'Orientation',
        type: 'choice',
        print: true,
        options: [
          ['portrait', 'Portrait'],
          ['landscape', 'Landscape'],
        ],
      },
      {
        key: 'cols',
        label: 'Columns',
        type: 'choice',
        print: true,
        when: (look) => look.layout !== 'grid',
        options: [
          [1, '1'],
          [2, '2'],
        ],
      },
      {
        key: 'margin',
        label: 'Margins',
        type: 'choice',
        print: true,
        options: [
          ['narrow', 'Narrow'],
          ['normal', 'Normal'],
          ['wide', 'Wide'],
        ],
      },
      { key: 'fit', label: 'Fit on one page', type: 'toggle', print: true },
      { key: 'footer', label: 'Footer & page numbers', type: 'toggle', print: true },
    ],
  },
  {
    name: 'Type & colour',
    elements: ['page'],
    page: true,
    controls: [
      {
        key: 'font',
        label: 'Typeface',
        type: 'choice',
        print: true,
        options: [
          ['engraved', 'Engraved'],
          ['legible', 'Legible'],
          ['handwritten', 'Handwritten'],
        ],
      },
      {
        key: 'base',
        label: 'Base size',
        type: 'range',
        min: 9,
        max: 18,
        step: 0.5,
        unit: 'pt',
        print: true,
      },
      {
        key: 'colour',
        label: 'Colour',
        type: 'choice',
        print: true,
        options: [
          ['ink', 'Ink'],
          ['accent', 'Accent'],
          ['roles', 'Roles'],
        ],
      },
      {
        key: 'accent',
        label: 'Accent',
        type: 'swatch',
        print: true,
        options: ACCENTS,
        when: (look) => look.colour === 'accent',
      },
    ],
  },
  {
    name: 'Header',
    elements: ['title', 'form'],
    controls: [
      sizes<ChartLook, 'titleSize'>('titleSize', 'Title size', 60, 200),
      { key: 'showBy', label: 'Artist & arrangement', type: 'toggle' },
      { key: 'showMeta', label: 'Tempo, time & bars', type: 'toggle' },
      {
        key: 'form',
        label: 'Form strip',
        type: 'choice',
        options: [
          ['timeline', 'Timeline'],
          ['labelled', 'Labelled'],
          ['blocks', 'Blocks'],
          ['lanes', 'Lanes'],
          ['text', 'Text'],
          ['off', 'Off'],
        ],
      },
      {
        key: 'formMarks',
        label: 'Section marks in form strip',
        type: 'toggle',
        when: (look) => look.form !== 'off' && look.marks !== 'none',
      },
    ],
  },
  {
    name: 'Sections',
    elements: ['mark', 'count'],
    controls: [
      {
        key: 'marks',
        label: 'Marks',
        type: 'choice',
        options: [
          ['letters', 'A B C'],
          ['numbers', '1 2 3'],
          ['none', 'None'],
        ],
      },
      {
        key: 'railWidth',
        label: 'Notes column start',
        type: 'range',
        min: 22,
        max: 54,
        step: 2,
        unit: '%',
        print: true,
        when: (look) => look.layout === 'rail',
      },
      sizes<ChartLook, 'headSize'>('headSize', 'Name size', 60, 200),
      sizes<ChartLook, 'countSize'>('countSize', 'Bar count size', 60, 240),
      {
        key: 'showTempo',
        label: 'Tempo & time per section',
        type: 'choice',
        options: [
          ['changes', 'Changes only'],
          ['all', 'Every section'],
          ['none', 'Off'],
        ],
      },
      { key: 'showChanges', label: 'Changes within sections', type: 'toggle' },
    ],
  },
  {
    name: 'Lyrics',
    elements: ['lyrics'],
    controls: [
      {
        key: 'lyrics',
        label: 'Lyrics',
        type: 'choice',
        options: [
          ['opening', 'Opening'],
          ['pinned', 'Pinned'],
          ['all', 'All'],
          ['none', 'None'],
        ],
      },
      sizes<ChartLook, 'lyricSize'>(
        'lyricSize',
        'Lyric size',
        60,
        200,
        (look) => look.lyrics !== 'none',
      ),
    ],
  },
  {
    name: 'Notes & cues',
    elements: ['notes', 'cue'],
    controls: [
      { key: 'showNotes', label: 'Notes', type: 'toggle' },
      sizes<ChartLook, 'noteSize'>('noteSize', 'Note size', 60, 200, (look) => look.showNotes),
      { key: 'showCues', label: 'Written cues', type: 'toggle' },
      { key: 'showEntry', label: 'Vocal entry', type: 'toggle' },
    ],
  },
  {
    name: 'Sheet music',
    elements: ['notation'],
    controls: [
      {
        key: 'notation',
        label: 'Sheet music',
        type: 'choice',
        options: [
          ['inline', 'Inline'],
          ['first', 'First bar'],
          ['none', 'Hidden'],
        ],
      },
      sizes<ChartLook, 'notationSize'>(
        'notationSize',
        'Score size',
        40,
        120,
        (look) => look.notation !== 'none',
      ),
      {
        key: 'showScoreNames',
        label: 'Score names',
        type: 'toggle',
        when: (look) => look.notation !== 'none',
      },
      {
        key: 'simile',
        label: 'Repeat signs for repeated bars',
        type: 'toggle',
        when: (look) => look.notation !== 'none',
      },
      {
        key: 'tabText',
        label: 'Drum tab in text formats',
        type: 'toggle',
        text: true,
        when: (look) => look.notation !== 'none',
      },
    ],
  },
];

export const SETLIST_CONTROLS: readonly ControlGroup<ChartLook>[] = [
  {
    name: 'Setlist',
    elements: ['cover'],
    controls: [
      { key: 'cover', label: 'Running-order cover page', type: 'toggle' },
      { key: 'transitions', label: 'Transition notes', type: 'toggle' },
    ],
  },
  ...CHART_CONTROLS,
];

export const SCORE_CONTROLS: readonly ControlGroup<ScoreLook>[] = [
  {
    name: 'Page',
    elements: ['page'],
    page: true,
    controls: [
      {
        key: 'paper',
        label: 'Paper',
        type: 'choice',
        print: true,
        options: [
          ['A4', 'A4'],
          ['Letter', 'Letter'],
        ],
      },
      {
        key: 'orient',
        label: 'Orientation',
        type: 'choice',
        print: true,
        options: [
          ['portrait', 'Portrait'],
          ['landscape', 'Landscape'],
        ],
      },
      {
        key: 'margin',
        label: 'Margins',
        type: 'choice',
        print: true,
        options: [
          ['narrow', 'Narrow'],
          ['normal', 'Normal'],
          ['wide', 'Wide'],
        ],
      },
      { key: 'footer', label: 'Footer & page numbers', type: 'toggle', print: true },
    ],
  },
  {
    name: 'Type',
    elements: ['page'],
    page: true,
    controls: [
      {
        key: 'font',
        label: 'Typeface',
        type: 'choice',
        print: true,
        options: [
          ['engraved', 'Engraved'],
          ['legible', 'Legible'],
          ['handwritten', 'Handwritten'],
        ],
      },
    ],
  },
  {
    name: 'Header',
    elements: ['title', 'legend'],
    controls: [
      sizes<ScoreLook, 'titleSize'>('titleSize', 'Title size', 60, 200),
      { key: 'showMeta', label: 'Time & bars', type: 'toggle' },
      { key: 'legend', label: 'Kit key', type: 'toggle', print: true },
    ],
  },
  {
    name: 'Staff',
    elements: ['staff'],
    controls: [
      sizes<ScoreLook, 'staffSize'>('staffSize', 'Staff size', 60, 160),
      {
        key: 'perLine',
        label: 'Bars per line',
        type: 'choice',
        print: true,
        options: [
          ['auto', 'Auto'],
          ['2', '2'],
          ['4', '4'],
        ],
      },
      { key: 'simile', label: 'Repeat signs for repeated bars', type: 'toggle' },
    ],
  },
  {
    name: 'Bar numbers',
    elements: ['staff'],
    controls: [
      {
        key: 'barNos',
        label: 'Bar numbers',
        type: 'choice',
        print: true,
        options: [
          ['system', 'Each line'],
          ['every', 'Every bar'],
          ['none', 'None'],
        ],
      },
    ],
  },
  {
    name: 'Text',
    elements: [],
    controls: [{ key: 'tabText', label: 'Include drum tab', type: 'toggle', text: true }],
  },
];

/** The settings groups an element on the page opens: the page's own groups for the page. */
export function groupsForElement<L>(groups: readonly ControlGroup<L>[], element: Element) {
  return groups.filter((group) =>
    element === 'page' ? group.page : !group.page && group.elements.includes(element),
  );
}

const label = (look: object, key: string) => {
  for (const groups of [SETLIST_CONTROLS, SCORE_CONTROLS] as unknown as ControlGroup<object>[][]) {
    for (const group of groups)
      for (const control of group.controls) {
        if (control.key !== key || control.type !== 'choice') continue;
        const value = (look as Record<string, unknown>)[key];
        return control.options.find(([option]) => option === value)?.[1] ?? String(value);
      }
  }
  return '';
};

/** The one-line summary under a group's row. */
export function groupSummary(name: string, look: ChartLook | ScoreLook): string {
  const l = look as ChartLook & ScoreLook;
  switch (name) {
    case 'Header':
      return 'form' in look
        ? `Form: ${label(look, 'form')}`
        : l.legend
          ? 'Kit key'
          : l.showMeta
            ? 'Time & bars'
            : 'Title only';
    case 'Sections':
      return `Marks: ${label(look, 'marks')}`;
    case 'Lyrics':
      return label(look, 'lyrics');
    case 'Notes & cues':
      return (
        [l.showNotes && 'Notes', l.showCues && 'Cues', l.showEntry && 'Entry']
          .filter(Boolean)
          .join(' · ') || 'Hidden'
      );
    case 'Sheet music':
      return label(look, 'notation');
    case 'Setlist':
      return l.cover ? 'Cover page' : 'No cover';
    case 'Staff':
      return `${l.staffSize}% · ${l.perLine === 'auto' ? 'auto' : `${l.perLine} per line`}`;
    case 'Bar numbers':
      return label(look, 'barNos');
    case 'Text':
      return l.tabText ? 'Drum tab' : 'No tab';
  }
  return '';
}

export function pageSummary(look: ChartLook | ScoreLook): string {
  const layout = 'layout' in look ? `${label(look, 'layout')} · ` : '';
  return `${layout}${look.paper} · ${look.orient === 'landscape' ? 'Landscape' : 'Portrait'} · ${label(look, 'font')}`;
}

export function valueLabel(key: string, value: unknown): string {
  return label({ [key]: value }, key) || (value ? 'Shown' : 'Hidden');
}
