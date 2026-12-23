import { readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  filesOf,
  hasOwn,
  KITS,
  loudnessFor,
  soundUrl,
  sourceOf,
  sourcesOf,
  type KitSound,
} from './kits';
import { VOICES, type Voice } from './performance';
import { DrumSheetSchema } from '../drum-schema';
import { DEMOS } from './demos';
import recorded from './recorded.json';
import { KIT_IDS } from './settings';

type Manifest = { files: Record<string, [version: string, bytes: number]> };
const SOUNDS: Partial<Record<Voice, KitSound[]>> = {
  snare: ['hit', 'rimshot', 'cross'],
  hat: ['hit', 'half', 'open', 'pedal', 'foot'],
  ride: ['hit', 'bell'],
};

describe('kits', () => {
  it.each(KIT_IDS)('%s covers every drum and technique', (kit) => {
    for (const voice of VOICES)
      for (const sound of SOUNDS[voice] ?? ['hit'])
        expect(sourceOf(kit, voice, sound), `${voice} ${sound}`).toBeDefined();
    // A swell is rolled on any cymbal with mallets, except on a machine that never had any.
    if (kit === 'machine') return;
    for (const voice of ['ride', 'crash', 'crash2', 'china', 'splash'] as const)
      expect(hasOwn({ kit }, voice, 'mallet'), `${voice} mallet`).toBe(true);
  });

  it('downloads nothing for the kits made on the device', () => {
    for (const kit of KIT_IDS) expect(filesOf({ kit }).length > 0).toBe(KITS[kit].recorded);
  });

  it('takes a part from another kit and leaves the rest', () => {
    const mixed = sourcesOf({ kit: 'modelled', parts: { snare: 'machine' } });
    for (const { id } of mixed) expect(id.startsWith('machine/')).toBe(id.includes('/snare:'));
  });

  it('has every file it names, at the size and version it says', () => {
    for (const kit of KIT_IDS)
      for (const file of filesOf({ kit })) {
        const [version, bytes] = (recorded as unknown as Manifest).files[file];
        expect(statSync(`public/sounds/${file}.mp3`).size, file).toBe(bytes);
        expect(soundUrl(file)).toBe(`/sounds/${file}.mp3?v=${version}`);
      }
  });

  it('gets louder with every step in strength, for every sound', () => {
    for (const voice of VOICES)
      for (const sound of SOUNDS[voice] ?? ['hit'])
        for (let v = 0.1; v < 1; v += 0.1)
          expect(loudnessFor(voice, sound, v + 0.1)).toBeGreaterThan(loudnessFor(voice, sound, v));
  });

  it('credits every recorded kit', () => {
    const credits = readFileSync('public/sounds/CREDITS.md', 'utf8');
    for (const kit of KIT_IDS) if (KITS[kit].recorded) expect(credits).toContain(`\`${kit}\``);
  });
});

describe('the grooves in Settings', () => {
  it('are scores the app could have written', () => {
    for (const { id, sheet } of DEMOS)
      expect(DrumSheetSchema.safeParse(sheet).error, id).toBe(undefined);
  });
});
