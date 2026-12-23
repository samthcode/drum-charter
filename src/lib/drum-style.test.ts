import { afterEach, describe, expect, it } from 'vitest';
import { symbols } from '@/components/music-symbols';
import { computeSystem } from '@/components/drum-stave';
import { setCrossStick } from './drum-style';
import { emptyBar, type DrumHit, type DrumSheet } from './drums';
import { DEFAULT_PREFERENCES, parsePreferences, SETTINGS_GROUP_KEYS } from './preferences-core';
import { PreferencesSchema } from './preferences';
import { printLines, systemShapes } from './print/notation';

function sheet(hits: DrumHit[], over?: DrumHit[]): DrumSheet {
  const bar = emptyBar('4/4');
  bar[1].hits.push(...hits);
  return {
    id: 'sticks',
    revision: 1,
    meter: '4/4',
    bars: [bar],
    ...(over ? { polyrhythms: [{ bar: 0, beat: 0, beats: 2, steps: 3, hits: over }] } : {}),
  };
}
function drawn(score: DrumSheet) {
  return printLines(score, 600, 4).flatMap((line) =>
    systemShapes(
      score,
      line,
      computeSystem(score.bars, score.meter, line, false, false, score),
    ).flatMap((shape) => (shape.kind === 'path' ? [shape.d] : [])),
  );
}
afterEach(() => setCrossStick('cross'));

describe('the cross-stick sign', () => {
  const stick: DrumHit = { tick: 0, drum: 'snare', technique: 'cross-stick' };

  it('is an x, or a circled x where the reader prefers it, in a score already drawn', () => {
    const scores = [sheet([stick]), sheet([], [stick])];
    for (const score of scores) {
      expect(drawn(score)).toContain(symbols.cross);
      expect(drawn(score)).not.toContain(symbols.open);
    }
    setCrossStick('circled');
    for (const score of scores) {
      expect(drawn(score)).toContain(symbols.open);
      expect(drawn(score)).not.toContain(symbols.cross);
    }
  });

  it('leaves the open hi-hat and the foot splash circled either way', () => {
    for (const hit of [
      { tick: 0, drum: 'open' },
      { tick: 0, drum: 'pedal', technique: 'splash' },
    ] satisfies DrumHit[]) {
      const score = sheet([hit]);
      setCrossStick('cross');
      const usual = drawn(score);
      expect(usual).toContain(symbols.open);
      setCrossStick('circled');
      expect(drawn(score)).toEqual(usual);
    }
  });

  it('is saved with the other sheet settings, and older backups get the x', () => {
    for (const read of [PreferencesSchema.parse, parsePreferences]) {
      expect(read({}).crossStick).toBe(DEFAULT_PREFERENCES.crossStick);
      expect(read({ crossStick: 'circled' }).crossStick).toBe('circled');
    }
    expect(parsePreferences({ crossStick: 'plus' }).crossStick).toBe('cross');
    expect(SETTINGS_GROUP_KEYS.sheet).toContain('crossStick');
  });
});
