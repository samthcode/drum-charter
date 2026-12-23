import { describe, expect, it } from 'vitest';
import { newDrumSheet } from './drums';
import { offeredToPlay, offerToPlay, parsePlayPath, playPath } from './play-route';

describe('play addresses', () => {
  it('name a score and the page it belongs to', () => {
    for (const route of [{ id: 'a-1' }, { id: 'a-1', chartId: 'c-2' }])
      expect(parsePlayPath(playPath(route))).toMatchObject(route);
    expect(parsePlayPath('/sheet-music/a-1/play')?.under).toBe('/sheet-music');
    expect(parsePlayPath('/charts/c-2/scores/a-1/play')?.under).toBe('/charts/c-2/edit');
  });
  it('leave every other page alone', () => {
    for (const path of [
      '/sheet-music',
      '/sheet-music/a/export',
      '/charts/c/play',
      '/setlists/s/play/e',
    ])
      expect(parsePlayPath(path)).toBeNull();
  });
});

describe('a score offered by the page it is open in', () => {
  it('is only there while it is open, and stays the latest draft', () => {
    const route = { id: 'draft' };
    const sheet = newDrumSheet('4/4');
    const first = offerToPlay(route, { sheet });
    const second = offerToPlay(route, { sheet: { ...sheet, name: 'Later' } });
    first();
    expect(offeredToPlay(playPath(route))?.sheet.name).toBe('Later');
    second();
    expect(offeredToPlay(playPath(route))).toBeUndefined();
  });
});
