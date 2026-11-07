import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { AppearanceSchema, defaultAppearance, paperContrast } from './appearance';
import { profilesEqual, saveLook, starterLooks } from './chart-looks';
import { createDemo } from './demo';
import { defaultProfile, emptyLibrary, newChart, ProfileSchema, uid } from './model';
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
    expect(profilesEqual(profile, { ...profile, appearance: defaultAppearance() })).toBe(true);
  });

  it('validates every starter and constrains imported settings and CSS colors', () => {
    for (const look of starterLooks)
      expect(ProfileSchema.parse(look.profile)).toEqual(look.profile);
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
    const doc = buildRenderDocument(song, chart.content);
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
    expect(doc.warnings.length).toBeGreaterThan(0);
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

  it('copies defaults and presets without linking chart settings together', () => {
    const library = emptyLibrary();
    const profile = structuredClone(starterLooks[1].profile);
    const id = saveLook(library, '  Friday night  ', profile);
    profile.fontSize = 10;
    expect(library.looks?.presets[0].name).toBe('Friday night');
    expect(library.looks?.presets[0].profile.fontSize).toBe(16);
    expect(() => saveLook(library, 'FRIDAY NIGHT', profile)).toThrow('already in use');
    expect(() => saveLook(library, ' ', profile)).toThrow('name');
    const saved = library.looks!.presets.find((preset) => preset.id === id)!.profile;
    const chart = newChart('song', undefined, saved);
    const variant = newChartForSong('song', [chart], undefined, saved);
    chart.content.profile.appearance!.countScale = 60;
    expect(variant.content.profile.appearance!.countScale).toBe(190);
    expect(saved.appearance!.countScale).toBe(190);
  });

  it('persists looks with the transactional library and round-trips them in backups', async () => {
    await eraseLibrary();
    const library = emptyLibrary();
    saveLook(library, 'Stage', starterLooks[1].profile);
    library.looks!.defaultProfile = structuredClone(starterLooks[1].profile);
    await saveLibrary(library, 0);
    const saved = await readLibrary();
    expect(saved.looks).toEqual(library.looks);
    const backup = parseBackup(JSON.stringify(createBackup(saved)));
    expect(backup.library.looks).toEqual(saved.looks);
    expect(mergeBackup(emptyLibrary(), backup).looks).toEqual(saved.looks);
  });

  it('merges preset collisions without overwriting a current default or existing looks', () => {
    const library = emptyLibrary();
    saveLook(library, 'Stage', starterLooks[1].profile);
    library.looks!.defaultProfile = defaultProfile();
    const incoming = structuredClone(library);
    incoming.looks!.presets[0].profile.fontSize = 20;
    incoming.looks!.defaultProfile = starterLooks[2].profile;
    const merged = mergeBackup(library, createBackup(incoming));
    expect(merged.looks!.presets).toHaveLength(2);
    expect(new Set(merged.looks!.presets.map((preset) => preset.id)).size).toBe(2);
    expect(merged.looks!.defaultProfile).toEqual(defaultProfile());
    library.looks!.presets.push(structuredClone(library.looks!.presets[0]));
    expect(() => validateLibrary(library)).toThrow('Duplicate look preset');
  });
});
