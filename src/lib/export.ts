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
  SCORE_PRESETS,
  STAND,
  hasEdits,
  type ChartLook,
  type LookKind,
  type LookOf,
  type PresetOption,
  type SectionException,
} from './print/look';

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
    const look =
      kind === 'score'
        ? preset.score
        : preset.score
          ? undefined
          : (preset.look ?? legacyLook(preset));
    return look ? [{ id: preset.id, name: preset.name, look: look as LookOf<K>, mine: true }] : [];
  });
  return [...builtIn.map((preset) => ({ ...preset, mine: false })), ...mine];
}

/** Charts and setlists start from the library's default preset; scores from the first. */
export function defaultPresetId(kind: LookKind, library: Pick<Library, 'looks'>) {
  const id = kind === 'chart' ? library.looks?.defaultPreset : undefined;
  const options = presetOptions(kind, library);
  return options.some((preset) => preset.id === id) ? id! : options[0].id;
}

/** The look an export prints with: its preset (or the default, if that preset is gone) plus
 * its own edits. */
export function resolveLook<K extends LookKind>(
  kind: K,
  library: Pick<Library, 'looks'>,
  choice: ExportChoice<Partial<LookOf<K>>> | undefined,
) {
  const options = presetOptions(kind, library);
  const preset =
    options.find((option) => option.id === choice?.preset) ??
    options.find((option) => option.id === defaultPresetId(kind, library))!;
  const edits = preset.id === choice?.preset && hasEdits(choice.edits) ? choice.edits! : {};
  return { preset, edits, look: { ...preset.look, ...edits } as LookOf<K> };
}

/** A user preset holding `look`. Its profile mirrors the look for readers that predate looks. */
export function newLookPreset<K extends LookKind>(
  kind: K,
  name: string,
  look: LookOf<K>,
): LookPreset {
  const profile = defaultProfile();
  if (kind === 'score')
    return {
      id: uid(),
      name,
      profile: { ...profile, paper: look.paper },
      score: look as LookOf<'score'>,
    };
  const chart = look as ChartLook;
  return {
    id: uid(),
    name,
    profile: {
      ...profile,
      paper: chart.paper,
      lyricMode: chart.lyrics === 'pinned' ? 'selected' : chart.lyrics,
      showNotes: chart.showNotes,
      showMetadata: chart.showMeta,
    },
    look: chart,
  };
}

/** "Stand copy", then "Stand copy 2"… so saved presets never share a name. */
export function copyName(name: string, taken: readonly string[]) {
  const base = `${name.replace(/ copy( \d+)?$/, '')} copy`;
  if (!taken.includes(base)) return base;
  let n = 2;
  while (taken.includes(`${base} ${n}`)) n++;
  return `${base} ${n}`;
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
