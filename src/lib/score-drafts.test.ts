import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDemo } from './demo';
import { DrumSheetSchema } from './drum-schema';
import { linkedMusicCopy, newDrumSheet, saveMusic, type DrumSheet } from './drums';
import { emptyLibrary, type Library } from './model-core';
import {
  clearScoreDrafts,
  dropScoreDraft,
  findChanges,
  findScoreDrafts,
  holdOffer,
  holdScoreDraft,
  isDraftAlone,
  isDraftOf,
  keepScoreDraft,
  listScoreDrafts,
  onScoreDraftDropped,
  putOffScoreDraft,
  watchScoreDrafts,
  type ScoreDraft,
} from './score-drafts';

function groove(name: string): DrumSheet {
  const sheet = newDrumSheet('4/4');
  sheet.name = name;
  sheet.bars[0][0].hits.push({ tick: 0, drum: 'kick' });
  return sheet;
}
const draftOf = (original?: DrumSheet): ScoreDraft => ({
  id: 'draft',
  at: '2026-01-01T10:00:00.000Z',
  bar: 0,
  sheet: { ...(original ?? groove('New')), name: 'Being written' },
  original,
});

let locks: Map<string, Promise<void>>;
beforeEach(() => {
  const items = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    get length() {
      return items.size;
    },
    key: (index: number) => [...items.keys()][index] ?? null,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  });
  locks = new Map();
  vi.stubGlobal('navigator', {
    locks: {
      async request(name: string, _options: unknown, held: () => Promise<void>) {
        if (locks.has(name)) await locks.get(name);
        const holding = held();
        locks.set(name, holding);
        await holding;
        if (locks.get(name) === holding) locks.delete(name);
      },
      query: async () => ({ held: [...locks.keys()].map((name) => ({ name })) }),
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

const names = async () => (await findScoreDrafts(() => true)).map(({ sheet }) => sheet.name);

describe('scores left while being written', () => {
  it('belong to their score wherever it is linked, and to no other', () => {
    const score = groove('Pocket');
    const placed = linkedMusicCopy(score);
    for (const original of [score, placed]) {
      expect(isDraftOf(draftOf(original), score)).toBe(true);
      expect(isDraftOf(draftOf(original), placed)).toBe(true);
      expect(isDraftOf(draftOf(original), linkedMusicCopy(score))).toBe(true);
      expect(isDraftOf(draftOf(original), groove('Pocket'))).toBe(false);
    }
    expect(isDraftOf(draftOf(), score)).toBe(false);
  });

  it('are alone when new, or when what they change was never saved or is gone', () => {
    const { song, chart } = createDemo();
    const library: Library = { ...emptyLibrary(), songs: [song], charts: [chart] };
    const score = saveMusic(library, groove('Pocket'));
    // Placed by a section form that was itself lost: the score behind it is still there.
    const lost = linkedMusicCopy(score);
    expect(isDraftAlone(draftOf(), library)).toBe(true);
    expect(isDraftAlone(draftOf(lost), library)).toBe(false);
    library.sheetMusic = [];
    expect(isDraftAlone(draftOf(lost), library)).toBe(true);
    chart.content.sections[0].sheets = [lost];
    expect(isDraftAlone(draftOf(score), library)).toBe(false);
  });

  it('are outdated only by a change to the music, not by how it is shown or stored', async () => {
    const score = groove('Pocket');
    score.bars[0][0].hits = [{ tick: 0, drum: 'snare', hand: 'L', mark: 'accent' }];
    keepScoreDraft({
      id: 'a',
      sheet: { ...score, name: 'Being written' },
      bar: 0,
      original: score,
    });
    const { outdated } = (await findChanges(score))!;
    expect(outdated({ ...score, hidden: true, scale: 80 })).toBe(false);
    expect(outdated({ ...score, name: 'Renamed' })).toBe(true);
    // A library checked as it opens has the fields of each note in the schema's order.
    const checked = DrumSheetSchema.parse(score);
    expect(JSON.stringify(checked.bars)).not.toBe(JSON.stringify(score.bars));
    expect(outdated(checked)).toBe(false);
    // Nor is a draft that says what the score already does worth offering.
    keepScoreDraft({ id: 'a', sheet: score, bar: 0, original: groove('Older') });
    expect(await findChanges(checked)).toBeNull();
  });

  describe('begun after another of the same score', () => {
    const score = groove('Pocket');
    const kept = () => listScoreDrafts().map(({ id }) => id);
    /** Leave a draft at its own moment, and give it back as it was kept. */
    const keep = (id: string, original?: DrumSheet) => {
      vi.setSystemTime(Date.now() + 1000);
      keepScoreDraft({ id, sheet: groove(id), bar: 0, original });
      return listScoreDrafts()[0];
    };
    beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }));
    afterEach(() => void vi.useRealTimers());

    it('take the place of one put off for them, and of nothing else', async () => {
      keep('never offered', score);
      putOffScoreDraft(keep('another', groove('Shuffle')));
      putOffScoreDraft(keep('put off', score));
      keep('new');
      keep('newest', linkedMusicCopy(score));
      expect((await findChanges(score))?.draft.id).toBe('newest');
      expect(kept()).toEqual(['newest', 'new', 'another', 'never offered']);
    });

    it('leave one that was carried on with after it was put off', async () => {
      putOffScoreDraft(keep('older', score));
      keep('newer', score);
      keep('older', score);
      await findChanges(score);
      expect(kept()).toEqual(['older', 'newer']);
    });

    it('leave one still on offer in some tab, which can be answered for by itself', async () => {
      putOffScoreDraft(keep('older', score));
      const answered = holdOffer('older');
      keep('newer', score);
      expect((await findChanges(score))?.draft.id).toBe('newer');
      expect((await findChanges(score, 'older'))?.draft.id).toBe('older');
      expect(kept()).toEqual(['newer', 'older']);
      answered();
      await vi.waitFor(async () => {
        await findChanges(score);
        expect(kept()).toEqual(['newer']);
      });
    });

    it('leave every other where the browser cannot tell what is on offer', async () => {
      vi.stubGlobal('navigator', {});
      putOffScoreDraft(keep('older', score));
      keep('newer', score);
      await findChanges(score);
      expect(kept()).toEqual(['newer', 'older']);
    });
  });

  it('are found once each, past any that are damaged, until they are let go', async () => {
    keepScoreDraft({ id: 'a', sheet: groove('A'), bar: 2 });
    keepScoreDraft({ id: 'a', sheet: groove('A, later'), bar: 3 });
    keepScoreDraft({ id: 'broken', sheet: { ...groove('B'), bars: [] }, bar: 0 });
    localStorage.setItem('drumcharter:score-draft:v1:torn', '{"at":"2026');
    expect(await names()).toEqual(['A, later']);
    const gone: (string | undefined)[] = [];
    const stop = onScoreDraftDropped((id) => gone.push(id));
    dropScoreDraft('a');
    expect(await names()).toEqual([]);
    clearScoreDrafts();
    stop();
    expect(gone).toEqual(['a', undefined]);
    expect(localStorage.length).toBe(0);
  });

  it('are left to the tab that still has them open, and offered once it lets go', async () => {
    keepScoreDraft({ id: 'a', sheet: groove('A'), bar: 0 });
    const release = holdScoreDraft('a');
    const shown: string[][] = [];
    await watchScoreDrafts(
      () => true,
      (drafts) => shown.push(drafts.map(({ sheet }) => sheet.name!)),
      new AbortController().signal,
    );
    expect(shown).toEqual([[]]);
    release();
    await vi.waitFor(() => expect(shown).toEqual([[], ['A']]));
  });

  it('are offered where the browser cannot tell whether another tab has them', async () => {
    vi.stubGlobal('navigator', {});
    keepScoreDraft({ id: 'a', sheet: groove('A'), bar: 0 });
    holdScoreDraft('a')();
    expect(await names()).toEqual(['A']);
    expect(listScoreDrafts()).toHaveLength(1);
  });
});
