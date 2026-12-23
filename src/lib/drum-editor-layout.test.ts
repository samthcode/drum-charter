import { describe, expect, it } from 'vitest';
import { NON_PAD_DRUMS, PAD_DRUMS, SLIM_PAGE_SIZE, slimPages } from './drum-editor-layout';
import { DRUMS } from './drums';

describe('slim kit', () => {
  it('offers exactly the drums the pad cannot enter', () => {
    expect([...NON_PAD_DRUMS, ...PAD_DRUMS].sort()).toEqual([...DRUMS].sort());
    expect(NON_PAD_DRUMS).toEqual(['open', 'bell', 'crash2', 'china', 'splash', 'cowbell']);
  });

  it('pages every drum once, three at a time', () => {
    const pages = slimPages(NON_PAD_DRUMS);
    expect(pages.map((p) => p.length)).toEqual([3, 3]);
    expect(pages.flat()).toEqual(NON_PAD_DRUMS);
  });

  it('keeps a short last page when the drums do not divide evenly', () => {
    const pages = slimPages(DRUMS);
    expect(pages).toHaveLength(Math.ceil(DRUMS.length / SLIM_PAGE_SIZE));
    expect(pages.flat()).toEqual(DRUMS);
    expect(slimPages([])).toEqual([]);
  });
});
