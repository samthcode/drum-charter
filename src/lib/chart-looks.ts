import { defaultAppearance } from './appearance';
import { defaultProfile, uid, type ExportProfile, type Library, type LookPreset } from './model';

function look(id: string, name: string, patch: Partial<ExportProfile>): LookPreset {
  return { id, name, profile: { ...defaultProfile(), ...patch } };
}

export const starterLooks: readonly (LookPreset & { description: string })[] = [
  { ...look('classic', 'Classic', {}), description: 'Familiar cues, subtle section colors.' },
  {
    ...look('stage', 'Stage reader', {
      fontSize: 16,
      appearance: {
        ...defaultAppearance(),
        headingScale: 135,
        countScale: 190,
        noteScale: 130,
        showSectionNumbers: true,
        showSectionTempo: false,
        layout: 'stacked',
        padding: 14,
      },
    }),
    description: 'Big counts and notes, easy to read at a distance.',
  },
  {
    ...look('roadmap', 'Just the roadmap', {
      lyricMode: 'none',
      showNotes: false,
      density: 'compact',
      appearance: {
        ...defaultAppearance(),
        countScale: 150,
        showLyrics: false,
        showSectionNumbers: true,
        showSectionTempo: false,
        showPickups: false,
        showChanges: false,
        gap: 6,
      },
    }),
    description: 'Section names and counts. The route through the song.',
  },
  {
    ...look('ink', 'Ink saver', {
      density: 'compact',
      sectionStyle: 'plain',
      appearance: { ...defaultAppearance(), colors: 'none', gap: 8, tint: 0 },
    }),
    description: 'A clean, compact sheet for the printer.',
  },
  {
    ...look('notebook', 'Session notebook', {
      lyricMode: 'all',
      appearance: {
        ...defaultAppearance(),
        font: 'serif',
        headingCase: 'sentence',
        colors: 'accent',
        accent: '#6454a1',
        padding: 14,
        gap: 20,
        lyricScale: 115,
        noteScale: 120,
        lineHeight: 1.7,
      },
    }),
    description: 'Room for every lyric, instruction, and musical change.',
  },
];

export function profilesEqual(a: ExportProfile, b: ExportProfile): boolean {
  const normalized = (profile: ExportProfile) => ({
    ...profile,
    appearance: { ...defaultAppearance(), ...profile.appearance },
  });
  return JSON.stringify(normalized(a)) === JSON.stringify(normalized(b));
}

export function saveLook(library: Library, name: string, profile: ExportProfile): string {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 60)
    throw new Error('Give your preset a name of 1–60 characters.');
  library.looks ??= { defaultProfile: null, presets: [] };
  if (library.looks.presets.length >= 100)
    throw new Error('You have 100 presets. Delete one first.');
  if (library.looks.presets.some((preset) => preset.name.toLowerCase() === trimmed.toLowerCase()))
    throw new Error('That preset name is already in use. Choose another name or update it.');
  const id = uid();
  library.looks.presets.push({ id, name: trimmed, profile: structuredClone(profile) });
  return id;
}
