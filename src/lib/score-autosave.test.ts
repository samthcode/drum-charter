import { describe, expect, it } from 'vitest';
import { createDemo } from './demo';
import { linkedMusicCopy, newDrumSheet, saveMusic, type DrumSheet } from './drums';
import { emptyLibrary, MUSIC_CUE_TEXT, type Library } from './model-core';
import {
  insertChartScore,
  removeChartScore,
  removeLibraryScoreIfUnchanged,
  setChartPlacementPlaysFrom,
  updateChartPlacement,
} from './score-autosave';

function groove(name: string, drum: 'kick' | 'snare' = 'kick'): DrumSheet {
  const sheet = newDrumSheet('4/4');
  sheet.name = name;
  sheet.bars[0][0].hits.push({ tick: 0, drum });
  return sheet;
}

function demoLibrary(): { library: Library; chartId: string; sectionId: string } {
  const { song, chart } = createDemo();
  const library: Library = { ...emptyLibrary(), songs: [song], charts: [chart] };
  return { library, chartId: chart.id, sectionId: chart.content.sections[0].id };
}

describe('score autosave chart helpers', () => {
  it('inserts, updates, detaches and removes a placement in a section', () => {
    const { library, chartId, sectionId } = demoLibrary();
    const score = saveMusic(library, groove('Pocket'));
    const placement = linkedMusicCopy(score, 'p1');
    placement.playsFrom = { bar: 1, loop: true };

    const target = { kind: 'section' as const, chartId, sectionId };
    expect(insertChartScore(library, target, placement)).toEqual({
      inserted: true,
      createdCue: false,
    });
    expect(library.charts[0].content.sections[0].sheets).toHaveLength(1);

    // Updating preserves placement metadata (playsFrom, scale, hidden).
    const louder = { ...groove('Pocket', 'snare'), sourceId: score.id };
    expect(updateChartPlacement(library, chartId, 'p1', louder, score.id)).toBe(true);
    const updated = library.charts[0].content.sections[0].sheets![0];
    expect(updated.playsFrom).toEqual({ bar: 1, loop: true });
    expect(updated.bars[0][0].hits[0].drum).toBe('snare');
    expect(updated.sourceId).toBe(score.id);

    // Passing sourceId = null explicitly detaches even when the incoming sheet still carries sourceId.
    expect(updateChartPlacement(library, chartId, 'p1', louder, null)).toBe(true);
    expect(library.charts[0].content.sections[0].sheets![0].sourceId).toBeUndefined();

    // Recalculating default playsFrom updates and clears playsFrom cleanly.
    expect(setChartPlacementPlaysFrom(library, chartId, 'p1', { bar: 1 })).toBe(true);
    expect(library.charts[0].content.sections[0].sheets![0].playsFrom).toEqual({ bar: 1 });
    expect(setChartPlacementPlaysFrom(library, chartId, 'p1', undefined)).toBe(true);
    expect(library.charts[0].content.sections[0].sheets![0].playsFrom).toBeUndefined();

    const { removed, removedCue } = removeChartScore(library, target, 'p1');
    expect(removed?.id).toBe('p1');
    expect(removedCue).toBe(false);
    expect(library.charts[0].content.sections[0].sheets).toBeUndefined();
  });

  it('auto-creates a lyric cue when inserting on an empty slot and cleans it up on discard', () => {
    const { library, chartId } = demoLibrary();
    const score = saveMusic(library, groove('Fill'));
    const placement = linkedMusicCopy(score, 'p-cue');
    const target = {
      kind: 'cue' as const,
      chartId,
      line: 0,
      placement: 'end' as const,
      cueText: '',
    };

    expect(insertChartScore(library, target, placement)).toEqual({
      inserted: true,
      createdCue: true,
      cueText: MUSIC_CUE_TEXT,
    });
    expect(library.charts[0].content.lyricCues).toHaveLength(1);
    expect(library.charts[0].content.lyricCues![0].text).toBe(MUSIC_CUE_TEXT);
    expect(library.charts[0].content.lyricCues![0].sheets).toHaveLength(1);

    // Removing with removeEmptyCue removes the auto-created cue too.
    expect(removeChartScore(library, target, 'p-cue', true)).toMatchObject({
      removed: { id: 'p-cue' },
      removedCue: true,
    });
    expect(library.charts[0].content.lyricCues).toBeUndefined();
  });

  it('matches canonical lyric cue slots across between-line boundaries', () => {
    const { library, chartId } = demoLibrary();
    const first = saveMusic(library, groove('First'));
    const second = saveMusic(library, groove('Second', 'snare'));
    insertChartScore(
      library,
      { kind: 'cue', chartId, line: 0, placement: 'after', cueText: 'Build' },
      linkedMusicCopy(first, 'p-first'),
    );
    const res = insertChartScore(
      library,
      { kind: 'cue', chartId, line: 1, placement: 'before', cueText: '' },
      linkedMusicCopy(second, 'p-second'),
    );
    expect(res).toEqual({ inserted: true, createdCue: false });
    expect(library.charts[0].content.lyricCues).toHaveLength(1);
    expect(library.charts[0].content.lyricCues![0].sheets?.map((s) => s.id)).toEqual([
      'p-first',
      'p-second',
    ]);
  });

  it('removes a library score only when unchanged and cleans up its mix', () => {
    const { library } = demoLibrary();
    const original = groove('Temp');
    const saved = saveMusic(library, original);
    library.scoreMixes = {
      [saved.id]: { kit: 'studio', parts: {}, levels: {}, muted: [], withRecording: [] },
    };

    // Another tab modified the score -> must not delete it.
    const edited = groove('Edited by other tab', 'snare');
    expect(removeLibraryScoreIfUnchanged(library, saved.id, edited)).toBe(false);
    expect(library.sheetMusic).toHaveLength(1);

    // Still matches -> removes score and mix cleanly.
    expect(removeLibraryScoreIfUnchanged(library, saved.id, original)).toBe(true);
    expect(library.sheetMusic).toBeUndefined();
    expect(library.scoreMixes).toBeUndefined();
  });
});
