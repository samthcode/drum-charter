import {
  defaultProfile,
  type Chart,
  type ExportChoice,
  type Library,
  type LookPreset,
  type Song,
} from './model-core';
import { uid } from './uid';
import { buildRenderDocument } from './render';
import {
  CHART_PRESETS,
  ChartEditsSchema,
  ChartLookSchema,
  SCORE_PRESETS,
  STAND,
  ScoreEditsSchema,
  ScoreLookSchema,
  hasEdits,
  lookEdits,
  type ChartLook,
  type LookKind,
  type LookOf,
  type PresetOption,
  type SectionException,
} from './print/look';

export const MAX_PRESET_NAME = 60;
export const MAX_PRESETS = 100;

export type ExportFormat = 'pdf' | 'markdown' | 'text';

export const EXPORT_FORMATS: readonly { value: ExportFormat; label: string; short: string }[] = [
  { value: 'pdf', label: 'PDF', short: 'PDF' },
  { value: 'markdown', label: 'Markdown', short: 'MD' },
  { value: 'text', label: 'Plain text', short: 'Text' },
];

/** The one document behind every format. A setlist entry and a single arrangement both come
 * through here, so one song is simply a one-song document. */
export function chartDocument(
  chart: Chart,
  song: Song,
  look: ChartLook = STAND,
  exceptions?: Record<string, SectionException>,
) {
  return buildRenderDocument(song, chart.content, {
    source: chart.source,
    permitted: chart.source.permitted,
    attribution: chart.source.attribution,
    warnings: chart.source.warnings,
    look,
    exceptions,
  });
}

/* ───────────── Presets ───────────── */

/** A preset saved before export looks existed holds only an `ExportProfile`. */
function legacyLook(preset: LookPreset): ChartLook {
  const { profile } = preset;
  return {
    ...STAND,
    paper: profile.paper,
    lyrics: profile.lyricMode === 'selected' ? 'pinned' : profile.lyricMode,
    showNotes: profile.showNotes,
    showMeta: profile.showMetadata,
  };
}

/** Retired built-in chart presets migrated onto `Stand` while preserving their structure and edits. */
const RETIRED_CHART_PRESETS: Record<string, Partial<ChartLook>> = {
  roadmap: {
    layout: 'grid',
    fit: true,
    font: 'legible',
    colour: 'accent',
    notation: 'none',
    form: 'lanes',
  },
  session: {
    layout: 'stacked',
    font: 'handwritten',
    showTempo: 'all',
    notationSize: 90,
    form: 'text',
  },
};

/** Built-in presets first, then the library's own, for one kind of export. */
export function presetOptions<K extends LookKind>(
  kind: K,
  library: Pick<Library, 'looks'>,
): PresetOption<LookOf<K>>[] {
  const builtIn = (kind === 'chart' ? CHART_PRESETS : SCORE_PRESETS) as readonly {
    id: string;
    name: string;
    look: LookOf<K>;
  }[];
  const mine = (library.looks?.presets ?? []).flatMap((preset) => {
    const raw =
      kind === 'score'
        ? preset.score
        : preset.score
          ? undefined
          : (preset.look ?? legacyLook(preset));
    if (!raw) return [];
    const look = (
      kind === 'score' ? ScoreLookSchema.parse(raw) : ChartLookSchema.parse(raw)
    ) as LookOf<K>;
    return [{ id: preset.id, name: preset.name, look, mine: true }];
  });
  return [...builtIn.map((preset) => ({ ...preset, mine: false })), ...mine];
}

/** Exports start from the library's default preset for that kind (first built-in if unset). */
export function defaultPresetId(kind: LookKind, library: Pick<Library, 'looks'>) {
  const id = kind === 'score' ? library.looks?.defaultScorePreset : library.looks?.defaultPreset;
  const options = presetOptions(kind, library);
  return options.some((preset) => preset.id === id) ? id! : options[0].id;
}

/** The look an export prints with: its preset (or the default, if that preset is gone) plus
 * its own edits. Retired built-in IDs (`roadmap`, `session`) migrate onto `Stand` with their
 * structural layout and explicit edits intact. */
