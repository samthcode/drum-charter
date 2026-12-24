import { describe, expect, it } from 'vitest';
import {
  bestLyrics,
  hasTimedLyrics,
  matchSource,
  plainLyrics,
  rankLyrics,
  type LyricsMatch,
} from './lyrics';
import { remapLyricsAndCues } from './cut';
import { LRCLIB_ID, lrclibIdOf, MAX_LRCLIB_ID } from './lrclib-source';
import { ChartSchema, LrclibIdSchema, newChart } from './model';
import { parseLyrics } from './sectioning';

const match: LyricsMatch = {
  id: 1,
  title: 'Original test song',
  artist: 'Test artist',
  album: '',
  duration: 120,
  instrumental: false,
  lyrics: '[Verse]\nMorning on the road\nCarry the light home',
  timedLyrics: '[00:12.00]Morning on the road\n[00:16.50]Carry the light home',
};
describe('lyric creation pipeline', () => {
  it('shows plain lyrics and preserves synchronized timing through a v1 chart roundtrip', () => {
    const source = matchSource(match);
    expect(source.raw).toBe(match.lyrics);
    expect(source.lines.map((line) => line.time)).toEqual([12, 16.5]);
    expect(source.timing?.raw).toBe(match.timedLyrics);
    expect(source.markers[0].role).toBe('verse');
    const chart = newChart('test-song', source);
    chart.originalSource = structuredClone(source);
    chart.source.raw = 'Edited lyrics';
    expect(ChartSchema.parse(JSON.parse(JSON.stringify(chart))).originalSource?.raw).toBe(
      match.lyrics,
    );
  });
  it('uses synchronized-only editions without showing timecodes', () => {
    const source = matchSource({ ...match, lyrics: '' });
    expect(source.raw).toBe('Morning on the road\nCarry the light home');
    expect(source.lines.map((line) => line.time)).toEqual([12, 16.5]);
    expect(plainLyrics('[ar:Test artist]\n[00:12.00]Hello\n[Chorus]\n[00:20.00]World')).toBe(
      'Hello\n[Chorus]\nWorld',
    );
  });
  it('prefers timed editions over closer unsynced ones, breaks ties by duration, and ignores empty editions', () => {
    const exactUnsynced = { ...match, id: 1, duration: 120, timedLyrics: '' };
    const furtherTimed = { ...match, id: 2, duration: 180 };
    const closerTimed = { ...match, id: 3, duration: 126 };
    const furtherUnsynced = { ...match, id: 4, duration: 150, timedLyrics: '   ' };

    expect(hasTimedLyrics(closerTimed)).toBe(true);
    expect(hasTimedLyrics(furtherUnsynced)).toBe(false);

    // Timed edition beats an exact-duration unsynced edition.
    expect(bestLyrics([exactUnsynced, furtherTimed], 120)?.id).toBe(2);

    // Ranking surfaces timed editions first (closest duration first), then unsynced (closest first).
    expect(
      rankLyrics([furtherUnsynced, exactUnsynced, furtherTimed, closerTimed], 120).map((m) => m.id),
    ).toEqual([3, 2, 1, 4]);
    expect(bestLyrics([furtherUnsynced, exactUnsynced, furtherTimed, closerTimed], 120)?.id).toBe(
      3,
    );

    // Without a target duration, timed editions still outrank unsynced ones.
    expect(bestLyrics([exactUnsynced, furtherTimed], null)?.id).toBe(2);

    // Empty editions are ignored.
    expect(bestLyrics([{ ...match, lyrics: '', timedLyrics: '' }], null)).toBeUndefined();
  });
  it('names the LRCLIB record on the source, through edits and a v1 roundtrip', () => {
    const chart = newChart('test-song', matchSource({ ...match, id: 3396226 }));
    remapLyricsAndCues(chart, parseLyrics('Evening on the road\nCarry the light home', 'lrclib'));
    const saved = ChartSchema.parse(JSON.parse(JSON.stringify(chart)));
    expect(saved.source.lrclibId).toBe(3396226);
    expect(lrclibIdOf(saved.source)).toBe(3396226);
  });
  it('reads the record from the attribution of older charts', () => {
    const { lrclibId, ...old } = matchSource({ ...match, id: 57, title: 'Road (Live) (2)' });
    expect(lrclibId).toBe(57);
    expect(lrclibIdOf(old)).toBe(57);
    expect(ChartSchema.parse(newChart('test-song', old)).source).not.toHaveProperty('lrclibId');
    expect(lrclibIdOf({ ...old, attribution: 'Lyrics supplied by LRCLIB' })).toBeUndefined();
    expect(lrclibIdOf({ ...old, attribution: 'Lyrics: LRCLIB · Road (0)' })).toBeUndefined();
    expect(lrclibIdOf(parseLyrics('My own words (12)'))).toBeUndefined();
  });
  it('stores the same IDs that a lookup takes', () => {
    for (const id of [1, MAX_LRCLIB_ID, MAX_LRCLIB_ID + 1, 0, -1, 1.5])
      expect(LrclibIdSchema.safeParse(id).success, String(id)).toBe(LRCLIB_ID.test(String(id)));
    expect(LRCLIB_ID.test(String(MAX_LRCLIB_ID + 1))).toBe(false);
  });
  it('makes a valid source from the longest title and a recording of no length', () => {
    const source = matchSource({
      ...match,
      id: 999_999_999_999,
      title: 'Long '.repeat(60),
      duration: 0,
      timedLyrics: '[00:12.00]Other words',
    });
    ChartSchema.parse(newChart('test-song', source));
    expect(lrclibIdOf({ ...source, lrclibId: undefined })).toBe(999_999_999_999);
  });
});
