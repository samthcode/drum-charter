import { describe, expect, it } from 'vitest';
import { createDemo } from '../demo';
import { newDrumSheet } from '../drums';
import { emptyLibrary } from '../model';
import { DEFAULT_PREFERENCES } from '../preferences-core';
import { createBackup, mergeBackup, parseBackup } from '../storage';
import {
  asDefaults,
  defaultMix,
  faderGain,
  faderPlace,
  isHeard,
  isSilent,
  levelAt,
  mixLabel,
  mutedIn,
  parseMix,
  withLevel,
  withMuted,
  type Mix,
} from './mix';
import { OFF, STRIPS, topOf } from './settings';

const usual = defaultMix(DEFAULT_PREFERENCES);
const quiet: Mix = { ...withLevel(usual, 'snare', -6), kit: 'jazz' };

describe('a mix', () => {
  it('survives storage, and drops what it cannot mean', () => {
    expect(parseMix(JSON.parse(JSON.stringify(quiet)))).toEqual(quiet);
    expect(parseMix(undefined)).toBeUndefined();
    expect(parseMix({ kit: 'from-a-later-version' })).toBeUndefined();
    expect(
      parseMix({ kit: 'jazz', levels: { recording: 3, kick: 6, banjo: 2 }, muted: ['banjo'] }),
    ).toEqual({ kit: 'jazz', parts: {}, levels: { kick: 6 }, muted: [], withRecording: [] });
  });

  it('starts from the settings, and can become them', () => {
    // A click and scores under Play are both off until they are asked for.
    expect(usual.muted).toEqual(['click', 'drums']);
    const next = withMuted(
      withLevel(withLevel(usual, 'click', 4), 'drums', -3),
      'click',
      false,
      false,
    );
    const prefs = { ...DEFAULT_PREFERENCES, ...asDefaults(next, DEFAULT_PREFERENCES) };
    expect(prefs).toMatchObject({ clickLevel: 4, playClick: true });
    expect(prefs.playback).toMatchObject({ grooves: false, levels: { drums: -3 }, muted: [] });
    expect(defaultMix(prefs)).toEqual(next);
  });

  it('remembers the click and drums apart for playing with a recording', () => {
    const alone = withMuted(usual, 'drums', false, false);
    expect(mutedIn(alone, false)).toEqual(['click']);
    expect(mutedIn(alone, true)).toEqual(['click', 'drums']);
    const along = withMuted(alone, 'click', false, true);
    expect(mutedIn(along, true)).toEqual(['drums']);
    expect(mutedIn(along, false)).toEqual(['click']);
    // Everything else is muted for both.
    const without = withMuted(along, 'snare', true, true);
    expect(mutedIn(without, false)).toEqual(['click', 'snare']);
  });

  it('lets through only what is soloed, whatever is muted', () => {
    const heard = (muted: Mix['muted'], solo: Mix['muted']) =>
      STRIPS.filter((strip) => isHeard(strip, muted, solo) && !isSilent(strip, muted, solo));
    expect(heard([], [])).toEqual([...STRIPS]);
    expect(heard(['drums'], [])).toEqual(['recording', 'click']);
    expect(heard(['drums', 'kick'], ['kick', 'snare'])).toEqual(['drums', 'kick', 'snare']);
    expect(heard(['kick'], ['drums'])).toEqual(
      STRIPS.filter((s) => !['recording', 'click', 'kick'].includes(s)),
    );
    expect(heard([], ['recording'])).toEqual(['recording']);
    expect(mixLabel(['toms', 'kick'], [])?.long).toBe('Kick and Toms muted');
    expect(mixLabel(['kick'], ['snare'])?.long).toBe('Snare soloed');
    expect(mixLabel([], [])).toBeNull();
  });

  it('puts every level somewhere on its fader and finds it there again', () => {
    for (let level = OFF; level <= topOf('kick'); level++)
      expect(levelAt(faderPlace(level))).toBe(level);
    expect(faderGain(OFF)).toBe(0);
    expect(faderGain(0)).toBe(1);
    expect(withLevel(usual, 'recording', 6).levels.recording).toBeUndefined();
  });
});

describe('mixes in a library', () => {
  const withMix = (mix?: Mix) => {
    const library = emptyLibrary();
    const { song, chart } = createDemo();
    library.songs.push({ ...song, ...(mix && { mix }) });
    library.charts.push(chart);
    library.sheetMusic = [{ ...newDrumSheet('4/4'), id: 'groove', name: 'Groove' }];
    if (mix) library.scoreMixes = { groove: mix };
    return library;
  };
  it('come back from a backup, and leave a library without them as it was', () => {
    const { library } = parseBackup(JSON.stringify(createBackup(withMix(quiet))));
    expect(library.songs[0].mix).toEqual(quiet);
    expect(library.scoreMixes).toEqual({ groove: quiet });
    const plain = parseBackup(JSON.stringify(createBackup(withMix()))).library;
    expect(plain.songs[0]).not.toHaveProperty('mix');
    expect(plain).not.toHaveProperty('scoreMixes');
  });
  it('never make a second copy of a song, and keep the one chosen here', () => {
    const local = withMix(quiet);
    const incoming = structuredClone(local);
    incoming.songs[0].mix = usual;
    incoming.scoreMixes = { groove: usual };
    const kept = mergeBackup(local, createBackup(incoming));
    expect(kept.songs).toHaveLength(1);
    expect(kept.songs[0].mix).toEqual(quiet);
    expect(kept.scoreMixes).toEqual({ groove: quiet });
    delete local.songs[0].mix;
    delete local.scoreMixes;
    const taken = mergeBackup(local, createBackup(incoming));
    expect(taken.songs[0].mix).toEqual(usual);
    expect(taken.scoreMixes).toEqual({ groove: usual });
  });
});
