import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { AppearanceSchema, defaultAppearance, paperContrast } from './appearance';
import { createDemo } from './demo';
import {
  defaultProfile,
  emptyLibrary,
  newChart,
  ProfileSchema,
  uid,
  type ExportProfile,
  type LookPreset,
} from './model';
import { newChartForSong } from './chart-names';
import { buildRenderDocument, serializeDocument } from './render';
import {
  createBackup,
  mergeBackup,
  parseBackup,
  readLibrary,
  saveLibrary,
  validateLibrary,
  eraseLibrary,
} from './storage';

describe('chart appearance and saved looks', () => {
  it('keeps old profiles and immutable snapshots unchanged when no appearance is saved', () => {
    const profile = defaultProfile();
    expect(ProfileSchema.parse(profile)).toEqual(profile);
    expect(ProfileSchema.parse(profile).appearance).toBeUndefined();
  });

  it('constrains imported appearance settings and CSS colors', () => {
    for (const patch of [
      { countScale: 301 },
      { gap: -1 },
      { font: 'remote' },
      { ink: 'url(evil)' },
      { lineHeight: 0.5 },
    ]) {
      expect(AppearanceSchema.safeParse(patch).success).toBe(false);
    }
    expect(paperContrast('#000000')).toBeCloseTo(21);
    expect(paperContrast('#ffffff')).toBeCloseTo(1);
  });

  it('hides utility fields consistently in the render and both text formats, preserving source and warnings', () => {
    const { song, chart } = createDemo();
    const section = chart.content.sections.find((section) => !section.candidate)!;
    section.pickup = 'Special pickup cue';
    section.notes = 'Special performance note';
    section.changes.push({ id: uid(), bar: 2, bpm: 90, meter: '7/8', note: 'Special change cue' });
    const original = structuredClone(chart.content.sections);
    chart.content.profile.appearance = {
      ...defaultAppearance(),
      showBarCounts: false,
      showSectionTempo: false,
      showPickups: false,
      showChanges: false,
      showLyrics: false,
      showSectionTitles: false,
      showSubtitle: false,
      showArtist: false,
    };
    const doc = buildRenderDocument(song, chart.content, true, '', ['Source warning']);
    expect(
      doc.sections.every(
        (section) =>
          !section.count &&
          !section.title &&
          !section.musical &&
          !section.pickup &&
          !section.changes.length &&
          !section.lyrics.length,
      ),
    ).toBe(true);
    expect(doc.subtitle).toBe('');
    expect(doc.artist).toBe('');
    expect(doc.warnings).toContain('Source warning');
    for (const markdown of [true, false]) {
      const output = serializeDocument(doc, markdown);
      expect(output).toContain('Special performance note');
      expect(output).not.toContain('Special pickup cue');
      expect(output).not.toContain('Special change cue');
      expect(output).not.toMatch(/^## /m);
    }
    expect(chart.content.sections).toEqual(original);
  });

  it('still carries hidden changes forward and lets global cue visibility override section choices', () => {
    const { song, chart } = createDemo();
    const sections = chart.content.sections.filter((section) => !section.candidate);
    sections[0].changes.push({ id: uid(), bar: 1, bpm: 83, meter: '7/8', note: 'Slow down' });
    sections[0].lyricMode = 'all';
    chart.content.profile.appearance = {
      ...defaultAppearance(),
      showChanges: false,
      showLyrics: false,
      showSectionNumbers: true,
    };
    const doc = buildRenderDocument(song, chart.content);
    expect(doc.sections[0].title).toBe('1. Verse 1');
    expect(doc.sections[1].musical).toBe('83 BPM · 7/8');
    expect(doc.sections[0].lyrics).toEqual([]);
    expect(doc.sections[0].changes).toEqual([]);
  });

  it('copies a default profile without linking chart settings together', () => {
    const saved: ExportProfile = {
      ...defaultProfile(),
      fontSize: 16,
      appearance: { ...defaultAppearance(), countScale: 190 },
    };
    const chart = newChart('song', undefined, saved);
    const variant = newChartForSong('song', [chart], undefined, saved);
    chart.content.profile.appearance!.countScale = 60;
    saved.fontSize = 10;
    expect(variant.content.profile.fontSize).toBe(16);
    expect(variant.content.profile.appearance!.countScale).toBe(190);
    expect(saved.appearance!.countScale).toBe(190);
  });

  it('persists optional looks with the transactional library and round-trips them in backups', async () => {
    await eraseLibrary();
    const library = emptyLibrary();
    const stage = lookPreset('Stage', 16);
    library.looks = { defaultProfile: structuredClone(stage.profile), presets: [stage] };
    await saveLibrary(library, 0);
    const saved = await readLibrary();
    expect(saved.looks).toEqual(library.looks);
    const backup = parseBackup(JSON.stringify(createBackup(saved)));
    expect(backup.library.looks).toEqual(saved.looks);
    expect(mergeBackup(emptyLibrary(), backup).looks).toEqual(saved.looks);
  });

  it('merges preset collisions without overwriting a current default or existing looks', () => {
    const library = emptyLibrary();
    library.looks = { defaultProfile: defaultProfile(), presets: [lookPreset('Stage', 16)] };
    const incoming = structuredClone(library);
    incoming.looks!.presets[0].profile.fontSize = 20;
    incoming.looks!.defaultProfile = { ...defaultProfile(), fontSize: 18 };
    const merged = mergeBackup(library, createBackup(incoming));
    expect(merged.looks!.presets).toHaveLength(2);
    expect(new Set(merged.looks!.presets.map((preset) => preset.id)).size).toBe(2);
    expect(merged.looks!.defaultProfile).toEqual(defaultProfile());
    library.looks!.presets.push(structuredClone(library.looks!.presets[0]));
    expect(() => validateLibrary(library)).toThrow('Duplicate look preset');
  });
});

function lookPreset(name: string, fontSize: number): LookPreset {
  return { id: uid(), name, profile: { ...defaultProfile(), fontSize } };
}