export function resolveLook<K extends LookKind>(
  kind: K,
  library: Pick<Library, 'looks'>,
  choice: ExportChoice<Partial<LookOf<K>>> | undefined,
) {
  const options = presetOptions(kind, library);
  const direct = options.find((option) => option.id === choice?.preset);
  if (!direct && kind === 'chart' && choice?.preset && choice.preset in RETIRED_CHART_PRESETS) {
    const base = options[0];
    const parsedEdits = ChartEditsSchema.parse(choice.edits ?? {});
    const merged = ChartLookSchema.parse({
      ...base.look,
      ...RETIRED_CHART_PRESETS[choice.preset],
      ...parsedEdits,
    });
    const edits = lookEdits(merged, base.look as ChartLook) as Partial<LookOf<K>>;
    return { preset: base, edits, look: merged as LookOf<K> };
  }
  const preset = direct ?? options.find((option) => option.id === defaultPresetId(kind, library))!;
  const edits = (
    preset.id === choice?.preset && hasEdits(choice.edits)
      ? kind === 'score'
        ? ScoreEditsSchema.parse(choice.edits)
        : ChartEditsSchema.parse(choice.edits)
      : {}
  ) as Partial<LookOf<K>>;
  return { preset, edits, look: { ...preset.look, ...edits } as LookOf<K> };
}

/** Legacy `ExportProfile` mirror of a look, for readers that predate looks. */
export function profileForLook<K extends LookKind>(kind: K, look: LookOf<K>) {
  const profile = defaultProfile();
  if (kind === 'score') return { ...profile, paper: look.paper };
  const chart = look as ChartLook;
  return {
    ...profile,
    paper: chart.paper,
    lyricMode: chart.lyrics === 'pinned' ? ('selected' as const) : chart.lyrics,
    showNotes: chart.showNotes,
    showMetadata: chart.showMeta,
  };
}

/** A user preset holding `look`. Its profile mirrors the look for readers that predate looks. */
export function newLookPreset<K extends LookKind>(
  kind: K,
  name: string,
  look: LookOf<K>,
): LookPreset {
  const profile = profileForLook(kind, look);
  if (kind === 'score') return { id: uid(), name, profile, score: look as LookOf<'score'> };
  return { id: uid(), name, profile, look: look as ChartLook };
}

/** Update an existing user preset in place, keeping its legacy profile in sync. */
export function updateLookPreset<K extends LookKind>(preset: LookPreset, kind: K, look: LookOf<K>) {
  preset.profile = profileForLook(kind, look);
  if (kind === 'score') preset.score = look as LookOf<'score'>;
  else preset.look = look as ChartLook;
}

/** Case-insensitive duplicate check against existing preset names of the same kind. */
export function isPresetNameTaken(
  name: string,
  options: readonly { id: string; name: string }[],
  excludeId?: string,
) {
  const key = name.trim().toLowerCase();
  if (!key) return false;
  return options.some(
    (option) => option.id !== excludeId && option.name.trim().toLowerCase() === key,
  );
}

/** "Stand copy", then "Stand copy 2"… bounded to `MAX_PRESET_NAME` so backups always validate. */
export function copyName(name: string, taken: readonly string[]) {
  const stem = name.trim().replace(/ copy( \d+)?$/, '') || 'Preset';
  const takenLower = new Set(taken.map((item) => item.trim().toLowerCase()));
  const fit = (suffix: string) =>
    `${stem.slice(0, MAX_PRESET_NAME - suffix.length).trimEnd()}${suffix}`;
  const first = fit(' copy');
  if (!takenLower.has(first.toLowerCase())) return first;
  let n = 2;
  while (takenLower.has(fit(` copy ${n}`).toLowerCase())) n++;
  return fit(` copy ${n}`);
}

/* ───────────── File names ───────────── */

/**
 * A readable export file name: "Song - Artist", plus "(Arrangement)" when the song has more
 * than one. Characters file systems reject are dropped. Browsers name a saved PDF after the
 * page title, so the export page uses this as its title.
 */
export function exportFileName(parts: {
  title: string;
  artist?: string | null;
  arrangement?: string | null;
}): string {
  const artist = parts.artist?.trim();
  const arrangement = parts.arrangement?.trim();
  const name = `${parts.title.trim() || 'Untitled'}${artist ? ` - ${artist}` : ''}${
    arrangement ? ` (${arrangement})` : ''
  }`;
  return name
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
