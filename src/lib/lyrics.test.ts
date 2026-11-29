import { describe, expect, it } from 'vitest';
import { bestLyrics, matchSource, plainLyrics, type LyricsMatch } from './lyrics';
import { ChartSchema, newChart } from './model';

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
  it('prefers recording duration, breaks ties with timing, and ignores empty editions', () => {
    const timed = { ...match, id: 2 };
    expect(
      bestLyrics([{ ...match, id: 3, duration: 180 }, { ...match, timedLyrics: '' }, timed], 120)
        ?.id,
    ).toBe(2);
    expect(bestLyrics([{ ...match, lyrics: '', timedLyrics: '' }], null)).toBeUndefined();
  });
});
